// O mascarado em ASCII: cena de teste.
// Tudo em codigo: geometria simples do three.js, e um shader que cola
// letras nas superficies (cada face e dividida em celulas, e cada celula
// recebe uma letra conforme a luz que bate nela).

import { createRig } from './rig.js';
import { createLocomotion } from './anim/locomotion.js';
import { createSlash } from './anim/slash.js';
import { createAtlas } from './ascii/atlas.js';
import { buildWorld } from './world.js';
import { createTraversal } from './traversal.js';
import { createTraversePose } from './anim/traverse.js';
import { createHorse } from './horse.js';
import { createCombat } from './combat/combat.js';
import { createWeather } from './weather.js';
import { createCuts } from './fx/cuts.js';
import { createBlast } from './fx/blast.js';
import { createKegs } from './fx/kegs.js';
import { createFire } from './fx/fire.js';
import { LAYER_ENV, LAYER_OCC } from './ascii/pipeline.js';
import { createRope } from './level/rope.js';
import { createPhase1, PHASE1_SPAWNS, PHASE1_ROPE } from './level/phase1.js';

// v2: uHDR liga o brilho (bloom) do pós-processamento. Com uHDR = 0 a
// imagem sai igual à v1. Com uHDR = 1, só o que tem uGlow passa de 1.0.

export function createGame(opt) {
  const THREE = opt.THREE;
  const V3 = THREE.Vector3;

  // ---------- atlas de letras (compartilhado com o pipeline) ----------
  const atlasInfo = createAtlas(THREE, opt.makeCanvas, opt.font);
  const atlas = atlasInfo.texture;
  const N = atlasInfo.N;

  // ---------- cores ----------
  // cor de fundo em valores de tela (o renderer sai em espaço linear, sem conversão)
  const BG = new THREE.Color().setRGB(6 / 255, 10 / 255, 19 / 255, THREE.LinearSRGBColorSpace);
  const WARM = new THREE.Color(1.0, 0.52, 0.16);
  const MOON = new THREE.Color(0.72, 0.8, 1.0);

  // ---------- uniforms globais ----------
  const NL = 12; // v12: 9 do cenário + 2 do fogo + 1 da faísca/explosão
  const G = {
    uAtlas: { value: atlas },
    uN: { value: N },
    uC: { value: atlasInfo.classes },
    uV: { value: atlasInfo.variants },
    uMoonDir: { value: new V3(-0.45, 0.8, 0.35).normalize() },
    uMoonCol: { value: new V3(MOON.r, MOON.g, MOON.b) },
    uAmb: { value: new V3(0.16, 0.19, 0.27) },
    uL: { value: Array.from({ length: NL }, () => new THREE.Vector4(0, -100, 0, 1)) },
    uLC: { value: Array.from({ length: NL }, () => new V3(0, 0, 0)) },
    uHero: { value: new V3() },
    uFocus: { value: new V3() },
    uFade: { value: new THREE.Vector2(9, 17) },
    uBg: { value: new V3(BG.r, BG.g, BG.b) },
    uTime: { value: 0 },
    uHDR: { value: opt.hdr ? 1 : 0 },
    uCellK: { value: 1 }, // v14: letras dos personagens crescem em tela pequena (1 = tamanho de sempre)
    // v15: luz de contorno (beirada da figura, vista da câmera) em letras claras: recorta o personagem do fundo
    // sem a casca escura da v14 (que virava uma massa pontilhada)
    uRimL: { value: new V3(0.5, 0.56, 0.72) },
    uViewDir: { value: new V3(1, 1.05, 1).normalize() },
  };

  const VERT = `
    varying vec3 vLocal; varying vec3 vNL; varying vec3 vWorld; varying vec3 vNW; varying vec2 vUv;
    varying vec3 vMx; varying vec3 vMy; varying vec3 vMz;
    void main(){
      vLocal = position; vNL = normal; vUv = uv;
      vec4 w = modelMatrix * vec4(position,1.0);
      vWorld = w.xyz;
      vNW = normalize(mat3(modelMatrix) * normal);
      vMx = mat3(modelMatrix)[0]; vMy = mat3(modelMatrix)[1]; vMz = mat3(modelMatrix)[2];
      gl_Position = projectionMatrix * viewMatrix * w;
    }`;

  const FRAG = `
    uniform sampler2D uAtlas; uniform float uN; uniform float uC; uniform float uV;
    uniform vec3 uMoonDir; uniform vec3 uMoonCol; uniform vec3 uAmb;
    uniform vec4 uL[${NL}]; uniform vec3 uLC[${NL}];
    uniform vec3 uHero; uniform vec3 uFocus; uniform vec2 uFade; uniform vec3 uBg; uniform float uTime;
    uniform float uHDR; uniform float uGlow; uniform float uCellK; uniform vec3 uRimL; uniform vec3 uViewDir;
    uniform float uCell; uniform float uMode; uniform vec2 uUVCells; uniform vec3 uBase; uniform vec3 uEmi;
    uniform float uNoise; uniform float uShadow; uniform float uFill; uniform float uSat;
    uniform vec4 uHole[4]; uniform float uNH; uniform float uGlyph;
    varying vec3 vLocal; varying vec3 vNL; varying vec3 vWorld; varying vec3 vNW; varying vec2 vUv;
    varying vec3 vMx; varying vec3 vMy; varying vec3 vMz;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
    void main(){
      vec3 nW = normalize(vNW);
      if(!gl_FrontFacing) nW = -nW;
      vec2 g; vec3 P = vWorld; vec3 cLoc = vLocal;
      if(uMode < 0.5){
        vec3 n = vNL; vec3 a = abs(n);
        vec3 c;
        vec3 ax; vec3 ay;
        vec2 p;
        if(a.x > a.y && a.x > a.z){ p = vec2(-vLocal.z * sign(n.x), vLocal.y); ax = vec3(0.0,0.0,-sign(n.x)); ay = vec3(0.0,1.0,0.0); }
        else if(a.y > a.z){ p = vec2(vLocal.x, -vLocal.z * sign(n.y)); ax = vec3(1.0,0.0,0.0); ay = vec3(0.0,0.0,-sign(n.y)); }
        else { p = vec2(vLocal.x * sign(n.z), vLocal.y); ax = vec3(sign(n.z),0.0,0.0); ay = vec3(0.0,1.0,0.0); }
        float cell = uCell * uCellK;
        g = p / cell;
        vec2 d = (floor(g) + 0.5 - g) * cell;
        vec3 dl = ax * d.x + ay * d.y;
        P = vWorld + vMx * dl.x + vMy * dl.y + vMz * dl.z;
        cLoc = vLocal + dl;
      } else {
        g = vUv * uUVCells / uCellK;
      }
      vec2 id = floor(g);
      vec2 cu = fract(g);

      // luz no centro da celula
      vec3 light = uAmb + uMoonCol * (max(dot(nW, uMoonDir), 0.0) * 0.85 + max(dot(nW, normalize(vec3(0.6,0.55,0.6))), 0.0) * 0.42);
      for(int i = 0; i < ${NL}; i++){
        vec3 L = uL[i].xyz - P;
        float dist = length(L);
        float att = clamp(1.0 - dist / uL[i].w, 0.0, 1.0);
        att *= att;
        float lam = max(dot(nW, L / max(dist, 0.001)), 0.0) * 0.8 + 0.2;
        light += uLC[i] * att * lam;
      }
      // v15: contorno de luz (letras claras na beirada da silhueta)
      float rimK = 1.0 - abs(dot(nW, uViewDir));
      light += uRimL * (rimK * rimK * rimK) * 1.6;
      // sombra redonda do heroi no chao
      if(uShadow > 0.5){
        float hs = length(P.xz - uHero.xz);
        light *= mix(0.35, 1.0, smoothstep(0.25, 0.75, hs));
      }
      float nz = 1.0 + (hash(id + floor(vLocal.xz * 0.0)) - 0.5) * uNoise;
      vec3 col = light * uBase * nz + uEmi;
      // v9: buracos do corte (espaço local da malha, por célula). Na beirada, letras claras e cheias:
      // é a borda viva do corte, para o buraco ler mesmo num corpo escuro
      float cutK = 0.0;
      if(uNH > 0.5){
        float dmin = 9.0;
        for(int i = 0; i < 4; i++){
          if(float(i) >= uNH) break;
          float dd = length(cLoc - uHole[i].xyz) / uHole[i].w;
          if(dd < 1.0){
            float rag = hash(id + 3.1 + float(i));
            if(dd < 0.6 || rag > (dd - 0.6) / 0.4) cutK = 1.0;
          }
          dmin = min(dmin, dd);
        }
        if(cutK < 0.5 && dmin < 1.35) col = col * 1.2 + vec3(0.3, 0.29, 0.27) * (1.0 - smoothstep(0.85, 1.35, dmin));
      }
      float b = dot(col, vec3(0.3, 0.55, 0.15));
      float cls = clamp(floor(pow(b, 0.8) * uC * 1.1), 0.0, uC - 1.0);
      float gi = cls * uV + floor(hash(id + 7.3) * uV);
      // v10: letra fixa (a lâmina usa '|': continua um traço em qualquer ângulo, nunca vira outra letra deitada)
      if(uGlyph > -0.5 && cls > 0.5) gi = uGlyph;
      vec2 q = (cu - 0.5) * 1.08 + 0.5;
      float m = (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) ? texture2D(uAtlas, vec2((gi + q.x) / uN, q.y)).r : 0.0;
      float mx = max(max(col.r, col.g), max(col.b, 0.0001));
      vec3 gc = (col / mx) * mix(0.3, 1.3, clamp(b, 0.0, 1.0));
      // v6: o mundo (guardas, cavalo, boneco) sai apagado; só a cor do herói fica forte (uSat alto)
      float gl = dot(gc, vec3(0.3, 0.55, 0.15));
      gc = max(mix(vec3(gl), gc, uSat), 0.0);
      vec3 fill = uBg + max(mix(vec3(b), col, uSat), 0.0) * uFill;
      vec3 outc = mix(fill, gc, m);
      // v9: ferida (buraco do corte): a célula inteira perde a letra, borda rasgada;
      // lá dentro sobra uma ou outra letra apagada
      if(cutK > 0.5){
        float keep = step(0.84, hash(id + 9.7));
        outc = mix(uBg * 0.6, gc * 0.32, m * keep);
      }
      float fd = length(P.xz - uFocus.xz);
      float fade = 1.0 - smoothstep(uFade.x, uFade.y, fd);
      vec3 fc = mix(uBg, outc, fade);
      if(uHDR > 0.5) fc = min(fc, vec3(0.94)) * (1.0 + uGlow * m * fade * 1.8);
      gl_FragColor = vec4(fc, 1.0);
    }`;

  const mats = [];
  function mat(o) {
    o = o || {};
    const m = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, G, {
        uCell: { value: o.cell || 0.3 },
        uMode: { value: o.uv ? 1 : 0 },
        uUVCells: { value: new THREE.Vector2(o.uvx || 1, o.uvy || 1) },
        uBase: { value: new V3().setScalar(o.base == null ? 0.8 : o.base) },
        uEmi: { value: o.emi ? new V3(o.emi[0], o.emi[1], o.emi[2]) : new V3() },
        uNoise: { value: o.noise || 0 },
        uShadow: { value: o.shadow ? 1 : 0 },
        uFill: { value: o.fill == null ? 0.07 : o.fill },
        uGlow: { value: o.glow || 0 },
        uSat: { value: o.sat == null ? 0.35 : o.sat },
        uHole: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
        uNH: { value: 0 },
        uGlyph: { value: o.glyph == null ? -1 : (typeof o.glyph === 'string' ? atlasInfo.named[o.glyph] : o.glyph) },
      }),
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: o.double ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (o.baseCol) m.uniforms.uBase.value.set(o.baseCol[0], o.baseCol[1], o.baseCol[2]);
    mats.push(m);
    return m;
  }

  const scene = new THREE.Scene();
  scene.background = BG.clone();
  // o renderer sai sem conversão de cor (igual à v1): fundo e letras em valores de tela

  function mesh(geo, m, x, y, z, parent) {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(me);
    return me;
  }

  // ---------- luzes quentes ----------
  // cada luz existe duas vezes: uma PointLight para o cenário (layer do cenário)
  // e uma entrada nos uniforms do shader de letras do herói.
  // direcoes de tela para o mundo (camera olha de +x+z)
  const screenUp = new V3(-1, 0, -1).normalize();
  const screenRight = new V3(1, 0, -1).normalize();

  const lights = []; // {pos, r, k, flick, seed, pl}
  function addLight(x, y, z, r, k, flick, color) {
    if (lights.length >= NL - 3) return null; // v12: os dois antes do último são do fogo; o último fica para a faísca
    const pl = new THREE.PointLight(color || '#ff9a40', k * 16, r * 1.5, 1.5);
    pl.position.set(x, y, z);
    pl.layers.set(LAYER_ENV);
    scene.add(pl);
    const l = { pos: new V3(x, y, z), r, k, flick: flick || 0, seed: Math.random() * 10, pl, base: pl.intensity };
    lights.push(l);
    return l;
  }
  // luz da faísca no cenário
  const flashLight = new THREE.PointLight('#ff8a2a', 0, 6, 1.4);
  flashLight.layers.set(LAYER_ENV);
  scene.add(flashLight);

  const world = buildWorld({ THREE, scene, layer: LAYER_ENV, occLayer: LAYER_OCC, addLight, makeCanvas: opt.makeCanvas });

  // ---------- boneco de treino ----------
  const DUMMY = { x: -2.2, z: 0.9 };
  const dummy = new THREE.Group();
  dummy.position.set(DUMMY.x, 0, DUMMY.z);
  scene.add(dummy);
  const dummyMats = [mat({ cell: 0.12, base: 0.6 }), mat({ cell: 0.12, base: 0.85, noise: 0.3 })];
  mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.9, 8), dummyMats[0], 0, 0.95, 0, dummy);
  const cross = mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.2, 8), dummyMats[0], 0, 1.45, 0, dummy);
  cross.rotation.z = Math.PI / 2;
  mesh(new THREE.CylinderGeometry(0.27, 0.24, 0.8, 14), dummyMats[1], 0, 1.15, 0, dummy);
  const dummyHead = mesh(new THREE.SphereGeometry(0.2, 14, 10), dummyMats[1], 0, 1.78, 0, dummy);
  const dummyMeshes = dummy.children.slice();
  // v9: cortes no boneco (buracos fecham devagar; a cabeça volta)
  const dummyState = { ax: 0, az: 0, vx: 0, vz: 0, flash: 0, hits: 0, lastHit: -10, headOff: -1, cut: {} };

  // ---------- o mascarado (esqueleto + animação) ----------
  const C = 0.095; // tamanho da letra no personagem
  const rig = createRig(THREE, mat, C);
  const hero = rig.root;
  scene.add(hero);
  // sombra redonda do herói no cenário (só aparece na textura do cenário)
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.62, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2;
  blob.layers.set(LAYER_ENV);
  scene.add(blob);
  const sword = rig.sword;
  const tipLocal = rig.tipLocal;
  // v6: a capa carrega a cor do herói (laranja vivo, a mesma da faixa) contra o mundo apagado
  const capeM = mat({ uv: true, uvx: 10, uvy: 21, baseCol: [1.0, 0.48, 0.12], emi: [0.52, 0.2, 0.04], double: true, fill: 0.1, noise: 0.45, sat: 1.4 });
  const loco = createLocomotion(THREE, { walkSpeed: 1.55, runSpeed: 4.0 });
  // chapéu mais firme (na referência ele quase não balança)
  loco.params.hatW = 22;
  loco.params.hatZeta = 0.62;
  const slashA = createSlash(THREE, { onHit: (i) => checkHit(i) });

  // ---------- v5: travessia (pulo, beirada, telhado), poses de travessia, cavalo ----------
  const trav = createTraversal(THREE, world);
  const travPose = createTraversePose(THREE);
  const hs = world.horseSpawn || { x: 5, z: 1, face: 0 };
  const horse = createHorse(THREE, mat, { x: hs.x, z: hs.z, face: hs.face });
  scene.add(horse.root);

  // gancho só para testes (harness): módulos novos entram na cena sem editar este arquivo
  const extras = (opt.extras || []).map((f) => f({ THREE, scene, mat, rig, hero, world, state: null, G, addLight, LAYER_ENV, LAYER_OCC, C }));

  // ---------- capa (pano simulado) ----------
  const CW = 9, CH = 12; // pontos
  const capeW = 0.56, capeL = 0.95; // termina no meio da canela: as botas aparecem
  const capeGeo = new THREE.PlaneGeometry(capeW, capeL, CW - 1, CH - 1);
  const cP = [], cO = [];
  const anchorsLocal = [];
  for (let i = 0; i < CW; i++) {
    const t = i / (CW - 1) - 0.5;
    anchorsLocal.push(new V3(t * capeW * 1.05, 0.2, -0.17 - (0.25 - t * t) * 0.12));
  }
  const capeMesh = new THREE.Mesh(capeGeo, capeM);
  capeMesh.frustumCulled = false;
  scene.add(capeMesh);
  if (opt.noCape) capeMesh.visible = false; // para testes do corpo sem a capa
  const restX = capeW / (CW - 1), restY = capeL / (CH - 1);

  function initCape() {
    hero.updateMatrixWorld(true);
    cP.length = 0; cO.length = 0;
    for (let j = 0; j < CH; j++) {
      for (let i = 0; i < CW; i++) {
        const p = anchorsLocal[i].clone();
        rig.chest.localToWorld(p);
        p.y -= j * restY;
        cP.push(p.clone());
        cO.push(p.clone());
      }
    }
  }

  const tmp = new V3(), tmp2 = new V3();
  const colliders = [
    { y: 1.32, r: 0.26 },
    { y: 1.0, r: 0.23 },
    { y: 0.65, r: 0.27 },
    { y: 0.3, r: 0.3 },
  ];
  function stepCape(dt, wind) {
    const g = -9.8 * dt * dt;
    const damp = 0.985;
    for (let k = CW; k < cP.length; k++) {
      const p = cP[k], o = cO[k];
      const vx = (p.x - o.x) * damp, vy = (p.y - o.y) * damp, vz = (p.z - o.z) * damp;
      o.copy(p);
      p.x += vx + wind.x * dt * dt;
      p.y += vy + g;
      p.z += vz + wind.z * dt * dt;
    }
    for (let i = 0; i < CW; i++) {
      tmp.copy(anchorsLocal[i]);
      rig.chest.localToWorld(tmp);
      cP[i].copy(tmp);
      cO[i].copy(tmp);
    }
    for (let it = 0; it < 5; it++) {
      for (let j = 0; j < CH; j++) {
        for (let i = 0; i < CW; i++) {
          const k = j * CW + i;
          if (i < CW - 1) solve(k, k + 1, restX);
          if (j < CH - 1) solve(k, k + CW, restY);
          if (i < CW - 1 && j < CH - 1) solve(k, k + CW + 1, Math.hypot(restX, restY));
        }
      }
      // colisao com o corpo e o chao
      for (let k = CW; k < cP.length; k++) {
        const p = cP[k];
        for (const c of colliders) {
          tmp2.set(hero.position.x, c.y, hero.position.z);
          tmp.subVectors(p, tmp2);
          tmp.y *= 0.6;
          const d = tmp.length();
          if (d < c.r && d > 1e-5) {
            tmp.multiplyScalar((c.r - d) / d);
            tmp.y /= 0.6;
            p.add(tmp);
          }
        }
        if (p.y < 0.03) p.y = 0.03;
      }
    }
    const pos = capeGeo.attributes.position;
    // PlaneGeometry: linhas de cima para baixo, colunas da esquerda para a direita
    for (let j = 0; j < CH; j++) {
      for (let i = 0; i < CW; i++) {
        const p = cP[j * CW + i];
        pos.setXYZ(j * CW + i, p.x, p.y, p.z);
      }
    }
    pos.needsUpdate = true;
    capeGeo.computeVertexNormals();
  }
  function solve(a, b, rest) {
    const pa = cP[a], pb = cP[b];
    tmp.subVectors(pb, pa);
    const d = tmp.length();
    if (d < 1e-6) return;
    const diff = (d - rest) / d;
    const pinA = a < CW, pinB = b < CW;
    if (pinA && pinB) return;
    if (pinA) pb.addScaledVector(tmp, -diff);
    else if (pinB) pa.addScaledVector(tmp, diff);
    else {
      pa.addScaledVector(tmp, diff * 0.5);
      pb.addScaledVector(tmp, -diff * 0.5);
    }
  }

  // ---------- faiscas e rastro (letras soltas) ----------
  const MAXP = 220; // v10: smear do golpe usa mais letras
  const pPos = new Float32Array(MAXP * 3);
  const pCol = new Float32Array(MAXP * 3);
  const pSize = new Float32Array(MAXP);
  const pGlyph = new Float32Array(MAXP);
  const parts = Array.from({ length: MAXP }, () => ({ life: 0, max: 1, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, g: 0, size: 0.2, r: 1, gr: 1, b: 1, glyph: 0, grav: 1 }));
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('aCol', new THREE.BufferAttribute(pCol, 3));
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
  pGeo.setAttribute('aGlyph', new THREE.BufferAttribute(pGlyph, 1));
  const pMat = new THREE.ShaderMaterial({
    uniforms: { uAtlas: G.uAtlas, uN: G.uN, uPx: { value: 40 }, uHDR: G.uHDR },
    vertexShader: `
      attribute vec3 aCol; attribute float aSize; attribute float aGlyph;
      uniform float uPx; varying vec3 vCol; varying float vGlyph;
      void main(){ vCol = aCol; vGlyph = aGlyph;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        gl_PointSize = aSize * uPx; }`,
    fragmentShader: `
      uniform sampler2D uAtlas; uniform float uN; uniform float uHDR; varying vec3 vCol; varying float vGlyph;
      void main(){ vec2 c = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
        float m = texture2D(uAtlas, vec2((vGlyph + c.x) / uN, c.y)).r;
        if(m < 0.05) discard;
        gl_FragColor = vec4(vCol * m * (1.0 + uHDR * 1.6), 1.0); }`,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false;
  scene.add(points);
  let pNext = 0;
  function emit(o) {
    const p = parts[pNext];
    pNext = (pNext + 1) % MAXP;
    Object.assign(p, { grav: 1 }, o);
    p.life = p.max;
  }
  const GL = atlasInfo.named;

  // ---------- v9: cortes (feridas, pedaços soltos, lascas de letra) ----------
  const BODYG = [];
  for (let c = 4; c < atlasInfo.classes; c++) for (let v = 0; v < atlasInfo.variants; v++) BODYG.push(c * atlasInfo.variants + v);
  const cuts = createCuts(THREE, {
    scene, points: pMat, GL, glyphs: BODYG,
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
  });
  if (opt.cuts === false) cuts.params.maxPieces = 0;
  cuts.prepare(dummy);

  // ---------- v5: guardas da vila (combate) ----------
  // ---------- v10: hit-stop em níveis e tremor de quem apanhou ----------
  // pausa no impacto cresce com a força: defesa 0.055 s, golpe 0.085, golpe forte 0.115, golpe que derruba 0.15
  function hitStopFor(s) { return s < 0.35 ? 0.055 : s < 0.55 ? 0.085 : s < 0.8 ? 0.115 : 0.15; }
  // só quem apanhou treme durante a pausa: ± uma letra na direção do golpe, alternando a cada quadro
  const jit = { obj: null, dx: 0, dz: 0, t: 0, dur: 1, n: 0, base: null };
  function startJitter(obj, dx, dz, dur) {
    const n = Math.hypot(dx, dz) || 1;
    jit.obj = obj; jit.dx = dx / n; jit.dz = dz / n; jit.t = dur + 0.03; jit.dur = dur + 0.03; jit.n = 0;
  }
  function applyJitter(dt) {
    if (!jit.obj || jit.t <= 0) return;
    jit.t -= dt; jit.n++;
    const a = 0.045 * (jit.n & 1 ? 1 : -1) * Math.min(1, (jit.t / jit.dur) * 1.6);
    jit.obj.position.x += jit.dx * a; jit.obj.position.z += jit.dz * a;
    if (jit.t <= 0) jit.obj = null;
  }

  // o herói começa na praça: só os pontos longe dele viram guardas (eles acordam quando ele chega perto)
  const START = world.spawn ? { x: world.spawn.x, z: world.spawn.z } : { x: 1.6, z: 3.2 };
  // v13: opt.phase liga a fase 1 (A praça): guardas por encontro, vida do herói, jaula, corda, sino e fuga
  const PHASE = !!opt.phase && opt.enemies !== false && !opt.spawns;
  const enemySpawns = opt.enemies === false ? [] : opt.spawns ? opt.spawns.slice() : // opt.spawns: só testes
    PHASE ? PHASE1_SPAWNS.map((p) => ({ ...p })) :
    (world.enemySpawns || []).filter((p) => Math.hypot(p.x - START.x, p.z - START.z) > 6.5);
  // v11: o guarda mais longe da boca da rua leva escopeta (sem explosões, ?explosoes=0, fica tudo como na v10)
  const gunsOn = opt.explosions !== false && opt.muskets !== false;
  if (!gunsOn) for (let i = 0; i < enemySpawns.length; i++) if (enemySpawns[i].musket) { const { musket, ...rest } = enemySpawns[i]; enemySpawns[i] = rest; } // v13: mantém o encontro (group, hold...)
  if (gunsOn && enemySpawns.length && !opt.spawns && !PHASE) {
    let far = 0;
    for (let i = 1; i < enemySpawns.length; i++) {
      if (Math.hypot(enemySpawns[i].x - START.x, enemySpawns[i].z - START.z) > Math.hypot(enemySpawns[far].x - START.x, enemySpawns[far].z - START.z)) far = i;
    }
    enemySpawns[far] = { x: enemySpawns[far].x, z: enemySpawns[far].z, musket: true };
  }
  const fightStats = { down: 0, taken: 0, parries: 0, parried: 0 };
  // v15: som. O game só avisa (opt.onSound(nome, força)); quem toca é o main (audio.js)
  const sound = (n, k) => { if (opt.onSound) opt.onSound(n, k == null ? 1 : k); };
  const SOUND_OF = {
    golpe: ['golpe', 1], chutou: ['golpe', 0.6], ataca: ['ataque', 1], aviso: ['aviso', 1],
    aparou: ['aparou', 1], choque: ['aparou', 0.8], bloqueou: ['defendeu', 1], 'inimigo-defende': ['defendeu', 0.9],
    escudo: ['escudo', 1], 'escudo-caiu': ['escudo', 1.3], acerto: ['acerto', 1], derrubou: ['derrubou', 1],
    'derrubou-contra': ['derrubou', 1.3], chute: ['chute', 1], 'herói-levou': ['levou', 1],
    'herói-baleado': ['levou', 1.3], 'de-cima': ['chute', 1.2], 'guarda-quebrou': ['defendeu', 1.2],
    jogou: ['derrubou', 1.2], esbarrou: ['chute', 0.8], 'derrubou-outro': ['chute', 1], 'barril-caiu': ['escudo', 0.8],
  };
  let phase = null; // v13: fase 1 (criada mais abaixo, quando tudo existe)
  const combat = createCombat(THREE, {
    scene, mat, C, createRig, createLocomotion, createSlash,
    hero: { rig, slash: slashA, getPos: () => ({ x: state.x, z: state.z }), getFace: () => state.face },
    spawns: enemySpawns, emit, glyphs: GL, cuts: opt.cuts === false ? null : cuts,
    screenRight, screenUp, circles: world.circles, bounds: world.bounds, envLayer: LAYER_ENV,
    // v13: na fase os guardas não voltam (cada encontro vencido fica vencido) e a bala tira 2 marcas
    params: Object.assign({ aggro: 6.5 }, PHASE ? { phase: true, respawn: Infinity, ballDmg: 2, max: 10 } : {}, opt.combatParams || {}),
    // v13: conta as aparadas de verdade (o fim da fase mostra); opt.onCombatEvent só nos testes
    onEvent(n, a, b) {
      if (n === 'aparou') fightStats.parried++;
      const so = SOUND_OF[n];
      if (so) sound(so[0], so[1]);
      if (phase && phase.onEvent) phase.onEvent(n, a, b);
      if (opt.onCombatEvent) opt.onCombatEvent(n, a, b);
    },
    onHeroHit(dmg, from) {
      fightStats.taken += dmg;
      if (phase) phase.hurt(dmg);
      state.shake = 0.12; state.pushX = -(from ? from.x : 0); state.pushZ = -(from ? from.z : 0);
      state.hitStop = Math.max(state.hitStop, 0.06);
      if (opt.onHeroHit) opt.onHeroHit(fightStats);
    },
    onEnemyDown() { fightStats.down++; if (opt.onEnemyDown) opt.onEnemyDown(fightStats); },
    // v10: dx,dz = para onde vai a força (sem eles: do herói para o choque); who = quem apanhou (treme no hit-stop)
    onClash(x, y, z, s, dx, dz, who) {
      const stop = hitStopFor(s);
      state.hitStop = Math.max(state.hitStop, stop);
      state.flash = Math.max(state.flash, 0.6 + 0.8 * s);
      state.flashPos.set(x, y, z);
      const sh = 0.05 + 0.1 * s;
      if (sh >= state.shake) {
        // empurrão da câmera na direção desta força (antes reaproveitava a do golpe anterior)
        let ux = dx, uz = dz;
        if (ux == null) { ux = x - state.x; uz = z - state.z; }
        const n = Math.hypot(ux, uz);
        state.pushX = n > 1e-4 ? ux / n : 0; state.pushZ = n > 1e-4 ? uz / n : 0;
        state.shake = sh;
      }
      if (who && dx != null) startJitter(who, dx, dz, stop);
      if (s >= 0.9) state.slow = 0.35; // câmera lenta curta no contra-ataque que derruba
      if (s >= 0.6) fightStats.parries++;
      if (opt.onClash) opt.onClash(s);
    },
  });

  // ---------- v11: estragos no cenário e explosões (fx/blast.js) ----------
  // destroços do cenário têm a própria instância de cortes (tetos próprios: não roubam os pedaços dos guardas)
  const debris = createCuts(THREE, {
    scene, points: pMat, GL, glyphs: [GL.bar, GL.slash, GL.back, GL.dash],
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
    params: { maxPieces: 8, maxChips: 180, pieceLife: 7 },
  });
  const BLAST_COL = new THREE.Color(1.0, 0.94, 0.76); // clarão branco amarelado
  const SPARK_COL = new THREE.Color('#ff8a2a');
  const blast = createBlast(THREE, {
    scene, world, cuts: debris, emit, GL, atlas: atlasInfo, uPx: pMat.uniforms.uPx, envLayer: LAYER_ENV,
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
    enabled: opt.explosions !== false,
    hero: () => hero.position,
    kick(dx, dz, shake, stop, slow) {
      if (shake >= state.shake) { state.shake = shake; state.pushX = dx; state.pushZ = dz; }
      state.hitStop = Math.max(state.hitStop, stop);
      if (slow) state.slow = Math.max(state.slow, slow);
    },
  });
  // ---------- v11 (parte 2): barris de pólvora e escopeta ----------
  const kegs = createKegs(THREE, {
    scene, world, blast, cuts: debris, emit, GL, atlas: atlasInfo, uPx: pMat.uniforms.uPx, envLayer: LAYER_ENV, occLayer: LAYER_OCC,
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
    spots: gunsOn && opt.kegs !== false ? world.kegSpots || [] : [], enabled: gunsOn,
    onEvent: opt.onKeg || null,
  });
  // explosão: guardas no raio caem ou cambaleiam, o herói dentro é empurrado e se machuca, rastros de pólvora acendem
  blast.onBlast = (info) => {
    sound('explosao', Math.min(1.3, 0.6 + info.power * 0.4));
    combat.blast(info.x, info.z, info.radius, info.power);
    if (info.hero) combat.heroBlast(info.hero.k, info.hero.dx, info.hero.dz);
    kegs.blastAt(info);
    fire.onBlast(info);
  };
  // ---------- v12: fogo que se espalha (fx/fire.js) ----------
  const FIRE_COL = new THREE.Color(1.0, 0.7, 0.36);
  const fireLights = [0, 1].map(() => {
    const pl = new THREE.PointLight('#ffb060', 0, 8, 1.5);
    pl.layers.set(LAYER_ENV);
    scene.add(pl);
    return pl;
  });
  const fire = createFire(THREE, {
    scene, world, blast, kegs, emit, GL, envLayer: LAYER_ENV,
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
    right: screenRight, toCam: new V3(1, 0, 1).normalize(),
    rain: () => (weather.enabled ? 1 : 0),
    hero: () => hero.position,
    onHeroBurn: (k, dx, dz) => combat.heroBlast(k, dx, dz),
    onGuardBurn: (x, z, r) => combat.burnAt(x, z, r, fire.guardCD),
    enabled: opt.fire !== false && opt.explosions !== false,
    onEvent: opt.onFire || null,
  });
  combat.hazards = fire.enabled ? fire.hazards : null;
  blast.onBreak = (p) => fire.onBreak(p);
  combat.onStrike = (x, z, face, reach) => kegs.strike(x, z, face, reach);
  combat.onReset = () => kegs.reset();
  // raio do tiro: cenário (blast) + barris; o resultado é copiado (os dois devolvem objetos reaproveitados)
  const RAYH = { point: new V3(), normal: new V3(), dist: 0, kind: null, prop: null, keg: null };
  combat.fx = gunsOn ? {
    ray(o, d, max) {
      const h = blast.shotRay(o, d, max);
      const kh = kegs.ray(o, d, h ? h.dist : max);
      if (kh) { RAYH.point.copy(kh.point); RAYH.normal.copy(kh.normal); RAYH.dist = kh.dist; RAYH.kind = 'barrel'; RAYH.prop = null; RAYH.keg = kh.keg; return RAYH; }
      if (!h) return null;
      RAYH.point.copy(h.point); RAYH.normal.copy(h.normal); RAYH.dist = h.dist; RAYH.kind = h.kind; RAYH.prop = h.prop; RAYH.keg = null;
      return RAYH;
    },
    impact(hit) {
      if (hit.keg) { kegs.shot(hit.keg); return; }
      blast.impact(hit.point, hit.normal, hit.kind, hit.prop);
      if (hit.kind === 'ground') kegs.sparkAt(hit.point.x, hit.point.z);
    },
    shot(o, d) {
      sound('tiro', 1);
      blast.shotSmoke(o, d);
      blast.flashAt(o.x, o.y, o.z, 0.55, 0.75, 0.9);
      if (0.06 >= state.shake) { const n = Math.hypot(d.x, d.z) || 1; state.shake = 0.06; state.pushX = -d.x / n; state.pushZ = -d.z / n; }
      if (opt.onShot) opt.onShot();
    },
    pan(p, misfire) { blast.panPuff(p, misfire); },
  } : null;

  // ---------- v13: corda de contrapeso (casa 2), bainha e fase 1 ----------
  const rope = createRope(THREE, { scene, mat, envLayer: LAYER_ENV, occLayer: LAYER_OCC, emit, GL, spot: PHASE1_ROPE });
  // bainha no quadril esquerdo (+x): couro escuro; no parkour a espada vai para dentro dela
  const sheathM = mat({ cell: 0.03, baseCol: [0.26, 0.2, 0.15], emi: [0.06, 0.045, 0.03], fill: 0.4 });
  const scab = new THREE.Group();
  scab.position.set(0.19, 0.0, 0.08);
  scab.rotation.set(0.62, 0, 0.12);
  rig.pelvis.add(scab);
  {
    const sg = new THREE.CylinderGeometry(0.024, 0.016, 0.9, 6);
    const sm = new THREE.Mesh(sg, sheathM);
    sm.userData.noOutline = true; // v14: sem contorno (com ele a bainha fina virava uma bengala escura)
    sm.position.set(-0.025, -0.62, -0.025);
    scab.add(sm);
  }
  const swordHome = { parent: sword.parent, pos: sword.position.clone(), rot: sword.rotation.clone() };
  let sheathed = false;
  function setSheath(on) {
    if (on === sheathed || swordDown) return; // v16: espada no chão não vai para a bainha
    sheathed = on;
    if (on) { scab.add(sword); sword.position.set(0, 0.0, 0); sword.rotation.set(0, 0, 0); }
    else { swordHome.parent.add(sword); sword.position.copy(swordHome.pos); sword.rotation.copy(swordHome.rot); }
    smearOk = false;
  }
  // ---------- v16: mãos limpas e objetos ----------
  // A espada pode voar da mão (guarda que desarma): fica no chão brilhando até ele pegar de volta (ação em cima).
  // Sem espada na mão a luta é de mão (combat.unarmed); com objeto na mão (escada, ripa) o golpe é do objeto.
  // pickups: o que a fase põe no mundo { kind: 'barril' | 'escada', x, z, mesh, gone }
  const MAOS = opt.maos !== false;
  let swordDown = false, swordFly = 0;
  const swordAt = new V3(), swordFrom = new V3(), swordVel = new V3(), propAt = new V3();
  const pickups = [];
  let held = null, ripaHits = 0;
  const propM = mat({ cell: 0.035, baseCol: [0.62, 0.48, 0.3], emi: [0.12, 0.09, 0.05], fill: 0.45 });
  const ladderHeld = new THREE.Group();
  {
    const railG = new THREE.BoxGeometry(0.06, 2.3, 0.06), rungG = new THREE.BoxGeometry(0.5, 0.05, 0.05);
    for (const x of [-0.25, 0.25]) { const m = new THREE.Mesh(railG, propM); m.position.set(x, 0, 0); ladderHeld.add(m); }
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(rungG, propM); m.position.set(0, -1.0 + i * 0.4, 0); ladderHeld.add(m); }
    // atravessada nas mãos, na altura do peito, comprida para os lados
    ladderHeld.position.set(0, -0.05, 0.1); ladderHeld.rotation.set(0, 0, Math.PI / 2);
  }
  const ripaHeld = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.05, 0.07), propM);
  ripaHeld.position.set(0, -0.5, 0);
  const headBarrels = []; // { e, mesh }
  const barrelM = mat({ cell: 0.035, baseCol: [0.42, 0.3, 0.2], emi: [0.07, 0.05, 0.03], fill: 0.5 });
  function holdProp(kind) {
    dropProp(false);
    held = kind; ripaHits = 0;
    const m = kind === 'escada' ? ladderHeld : ripaHeld;
    swordHome.parent.add(m);
    combat.prop = kind;
    sound('escudo', 0.6);
  }
  function dropProp(breakIt) {
    if (!held) return;
    const m = held === 'escada' ? ladderHeld : ripaHeld;
    m.getWorldPosition(propAt); // (não mexe em swordAt: a espada no chão continua onde caiu)
    if (m.parent) m.parent.remove(m);
    if (held === 'escada') { const p = pickups.find((q) => q.kind === 'escada'); if (p) { p.gone = false; p.x = state.x + Math.sin(state.face) * 0.9; p.z = state.z + Math.cos(state.face) * 0.9; if (p.mesh) { p.mesh.visible = true; p.mesh.position.set(p.x, 0.05, p.z); p.mesh.rotation.set(Math.PI / 2, state.face, 0); } } }
    if (breakIt) {
      for (let k = 0; k < 9; k++) emit({ x: propAt.x, y: propAt.y, z: propAt.z, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 3, max: 0.7, size: 0.2, r: 0.75, gr: 0.6, b: 0.4, glyph: k & 1 ? GL.slash : GL.back, grav: 1 });
      sound('escudo', 1.2);
    }
    held = null; combat.prop = null;
  }
  function dropSword(dx, dz) {
    if (swordDown || !MAOS) return;
    if (sheathed) { sheathed = false; }
    swordDown = true; swordFly = 0.55;
    sword.getWorldPosition(swordFrom);
    scene.add(sword);
    sword.position.copy(swordFrom);
    // voa para trás do herói (longe do guarda), girando
    // o ponto de queda tem de dar para alcançar: fora de paredes, postes e caixotes (tenta outras direções e
    // distâncias menores; no pior caso cai aos pés dele)
    const ang0 = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.9, B = world.bounds;
    const free = (x, z) => {
      if (x < B.minx + 1 || x > B.maxx - 1 || z < B.minz + 1 || z > B.maxz - 1) return false;
      for (const c of world.circles) if ((c[3] == null || c[3] > 0.3) && Math.hypot(x - c[0], z - c[1]) < c[2] + 0.2) return false;
      for (const w of world.walls) if (w.h > 0.3 && x > w.minx - 0.35 && x < w.maxx + 0.35 && z > w.minz - 0.35 && z < w.maxz + 0.35) return false;
      return true;
    };
    swordAt.set(state.x, 0.06, state.z);
    search: for (const dist of [2.6, 2.0, 1.4]) for (const da of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6, Math.PI]) {
      const x = state.x + Math.sin(ang0 + da) * dist, z = state.z + Math.cos(ang0 + da) * dist;
      if (free(x, z)) { swordAt.x = x; swordAt.z = z; break search; }
    }
    swordVel.set(swordAt.x - swordFrom.x, 0, swordAt.z - swordFrom.z);
    smearOk = false;
    sound('aparou', 1.3);
  }
  function pickSword() {
    if (!swordDown) return;
    dropProp(false);
    swordDown = false; swordFly = 0;
    swordHome.parent.add(sword); sword.position.copy(swordHome.pos); sword.rotation.copy(swordHome.rot);
    smearOk = false;
    sound('defendeu', 1.1);
    for (let k = 0; k < 8; k++) emit({ x: state.x, y: 1.2, z: state.z, vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random(), vz: (Math.random() - 0.5) * 2, max: 0.4, size: 0.16, r: 1, gr: 0.9, b: 0.7, glyph: GL.star, grav: 0.6 });
  }
  function swordUpdate(dt) {
    combat.unarmed = MAOS && (swordDown || !!held);
    slashA.weapon = !combat.unarmed ? null : held === 'escada' ? 'escada' : held ? null : 'fist'; // ripa: golpes de bastão (os da espada)
    if (!swordDown) return;
    if (swordFly > 0) {
      swordFly = Math.max(0, swordFly - dt);
      const k = 1 - swordFly / 0.55;
      sword.position.set(swordFrom.x + swordVel.x * k, swordFrom.y + (swordAt.y - swordFrom.y) * k + 2.2 * k * (1 - k) * 2, swordFrom.z + swordVel.z * k);
      sword.rotation.set(k * 9, 0.3, k * 5);
      if (swordFly === 0) { sword.position.copy(swordAt); sword.rotation.set(Math.PI / 2, Math.random() * 6, 0); sound('escudo', 0.7); }
    } else if (Math.random() < dt * 3) {
      // brilho no chão: estrelinhas para achar a espada
      emit({ x: swordAt.x + (Math.random() - 0.5) * 0.8, y: 0.15, z: swordAt.z + (Math.random() - 0.5) * 0.8, vx: 0, vy: 0.6, vz: 0, max: 0.5, size: 0.17, r: 1, gr: 0.88, b: 0.6, glyph: GL.star, grav: 0 });
    }
  }
  // barril na cabeça do guarda (fica cego uns segundos)
  function barrelOnHead(p, e) {
    p.gone = true; if (p.mesh) p.mesh.visible = false;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.36, 0.86, 10), barrelM);
    e.rig.head.add(m);
    m.position.set(0, -0.12, 0);
    headBarrels.push({ e, m, p });
    combat.blind(e.i, 4.2);
    sound('escudo', 1.1);
  }
  function headBarrelUpdate() {
    for (let i = headBarrels.length - 1; i >= 0; i--) {
      const hb = headBarrels[i];
      if (hb.e.alive && hb.e.blindT > 0) continue;
      hb.m.getWorldPosition(propAt);
      if (hb.m.parent) hb.m.parent.remove(hb.m);
      for (let k = 0; k < 12; k++) emit({ x: propAt.x, y: propAt.y, z: propAt.z, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 3, max: 0.7, size: 0.2, r: 0.6, gr: 0.45, b: 0.3, glyph: k & 1 ? GL.dash : GL.bar, grav: 1 });
      sound('escudo', 0.9);
      headBarrels.splice(i, 1);
    }
  }
  if (MAOS) combat.onDisarm = (dx, dz) => dropSword(dx, dz); // sem ?maos o guarda da chave luta como os outros
  combat.onPropHit = (kind) => { if (kind === 'ripa' && ++ripaHits >= 3) dropProp(true); };
  // ripa da cerca: perto da cerca, sem espada e sem objeto
  const FTH0 = 0.26;
  const nearFence = () => {
    const t = (state.x + 2.8) * Math.sin(FTH0) + (state.z + 3.8) * Math.cos(FTH0), sAl = (state.x + 2.8) * Math.cos(FTH0) - (state.z + 3.8) * Math.sin(FTH0);
    return Math.abs(t - 12.1) < 1.45 && sAl > -9 && sAl < 13 && !(sAl > 0.6 && sAl < 5.4);
  };
  // o que a ação faz agora (v16), na ordem: espada, barril na cabeça, escada, ripa, largar
  function handsContext() {
    if (!MAOS || mountState || trav.state !== 'ground' || hero.position.y > 0.5) return null;
    if (swordDown && swordFly === 0 && Math.hypot(state.x - swordAt.x, state.z - swordAt.z) < 1.2) return 'espada';
    if (!swordDown && !held) return null; // com espada na mão, os objetos não entram (a espada é a arma)
    for (const p of pickups) {
      if (p.gone || Math.hypot(state.x - p.x, state.z - p.z) > 1.3) continue;
      if (p.kind === 'barril' && !held && combat.nearest(state.x, state.z, 2.4)) return 'barril';
      if (p.kind === 'escada' && !held) return 'escada';
    }
    if (!held && nearFence()) return 'ripa';
    if (held) return 'largar';
    return null;
  }
  function handsAct(ctx) {
    if (ctx === 'espada') { pickSword(); return; }
    if (ctx === 'barril') {
      const p = pickups.find((q) => !q.gone && q.kind === 'barril' && Math.hypot(state.x - q.x, state.z - q.z) <= 1.3);
      const e = combat.nearest(state.x, state.z, 2.4);
      if (p && e) barrelOnHead(p, e);
      return;
    }
    if (ctx === 'escada') {
      const p = pickups.find((q) => !q.gone && q.kind === 'escada' && Math.hypot(state.x - q.x, state.z - q.z) <= 1.3);
      if (p) { p.gone = true; if (p.mesh) p.mesh.visible = false; holdProp('escada'); }
      return;
    }
    if (ctx === 'ripa') { holdProp('ripa'); for (let k = 0; k < 5; k++) emit({ x: state.x, y: 0.8, z: state.z, vx: (Math.random() - 0.5) * 2, vy: 1, vz: (Math.random() - 0.5) * 2, max: 0.4, size: 0.16, r: 0.7, gr: 0.6, b: 0.75, glyph: GL.slash, grav: 1 }); return; }
    if (ctx === 'largar') dropProp(false);
  }
  // assobio: o cavalo vem até o herói (andando como se fosse montado, com um "joystick" apontando para ele)
  let horseCall = false, actEdge = false, airTop = 0;
  // v15: pulo da cerca a cavalo (a galope, de frente para a cerca): 0,7 s de arco, sem os círculos da cerca
  const FTH = 0.26, FX0 = -2.8, FZ0 = -3.8, FNX = Math.sin(FTH), FNZ = Math.cos(FTH);
  const fenceT = (x, z) => (x - FX0) * FNX + (z - FZ0) * FNZ; // distância da fachada do casarão (cerca em 12,1)
  const hop = { t: -1, dur: 0.7, h: 0.95, circles: null };
  const hopGround = () => (hop.t >= 0 ? hop.h * 4 * (hop.t / hop.dur) * (1 - hop.t / hop.dur) : 0);
  const callInput = { mx: 0, my: 0, run: false };
  let ropeState = null, ropeVy = 0, ropeLastY = 0;
  if (PHASE) {
    phase = createPhase1(THREE, {
      scene, mat, C, createRig, createLocomotion, combat, horse, rope, envLayer: LAYER_ENV, occLayer: LAYER_OCC, emit, GL, world,
      heroPos: () => hero.position,
      riding: () => mountState === 'ride',
      holding: () => input.actHeld,
      actPressed: () => actEdge,
      kegAt(x, z) { for (const k of kegs.list) if (k.state !== 'foi' && Math.hypot(k.x - x, k.z - z) < 0.5) return k; return null; },
      ignite(x, y, z) { fire.igniteAt(x, y, z, 0.9, 1.5); },
      fireNear(x, z, r) { for (const c of fire.hazards) if (Math.hypot(c[0] - x, c[1] - z) < r + c[2]) return true; return false; },
      sound,
      pickups,
      swordDown: () => swordDown,
      swordAt: () => swordAt,
      parries: () => fightStats.parried,
      shake: (k) => { if (k >= state.shake) { state.shake = k; state.pushX = 0; state.pushZ = 0; } },
      respawn(x, y, z, face) {
        mountState = null; mountT = 0; horseCall = false;
        pickSword(); dropProp(false); // v16: volta com a espada na mão
        for (const p of pickups) { p.gone = false; if (p.mesh) { p.mesh.visible = true; if (p.home) { p.x = p.home.x; p.z = p.home.z; p.mesh.position.copy(p.home.pos); p.mesh.rotation.copy(p.home.rot); } } }
        if (rope.active) rope.reset();
        trav.setPos(x, y, z);
        hero.position.copy(trav.pos);
        loco.setFace(face); loco.setVel(0, 0);
        state.x = hero.position.x; state.z = hero.position.z; state.face = face;
        camTarget.set(state.x, camTarget.y, state.z);
        state.camY = trav.pos.y;
        fire.reset();
      },
    });
  }

  function updateParts(dt) {
    for (let i = 0; i < MAXP; i++) {
      const p = parts[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 9 * dt * p.grav;
        p.vx *= 1 - 2.2 * dt; p.vz *= 1 - 2.2 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.3; }
      }
      const t = Math.max(p.life / p.max, 0);
      pPos[i * 3] = p.x; pPos[i * 3 + 1] = p.life > 0 ? p.y : -50; pPos[i * 3 + 2] = p.z;
      pCol[i * 3] = p.r * t; pCol[i * 3 + 1] = p.gr * t; pCol[i * 3 + 2] = p.b * t;
      pSize[i] = p.size * (0.6 + 0.4 * t);
      pGlyph[i] = p.glyph;
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.aCol.needsUpdate = true;
    pGeo.attributes.aSize.needsUpdate = true;
    pGeo.attributes.aGlyph.needsUpdate = true;
  }

  // ---------- camera ----------
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const camDir = new V3(1, 1.05, 1).normalize();
  const camTarget = new V3();
  let viewW = 1, viewH = 1;
  const state = {
    zoom: 0.85, zoomGoal: 0.85, intro: 0,
    x: START.x, z: START.z, face: world.spawn ? world.spawn.face : 0.75, speed: 0,
    shake: 0, pushX: 0, pushZ: 0, hitStop: 0, slow: 0, camY: 0,
    flash: 0, flashPos: new V3(),
  };

  function resize(w, h) {
    viewW = w; viewH = h;
  }

  const _sv = new V3(), _sr = new V3(), _su = new V3();
  const snapMode = opt.snap === undefined ? 'px' : opt.snap;
  // zona morta (metros, direita/cima da tela): a câmera fica parada enquanto ele anda no meio
  const deadzone = opt.deadzone === undefined ? [1.0, 1.2] : opt.deadzone;
  function applyCamera() {
    const aspect = viewW / viewH;
    let base = aspect < 1 ? 10.5 : 8.5; // altura visivel em metros no zoom 1
    // v14: celular deitado (tela baixa): câmera mais perto, para herói e guardas não virarem chuvisco
    if (opt.legible !== false && aspect >= 1 && viewH < 620) base = Math.max(6.2, Math.min(8.5, 6.2 + (viewH - 412) * (2.3 / 208)));
    let hgt = base / state.zoom;
    if (aspect < 1) hgt = Math.max(hgt, (5.8 / state.zoom) / aspect);
    const wid = hgt * aspect;
    cam.left = -wid / 2; cam.right = wid / 2; cam.top = hgt / 2; cam.bottom = -hgt / 2;
    cam.updateProjectionMatrix();
    const sx = state.pushX * state.shake, sz = state.pushZ * state.shake;
    // no close a câmera desce um pouco (chapéu vira elipse achatada, como no vídeo)
    const close = Math.min(1, Math.max(0, (state.zoom - 1.3) / 1.7));
    camDir.set(1, 1.05 - 0.33 * close, 1).normalize();
    cam.position.copy(camTarget).addScaledVector(camDir, 40);
    cam.position.x += sx; cam.position.z += sz;
    cam.lookAt(camTarget.x + sx, camTarget.y, camTarget.z + sz);
    pMat.uniforms.uPx.value = (viewH * (opt.pixelRatio || 1)) / hgt;
    // v14: letra do herói (0,095 m) com pelo menos ~7 px CSS; os outros personagens crescem na mesma proporção
    G.uCellK.value = opt.legible === false ? 1 : Math.min(1.6, Math.max(1, 8 / (C * (viewH / hgt))));
    G.uViewDir.value.copy(camDir);
    if (opt.legible === false) G.uRimL.value.set(0, 0, 0);
    state.worldPerPx = hgt / (viewH * (opt.pixelRatio || 1));
    if (snapMode) {
      // prende a câmera ao pixel: a origem do mundo cai num pixel inteiro da tela
      // (a rolagem continua suave, mas as letras não se redesenham borradas a cada quadro)
      cam.updateMatrixWorld();
      const wpp = state.worldPerPx;
      const u = snapMode === 'cell' ? Math.min(44, Math.max(5, 0.075 / wpp)) : 1;
      const W = viewW * (opt.pixelRatio || 1), H = viewH * (opt.pixelRatio || 1);
      _sv.set(0, 0, 0).project(cam);
      const ox = (_sv.x * 0.5 + 0.5) * W, oy = (_sv.y * 0.5 + 0.5) * H;
      const dx = ox - Math.round(ox / u) * u, dy = oy - Math.round(oy / u) * u;
      _sr.setFromMatrixColumn(cam.matrixWorld, 0); _su.setFromMatrixColumn(cam.matrixWorld, 1);
      cam.position.addScaledVector(_sr, dx * wpp).addScaledVector(_su, dy * wpp);
      cam.updateMatrixWorld();
    }
  }


  // ---------- entrada ----------
  // jump/dodge/parry/mount/attack: verdadeiros só no quadro do aperto (o update apaga no fim)
  // v13: kick (chute), act (botão de contexto: montar, corda, assobio) e actHeld (segurar: abrir a jaula)
  const input = { mx: 0, my: 0, run: false, jump: false, dodge: false, parry: false, parryHeld: false, mount: false, attack: false, kick: false, act: false, actHeld: false };

  function slash() { input.attack = true; }

  function easeOut(x) { x = Math.min(Math.max(x, 0), 1); return 1 - (1 - x) * (1 - x); }
  function easeInOut(x) { x = Math.min(Math.max(x, 0), 1); return x * x * (3 - 2 * x); }

  // ---------- estado do herói (v5) ----------
  // a travessia dá 'ground' | 'air' | 'hang' | 'climb'; o cavalo acrescenta 'mounting' | 'ride' | 'dismount'
  let mountState = null, mountT = 0;
  const mountFrom = new V3(), mountTo = new V3(), seatW = new V3(), hangRoot = new V3(), reinW = new V3();
  const moving = []; // obstáculos que andam (boneco, cavalo, guardas): reaproveitado todo quadro
  const dummyCircle = [DUMMY.x, DUMMY.z, 0.6];
  trav.extraCircles = moving;
  const horiz = { vx: 0, vz: 0, fx: 0, fz: 1 };
  const noInput = { mx: 0, my: 0, run: false };
  const travCtx = { state: 'ground', vy: 0, speed: 0, t: 0, landing: 0, climbK: 0, horseGait: 0, horsePhase: 0, horseBob: 0, ledgeY: undefined, ledgeZ: undefined, slashWeight: 0 };
  const heroInfo = { x: 0, z: 0, face: 0, state: 'ground', busy: false };
  const combatIn = { mx: 0, my: 0, attack: false, parry: false, parryHeld: false, dodge: false, kick: false };
  let heroState = 'ground';
  const MOUNT_T = 0.5;
  function canWhistle() {
    if (!phase || mountState || trav.state !== 'ground') return false;
    if (phase.stage !== 'fuga') return false;
    return Math.hypot(state.x - horse.root.position.x, state.z - horse.root.position.z) > 3.0;
  }
  function nearHorse() {
    // só do chão (do telhado ele sobe pulando na sela, não teleportado)
    if (trav.pos.y > 0.5) return false;
    const mp = horse.mountPoint();
    return Math.hypot(state.x - mp.x, state.z - mp.z) < 1.3 || Math.hypot(state.x - horse.root.position.x, state.z - horse.root.position.z) < 1.6;
  }

  // ---------- v7: clima (chuva, relâmpago, poças) ----------
  // luzes gerais do cenário: o relâmpago sobe a intensidade delas por um instante
  const skyLights = [];
  scene.traverse((o) => { if (o.isHemisphereLight || o.isDirectionalLight) skyLights.push({ l: o, base: o.intensity }); });
  const moonBase = G.uMoonCol.value.clone(), ambBase = G.uAmb.value.clone();
  // poças [x, z, meio eixo a, meio eixo b, giro]: praça, frente do boneco e rua das casas
  const PUDDLES = [
    [-1.3, 3.7, 1.5, 0.8, 0.3], [1.6, 1.0, 1.05, 0.62, -0.4], [-4.3, 2.2, 1.0, 0.6, 0.9],
    [-9.9, 8.6, 1.5, 0.75, 1.4], [-9.5, 1.2, 1.1, 0.65, 1.2], [-10.3, 14.6, 1.2, 0.65, 1.6],
  ];
  const weather = createWeather(THREE, {
    scene, envLayer: LAYER_ENV, G, pMat, GL, NL, screenRight, camDir,
    groundY: (x, z, maxY) => trav.groundY(x, z, maxY),
    puddles: opt.puddles === false ? [] : PUDDLES,
    rain: opt.rain, lightning: opt.lightning,
  });
  combat.wet = !!weather.enabled; // v11: chuva molha a pólvora (escopeta falha mais)
  let ringT = 0, lastFlash = 0;
  function puddleRing(x, z, power) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      emit({ x, y: 0.07, z, vx: Math.cos(a) * 1.5 * power, vy: 0, vz: Math.sin(a) * 1.5 * power, max: 0.55, size: 0.15, r: 0.5, gr: 0.6, b: 0.78, glyph: GL.dot, grav: 0 });
    }
  }

  // ---------- laco ----------
  const wind = new V3();
  let time = 0;
  const tipW = new V3(), lastTip = new V3();
  // v10: punho da lâmina (para o smear) e vetores de trabalho
  const hiltLocal = new V3(0, -0.15, 0), hiltW = new V3(), lastHilt = new V3(), smA = new V3(), smB = new V3(), smD = new V3();
  let smearOk = false;
  let started = false;

  function update(dtRaw) {
    if (!(dtRaw > 0)) return; // quadro sem tempo (o rAF pode repetir o horário)
    const dt = Math.min(dtRaw, 1 / 30);
    time += dt;
    G.uTime.value = time;

    // pausa curta no impacto (hit-stop): a animação quase congela
    // v15: a fase pode deixar o tempo lento para ensinar (primeiro "!", primeira aparada, primeiro escudo)
    const adt = (state.hitStop > 0 ? dt * 0.08 : dt) * (state.slow > 0 ? 0.3 : 1) * (phase ? phase.timeScale : 1);
    state.hitStop = Math.max(0, state.hitStop - dt);
    state.slow = Math.max(0, state.slow - dt);

    // golpe e locomoção
    slashA.update(adt);
    // lâmina acende no corte (só aparece com o bloom ligado)
    {
      const bg = rig.bladeMat.uniforms.uGlow;
      const goal = slashA.trail ? 1.5 : slashA.active ? 0.55 : 0.22;
      bg.value += (goal - bg.value) * (1 - Math.exp(-dt * 18));
    }
    // v13: fase sem controle (abertura, derrota, fim): ninguém aperta nada (na abertura, qualquer botão pula)
    if (phase && phase.stage === 'abertura' && (input.attack || input.jump || input.act || input.kick || input.dodge || input.parry)) phase.skip();
    if (phase && phase.lock) {
      input.mx = 0; input.my = 0; input.run = false;
      input.jump = input.dodge = input.parry = input.parryHeld = input.mount = input.attack = input.kick = input.act = input.actHeld = false;
    }
    // v13: botão de contexto (E): perto do cavalo monta/desce, na estaca corta a corda, na fuga assobia
    actEdge = !!input.act;
    if (input.act) {
      if (mountState === 'ride' || (!mountState && trav.state === 'ground' && nearHorse())) input.mount = true;
      else if (!mountState && trav.state === 'ground' && rope.near(hero.position.x, hero.position.y, hero.position.z) && !slashA.active) {
        rope.start(); ropeState = 'cut'; slashA.classic = true; slashA.trigger(); sound('corda', 1);
      } else if (handsContext()) {
        handsAct(handsContext());
      } else if (phase && phase.context === 'fogo') {
        // v15: o botão acende o feno (quem acende é a fase)
      } else if (canWhistle()) {
        horseCall = true;
        sound('assobio', 1);
        for (let k = 0; k < 6; k++) emit({ x: state.x, y: 1.75, z: state.z, vx: (Math.random() - 0.5) * 0.8, vy: 0.9 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.8, max: 0.6, size: 0.18, r: 0.9, gr: 0.9, b: 0.95, glyph: k & 1 ? GL.tilde : GL.tick, grav: -0.2 });
      }
    }
    const ts = trav.state;
    heroState = rope.active ? 'rope' : mountState || ts;

    // combate: só no chão; quem dispara golpe, defesa e esquiva do herói é o combate
    combatIn.mx = input.mx; combatIn.my = input.my; combatIn.attack = input.attack;
    combatIn.parry = input.parry; combatIn.parryHeld = input.parryHeld; combatIn.dodge = input.dodge; combatIn.kick = input.kick;
    // em cima de telhado conta como fora do plano da luta: guardas no chão não alcançam e ele não alcança os guardas
    const elevated = !mountState && trav.pos.y > 0.6;
    heroInfo.x = state.x; heroInfo.z = state.z; heroInfo.y = mountState ? 0 : trav.pos.y; heroInfo.face = state.face;
    heroInfo.state = elevated && heroState === 'ground' ? 'roof' : heroState; heroInfo.busy = !!(phase && phase.lock);
    swordUpdate(adt);
    combat.update(adt, combatIn, heroInfo);
    headBarrelUpdate();
    // golpe no ar/telhado também vale (só o combo clássico, com buffer: as variações com deslocamento são para o chão)
    slashA.classic = heroState === 'air' || heroState === 'rope' || (heroState === 'ground' && elevated);
    if (input.attack && slashA.classic) slashA.trigger();
    if (combat.heroFace !== null && heroState === 'ground') loco.setFace(combat.heroFace);

    // montar: perto do cavalo no chão, ou caindo em cima da sela (pulo do telhado)
    horse.saddle.getWorldPosition(seatW);
    if (!mountState && input.mount && ts === 'ground' && nearHorse()) {
      mountState = 'mounting'; mountT = 0; mountFrom.copy(trav.pos);
    } else if (!mountState && ts === 'air' && trav.vel.y < 0 &&
      Math.hypot(trav.pos.x - seatW.x, trav.pos.z - seatW.z) < 0.85 && Math.abs(trav.pos.y - seatW.y) < 0.55) {
      mountState = 'ride'; mountT = 0; horse.impulse(-0.7);
      state.shake = 0.06; state.pushX = 0; state.pushZ = 0;
    } else if (mountState === 'ride' && (input.mount || input.jump)) {
      mountState = 'dismount'; mountT = 0;
    }
    heroState = mountState || ts;

    // cavalo anda sempre (montado obedece ao joystick; solto fica parado respirando)
    horse.reinHands = mountState === 'ride' ? reinW : null;
    let hIn = mountState === 'ride' ? input : noInput, hRid = mountState === 'ride';
    if (horseCall && !mountState) {
      const dx = state.x - horse.root.position.x, dz = state.z - horse.root.position.z, d = Math.hypot(dx, dz);
      if (d < 1.9) horseCall = false;
      else {
        const k = Math.min(1, (d - 1.5) / 2.5);
        callInput.mx = ((dx * screenRight.x + dz * screenRight.z) / d) * k;
        callInput.my = ((dx * screenUp.x + dz * screenUp.z) / d) * k;
        callInput.run = d > 6;
        hIn = callInput; hRid = true;
      }
    } else if (mountState) horseCall = false;
    // v15: pulo da cerca
    if (hop.t < 0 && mountState === 'ride' && horse.speed > 4.2) {
      const hp = horse.root.position, fx = Math.sin(horse.face), fz = Math.cos(horse.face);
      // a colisão do cavalo (círculo da frente 0,85 m adiante, raio 0,42, contra o poste de raio 0,75) para o centro
      // ~2 m antes da linha da cerca: a sonda fica 2,2 m à frente para o pulo sair antes da batida
      const tf = fenceT(hp.x + fx * 2.2, hp.z + fz * 2.2), vn = (fx * FNX + fz * FNZ) * horse.speed;
      if (Math.abs(tf - 12.4) < 0.6 && Math.abs(vn) > 3.0) {
        hop.t = 0;
        hop.circles = world.circles.filter((c) => !(c[3] != null && c[3] <= 1.31 && Math.abs(fenceT(c[0], c[1]) - 12.4) < 0.3));
        sound('cavalo-pulo', 0.8);
      }
    }
    if (hop.t >= 0) { hop.t += adt; if (hop.t >= hop.dur) { hop.t = -1; sound('cavalo-pulo', 1.2); if (state.shake < 0.05) { state.shake = 0.05; state.pushX = 0; state.pushZ = 0; } } }
    horse.update(adt, hIn, { ridden: hRid, screenRight, screenUp, circles: hop.t >= 0 ? hop.circles : world.circles, bounds: world.bounds, groundY: hopGround });
    horse.saddle.getWorldPosition(seatW);

    if (mountState) {
      loco.update(adt, input, { screenRight, screenUp, lock: true });
      mountT += adt;
      if (mountState === 'mounting') {
        const k = easeInOut(mountT / MOUNT_T);
        hero.position.lerpVectors(mountFrom, seatW, k);
        hero.position.y += Math.sin(Math.PI * k) * 0.35;
        if (mountT >= MOUNT_T) { mountState = 'ride'; mountT = 0; horse.impulse(-0.4); }
      } else if (mountState === 'ride') {
        hero.position.copy(seatW);
      } else {
        // descer pelo lado esquerdo
        const mp = horse.mountPoint();
        mountTo.set(mp.x, trav.groundY(mp.x, mp.z, 0.6), mp.z);
        const k = easeInOut(mountT / MOUNT_T);
        hero.position.lerpVectors(seatW, mountTo, k);
        hero.position.y += Math.sin(Math.PI * k) * 0.25;
        if (mountT >= MOUNT_T) {
          mountState = null; mountT = 0;
          trav.setPos(mountTo.x, mountTo.y, mountTo.z);
          hero.position.copy(trav.pos);
        }
      }
      loco.setFace(horse.face);
      if (mountState) trav.pos.copy(hero.position).setY(0); // a travessia volta do lugar certo ao descer
    } else if (rope.active) {
      // v13: na corda: a corda manda no corpo (corta, sobe com o puxão, passa por cima da platibanda)
      loco.update(adt, noInput, { screenRight, screenUp, lock: true });
      const r = rope.update(adt);
      ropeVy = adt > 0 ? (r.y - ropeLastY) / adt : 0; ropeLastY = r.y;
      ropeState = r.phase;
      hero.position.set(r.x, r.y, r.z);
      loco.setFace(r.face);
      if (!rope.active) {
        ropeState = null;
        trav.setPos(r.x, r.y, r.z);
        hero.position.copy(trav.pos);
        loco.setVel(0, 0);
      }
    } else {
      const lock = ts === 'hang' || ts === 'climb';
      const v = loco.update(adt, input, { screenRight, screenUp, moveScale: slashA.moveScale, lunge: slashA.lunge, air: ts === 'air', lock });
      horiz.vx = v.vx + combat.heroMove.vx; horiz.vz = v.vz + combat.heroMove.vz;
      if (ts === 'air') {
        // no ar: mantém o impulso do pulo, mas o joystick dá o alvo do controle aéreo (a travessia limita a aceleração)
        const sx = screenRight.x * input.mx + screenUp.x * input.my, sz = screenRight.z * input.mx + screenUp.z * input.my;
        const m = Math.hypot(sx, sz);
        if (m > 0.15) {
          const sp = Math.max(Math.hypot(trav.vel.x, trav.vel.z), 3) * Math.min(1, m);
          horiz.vx = sx / m * sp; horiz.vz = sz / m * sp;
        } else { horiz.vx = trav.vel.x; horiz.vz = trav.vel.z; }
      }
      if (lock) {
        // pendurado: a locomoção está travada, então a intenção vem direto do joystick (subir/soltar)
        horiz.vx = (screenRight.x * input.mx + screenUp.x * input.my) * 2;
        horiz.vz = (screenRight.z * input.mx + screenUp.z * input.my) * 2;
      }
      horiz.fx = Math.sin(loco.face); horiz.fz = Math.cos(loco.face);
      // obstáculos que andam
      moving.length = 0;
      moving.push(dummyCircle);
      for (const c of horse.collisionCircles) moving.push(c);
      for (const c of combat.circles()) moving.push(c);
      trav.update(adt, input, horiz);
      if (ts === 'air' && trav.state === 'ground') loco.setVel(trav.vel.x, trav.vel.z);
      if (trav.face != null) loco.setFace(trav.face);
      if (trav.state === 'hang') hangRoot.copy(trav.pos);
      // subindo: o corpo fica no ponto do pendurado e a pose faz a subida; no fim pula para cima
      hero.position.copy(trav.state === 'climb' ? hangRoot : trav.pos);
      // v15: cair do alto em cima de um guarda derruba de vez. Conta a altura de onde ele saiu (o último apoio:
      // chão, alto da carroça, beirada), não o topo do pulo: pulo comum no chão não derruba ninguém
      if (ts === 'air' && trav.state === 'ground' && airTop - trav.pos.y > 1.0 && trav.pos.y < 0.5) {
        const e = combat.takedown(trav.pos.x, trav.pos.z, 1.5);
        if (e) {
          state.hitStop = Math.max(state.hitStop, 0.16); state.slow = Math.max(state.slow, 0.5);
          if (state.shake < 0.12) { state.shake = 0.12; state.pushX = 0; state.pushZ = 0; }
          for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; emit({ x: e.x, y: 0.1, z: e.z, vx: Math.cos(a) * 2.2, vy: 0.4, vz: Math.sin(a) * 2.2, max: 0.45, size: 0.16, r: 0.75, gr: 0.72, b: 0.66, glyph: GL.dot, grav: 0.5 }); }
        }
      }
      if (trav.state !== 'air') airTop = trav.pos.y; // airTop = altura do último apoio
    }
    heroState = rope.active ? 'rope' : mountState || trav.state;
    state.x = hero.position.x; state.z = hero.position.z;
    state.face = loco.face;
    hero.rotation.y = loco.face;
    blob.position.set(state.x, (mountState ? 0 : trav.groundY(state.x, state.z, hero.position.y + 0.05)) + 0.02, state.z);
    loco.pose(rig, adt);
    slashA.pose(rig, adt);
    // poses de travessia por cima
    // v13: na corda a pose usa as da travessia: cortando = chão, subindo = pendurado, passando = no ar
    travCtx.state = heroState === 'rope' ? (ropeState === 'rise' ? 'hang' : ropeState === 'over' ? 'air' : 'ground') : heroState;
    travCtx.vy = heroState === 'rope' ? ropeVy : trav.vel.y;
    travCtx.speed = mountState ? horse.speed : loco.speed;
    travCtx.t = mountState ? mountT : trav.t;
    travCtx.climbK = trav.state === 'climb' ? Math.min(1, trav.t / (trav.params.climbTime || 0.6)) : 0;
    travCtx.horseGait = horse.gait; travCtx.horsePhase = horse.phase; travCtx.horseBob = horse.bob;
    travCtx.slashWeight = slashA.weight || 0;
    if (heroState === 'rope' && ropeState === 'rise') {
      travCtx.ledgeY = rope.HAND; travCtx.ledgeZ = 0.36;
    } else if ((heroState === 'hang' || heroState === 'climb') && trav.ledge) {
      const L = trav.ledge;
      travCtx.ledgeY = L.y - hero.position.y;
      travCtx.ledgeZ = -((L.x - hero.position.x) * L.nx + (L.z - hero.position.z) * L.nz);
    } else { travCtx.ledgeY = undefined; travCtx.ledgeZ = undefined; }
    travPose.pose(rig, adt, travCtx);
    // v13: no parkour (corda, pendurado, subindo, telhados) a espada fica na bainha; golpe saca na hora
    {
      const park = heroState === 'rope' ? ropeState !== 'cut' : heroState === 'hang' || heroState === 'climb' ||
        (!mountState && hero.position.y > 1.2);
      setSheath(park && (!slashA.active || (heroState === 'rope' && ropeState !== 'cut')));
    }
    if (mountState === 'ride') rig.wristL.getWorldPosition(reinW);
    for (const e of extras) if (e && e.update) e.update(adt, input, { x: state.x, z: state.z, face: state.face, time });
    hero.updateMatrixWorld(true);

    // rastro: cópias da lâmina ao longo do arco, só na fase rápida do corte
    tipW.copy(tipLocal);
    sword.localToWorld(tipW);
    if (slashA.trail) {
      const steps = 6;
      for (let s = 0; s < steps; s++) {
        const f = s / steps;
        emit({
          x: lastTip.x + (tipW.x - lastTip.x) * f, y: lastTip.y + (tipW.y - lastTip.y) * f, z: lastTip.z + (tipW.z - lastTip.z) * f,
          vx: 0, vy: 0.1, vz: 0, max: 0.16, size: 0.28, r: 0.9, gr: 0.95, b: 1.0, glyph: s % 2 ? GL.tilde : GL.colon, grav: 0,
        });
      }
    }
    // v10: smear em letras: preenche a faixa que a lâmina varreu entre o quadro passado e este
    // (3 fileiras entre o punho e a ponta), com a letra na direção do arco na tela (/ - \ |)
    hiltW.copy(hiltLocal);
    sword.localToWorld(hiltW);
    if (slashA.trail && smearOk) {
      for (let r = 0; r < 3; r++) {
        const f = 0.4 + r * 0.22;
        smA.lerpVectors(lastHilt, lastTip, f); // onde estava
        smB.lerpVectors(hiltW, tipW, f); //       onde está
        smD.subVectors(smB, smA);
        const sx = smD.x * screenRight.x + smD.z * screenRight.z;
        const sy = smD.y * 0.69 + (smD.x * screenUp.x + smD.z * screenUp.z) * 0.72;
        const m2 = sx * sx + sy * sy;
        if (m2 < 0.0016 || m2 > 2.25) continue;
        let a = Math.atan2(sy, sx); if (a < 0) a += Math.PI;
        const g = a < 0.39 || a > 2.75 ? GL.dash : a < 1.18 ? GL.slash : a < 1.96 ? GL.bar : GL.back;
        for (let k = 0; k < 3; k++) {
          const q = (k + 0.5) / 3;
          emit({
            x: smA.x + smD.x * q, y: smA.y + smD.y * q, z: smA.z + smD.z * q,
            vx: 0, vy: 0, vz: 0, max: 0.05 + 0.02 * r, size: 0.2 + 0.03 * r, r: 0.62, gr: 0.68, b: 0.8, glyph: g, grav: 0,
          });
        }
      }
    }
    smearOk = true;
    lastHilt.copy(hiltW);
    lastTip.copy(tipW);

    // boneco balanca
    const k = 60, c = 5.5;
    dummyState.vx += (-k * dummyState.ax - c * dummyState.vx) * dt;
    dummyState.vz += (-k * dummyState.az - c * dummyState.vz) * dt;
    dummyState.ax += dummyState.vx * dt;
    dummyState.az += dummyState.vz * dt;
    dummy.position.set(DUMMY.x, 0, DUMMY.z);
    dummy.rotation.x = dummyState.ax;
    dummy.rotation.z = dummyState.az;
    dummyState.flash = Math.max(0, dummyState.flash - dt * 3);
    // v9: buracos do boneco fecham devagar; a cabeça volta letra por letra
    if (time - dummyState.lastHit > 2.5) cuts.heal(dummyMeshes, dt, 0.045);
    if (dummyState.headOff > 0 && time - dummyState.headOff > 4.0) {
      dummyState.headOff = -1;
      dummyHead.userData.holes.length = 0;
      cuts.restore(dummyState.cut, null);
      dummy.updateMatrixWorld(true);
      dummyHead.getWorldPosition(cutAt);
      for (let k = 0; k < 12; k++) {
        const a = Math.random() * Math.PI * 2;
        emit({ x: cutAt.x + Math.cos(a) * 0.35, y: cutAt.y + (Math.random() - 0.5) * 0.4, z: cutAt.z + Math.sin(a) * 0.35,
          vx: -Math.cos(a) * 0.6, vy: 0, vz: -Math.sin(a) * 0.6, max: 0.5, size: 0.2, r: 0.75, gr: 0.75, b: 0.72, glyph: GL.dot, grav: 0 });
      }
    }
    dummyMats.forEach((m) => m.uniforms.uEmi.value.set(WARM.r, WARM.g, WARM.b).multiplyScalar(dummyState.flash * 0.7));

    // capa: vento suave + rajadas
    const gust = 0.6 + Math.sin(time * 0.7) * 0.4 + Math.sin(time * 2.3) * 0.25;
    wind.set(-0.8 * gust, 0, -0.5 * gust);
    if (!opt.noCape) stepCape(dt, wind);

    // luzes
    for (let i = 0; i < NL; i++) {
      const L = lights[i];
      if (L) {
        // tremor de chama lento e pequeno (o rápido fazia as letras das janelas piscarem)
        const f = 1 + (Math.sin(time * 1.3 + L.seed) * 0.6 + Math.sin(time * 2.1 + L.seed * 3) * 0.4) * L.flick * 0.35;
        G.uL.value[i].set(L.pos.x, L.pos.y, L.pos.z, L.r);
        G.uLC.value[i].set(WARM.r, WARM.g, WARM.b).multiplyScalar(L.k * f);
        L.pl.intensity = L.base * f;
      }
    }
    // v12: as duas luzes do fogo (slots antes da faísca)
    for (let i = 0; i < 2; i++) {
      const FL = fire.lights[i], j = NL - 3 + i, on = FL.k > 0.01;
      G.uL.value[j].set(FL.x, on ? FL.y : -100, FL.z, FL.r);
      G.uLC.value[j].set(FIRE_COL.r, FIRE_COL.g, FIRE_COL.b).multiplyScalar(on ? FL.k * 0.9 : 0);
      fireLights[i].position.set(FL.x, FL.y, FL.z);
      fireLights[i].distance = FL.r * 1.4;
      fireLights[i].intensity = on ? FL.k * 6.5 : 0;
    }
    state.flash = Math.max(0, state.flash - dt * 5);
    const BL = blast.light;
    if (BL.k > 0.01 && BL.k >= state.flash) {
      // v11: a explosão usa o slot da faísca (luz branca amarelada, raio maior)
      G.uL.value[NL - 1].set(BL.x, BL.y, BL.z, BL.r);
      G.uLC.value[NL - 1].set(BLAST_COL.r, BLAST_COL.g, BLAST_COL.b).multiplyScalar(BL.k * 2.2);
      flashLight.position.set(BL.x, BL.y, BL.z);
      flashLight.color.copy(BLAST_COL);
      flashLight.distance = BL.r * 1.3;
      flashLight.intensity = BL.k * 30;
    } else {
      G.uL.value[NL - 1].set(state.flashPos.x, state.flashPos.y, state.flashPos.z, 5.5);
      G.uLC.value[NL - 1].set(WARM.r, WARM.g, WARM.b).multiplyScalar(state.flash * 1.6);
      flashLight.position.copy(state.flashPos);
      flashLight.color.copy(SPARK_COL);
      flashLight.distance = 6;
      flashLight.intensity = state.flash * 14;
    }

    updateParts(dt);
    cuts.update(adt);
    debris.update(adt);
    blast.update(dt, adt);
    kegs.update(dt);
    fire.update(dt);
    frameInfo.blast = blast.frame;
    if (phase) { phase.update(dt); frameInfo.fade = phase.fade; }
    // v15: sons contínuos (o main lê frameInfo.loops)
    frameInfo.loops.rain = weather.enabled ? 1 : 0;
    frameInfo.loops.fire = fire.enabled ? Math.min(1, fire.burning / 5) : 0;
    frameInfo.loops.gallop = horse.speed > 1.2 ? horse.speed * 0.32 : 0;

    // camera segue o heroi, com abertura inicial (perto -> longe)
    if (started) state.intro = Math.min(1, state.intro + dt / 3.2);
    const ie = easeInOut(state.intro);
    const introZoom = 3.4 + (1 - 3.4) * ie;
    // montado, a câmera abre um pouco com a andadura
    const zg = state.zoomGoal * (mountState === 'ride' ? 1 - 0.2 * Math.min(1, horse.gait / 3) : 1);
    state.zoom += ((state.intro < 1 ? introZoom * zg : zg) - state.zoom) * Math.min(1, dt * (state.intro < 1 ? 30 : 5));
    const closeK = Math.min(1, Math.max(0, (state.zoom - 1.3) / 1.4));
    // altura da câmera acompanha o telhado (no ar segura, para o arco do pulo não balançar)
    let supY = state.camY;
    if (mountState) supY = 0.3;
    else if (trav.state === 'ground') supY = trav.pos.y;
    else if ((trav.state === 'hang' || trav.state === 'climb') && trav.ledge) supY = trav.ledge.y - 1.2;
    state.camY += (supY - state.camY) * Math.min(1, dt * 3);
    const ty = 0.9 + 0.25 * closeK + state.camY;
    const lead = 1.4 * ie * (1 - closeK);
    if (deadzone && state.intro >= 1) {
      // zona morta: a câmera só anda quando o herói sai de um retângulo central
      // a galope a câmera olha à frente do cavalo (senão ele sai do quadro)
      const hl = mountState === 'ride' ? 0.3 : 0;
      const gx = state.x + screenUp.x * lead + horse.vx * hl - camTarget.x, gz = state.z + screenUp.z * lead + horse.vz * hl - camTarget.z;
      const cr = gx * screenRight.x + gz * screenRight.z, cu = gx * screenUp.x + gz * screenUp.z;
      const zk = 0.85 / Math.max(0.85, state.zoom); // no close a zona encolhe junto com a vista
      const zr = deadzone[0] * zk, zu = deadzone[1] * zk;
      const er = Math.sign(cr) * Math.max(0, Math.abs(cr) - zr), eu = Math.sign(cu) * Math.max(0, Math.abs(cu) - zu);
      // fora da zona a câmera acompanha firme (sem atraso que deixe o herói sair da tela)
      const k = Math.min(1, dt * 12);
      camTarget.x += (screenRight.x * er + screenUp.x * eu) * k;
      camTarget.z += (screenRight.z * er + screenUp.z * eu) * k;
    } else {
      camTarget.x += (state.x + screenUp.x * lead - camTarget.x) * Math.min(1, dt * 4);
      camTarget.z += (state.z + screenUp.z * lead - camTarget.z) * Math.min(1, dt * 4);
    }
    camTarget.y = ty;
    // v13: abertura da fase: a câmera vem da jaula até o herói
    if (phase && phase.cam) {
      camTarget.set(phase.cam.x, phase.cam.y + 0.9, phase.cam.z);
      state.zoom = phase.cam.zoom;
    }
    // clima: chuva em volta da câmera, relâmpago, reflexo do herói nas poças
    weather.update(dt, camTarget, { x: state.x, y: mountState ? 9 : hero.position.y, z: state.z });
    {
      const f = weather.flash;
      if (f > 0.55 && lastFlash < 0.3) sound('trovao', 0.6 + f * 0.4); // v15: relâmpago traz trovão
      lastFlash = f;
      for (const s of skyLights) s.l.intensity = s.base * (0.85 + 1.3 * f);
      G.uMoonCol.value.copy(moonBase).multiplyScalar(0.9 + 1.4 * f);
      G.uAmb.value.copy(ambBase).multiplyScalar(0.9 + 1.0 * f);
      frameInfo.flash = f;
    }
    // anel de pontos quando ele (ou o cavalo) pisa numa poça
    ringT -= dt;
    if (ringT <= 0) {
      const onFoot = !mountState && trav.state === 'ground' && hero.position.y < 0.1 && loco.speed > 0.4;
      const onHorse = mountState === 'ride' && horse.speed > 0.6;
      const rx = onHorse ? horse.root.position.x : state.x, rz = onHorse ? horse.root.position.z : state.z;
      if ((onFoot || onHorse) && weather.puddleAt(rx, rz)) {
        const sp = onHorse ? horse.speed : loco.speed;
        puddleRing(rx, rz, 0.8 + Math.min(1, sp / 6) * 0.6);
        ringT = Math.max(0.16, 0.42 - sp * 0.035);
      }
    }
    state.shake *= Math.exp(-dt * 14);
    applyJitter(dt);
    applyCamera();
    G.uHero.value.set(state.x, 0, state.z);
    // bordas de entrada valem um quadro só
    input.jump = false; input.dodge = false; input.parry = false; input.mount = false; input.attack = false; input.kick = false; input.act = false;
    G.uFocus.value.set(camTarget.x, 0, camTarget.z);
    const fz = Math.max(state.zoom, 0.6);
    G.uFade.value.set(13 / Math.sqrt(fz) + 2, 24 / Math.sqrt(fz) + 3);
  }

  function sparkBurst(at, n, power) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (1.5 + Math.random() * 3.5) * power;
      emit({
        x: at.x, y: at.y, z: at.z,
        vx: Math.cos(a) * s, vy: 1.5 + Math.random() * 3 * power, vz: Math.sin(a) * s,
        max: 0.35 + Math.random() * 0.5, size: 0.16 + Math.random() * 0.16,
        r: 1.0, gr: 0.5 + Math.random() * 0.15, b: 0.12,
        glyph: [GL.star, GL.plus, GL.tick, GL.dot][(Math.random() * 4) | 0],
      });
    }
  }

  const cutAt = new V3();
  const DUMMY_COL = new THREE.Color(0.78, 0.74, 0.66);
  function checkHit(combo) {
    const dx = DUMMY.x - state.x, dz = DUMMY.z - state.z;
    const d = Math.hypot(dx, dz);
    const fx = Math.sin(state.face), fz = Math.cos(state.face);
    const dot = (dx * fx + dz * fz) / Math.max(d, 1e-4);
    const strong = combo === 2;
    if (d < 2.3 && dot > 0.3) {
      const hit = new V3(DUMMY.x - dx / d * 0.25, 1.2, DUMMY.z - dz / d * 0.25);
      // v9: o corte tira um pedaço do boneco onde a lâmina passou (alto, no meio, ou de baixo para cima)
      if (opt.cuts !== false) {
        const hy = combo === 0 ? 1.42 : combo === 1 ? 1.06 : 1.26;
        const side = combo === 1 ? -0.12 : 0.1;
        cutAt.set(DUMMY.x - dx / d * 0.26 + (dz / d) * side, hy, DUMMY.z - dz / d * 0.26 - (dx / d) * side);
        dummy.updateMatrixWorld(true);
        cuts.wound(dummyMeshes, cutAt, strong ? 0.17 : 0.115);
        cuts.chip(cutAt.x, cutAt.y, cutAt.z, strong ? 24 : 14, dx / d, dz / d, strong ? 1.35 : 1.0, DUMMY_COL, 0.16);
        if (strong && dummyHead.visible) {
          // golpe final: a cabeça do boneco voa, quica e rola (volta depois)
          cuts.sever(dummyHead, { x: (dx / d) * 2.0 + (dz / d) * 0.6, y: 3.6, z: (dz / d) * 2.0 - (dx / d) * 0.6 }, 9, dummyState.cut);
          cuts.chip(DUMMY.x, 1.62, DUMMY.z, 10, dx / d, dz / d, 0.8, DUMMY_COL, 0.19);
          dummyState.headOff = time;
        }
        dummyState.lastHit = time;
      }
      sparkBurst(hit, strong ? 40 : 24, strong ? 1.4 : 1.05);
      state.flash = strong ? 1.3 : 1;
      state.flashPos.copy(hit);
      // empurrão único da câmera na direção do golpe
      state.shake = strong ? 0.14 : 0.08;
      state.pushX = fx; state.pushZ = fz;
      // v10: pausa por nível (1º, 2º, golpe final) e o boneco treme na direção do corte
      state.hitStop = combo === 2 ? 0.125 : combo === 1 ? 0.085 : 0.065;
      startJitter(dummy, dx / d, dz / d, state.hitStop);
      const push = strong ? 3.4 : 2.2;
      dummyState.vx += fz * push;
      dummyState.vz += -fx * push;
      dummyState.flash = 1;
      dummyState.hits++;
      if (opt.onHit) opt.onHit(dummyState.hits, strong);
    } else {
      tipW.copy(tipLocal);
      sword.localToWorld(tipW);
      if (tipW.y < 0.4) sparkBurst(tipW, 5, 0.5); // raspou no chão
      state.flash = Math.max(state.flash, 0.15);
      state.flashPos.copy(tipW);
    }
  }

  function restore(s) {
    if (!s) return;
    if (typeof s.x === 'number') state.x = s.x;
    if (typeof s.z === 'number') state.z = s.z;
    if (typeof s.face === 'number') { state.face = s.face; loco.setFace(s.face); }
    if (typeof s.zoomGoal === 'number') state.zoomGoal = s.zoomGoal;
    if (s.skipIntro) state.intro = 1;
  }

  function start() {
    loco.setFace(state.face);
    trav.setPos(state.x, null, state.z);
    hero.position.copy(trav.pos);
    blob.position.set(state.x, 0.02, state.z);
    hero.rotation.y = state.face;
    loco.pose(rig, 1 / 60);
    hero.updateMatrixWorld(true);
    camTarget.set(state.x, 1.55, state.z);
    state.camY = trav.pos.y;
    initCape();
    // assenta a capa
    for (let i = 0; i < 60; i++) stepCape(1 / 60, new V3());
    lastTip.copy(tipLocal);
    smearOk = false;
    started = true;
  }

  const frameInfo = {
    flash: 0,
    blast: null, // v11: clarão local da explosão para o pipeline
    fade: 0, //    v13: 0..1 letras sumindo (derrota na fase)
    loops: { rain: 0, fire: 0, gallop: 0 }, // v15: volume dos sons contínuos
    get dpr() { return opt.pixelRatio || 1; }, // v14: menor letra do cenário em px CSS
    get outlineK() { return G.uCellK.value; },
    get worldPerPx() { return state.worldPerPx || 0.02; },
    bg: { r: BG.r, g: BG.g, b: BG.b },
    bgLinear: { r: Math.pow(BG.r, 2.2), g: Math.pow(BG.g, 2.2), b: Math.pow(BG.b, 2.2) },
  };
  return {
    scene, camera: cam, state, input, resize, update, start, restore, slash,
    setHDR(on) { G.uHDR.value = on ? 1 : 0; },
    frameInfo() { return frameInfo; },
    atlas: atlasInfo,
    zoomBy(f) { state.zoomGoal = Math.min(2.6, Math.max(0.55, state.zoomGoal * f)); },
    snapshot() { return { x: state.x, z: state.z, face: state.face, zoomGoal: state.zoomGoal, skipIntro: true }; },
    get hits() { return dummyState.hits; },
    get heroState() { return heroState; },
    get canMount() { return !mountState && trav.state === 'ground' && nearHorse(); },
    // v13: o que o botão de contexto faz agora: 'montar' | 'descer' | 'corda' | 'soltar' | 'assobio' | null
    get context() {
      if (phase && phase.lock) return null;
      if (mountState === 'ride') return 'descer';
      if (mountState || rope.active) return null;
      if (trav.state === 'ground' && nearHorse()) return 'montar';
      if (trav.state === 'ground' && rope.near(hero.position.x, hero.position.y, hero.position.z)) return 'corda';
      { const hc = handsContext(); if (hc) return hc; }
      if (phase && phase.context === 'cage') return 'soltar';
      if (phase && phase.context === 'fogo') return 'fogo';
      if (canWhistle()) return 'assobio';
      return null;
    },
    phase, rope,
    kick() { input.kick = true; },
    get riding() { return mountState === 'ride'; },
    get fight() { return { ...fightStats, alive: combat.alive, engaged: combat.engaged, counterOpen: combat.counterOpen }; },
    // v8: postura da defesa (0..1), guarda quebrada e choque de espadas (apertar golpe rápido)
    get duel() { return { posture: combat.heroPosture == null ? 1 : combat.heroPosture, broken: !!combat.heroBroken, bind: !!combat.bindActive, engaged: !!combat.engaged }; },
    // v11: estragos e explosões (API em fx/blast.js)
    blast,
    resetDamage() { blast.reset(); kegs.reset(); fire.reset(); },
    kegs,
    fire, // v12: fogo que se espalha (API em fx/fire.js)
    _debug: { parts, cuts, hero, dummy, rig, loco, slash: slashA, trav, horse, combat, travPose, weather, blast, debris, world, kegs, fire, rope, phase, get sheathed() { return sheathed; }, get horseCall() { return horseCall; }, sword, pickups, swordAt, dropSword, get held() { return held; } },
  };
}
