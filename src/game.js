// O mascarado em ASCII: cena de teste.
// Tudo em codigo: geometria simples do three.js, e um shader que cola
// letras nas superficies (cada face e dividida em celulas, e cada celula
// recebe uma letra conforme a luz que bate nela).

import { createRig } from './rig.js';
import { createLocomotion } from './anim/locomotion.js';
import { createSlash } from './anim/slash.js';

// v2: uHDR liga o brilho (bloom) do pós-processamento. Com uHDR = 0 a
// imagem sai igual à v1. Com uHDR = 1, só o que tem uGlow passa de 1.0.

export function createGame(opt) {
  const THREE = opt.THREE;
  const V3 = THREE.Vector3;

  // ---------- atlas de letras ----------
  const RAMP = [' ', '.', '`', ':', '-', '~', '=', '+', '*', 'x', 'o', '#', '%', '@'];
  const EXTRA = ['*', '+', "'", '|'];
  const GLYPHS = RAMP.concat(EXTRA);
  const N = 18; // slots no atlas
  const SLOT = 64;
  const atlasCanvas = opt.makeCanvas(SLOT * N, SLOT);
  const ac = atlasCanvas.getContext('2d');
  ac.fillStyle = '#000';
  ac.fillRect(0, 0, SLOT * N, SLOT);
  ac.fillStyle = '#fff';
  ac.textAlign = 'center';
  ac.textBaseline = 'middle';
  ac.font = '700 50px ' + (opt.font || 'monospace');
  GLYPHS.forEach((g, i) => ac.fillText(g, i * SLOT + SLOT / 2, SLOT / 2 + 3));
  const img = ac.getImageData(0, 0, SLOT * N, SLOT);
  const data = new Uint8Array(SLOT * N * SLOT * 4);
  // DataTexture: linha 0 = base da textura; o canvas comeca no topo, entao invertemos
  for (let y = 0; y < SLOT; y++) {
    for (let x = 0; x < SLOT * N; x++) {
      const s = ((SLOT - 1 - y) * SLOT * N + x) * 4;
      const d = (y * SLOT * N + x) * 4;
      const v = img.data[s];
      data[d] = v; data[d + 1] = v; data[d + 2] = v; data[d + 3] = 255;
    }
  }
  const atlas = new THREE.DataTexture(data, SLOT * N, SLOT, THREE.RGBAFormat);
  atlas.minFilter = THREE.LinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = false;
  atlas.needsUpdate = true;

  // ---------- cores ----------
  // cor de fundo em valores de tela (o renderer sai em espaço linear, sem conversão)
  const BG = new THREE.Color().setRGB(6 / 255, 10 / 255, 19 / 255, THREE.LinearSRGBColorSpace);
  const WARM = new THREE.Color(1.0, 0.52, 0.16);
  const MOON = new THREE.Color(0.72, 0.8, 1.0);

  // ---------- uniforms globais ----------
  const NL = 10;
  const G = {
    uAtlas: { value: atlas },
    uN: { value: N },
    uRampN: { value: RAMP.length },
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
    uniform sampler2D uAtlas; uniform float uN; uniform float uRampN;
    uniform vec3 uMoonDir; uniform vec3 uMoonCol; uniform vec3 uAmb;
    uniform vec4 uL[${NL}]; uniform vec3 uLC[${NL}];
    uniform vec3 uHero; uniform vec3 uFocus; uniform vec2 uFade; uniform vec3 uBg; uniform float uTime;
    uniform float uHDR; uniform float uGlow;
    uniform float uCell; uniform float uMode; uniform vec2 uUVCells; uniform vec3 uBase; uniform vec3 uEmi;
    uniform float uNoise; uniform float uShadow; uniform float uFill;
    varying vec3 vLocal; varying vec3 vNL; varying vec3 vWorld; varying vec3 vNW; varying vec2 vUv;
    varying vec3 vMx; varying vec3 vMy; varying vec3 vMz;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
    void main(){
      vec3 nW = normalize(vNW);
      if(!gl_FrontFacing) nW = -nW;
      vec2 g; vec3 P = vWorld;
      if(uMode < 0.5){
        vec3 n = vNL; vec3 a = abs(n);
        vec3 c;
        vec3 ax; vec3 ay;
        vec2 p;
        if(a.x > a.y && a.x > a.z){ p = vec2(-vLocal.z * sign(n.x), vLocal.y); ax = vec3(0.0,0.0,-sign(n.x)); ay = vec3(0.0,1.0,0.0); }
        else if(a.y > a.z){ p = vec2(vLocal.x, -vLocal.z * sign(n.y)); ax = vec3(1.0,0.0,0.0); ay = vec3(0.0,0.0,-sign(n.y)); }
        else { p = vec2(vLocal.x * sign(n.z), vLocal.y); ax = vec3(sign(n.z),0.0,0.0); ay = vec3(0.0,1.0,0.0); }
        g = p / uCell;
        vec2 d = (floor(g) + 0.5 - g) * uCell;
        vec3 dl = ax * d.x + ay * d.y;
        P = vWorld + vMx * dl.x + vMy * dl.y + vMz * dl.z;
      } else {
        g = vUv * uUVCells;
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
      // sombra redonda do heroi no chao
      if(uShadow > 0.5){
        float hs = length(P.xz - uHero.xz);
        light *= mix(0.35, 1.0, smoothstep(0.25, 0.75, hs));
      }
      float nz = 1.0 + (hash(id + floor(vLocal.xz * 0.0)) - 0.5) * uNoise;
      vec3 col = light * uBase * nz + uEmi;
      float b = dot(col, vec3(0.3, 0.55, 0.15));
      float gi = clamp(floor(pow(b, 0.8) * uRampN * 1.15), 0.0, uRampN - 1.0);
      float m = texture2D(uAtlas, vec2((gi + cu.x) / uN, cu.y)).r;
      float mx = max(max(col.r, col.g), max(col.b, 0.0001));
      vec3 gc = (col / mx) * mix(0.3, 1.3, clamp(b, 0.0, 1.0));
      vec3 fill = uBg + col * uFill;
      vec3 outc = mix(fill, gc, m);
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
  const lights = []; // {pos, r, col, base, flick}
  function addLight(x, y, z, r, k, flick) {
    if (lights.length >= NL - 1) return null; // ultimo slot fica para a faisca
    const l = { pos: new V3(x, y, z), r, k, flick: flick || 0, seed: Math.random() * 10 };
    lights.push(l);
    return l;
  }

  // ---------- chao ----------
  const groundGeo = new THREE.PlaneGeometry(40, 40);
  const ground = mesh(groundGeo, mat({ cell: 0.24, base: 0.18, noise: 0.8, shadow: true, fill: 0.03 }));
  ground.rotation.x = -Math.PI / 2;

  // ---------- casas ----------
  const wallM = () => mat({ cell: 0.24, base: 0.42, noise: 0.22 });
  const roofM = mat({ cell: 0.24, base: 0.36, noise: 0.35 });
  const winM = mat({ cell: 0.22, base: 0.0, emi: [0.95, 0.5, 0.14], fill: 0.12, glow: 0.55 });
  const doorM = mat({ cell: 0.3, base: 0.05, fill: 0.02 });

  function archShape(w, h) {
    const s = new THREE.Shape();
    const r = w / 2;
    s.moveTo(-r, 0);
    s.lineTo(r, 0);
    s.lineTo(r, h - r);
    s.absarc(0, h - r, r, 0, Math.PI, false);
    s.lineTo(-r, 0);
    return new THREE.ShapeGeometry(s, 10);
  }

  const solids = []; // caixas para colisao {minx,maxx,minz,maxz}

  // casa: centro (x,z), largura w (ao longo da fachada), profundidade d, altura h; face: direcao da fachada (+z ou +x)
  function house(x, z, w, d, h, face, wins) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (face === 'x') g.rotation.y = Math.PI / 2; // fachada (+z local) olha para +x
    scene.add(g);
    mesh(new THREE.BoxGeometry(w, h, d), wallM(), 0, h / 2, 0, g);
    // telhado de quatro aguas
    const roof = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1);
    roof.rotateY(Math.PI / 4);
    roof.scale(w * 1.12, Math.min(w, d) * 0.45, d * 1.12);
    mesh(roof, roofM, 0, h + Math.min(w, d) * 0.225, 0, g);
    // janelas em arco e porta
    (wins || []).forEach((wi) => {
      const geo = wi.door ? archShape(1.1, 2.1) : archShape(0.8, 1.3);
      const me = mesh(geo, wi.door ? doorM : winM, wi.x, wi.y, d / 2 + 0.02, g);
      if (!wi.door && wi.light) addLight(x + (face === 'x' ? d / 2 + 0.9 : wi.x), wi.y + 0.6, z + (face === 'x' ? -wi.x : d / 2 + 0.9), 4.2, 0.55, 0.05);
      return me;
    });
    const hw = face === 'x' ? d / 2 : w / 2, hd = face === 'x' ? w / 2 : d / 2;
    solids.push({ minx: x - hw, maxx: x + hw, minz: z - hd, maxz: z + hd });
  }

  // fileira do fundo (norte, -z), fachadas para +z
  house(-5.6, -9.6, 4.6, 4, 5.2, 'z', [{ x: -1.1, y: 2.6, light: true }, { x: 1.1, y: 2.6 }, { x: 0, y: 0, door: true }]);
  house(-0.5, -10.1, 5.4, 5, 7, 'z', [{ x: -1.6, y: 4.2 }, { x: 0, y: 4.2, light: true }, { x: 1.6, y: 4.2 }, { x: -1.3, y: 0, door: true }, { x: 1.4, y: 1.0 }]);
  house(4.3, -9.4, 4.2, 3.6, 4.6, 'z', [{ x: 0.6, y: 2.2, light: true }, { x: -1.0, y: 0, door: true }]);
  house(8.8, -9.8, 4.8, 4.4, 6.2, 'z', [{ x: -1.2, y: 3.4 }, { x: 1.2, y: 3.4, light: true }, { x: 0, y: 0, door: true }]);
  // fileira da esquerda (oeste, -x), fachadas para +x
  house(-9.6, -4.6, 4.8, 4, 6, 'x', [{ x: 0.4, y: 3.4, light: true }, { x: -1.3, y: 0.0, door: true }]);
  house(-9.4, 0.6, 5.2, 3.6, 4.4, 'x', [{ x: -1.2, y: 2.2 }, { x: 1.2, y: 2.2, light: true }]);
  house(-9.8, 5.8, 4.8, 4.4, 5.6, 'x', [{ x: 0, y: 3.0 }, { x: 1.2, y: 0, door: true }]);
  // torre no canto
  {
    mesh(new THREE.BoxGeometry(3.4, 9.5, 3.4), wallM(), -9.8, 4.75, -9.8);
    const r = new THREE.ConeGeometry(2.6, 3.2, 4, 1);
    r.rotateY(Math.PI / 4);
    mesh(r, roofM, -9.8, 9.5 + 1.6, -9.8);
    mesh(archShape(0.8, 1.4), winM, -9.8, 7.2, -8.08);
    const w2 = mesh(archShape(0.8, 1.4), winM, -8.08, 7.2, -9.8);
    w2.rotation.y = Math.PI / 2;
    addLight(-7.6, 7.0, -7.6, 3.5, 0.4, 0.05);
  }

  // muro baixo nos lados de perto (nao tampa a camera)
  const lowM = mat({ cell: 0.24, base: 0.32, noise: 0.3 });
  mesh(new THREE.BoxGeometry(17, 0.6, 0.45), lowM, -0.5, 0.3, 7.7);
  mesh(new THREE.BoxGeometry(0.45, 0.6, 17), lowM, 7.7, 0.3, -0.5);

  // poco no meio da praca
  const WELL = { x: 2.4, z: -2.6, r: 1.25 };
  {
    mesh(new THREE.CylinderGeometry(1.05, 1.15, 0.75, 28, 1, true), mat({ cell: 0.26, base: 0.75, noise: 0.3, double: true }), WELL.x, 0.375, WELL.z);
    const top = mesh(new THREE.RingGeometry(0.8, 1.05, 28, 1), mat({ cell: 0.2, base: 0.85 }), WELL.x, 0.76, WELL.z);
    top.rotation.x = -Math.PI / 2;
    const water = mesh(new THREE.CircleGeometry(0.8, 28), mat({ cell: 0.22, baseCol: [0.25, 0.35, 0.6], fill: 0.05 }), WELL.x, 0.45, WELL.z);
    water.rotation.x = -Math.PI / 2;
    const post = mat({ cell: 0.14, base: 0.6 });
    mesh(new THREE.BoxGeometry(0.14, 2.0, 0.14), post, WELL.x - 1.0, 1.0, WELL.z);
    mesh(new THREE.BoxGeometry(0.14, 2.0, 0.14), post, WELL.x + 1.0, 1.0, WELL.z);
    const bar = mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 8), post, WELL.x, 1.9, WELL.z);
    bar.rotation.z = Math.PI / 2;
  }

  // lampioes
  const lanternM = mat({ cell: 0.12, base: 0.0, emi: [1.0, 0.55, 0.15], fill: 0.2, glow: 1.0 });
  const postM = mat({ cell: 0.12, base: 0.55 });
  const LAMPS = [[-6.2, 5.6], [5.8, -6.4], [-6.4, -6.4]];
  const lampLights = [];
  LAMPS.forEach(([x, z]) => {
    mesh(new THREE.CylinderGeometry(0.07, 0.1, 2.6, 8), postM, x, 1.3, z);
    mesh(new THREE.BoxGeometry(0.34, 0.42, 0.34), lanternM, x, 2.8, z);
    mesh(new THREE.ConeGeometry(0.3, 0.25, 4), postM, x, 3.15, z).rotation.y = Math.PI / 4;
    lampLights.push(addLight(x, 2.8, z, 7.5, 0.9, 0.12));
  });

  // caixotes e barril
  const crateM = mat({ cell: 0.2, base: 0.62, noise: 0.25 });
  [[6.6, -6.9, 0.9], [7.0, -5.9, 0.7], [6.7, -6.8, 0.6, 0.9]].forEach(([x, z, s, y]) => {
    mesh(new THREE.BoxGeometry(s, s, s), crateM, x, (y || 0) + s / 2, z).rotation.y = x;
  });
  mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.95, 16), crateM, -6.9, 0.475, 2.6);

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
  mesh(new THREE.SphereGeometry(0.2, 14, 10), dummyMats[1], 0, 1.78, 0, dummy);
  const dummyState = { ax: 0, az: 0, vx: 0, vz: 0, flash: 0, hits: 0 };

  // ---------- o mascarado (esqueleto + animação) ----------
  const C = 0.095; // tamanho da letra no personagem
  const rig = createRig(THREE, mat, C);
  const hero = rig.root;
  scene.add(hero);
  const sword = rig.sword;
  const tipLocal = rig.tipLocal;
  const capeM = mat({ uv: true, uvx: 6, uvy: 13, baseCol: [0.46, 0.48, 0.58], double: true, fill: 0.05 });
  const loco = createLocomotion(THREE, { walkSpeed: 1.8, runSpeed: 4.0 });
  // chapéu mais firme (na referência ele quase não balança)
  loco.params.hatW = 22;
  loco.params.hatZeta = 0.62;
  const slashA = createSlash(THREE, { onHit: (i) => checkHit(i) });

  // ---------- capa (pano simulado) ----------
  const CW = 9, CH = 12; // pontos
  const capeW = 0.56, capeL = 1.25;
  const capeGeo = new THREE.PlaneGeometry(capeW, capeL, CW - 1, CH - 1);
  const cP = [], cO = [];
  const anchorsLocal = [];
  for (let i = 0; i < CW; i++) {
    const t = i / (CW - 1) - 0.5;
    anchorsLocal.push(new V3(t * capeW * 1.05, 0.19, -0.14 - (0.25 - t * t) * 0.18));
  }
  const capeMesh = new THREE.Mesh(capeGeo, capeM);
  capeMesh.frustumCulled = false;
  scene.add(capeMesh);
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
    { y: 1.32, r: 0.27 },
    { y: 0.98, r: 0.22 },
    { y: 0.6, r: 0.19 },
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
  const MAXP = 160;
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
  const GL = { star: 14, plus: 15, tick: 16, bar: 17, tilde: 5, dot: 1, colon: 3 };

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
    zoom: 1, zoomGoal: 1, intro: 0,
    x: 1.6, z: 3.2, face: 0.75, speed: 0,
    shake: 0, pushX: 0, pushZ: 0, hitStop: 0,
    flash: 0, flashPos: new V3(),
  };

  function resize(w, h) {
    viewW = w; viewH = h;
  }

  function applyCamera() {
    const aspect = viewW / viewH;
    const base = aspect < 1 ? 10.5 : 8.5; // altura visivel em metros no zoom 1
    let hgt = base / state.zoom;
    if (aspect < 1) hgt = Math.max(hgt, (5.8 / state.zoom) / aspect);
    const wid = hgt * aspect;
    cam.left = -wid / 2; cam.right = wid / 2; cam.top = hgt / 2; cam.bottom = -hgt / 2;
    cam.updateProjectionMatrix();
    const sx = state.pushX * state.shake, sz = state.pushZ * state.shake;
    cam.position.copy(camTarget).addScaledVector(camDir, 40);
    cam.position.x += sx; cam.position.z += sz;
    cam.lookAt(camTarget.x + sx, camTarget.y, camTarget.z + sz);
    pMat.uniforms.uPx.value = (viewH * (opt.pixelRatio || 1)) / hgt;
  }

  // direcoes de tela para o mundo (camera olha de +x+z)
  const screenUp = new V3(-1, 0, -1).normalize();
  const screenRight = new V3(1, 0, -1).normalize();

  // ---------- entrada ----------
  const input = { mx: 0, my: 0, run: false, slashQueued: false };

  function slash() { slashA.trigger(); }

  function easeOut(x) { x = Math.min(Math.max(x, 0), 1); return 1 - (1 - x) * (1 - x); }
  function easeInOut(x) { x = Math.min(Math.max(x, 0), 1); return x * x * (3 - 2 * x); }

  // ---------- colisao ----------
  const LIMIT = 7.1;
  function collide() {
    state.x = Math.min(LIMIT, Math.max(-LIMIT, state.x));
    state.z = Math.min(LIMIT, Math.max(-LIMIT, state.z));
    const circles = [[WELL.x, WELL.z, WELL.r + 0.3], [DUMMY.x, DUMMY.z, 0.6]].concat(LAMPS.map(([x, z]) => [x, z, 0.4]));
    for (const [cx, cz, r] of circles) {
      const dx = state.x - cx, dz = state.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < r && d > 1e-4) { state.x = cx + dx / d * r; state.z = cz + dz / d * r; }
    }
  }

  // ---------- laco ----------
  const wind = new V3();
  let time = 0;
  const tipW = new V3(), lastTip = new V3();
  let started = false;

  function update(dtRaw) {
    if (!(dtRaw > 0)) return; // quadro sem tempo (o rAF pode repetir o horário)
    const dt = Math.min(dtRaw, 1 / 30);
    time += dt;
    G.uTime.value = time;

    // pausa curta no impacto (hit-stop): a animação quase congela
    const adt = state.hitStop > 0 ? dt * 0.08 : dt;
    state.hitStop = Math.max(0, state.hitStop - dt);

    // golpe e locomoção
    slashA.update(adt);
    // lâmina acende no corte (só aparece com o bloom ligado)
    {
      const bg = rig.bladeMat.uniforms.uGlow;
      const goal = slashA.trail ? 1.5 : slashA.active ? 0.55 : 0.22;
      bg.value += (goal - bg.value) * (1 - Math.exp(-dt * 18));
    }
    const v = loco.update(adt, input, { screenRight, screenUp, moveScale: slashA.moveScale, lunge: slashA.lunge });
    state.x += v.vx * adt;
    state.z += v.vz * adt;
    collide();
    state.face = loco.face;
    hero.position.set(state.x, 0, state.z);
    hero.rotation.y = loco.face;
    loco.pose(rig, adt);
    slashA.pose(rig, adt);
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
    lastTip.copy(tipW);

    // boneco balanca
    const k = 60, c = 5.5;
    dummyState.vx += (-k * dummyState.ax - c * dummyState.vx) * dt;
    dummyState.vz += (-k * dummyState.az - c * dummyState.vz) * dt;
    dummyState.ax += dummyState.vx * dt;
    dummyState.az += dummyState.vz * dt;
    dummy.rotation.x = dummyState.ax;
    dummy.rotation.z = dummyState.az;
    dummyState.flash = Math.max(0, dummyState.flash - dt * 3);
    dummyMats.forEach((m) => m.uniforms.uEmi.value.set(WARM.r, WARM.g, WARM.b).multiplyScalar(dummyState.flash * 0.7));

    // capa: vento suave + rajadas
    const gust = 0.6 + Math.sin(time * 0.7) * 0.4 + Math.sin(time * 2.3) * 0.25;
    wind.set(-0.8 * gust, 0, -0.5 * gust);
    stepCape(dt, wind);

    // luzes
    for (let i = 0; i < NL; i++) {
      const L = lights[i];
      if (L) {
        const f = 1 + (Math.sin(time * 9 + L.seed) * 0.5 + Math.sin(time * 23 + L.seed * 3) * 0.5) * L.flick;
        G.uL.value[i].set(L.pos.x, L.pos.y, L.pos.z, L.r);
        G.uLC.value[i].set(WARM.r, WARM.g, WARM.b).multiplyScalar(L.k * f);
      }
    }
    state.flash = Math.max(0, state.flash - dt * 5);
    G.uL.value[NL - 1].set(state.flashPos.x, state.flashPos.y, state.flashPos.z, 5.5);
    G.uLC.value[NL - 1].set(WARM.r, WARM.g, WARM.b).multiplyScalar(state.flash * 1.6);

    updateParts(dt);

    // camera segue o heroi, com abertura inicial (perto -> longe)
    if (started) state.intro = Math.min(1, state.intro + dt / 3.2);
    const ie = easeInOut(state.intro);
    const introZoom = 3.4 + (1 - 3.4) * ie;
    state.zoom += ((state.intro < 1 ? introZoom * state.zoomGoal : state.zoomGoal) - state.zoom) * Math.min(1, dt * (state.intro < 1 ? 30 : 5));
    const ty = 1.0 + (1.55 - 1.0) * (1 - ie);
    const lead = 1.6 * ie;
    camTarget.x += (state.x + screenUp.x * lead - camTarget.x) * Math.min(1, dt * 4);
    camTarget.z += (state.z + screenUp.z * lead - camTarget.z) * Math.min(1, dt * 4);
    camTarget.y = ty;
    state.shake *= Math.exp(-dt * 14);
    applyCamera();
    G.uHero.value.set(state.x, 0, state.z);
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

  function checkHit(combo) {
    const dx = DUMMY.x - state.x, dz = DUMMY.z - state.z;
    const d = Math.hypot(dx, dz);
    const fx = Math.sin(state.face), fz = Math.cos(state.face);
    const dot = (dx * fx + dz * fz) / Math.max(d, 1e-4);
    const strong = combo === 2;
    if (d < 2.3 && dot > 0.3) {
      const hit = new V3(DUMMY.x - dx / d * 0.25, 1.2, DUMMY.z - dz / d * 0.25);
      sparkBurst(hit, strong ? 40 : 24, strong ? 1.4 : 1.05);
      state.flash = strong ? 1.3 : 1;
      state.flashPos.copy(hit);
      // empurrão único da câmera na direção do golpe
      state.shake = strong ? 0.14 : 0.08;
      state.pushX = fx; state.pushZ = fz;
      state.hitStop = strong ? 0.08 : 0.05;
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
    hero.position.set(state.x, 0, state.z);
    hero.rotation.y = state.face;
    loco.pose(rig, 1 / 60);
    hero.updateMatrixWorld(true);
    camTarget.set(state.x, 1.55, state.z);
    initCape();
    // assenta a capa
    for (let i = 0; i < 60; i++) stepCape(1 / 60, new V3());
    lastTip.copy(tipLocal);
    started = true;
  }

  return {
    scene, camera: cam, state, input, resize, update, start, restore, slash,
    setHDR(on) { G.uHDR.value = on ? 1 : 0; },
    zoomBy(f) { state.zoomGoal = Math.min(2.6, Math.max(0.55, state.zoomGoal * f)); },
    snapshot() { return { x: state.x, z: state.z, face: state.face, zoomGoal: state.zoomGoal, skipIntro: true }; },
    get hits() { return dummyState.hits; },
    _debug: { hero, dummy, rig, loco, slash: slashA },
  };
}
