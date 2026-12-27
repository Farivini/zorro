// Cenário: casarão comprido numa vila à noite, inspirado no plano aberto do
// vídeo de referência. Fachada cinza-azulada com janelas em arco acesas
// (laranja, com caixilho em cruz lilás), telhado com beiral claro, caminho de
// pedra na frente, cerca roxa com postes de luz quente, árvore de copa teal e
// grama densa cobrindo o resto do chão.
//
// v5: à esquerda da praça entra uma rua com uma fileira de 5 casas baixas em
// estilo colonial, de TELHADO PLANO andável (terraço com platibanda baixa),
// beirais de 2,45 a 3,1 m e vãos de 1,6 a 3,2 m entre elas, para a travessia
// pelos telhados. Jeitos de subir: caixotes empilhados (casa 1), um muro baixo
// entre as casas 2 e 3, e uma escada com sacada (casa 5). As casas mais baixas
// dá para agarrar pulando do chão. A cerca ganhou um portão (vão de 4 m) para o
// cavalo sair para o campo.
//
// Tudo é geometria simples com MeshLambertMaterial (luz e cor normais) na
// layer do cenário; o pipeline de letras transforma isso em ASCII depois.
// Para o celular: poucos materiais (reaproveitados), cor por vértice para
// variar o tom, a grama é um único InstancedMesh, nenhuma sombra/textura.
// As casas novas reusam os materiais do casarão: no fim continua sendo uma
// malha por material (separada em oclusor/chão).
//
// ctx: { THREE, scene, layer, occLayer, addLight(x,y,z, raio, força, tremor, cor) }
// retorna:
//   circles: [[x, z, r, h]]  colisão no chão (como antes; h = altura do obstáculo,
//                            o game.js antigo ignora). Inclui também círculos que
//                            aproximam as caixas das casas novas (compatibilidade).
//   solidCircles: [[x, z, r, h]] só os obstáculos redondos de verdade (casarão
//                            girado, cerca, lampiões, troncos), SEM os das caixas:
//                            é o que a travessia usa junto com walls.
//   limit                    meia-largura do quadrado andável (game.js antigo)
//   bounds: { minx, maxx, minz, maxz }  área andável no chão (substitui limit)
//   platforms: [{ minx, maxx, minz, maxz, y }] topos andáveis (telhados, caixotes,
//                            muro, degraus, sacada), caixas alinhadas aos eixos
//   walls: [{ minx, maxx, minz, maxz, h }] volumes sólidos do chão até h
//   spawn, horseSpawn: { x, z, face }   enemySpawns: [{ x, z }]
//   houses: [{ minx, maxx, minz, maxz, h }] as casas da fileira (depuração)
//   v11: walls[i].kind ('adobe' | 'wood' | 'stone') para o tiro e a explosão;
//   breakables: { mesh, list, material } peças quebráveis (fx/blast.js); cada peça:
//            { id, type, mat, hp, hp0, rot, col, broken, parts: [{ role, geo }],
//              circles (refs em solidCircles), boxes ([{ wall, plat, circles }]), deps, support, i0, i1, obb }
//   shotBoxes: [{ x, y, z, hx, hy, hz, c, s, kind }] caixas giradas (casarão, torre) para o raio do tiro
//   kegSpots: [{ x, z, rot }]           v11: onde ficam os barris de pólvora

export function buildWorld(ctx) {
  const { THREE, scene, layer, addLight } = ctx;

  // aleatório com semente: o cenário sai sempre igual
  let seed = 1337;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // segundo gerador só para os elementos novos (v5): assim a sequência do
  // primeiro continua igual e a grama/arbustos antigos não mudam de lugar
  let seed2 = 4242;
  const rnd2 = () => {
    seed2 = (seed2 + 0x6d2b79f5) | 0;
    let t = Math.imul(seed2 ^ (seed2 >>> 15), 1 | seed2);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const cache = new Map();
  const M = (color, emissive, ei, extra) => {
    const key = color + '|' + (emissive || '') + '|' + (ei || 0) + '|' + (extra ? JSON.stringify(extra) : '');
    if (!cache.has(key)) {
      const m = new THREE.MeshLambertMaterial({ color, ...(extra || {}) });
      if (emissive) { m.emissive.set(emissive); m.emissiveIntensity = ei == null ? 1 : ei; }
      cache.set(key, m);
    }
    return cache.get(key);
  };
  const made = []; // tudo que é estático: no fim vira 1 malha por material
  function mesh(geo, m, x, y, z, parent) {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    me.layers.set(layer);
    (parent || scene).add(me);
    made.push(me);
    return me;
  }
  // junta as malhas estáticas por material (poucas chamadas de desenho no celular)
  function mergeStatic() {
    scene.updateMatrixWorld(true);
    // separa o que fica no chão (não precisa esconder o herói) do que tem altura:
    // só o que tem altura entra na passada de profundidade (ctx.occLayer)
    const byMat = new Map();
    for (const me of made) {
      const g = me.geometry.clone().applyMatrix4(me.matrixWorld);
      me.parent.remove(me);
      g.computeBoundingBox();
      const occ = g.boundingBox.max.y > 0.3;
      const key = me.material.uuid + (occ ? ':o' : ':g');
      if (!byMat.has(key)) byMat.set(key, { mat: me.material, occ, list: [] });
      byMat.get(key).list.push(g);
    }
    for (const { mat, occ, list } of byMat.values()) {
      const useCol = !!mat.vertexColors;
      let nv = 0, ni = 0;
      for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
      const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
      const col = useCol ? new Float32Array(nv * 3) : null;
      const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let vo = 0, io = 0;
      for (const g of list) {
        const n = g.attributes.position.count;
        pos.set(g.attributes.position.array.subarray(0, n * 3), vo * 3);
        if (g.attributes.normal) nor.set(g.attributes.normal.array.subarray(0, n * 3), vo * 3);
        if (useCol) {
          if (g.attributes.color) col.set(g.attributes.color.array.subarray(0, n * 3), vo * 3);
          else col.fill(1, vo * 3, (vo + n) * 3);
        }
        if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo; }
        else for (let i = 0; i < n; i++) idx[io++] = i + vo;
        vo += n;
        g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      if (useCol) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
      out.setIndex(new THREE.BufferAttribute(idx, 1));
      out.computeBoundingSphere();
      const me = new THREE.Mesh(out, mat);
      me.layers.set(layer);
      if (occ && ctx.occLayer != null) me.layers.enable(ctx.occLayer);
      me.matrixAutoUpdate = false;
      // v14: o chão marcado (transparente só para levar o alfa) vai antes de todo o resto transparente
      // (sombras redondas dos personagens, poças), senão a ordem por distância apagava as sombras
      if (mat.transparent && mat.blending === THREE.NoBlending) me.renderOrder = -10;
      scene.add(me);
    }
  }
  // pinta a geometria com uma cor por vértice (mais escuro embaixo, ruído leve)
  function tint(geo, base, opt = {}) {
    const R = opt.rand || rnd;
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const b = new THREE.Color(base);
    for (let i = 0; i < n; i++) {
      const y = geo.attributes.position.getY(i);
      let k = 1 + (R() - 0.5) * (opt.noise || 0);
      if (opt.dark) k *= 1 - opt.dark * Math.max(0, Math.min(1, 1 - (y - (opt.y0 || 0)) / (opt.h || 1)));
      c.copy(b).multiplyScalar(k);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  }

  // ---------- v11: peças quebráveis ----------
  // Cerca (por vão entre postes), caixotes e barril soltos, platibandas da frente
  // das casas baixas e o guarda-corpo da sacada saem da junção estática e vão
  // juntos numa malha só (1 desenho no cenário + 1 na profundidade). Cada vértice
  // guarda a cor do material já multiplicada e o brilho próprio (aEmi). Quebrar
  // uma peça só tira o trecho dela do índice (feito na hora da quebra, não por quadro).
  // Os caixotes da casa 1 (caminho para os telhados) continuam estáticos de propósito.
  const props = [];
  const propMade = [];
  // type: 'fence' | 'crate' | 'barrel' | 'parapet' | 'rail' | v12: 'hay' | 'awning' | 'shed'
  // mat: 'wood' | 'barrel' | 'adobe' | v12: 'hay' | 'thatch' (palha)
  function prop(type, mat, hp, rot, col) {
    const p = {
      id: props.length, type, mat, hp, hp0: hp, rot: rot || 0, col: col || [0.6, 0.55, 0.48],
      broken: false, parts: [], circles: [], boxes: [], deps: [], support: -1,
      i0: 0, i1: 0, obb: null, chunks: null,
    };
    props.push(p);
    return p;
  }
  // como mesh(), mas a malha vai para a peça (role: 'post', 'rail', 'bal', 'box', 'trim', 'cap', 'body', 'hoop')
  function pmesh(pr, role, geo, m, x, y, z, parent) {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(me);
    propMade.push({ me, pr, role });
    return me;
  }
  const propM = new THREE.MeshLambertMaterial({ vertexColors: true });
  // brilho por vértice (a cerca e as pinhas têm emissivo próprio)
  propM.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aEmi;\nvarying vec3 vEmi;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmi = aEmi;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEmi;')
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive + vEmi;');
  };
  propM.customProgramCacheKey = () => 'prop-emi-v11';
  // junta as peças: geometria no mundo, cor e brilho por vértice, trecho do índice de cada peça
  function buildProps() {
    scene.updateMatrixWorld(true);
    for (const { me, pr, role } of propMade) {
      const g = me.geometry.clone().applyMatrix4(me.matrixWorld);
      me.parent.remove(me);
      const n = g.attributes.position.count;
      const m = me.material, mc = m.color, e = m.emissive, ei = m.emissiveIntensity == null ? 1 : m.emissiveIntensity;
      const col = new Float32Array(n * 3), emi = new Float32Array(n * 3);
      const vc = m.vertexColors && g.attributes.color ? g.attributes.color.array : null;
      for (let i = 0; i < n; i++) {
        col[i * 3] = mc.r * (vc ? vc[i * 3] : 1); col[i * 3 + 1] = mc.g * (vc ? vc[i * 3 + 1] : 1); col[i * 3 + 2] = mc.b * (vc ? vc[i * 3 + 2] : 1);
        emi[i * 3] = e.r * ei; emi[i * 3 + 1] = e.g * ei; emi[i * 3 + 2] = e.b * ei;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('aEmi', new THREE.BufferAttribute(emi, 3));
      if (!g.index) {
        const ix = new Uint16Array(n);
        for (let i = 0; i < n; i++) ix[i] = i;
        g.setIndex(new THREE.BufferAttribute(ix, 1));
      }
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'aEmi') g.deleteAttribute(k);
      pr.parts.push({ role, geo: g });
    }
    let nv = 0, ni = 0;
    for (const p of props) for (const q of p.parts) { nv += q.geo.attributes.position.count; ni += q.geo.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), emi = new Float32Array(nv * 3);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let vo = 0, io = 0;
    for (const p of props) {
      p.i0 = io;
      p.v0 = vo; // v12: primeiro vértice da peça na malha (fire.js escurece a madeira queimando)
      // caixa orientada da peça (no giro dela): para tiro, raio da explosão e pedaços
      const c = Math.cos(p.rot), s = Math.sin(p.rot);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of p.parts) {
        const g = q.geo, n = g.attributes.position.count, a = g.attributes.position.array;
        pos.set(a, vo * 3);
        nor.set(g.attributes.normal.array, vo * 3);
        col.set(g.attributes.color.array, vo * 3);
        emi.set(g.attributes.aEmi.array, vo * 3);
        const ia = g.index.array;
        for (let i = 0; i < ia.length; i++) idx[io++] = ia[i] + vo;
        for (let i = 0; i < n; i++) {
          const wx = a[i * 3], wy = a[i * 3 + 1], wz = a[i * 3 + 2];
          const lx = c * wx - s * wz, lz = s * wx + c * wz; // mundo -> giro da peça
          if (lx < x0) x0 = lx; if (lx > x1) x1 = lx;
          if (wy < y0) y0 = wy; if (wy > y1) y1 = wy;
          if (lz < z0) z0 = lz; if (lz > z1) z1 = lz;
        }
        vo += n;
      }
      p.i1 = io;
      p.v1 = vo;
      const lcx = (x0 + x1) / 2, lcz = (z0 + z1) / 2;
      p.obb = { x: c * lcx + s * lcz, y: (y0 + y1) / 2, z: -s * lcx + c * lcz, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, hz: (z1 - z0) / 2, c, s };
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setAttribute('aEmi', new THREE.BufferAttribute(emi, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.userData.fullIndex = idx.slice(); // para restaurar
    out.computeBoundingSphere();
    const me = new THREE.Mesh(out, propM);
    me.layers.set(layer);
    if (ctx.occLayer != null) me.layers.enable(ctx.occLayer);
    me.matrixAutoUpdate = false;
    me.frustumCulled = false;
    scene.add(me);
    return me;
  }

  // ---------- luz geral (lua) ----------
  // unidades físicas: a hemisférica rende cor*intensidade/π
  const hemi = new THREE.HemisphereLight('#b3b8d0', '#525448', 6.8);
  hemi.layers.set(layer);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight('#d2d6ea', 2.5);
  moon.position.set(5, 13, 10); // vem da frente: ilumina fachada e água do telhado
  moon.layers.set(layer);
  scene.add(moon);

  // ---------- referencial da casa ----------
  // A casa corre ao longo de u e a fachada olha para n (quase +z, um pouco +x).
  // Girada ~15° para a linha do telhado ficar mais "deitada" na tela, como no vídeo.
  const TH = 0.26;
  const U = { x: Math.cos(TH), z: -Math.sin(TH) };
  const N = { x: Math.sin(TH), z: Math.cos(TH) };
  const F0 = { x: -2.8, z: -3.8 }; // ponto da linha da fachada
  const P = (s, t) => ({ x: F0.x + U.x * s + N.x * t, z: F0.z + U.z * s + N.z * t });
  const toST = (x, z) => {
    const dx = x - F0.x, dz = z - F0.z;
    return { s: dx * U.x + dz * U.z, t: dx * N.x + dz * N.z };
  };
  // grupo no referencial: local x = s (ao longo da fachada), local z = t (para fora)
  const frame = new THREE.Group();
  frame.position.set(F0.x, 0, F0.z);
  frame.rotation.y = TH;
  scene.add(frame);

  const HOUSE = { s0: -5.8, s1: 9.0, depth: 7.4, wall: 4.6, ridge: 4.0 };
  const T_FENCE = 12.1; // v5: 0,8 m mais longe da fachada (praça com ~10 m livres)

  // v14: o chão (grama, pátio, rua, tufos) sai com alfa 0,8 na textura do cenário: o pipeline deixa ele mais
  // calmo (menos letras no escuro). Sem mistura (NoBlending): o alfa vai direto para a textura.
  const groundM = M('#ffffff', null, 0, { vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.NoBlending });

  // ---------- chão de grama (base) ----------
  {
    const S = 110, seg = 72;
    const geo = new THREE.PlaneGeometry(S, S, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const grass = new THREE.Color('#68684f');
    for (let i = 0; i < n; i++) {
      const x = geo.attributes.position.getX(i), z = geo.attributes.position.getZ(i);
      const r = Math.sin(x * 0.9 + z * 0.4) * 0.5 + Math.sin(x * 0.27 - z * 1.1) * 0.5;
      c.copy(grass).multiplyScalar(0.78 + r * 0.12 + (rnd() - 0.5) * 0.25);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    mesh(geo, groundM);
  }

  // ---------- pátio de pedra entre a casa e a cerca ----------
  // fiadas de pedra (linhas mais escuras ao longo da fachada) viram traços "-"
  {
    const L = 24, Dp = T_FENCE + 0.4;
    const segS = 120, segT = 64;
    const geo = new THREE.PlaneGeometry(L, Dp, segS, segT);
    geo.rotateX(-Math.PI / 2);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const stone = new THREE.Color('#51535f');
    const near = new THREE.Color('#5a5864');
    for (let i = 0; i < n; i++) {
      const s = geo.attributes.position.getX(i);
      const t = geo.attributes.position.getZ(i) + Dp / 2;
      const row = Math.floor(t / 0.42);
      const ft = t / 0.42 - row;
      const fs = (s + (row % 2) * 0.35) / 0.7;
      const joint = ft < 0.18 ? 0.62 : Math.abs(fs - Math.round(fs)) < 0.1 ? 0.8 : 1;
      const k = 0.85 + (rnd() - 0.5) * 0.3;
      c.copy(t < 3 ? near : stone).multiplyScalar(joint * k);
      // bordas do pátio somem na grama
      const edge = Math.min(1, (L / 2 - Math.abs(s)) / 2.5, (Dp - t) / 1.2);
      c.multiplyScalar(0.55 + 0.45 * Math.max(0, edge));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    mesh(geo, groundM, -0.5, 0.012, Dp / 2 - 0.2, frame);
  }

  // ---------- casarão ----------
  const wallM = M('#ffffff', null, 0, { vertexColors: true });
  const pilM = M('#626b86');
  const trimM = M('#737892');
  const darkM = M('#2b2f3c');
  const roofM = M('#ffffff', null, 0, { vertexColors: true });
  const winM = M('#3a1c06', '#ffa860', 0.78);
  const crossM = M('#8a7cc4', '#4a3a8c', 0.9);
  const doorM = M('#231d19');
  // janela/porta em arco (largura w, altura h), no plano XY olhando +z
  const archGeo = (w, h) => {
    const s = new THREE.Shape();
    const r = w / 2;
    s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r);
    s.absarc(0, h - r, r, 0, Math.PI, false);
    s.lineTo(-r, 0);
    return new THREE.ShapeGeometry(s, 8);
  };
  {
    const { s0, s1, depth, wall, ridge } = HOUSE;
    const L = s1 - s0, cs = (s0 + s1) / 2;
    // corpo: mais escuro embaixo (sujeira/sombra) e ruído leve
    const body = tint(new THREE.BoxGeometry(L, wall, depth, 24, 8, 4), '#5f6883', { noise: 0.14, dark: 0.25, y0: -wall / 2, h: wall });
    mesh(body, wallM, cs, wall / 2, -depth / 2, frame);
    // rodapé e cornija
    mesh(new THREE.BoxGeometry(L + 0.1, 0.45, 0.12), darkM, cs, 0.22, 0.04, frame);
    mesh(new THREE.BoxGeometry(L + 0.3, 0.22, 0.3), trimM, cs, wall - 0.05, 0.08, frame);

    // telhado de duas águas, cumeeira ao longo de s, com beiral
    const over = 0.55;
    const sh = new THREE.Shape();
    sh.moveTo(-depth / 2 - over, -0.25);
    sh.lineTo(depth / 2 + over, -0.25);
    sh.lineTo(0, ridge);
    sh.lineTo(-depth / 2 - over, -0.25);
    const rg = new THREE.ExtrudeGeometry(sh, { depth: L + 0.8, bevelEnabled: false, steps: 12 });
    rg.rotateY(Math.PI / 2);
    rg.translate(-(L + 0.8) / 2, 0, 0);
    tint(rg, '#566079', { noise: 0.25 });
    mesh(rg, roofM, cs, wall, -depth / 2, frame);
    // fiadas de telha: tiras finas mais claras na água da frente
    const stripG = new THREE.BoxGeometry(L + 0.7, 0.05, 0.08);
    const stripM = M('#737d9a');
    for (let k = 1; k <= 5; k++) {
      const f = k / 6;
      mesh(stripG, stripM, cs, wall - 0.25 + (ridge + 0.25) * f + 0.04, over - (depth / 2 + over) * f, frame);
    }
    // beiral claro na borda de baixo e na cumeeira
    mesh(new THREE.BoxGeometry(L + 0.9, 0.16, 0.22), trimM, cs, wall - 0.2, over + 0.02, frame);
    mesh(new THREE.BoxGeometry(L + 0.9, 0.14, 0.18), trimM, cs, wall + ridge + 0.02, -depth / 2, frame);
    // chaminés
    mesh(new THREE.BoxGeometry(0.7, 1.6, 0.7), pilM, s0 + 2.4, wall + ridge - 0.2, -depth / 2 - 1.2, frame);
    mesh(new THREE.BoxGeometry(0.6, 1.3, 0.6), pilM, s1 - 4.4, wall + ridge - 0.3, -depth / 2 - 1.4, frame);

    // janelas em arco, com caixilho em cruz, peitoril e pilastras entre elas
    const winG = archGeo(1.35, 2.35);
    const frameG = archGeo(1.65, 2.6);
    const doorG = archGeo(1.5, 2.7);
    const vBar = new THREE.BoxGeometry(0.1, 2.3, 0.06);
    const hBar = new THREE.BoxGeometry(1.35, 0.1, 0.06);
    const hBar2 = new THREE.BoxGeometry(1.35, 0.07, 0.06);
    const sillG = new THREE.BoxGeometry(1.75, 0.14, 0.3);
    const pilG = new THREE.BoxGeometry(0.42, wall - 0.3, 0.2);
    const WIN_Y = 1.0;
    const slots = [-4.2, -1.8, 0.6, 3.0, 5.4, 7.8];
    const doorAt = 3.0;
    slots.forEach((s, i) => {
      if (s === doorAt) {
        mesh(frameG, trimM, s, 0.0, 0.015, frame).scale.set(1.0, 1.1, 1);
        mesh(doorG, doorM, s, 0.0, 0.03, frame);
        mesh(new THREE.BoxGeometry(0.08, 2.5, 0.05), pilM, s, 1.25, 0.05, frame);
        mesh(new THREE.BoxGeometry(2.0, 0.18, 0.9), pilM, s, 0.09, 0.45, frame); // degrau
      } else {
        mesh(frameG, darkM, s, WIN_Y - 0.15, 0.015, frame);
        mesh(winG, winM, s, WIN_Y, 0.03, frame);
        mesh(vBar, crossM, s, WIN_Y + 1.15, 0.06, frame);
        mesh(hBar, crossM, s, WIN_Y + 1.25, 0.06, frame);
        mesh(hBar2, crossM, s, WIN_Y + 0.6, 0.06, frame);
        mesh(sillG, trimM, s, WIN_Y - 0.1, 0.12, frame);
      }
      if (i < slots.length - 1) mesh(pilG, pilM, s + 1.2, (wall - 0.3) / 2, 0.08, frame);
    });
    // colunata: postes escuros na frente das pilastras e viga clara no alto
    const postG = new THREE.BoxGeometry(0.18, 3.5, 0.18);
    const VT = 1.0, VS = 0.55; // VS: desloca para o poste cair sobre a pilastra na tela
    for (let k = 0; k < slots.length - 1; k++) mesh(postG, darkM, slots[k] + 1.2 + VS, 1.75, VT, frame);
    mesh(new THREE.BoxGeometry(slots[slots.length - 1] - slots[0], 0.16, 0.2), M('#5e5390'), (slots[0] + slots[slots.length - 1]) / 2 + VS, 3.5, VT, frame);

    // empena da direita (aparece para a câmera): uma janela redonda acesa
    const gable = mesh(new THREE.CircleGeometry(0.55, 16), winM, s1 + 0.02, wall + 1.0, -depth / 2, frame);
    gable.rotation.y = Math.PI / 2;
    const gw = mesh(archGeo(1.2, 2.1), winM, s1 + 0.02, 1.1, -depth / 2 - 1.2, frame);
    gw.rotation.y = Math.PI / 2;
    const gb = mesh(new THREE.BoxGeometry(0.06, 2.0, 0.1), crossM, s1 + 0.05, 2.1, -depth / 2 - 1.2, frame);
    gb.rotation.y = Math.PI / 2;
  }

  // ---------- anexo/torre atrás, à direita (enche o alto da tela) ----------
  {
    const g = new THREE.Group();
    const p = P(5.5, -11.5);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = TH;
    scene.add(g);
    mesh(tint(new THREE.BoxGeometry(4.2, 8.5, 4.2, 4, 8, 4), '#545c78', { noise: 0.12, dark: 0.3, h: 8.5, y0: -4.25 }), wallM, 0, 4.25, 0, g);
    const r = new THREE.ConeGeometry(3.3, 3.2, 4, 1);
    r.rotateY(Math.PI / 4);
    mesh(tint(r, '#434c66', { noise: 0.2 }), roofM, 0, 8.5 + 1.6, 0, g);
    mesh(new THREE.BoxGeometry(4.5, 0.2, 4.5), trimM, 0, 8.45, 0, g);
    const tw = mesh(new THREE.PlaneGeometry(0.9, 1.5), winM, 0, 6.3, 2.12, g);
    tw.position.z = 2.12;
    mesh(new THREE.BoxGeometry(0.08, 1.5, 0.05), crossM, 0, 6.3, 2.15, g);
  }

  // ---------- rua das casas baixas (v5: travessia pelos telhados) ----------
  // Fileira ao longo de z, à esquerda da praça, com as fachadas olhando +x
  // (para a câmera e para a praça). Tudo alinhado aos eixos: cada casa vira uma
  // caixa de colisão (walls) e o terraço vira uma plataforma (platforms).
  const platforms = [];
  const walls = [];
  const boxCircles = []; // círculos que imitam as caixas, só para o game.js antigo
  // registra um volume sólido do chão até h que também é andável em cima
  // kind (v11): material para o tiro e a explosão ('adobe' | 'wood' | 'stone'); devolve as entradas
  // criadas (a peça quebrável usa para tirar a colisão quando quebra)
  function solid(minx, maxx, minz, maxz, h, kind) {
    const wall = { minx, maxx, minz, maxz, h, kind: kind || 'adobe' };
    const plat = { minx, maxx, minz, maxz, y: h };
    walls.push(wall);
    platforms.push(plat);
    const c0 = boxCircles.length;
    // contorno de círculos (r 0.45 a cada ~0.5 m) para quem só entende círculos
    const r = 0.45;
    const edge = (x0, z0, x1, z1) => {
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.ceil(L / 0.5));
      for (let i = 0; i <= n; i++) boxCircles.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, r, h]);
    };
    edge(minx, minz, maxx, minz); edge(maxx, minz, maxx, maxz);
    edge(maxx, maxz, minx, maxz); edge(minx, maxz, minx, minz);
    return { wall, plat, circles: boxCircles.slice(c0) };
  }
  const solidCircles = []; // obstáculos redondos de verdade [x, z, r, h]

  const X0 = -12.0; // linha das fachadas
  const ROW = [
    // z0..z1 = largura ao longo da rua, d = fundo, h = altura do terraço;
    // wins: janelas da fachada (1 acesa, 0 veneziana fechada); door: posição da porta
    // entre os vãos; side: janela acesa na lateral +z; chim: chaminé no terraço
    { z0: -6.5, z1: -3.1, d: 4.4, h: 3.1, col: '#626b86', wins: [1, 1], door: 2, side: 1, chim: true },
    { z0: -1.3, z1: 1.9, d: 4.0, h: 2.6, col: '#6a6684', wins: [1, 0], door: 1, side: 0 },
    { z0: 3.5, z1: 7.3, d: 4.6, h: 2.8, col: '#5c6c84', wins: [1, 1, 0], door: 2, side: 1, chim: true },
    { z0: 10.5, z1: 13.5, d: 4.2, h: 2.45, col: '#686e88', wins: [0, 1], door: 0, side: 1 },
    { z0: 16.1, z1: 19.5, d: 4.4, h: 3.0, col: '#61667f', wins: [], door: -1, side: 0, sideDoor: true, chim: true },
  ];
  const houses = [];
  const shutM = M('#3f5c5c'); // venezianas fechadas (teal apagado)
  const rimM = M('#8f94b0');  // capa clara da platibanda e cunhais: desenha o contorno do telhado
  const floorM = roofM; // piso do terraço: cor por vértice, mesmo material do telhado
  // peça plana (janela/porta) virada para +x (fachada) ou +z (lateral)
  function faceX(geo, m, x, y, z) { const me = mesh(geo, m, x, y, z); me.rotation.y = Math.PI / 2; return me; }
  {
    // janelas em arco abatido (eco das janelas do casarão, em tamanho de casa baixa)
    const win = archGeo(0.72, 1.18), winF = archGeo(0.92, 1.3);
    const winL = archGeo(0.66, 1.0), winFL = archGeo(0.84, 1.12);
    const shut = new THREE.PlaneGeometry(0.34, 1.0).translate(0, 0.5, 0);
    const shutL = new THREE.PlaneGeometry(0.31, 0.86).translate(0, 0.43, 0);
    const doorG = archGeo(0.92, 2.0);
    const doorFrameG = archGeo(1.12, 2.14);
    const smallWin = archGeo(0.55, 0.78);
    const smallFrame = archGeo(0.71, 0.9);
    for (const H of ROW) {
      const { z0, z1, d, h } = H;
      const w = z1 - z0, zc = (z0 + z1) / 2, xb = X0 - d, xc = X0 - d / 2;
      houses.push({ minx: xb, maxx: X0, minz: z0, maxz: z1, h });
      solid(xb, X0, z0, z1, h);
      // corpo (mais escuro embaixo, ruído leve)
      const bh = h - 0.05;
      mesh(tint(new THREE.BoxGeometry(d, bh, w, 8, 5, 8), H.col, { noise: 0.14, dark: 0.3, y0: -bh / 2, h: bh, rand: rnd2 }), wallM, xc, bh / 2, zc);
      // piso do terraço (lajotas: ruído por quadrado de ~0.45 m, mais escuro que a parede)
      mesh(tint(new THREE.BoxGeometry(d - 0.02, 0.05, w - 0.02, Math.ceil(d / 0.45), 1, Math.ceil(w / 0.45)), '#454a5e', { noise: 0.45, rand: rnd2 }), floorM, xc, h - 0.025, zc);
      // platibanda (mureta de 0.25 m em volta do terraço, só visual)
      const pc = '#' + new THREE.Color(H.col).multiplyScalar(1.12).getHexString();
      const PH = 0.25, PT = 0.14;
      const paraG = (sx, sz) => tint(new THREE.BoxGeometry(sx, PH, sz), pc, { noise: 0.1, rand: rnd2 });
      // v11: a platibanda da frente (duas metades) e a do lado +z quebram (adobe); as de trás ficam.
      // As cores saem na mesma sequência de antes (a metade é a mureta inteira encolhida)
      const pcol = new THREE.Color(pc), pcl = [pcol.r * 0.9 + 0.12, pcol.g * 0.9 + 0.12, pcol.b * 0.9 + 0.12];
      const half = [prop('parapet', 'adobe', 1.6, 0, pcl), prop('parapet', 'adobe', 1.6, 0, pcl)];
      const sideP = prop('parapet', 'adobe', 1.6, 0, pcl);
      const frontG = paraG(PT, w);
      for (let k = 0; k < 2; k++) pmesh(half[k], 'body', k ? frontG : frontG.clone(), wallM, X0 - PT / 2, h + PH / 2, z0 + w * (0.25 + 0.5 * k)).scale.z = 0.5;
      mesh(paraG(PT, w), wallM, xb + PT / 2, h + PH / 2, zc);
      pmesh(sideP, 'body', paraG(d - 2 * PT, PT), wallM, xc, h + PH / 2, z1 - PT / 2);
      mesh(paraG(d - 2 * PT, PT), wallM, xc, h + PH / 2, z0 + PT / 2);
      // capa clara em toda a volta (o contorno do terraço aparece de longe)
      for (let k = 0; k < 2; k++) pmesh(half[k], 'cap', new THREE.BoxGeometry(PT + 0.06, 0.05, w / 2 + 0.03), rimM, X0 - PT / 2, h + PH + 0.02, z0 - 0.03 + (w + 0.06) * (0.25 + 0.5 * k));
      mesh(new THREE.BoxGeometry(PT + 0.06, 0.05, w + 0.06), rimM, xb + PT / 2, h + PH + 0.02, zc);
      pmesh(sideP, 'cap', new THREE.BoxGeometry(d + 0.06, 0.05, PT + 0.06), rimM, xc, h + PH + 0.02, z1 - PT / 2);
      mesh(new THREE.BoxGeometry(d + 0.06, 0.05, PT + 0.06), rimM, xc, h + PH + 0.02, z0 + PT / 2);
      // pinhas nos cantos da frente (detalhe de platibanda colonial)
      [z0 + 0.09, z1 - 0.09].forEach((zz, k) => pmesh(half[k], 'knob', new THREE.BoxGeometry(0.2, 0.2, 0.2), rimM, X0 - 0.08, h + PH + 0.12, zz));
      pmesh(sideP, 'knob', new THREE.BoxGeometry(0.2, 0.2, 0.2), rimM, xb + 0.09, h + PH + 0.12, z1 - 0.09);
      // cornija (faixa clara no alto da parede) na fachada e na lateral +z
      mesh(new THREE.BoxGeometry(0.12, 0.14, w + 0.14), trimM, X0 + 0.06, h - 0.14, zc);
      mesh(new THREE.BoxGeometry(d + 0.14, 0.14, 0.12), trimM, xc, h - 0.14, z1 + 0.06);
      // barrado escuro embaixo
      mesh(new THREE.BoxGeometry(0.05, 0.45, w), darkM, X0 + 0.025, 0.225, zc);
      mesh(new THREE.BoxGeometry(d, 0.45, 0.05), darkM, xc, 0.225, z1 + 0.025);
      // cunhais (pilastras de canto) claros
      const ph = h - 0.2;
      mesh(new THREE.BoxGeometry(0.1, ph, 0.18), rimM, X0 + 0.05, ph / 2, z0 + 0.1);
      mesh(new THREE.BoxGeometry(0.1, ph, 0.18), rimM, X0 + 0.05, ph / 2, z1 - 0.1);
      mesh(new THREE.BoxGeometry(0.18, ph, 0.1), rimM, xb + 0.1, ph / 2, z1 + 0.05);
      // chaminé no canto de trás do terraço (também é obstáculo lá em cima)
      if (H.chim) {
        const cx0 = xb + 0.25, cz0 = z0 + 0.25, cs = 0.55, ch = 0.95;
        mesh(tint(new THREE.BoxGeometry(cs, ch, cs), '#626b86', { noise: 0.15, rand: rnd2 }), wallM, cx0 + cs / 2, h + ch / 2, cz0 + cs / 2);
        mesh(new THREE.BoxGeometry(cs + 0.1, 0.08, cs + 0.1), rimM, cx0 + cs / 2, h + ch + 0.04, cz0 + cs / 2);
        walls.push({ minx: cx0, maxx: cx0 + cs, minz: cz0, maxz: cz0 + cs, h: h + ch, kind: 'adobe' });
        platforms.push({ minx: cx0, maxx: cx0 + cs, minz: cz0, maxz: cz0 + cs, y: h + ch });
      }

      // vãos da fachada: janelas e a porta, distribuídos na largura
      const low = h < 2.55;
      const n = H.wins.length + (H.door >= 0 ? 1 : 0);
      let wi = 0;
      for (let i = 0; i < n; i++) {
        const z = z0 + w * (i + 0.5) / n;
        if (i === H.door) {
          faceX(doorFrameG, trimM, X0 + 0.015, 0, z);
          faceX(doorG, doorM, X0 + 0.03, 0, z);
          mesh(new THREE.BoxGeometry(0.4, 0.12, 1.2), pilM, X0 + 0.2, 0.06, z); // soleira
          continue;
        }
        const lit = H.wins[wi++];
        const y0 = low ? 0.85 : 0.95;
        const hh = low ? 1.0 : 1.18;
        faceX(low ? winFL : winF, trimM, X0 + 0.015, y0 - 0.08, z);
        if (lit) {
          faceX(low ? winL : win, winM, X0 + 0.03, y0, z);
          mesh(new THREE.BoxGeometry(0.05, hh - 0.05, 0.07), crossM, X0 + 0.05, y0 + (hh - 0.05) / 2, z);
          mesh(new THREE.BoxGeometry(0.05, 0.07, low ? 0.66 : 0.72), crossM, X0 + 0.05, y0 + hh * 0.5, z);
        } else {
          // venezianas fechadas (duas folhas)
          const o = low ? 0.165 : 0.18;
          faceX(low ? shutL : shut, shutM, X0 + 0.03, y0, z - o);
          faceX(low ? shutL : shut, shutM, X0 + 0.03, y0, z + o);
        }
        mesh(new THREE.BoxGeometry(0.16, 0.08, 1.0), trimM, X0 + 0.06, y0 - 0.1, z); // peitoril
      }
      // lateral +z (vira para a câmera): uma janela alta ou a porta
      if (H.sideDoor) {
        mesh(doorFrameG, trimM, xc + 0.6, 0, z1 + 0.015);
        mesh(doorG, doorM, xc + 0.6, 0, z1 + 0.03);
        mesh(new THREE.BoxGeometry(1.2, 0.12, 0.4), pilM, xc + 0.6, 0.06, z1 + 0.2);
        mesh(smallFrame, trimM, xc - 1.0, h - 1.45, z1 + 0.015);
        mesh(smallWin, winM, xc - 1.0, h - 1.4, z1 + 0.03);
      } else {
        mesh(smallFrame, trimM, xc - 0.4, h - 1.45, z1 + 0.015);
        mesh(smallWin, H.side ? winM : shutM, xc - 0.4, h - 1.4, z1 + 0.03);
      }
    }
  }

  // caixotes empilhados junto da casa 1 (degrau de 0.9 e pilha de 1.8)
  // pr (v11): peça quebrável que recebe as malhas (sem ela, fica estático)
  function crate(minx, maxx, minz, maxz, y0, s, pr) {
    const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
    const put = pr ? (role, g, m, x, y, z) => pmesh(pr, role, g, m, x, y, z) : (role, g, m, x, y, z) => mesh(g, m, x, y, z);
    put('box', tint(new THREE.BoxGeometry(maxx - minx, s, maxz - minz, 2, 2, 2), '#6e5d48', { noise: 0.2, rand: rnd2 }), wallM, cx, y0 + s / 2, cz);
    // ripas escuras na face +x e +z (viram traços)
    put('trim', new THREE.BoxGeometry(0.03, 0.08, maxz - minz), darkM, maxx + 0.01, y0 + s * 0.5, cz);
    put('trim', new THREE.BoxGeometry(maxx - minx, 0.08, 0.03), darkM, cx, y0 + s * 0.5, maxz + 0.01);
  }
  {
    // pilha de dois encostada na fachada
    crate(X0, X0 + 0.9, -4.25, -3.35, 0, 0.9);
    crate(X0 + 0.02, X0 + 0.88, -4.22, -3.38, 0.9, 0.88);
    solid(X0, X0 + 0.9, -4.25, -3.35, 1.78, 'wood');
    // um sozinho na frente (primeiro degrau)
    crate(X0 + 0.9, X0 + 1.8, -4.3, -3.4, 0, 0.9);
    solid(X0 + 0.9, X0 + 1.8, -4.3, -3.4, 0.9, 'wood');
    // um caixote solto mais adiante (decoração que também serve de degrau)
    // v11: este quebra (não é o caminho da casa 1); a colisão dele sai junto
    const loose = prop('crate', 'wood', 1.2, 0, [0.6, 0.53, 0.44]);
    crate(X0 + 0.1, X0 + 0.85, 7.9, 8.65, 0, 0.75, loose);
    loose.boxes.push(solid(X0 + 0.1, X0 + 0.85, 7.9, 8.65, 0.75, 'wood'));
  }

  // muro baixo entre as casas 2 e 3 (um pouco recuado da fachada)
  {
    const mx0 = X0 - 0.65, mx1 = X0 - 0.25, mz0 = 1.9, mz1 = 3.5, mh = 0.95;
    mesh(tint(new THREE.BoxGeometry(mx1 - mx0, mh, mz1 - mz0, 1, 2, 4), '#5a6078', { noise: 0.16, dark: 0.3, y0: -mh / 2, h: mh, rand: rnd2 }), wallM, (mx0 + mx1) / 2, mh / 2, (mz0 + mz1) / 2);
    mesh(new THREE.BoxGeometry(mx1 - mx0 + 0.08, 0.06, mz1 - mz0), trimM, (mx0 + mx1) / 2, mh + 0.03, (mz0 + mz1) / 2);
    solid(mx0, mx1, mz0, mz1, mh);
  }

  // escada de pedra e sacada na casa 5 (sobe ao longo da fachada, de +z para -z)
  {
    const sx0 = X0, sx1 = X0 + 0.8;
    const stoneM = M('#ffffff', null, 0, { vertexColors: true });
    for (let k = 1; k <= 4; k++) {
      const za = 17.7 + (4 - k) * 0.45, zb = za + 0.45, y = 0.3 * k;
      mesh(tint(new THREE.BoxGeometry(sx1 - sx0, y, 0.45), '#5c5f6e', { noise: 0.2, dark: 0.25, y0: -y / 2, h: y, rand: rnd2 }), stoneM, (sx0 + sx1) / 2, y / 2, (za + zb) / 2);
      mesh(new THREE.BoxGeometry(sx1 - sx0 + 0.04, 0.04, 0.47), trimM, (sx0 + sx1) / 2, y + 0.01, (za + zb) / 2);
      solid(sx0, sx1, za, zb, y, 'stone');
    }
    // sacada: base de pedra cheia + laje clara + guarda-corpo escuro
    const bx0 = X0, bx1 = X0 + 1.1, bz0 = 16.3, bz1 = 17.7, by = 1.5;
    mesh(tint(new THREE.BoxGeometry(bx1 - bx0, by - 0.12, bz1 - bz0, 2, 3, 3), '#585b6b', { noise: 0.2, dark: 0.3, y0: -(by - 0.12) / 2, h: by - 0.12, rand: rnd2 }), stoneM, (bx0 + bx1) / 2, (by - 0.12) / 2, (bz0 + bz1) / 2);
    mesh(new THREE.BoxGeometry(bx1 - bx0 + 0.1, 0.12, bz1 - bz0 + 0.1), trimM, (bx0 + bx1) / 2, by - 0.06, (bz0 + bz1) / 2);
    solid(bx0, bx1, bz0, bz1, by, 'stone');
    const railM = darkM;
    // v11: guarda-corpo de madeira quebra (só visual, sem colisão)
    const railP = prop('rail', 'wood', 0.8, 0, [0.45, 0.43, 0.5]);
    const rp = new THREE.BoxGeometry(0.05, 0.7, 0.05);
    for (let z = bz0 + 0.05; z <= bz1 - 0.04; z += 0.2) pmesh(railP, 'bal', rp, railM, bx1 - 0.03, by + 0.35, z);
    for (let x = bx0 + 0.25; x <= bx1 - 0.04; x += 0.2) pmesh(railP, 'bal', rp, railM, x, by + 0.35, bz0 + 0.03);
    pmesh(railP, 'rail', new THREE.BoxGeometry(0.07, 0.06, bz1 - bz0), M('#5e5390'), bx1 - 0.03, by + 0.72, (bz0 + bz1) / 2);
    pmesh(railP, 'rail', new THREE.BoxGeometry(bx1 - bx0, 0.06, 0.07), M('#5e5390'), (bx0 + bx1) / 2, by + 0.72, bz0 + 0.03);
    // porta de cima acesa, atrás da sacada
    faceX(archGeo(1.0, 1.5), trimM, X0 + 0.015, by, 17.0);
    faceX(archGeo(0.8, 1.35), winM, X0 + 0.03, by, 17.0);
    mesh(new THREE.BoxGeometry(0.05, 1.3, 0.06), crossM, X0 + 0.05, by + 0.65, 17.0);
  }

  // rua de pedra na frente das casas (por baixo do pátio do casarão)
  {
    const Lx = 3.8, Lz = 27.5, cx = X0 + Lx / 2, cz = 6.6;
    const geo = new THREE.PlaneGeometry(Lx, Lz, 20, 120);
    geo.rotateX(-Math.PI / 2);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const stone = new THREE.Color('#4f515d');
    for (let i = 0; i < n; i++) {
      const lx = geo.attributes.position.getX(i) + Lx / 2; // 0 na fachada
      const lz = geo.attributes.position.getZ(i);
      const row = Math.floor(lx / 0.42);
      const fr = lx / 0.42 - row;
      const fz = (lz + (row % 2) * 0.35) / 0.7;
      const joint = fr < 0.18 ? 0.62 : Math.abs(fz - Math.round(fz)) < 0.1 ? 0.8 : 1;
      const k = 0.85 + (rnd2() - 0.5) * 0.3;
      const edge = Math.min(1, (Lx - lx) / 1.2, (Lz / 2 - Math.abs(lz)) / 2);
      c.copy(stone).multiplyScalar(joint * k * (0.55 + 0.45 * Math.max(0, edge)));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    mesh(geo, groundM, cx, 0.006, cz);
  }

  // lampião de parede na casa 1 e poste na boca do beco entre as casas 4 e 5
  const ROW_LIGHTS = [];
  {
    const lampWallM = M('#3a2008', '#ffc070', 2.6);
    mesh(new THREE.BoxGeometry(0.4, 0.05, 0.05), darkM, X0 + 0.2, 2.55, -4.65);
    mesh(new THREE.BoxGeometry(0.26, 0.34, 0.26), lampWallM, X0 + 0.34, 2.32, -4.65);
    mesh(new THREE.ConeGeometry(0.24, 0.2, 4), darkM, X0 + 0.34, 2.58, -4.65).rotation.y = Math.PI / 4;
    ROW_LIGHTS.push([X0 + 0.5, 2.25, -4.65, 4.6]);
    const px = X0 + 1.15, pz = 14.8;
    mesh(new THREE.CylinderGeometry(0.07, 0.11, 2.7, 8), M('#4c4856'), px, 1.35, pz);
    mesh(new THREE.BoxGeometry(0.34, 0.42, 0.34), lampWallM, px, 2.88, pz);
    mesh(new THREE.ConeGeometry(0.3, 0.25, 4), M('#4c4856'), px, 3.22, pz).rotation.y = Math.PI / 4;
    ROW_LIGHTS.push([px, 2.85, pz, 5.0]);
    solidCircles.push([px, pz, 0.4, 3.2]);
  }
  // está dentro de uma casa/rua? (para tirar grama, arbustos e árvores de cima)
  const inRow = (x, z, m) => houses.some((b) => x > b.minx - m && x < b.maxx + m && z > b.minz - m && z < b.maxz + m);
  const inStreet = (x, z) => x > X0 - 0.2 && x < X0 + 3.4 && z > -7.1 && z < 20.4;

  // ---------- cerca roxa entre o pátio e a grama ----------
  // v5: começa mais à direita (abre a boca da rua) e tem um portão de 4 m
  // (s entre 1 e 5) para o cavalo sair para o campo
  const fenceM = M('#8572c8', '#2e2460', 0.45);
  const capM = M('#3a2008', '#ffc070', 1.3);
  const FENCE = { s0: -9, s1: 13, gate0: 1, gate1: 5 };
  const inGate = (s) => s > FENCE.gate0 + 0.05 && s < FENCE.gate1 - 0.05;
  // v11: cada vão de 2 m (poste da esquerda, balaústres e corrimãos) é uma peça quebrável;
  // o último vão de cada trecho leva também o poste da ponta
  const fenceBays = []; // { a, b, pr }
  {
    const { s0, s1, gate0, gate1 } = FENCE;
    const postG = new THREE.BoxGeometry(0.16, 1.15, 0.16);
    const capG = new THREE.BoxGeometry(0.2, 0.16, 0.2);
    const balG = new THREE.BoxGeometry(0.05, 0.8, 0.05);
    const railG = new THREE.BoxGeometry(2.0, 0.08, 0.1), rail2G = new THREE.BoxGeometry(2.0, 0.06, 0.08);
    for (let s = s0; s < s1 - 0.01; s += 2.0) {
      if (s + 1 > gate0 && s + 1 < gate1) continue;
      fenceBays.push({ a: s, b: s + 2, pr: prop('fence', 'wood', 1.0, TH, [0.5, 0.47, 0.6]) });
    }
    const bayAt = (s) => {
      let best = fenceBays[0], bd = 1e9;
      for (const B of fenceBays) { const d = s < B.a ? B.a - s : s > B.b ? s - B.b : 0; if (d < bd) { bd = d; best = B; } }
      return best;
    };
    for (let s = s0; s <= s1 + 0.01; s += 2.0) {
      if (inGate(s)) continue;
      // o poste é da peça que começa nele (na ponta do trecho, da peça que termina nele)
      const B = fenceBays.find((q) => Math.abs(q.a - s) < 0.01) || bayAt(s);
      pmesh(B.pr, 'post', postG, fenceM, s, 0.575, T_FENCE, frame);
      pmesh(B.pr, 'cap', capG, capM, s, 1.22, T_FENCE, frame);
    }
    // balaústres finos entre os postes
    for (let s = s0 + 0.33; s < s1; s += 0.33) {
      if (Math.abs(((s - s0) % 2.0)) < 0.1) continue;
      if (s > gate0 && s < gate1) continue;
      pmesh(bayAt(s).pr, 'bal', balG, fenceM, s, 0.45, T_FENCE, frame);
    }
    // corrimãos (um trecho por vão)
    for (const B of fenceBays) {
      pmesh(B.pr, 'rail', railG, fenceM, (B.a + B.b) / 2, 0.98, T_FENCE, frame);
      pmesh(B.pr, 'rail2', rail2G, fenceM, (B.a + B.b) / 2, 0.18, T_FENCE, frame);
    }
    fenceBays.bayAt = bayAt;
  }

  // ---------- lampiões ----------
  const postM = M('#4c4856');
  const lampM = M('#3a2008', '#ffc070', 2.6);
  const LAMPS = [[-5.2, 2.4], [6.6, 2.6], [-2.4, 12.75]]; // v5: o terceiro ficou do lado de fora da cerca
  const lampCircles = [];
  LAMPS.forEach(([s, t]) => {
    const p = P(s, t);
    mesh(new THREE.CylinderGeometry(0.07, 0.11, 2.7, 8), postM, p.x, 1.35, p.z);
    mesh(new THREE.BoxGeometry(0.34, 0.42, 0.34), lampM, p.x, 2.88, p.z);
    mesh(new THREE.ConeGeometry(0.3, 0.25, 4), postM, p.x, 3.22, p.z).rotation.y = Math.PI / 4;
    lampCircles.push([p.x, p.z, 0.4, 3.3]);
  });

  // ---------- luzes pontuais (máx. 9) ----------
  // 3 janelas iluminam a fachada e o caminho, 3 lampiões, 1 poste da cerca e
  // 2 na rua das casas baixas (v5: saíram a luz da empena e a do poste do portão;
  // a janela da empena continua acesa pelo próprio material)
  [-4.2, 0.6, 5.4].forEach((s) => {
    const p = P(s, 1.3);
    addLight(p.x, 1.9, p.z, 4.2, 0.45, 0.04, '#ffa04a');
  });
  LAMPS.forEach(([s, t]) => {
    const p = P(s, t);
    addLight(p.x, 2.85, p.z, 5.0, 0.55, 0.1, '#ffae55');
  });
  {
    const p = P(9.0, T_FENCE);
    addLight(p.x, 1.4, p.z, 2.4, 0.3, 0.08, '#ffb060');
  }
  ROW_LIGHTS.forEach(([x, y, z, r]) => addLight(x, y, z, r, 0.55, 0.1, '#ffae55'));

  // ---------- árvores (copa teal) ----------
  const leafM = M('#ffffff', null, 0, { vertexColors: true });
  function tree(x, z, sc) {
    mesh(tint(new THREE.CylinderGeometry(0.16 * sc, 0.26 * sc, 2.6 * sc, 7), '#4a3c34', { noise: 0.2 }), leafM, x, 1.3 * sc, z);
    const blobs = [[0, 3.4, 0, 1.6], [0.9, 3.0, 0.4, 1.15], [-0.8, 3.1, -0.3, 1.2], [0.2, 4.3, -0.2, 1.15], [-0.3, 2.7, 0.8, 1.0]];
    blobs.forEach(([bx, by, bz, r]) => {
      const g = new THREE.IcosahedronGeometry(r * sc, 2);
      // folhas: teal, mais claro em cima, ruído forte (vira letras salpicadas)
      const n = g.attributes.position.count;
      const col = new Float32Array(n * 3);
      const c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const y = g.attributes.position.getY(i) / (r * sc);
        // folhagem salpicada: muitos pontos escuros e alguns bem claros
        const sp = rnd();
        const k = sp < 0.3 ? 0.3 : sp > 0.8 ? 1.6 : 0.9;
        c.set('#43887f').multiplyScalar(k * (0.6 + 0.4 * (y * 0.5 + 0.5)));
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mesh(g, leafM, x + bx * sc, by * sc, z + bz * sc);
    });
  }
  const TREES = [
    // v5: as árvores perto da rua escondiam a rua e os telhados (a copa é
    // oclusora); foram para trás da fileira, onde só aparecem por cima dos telhados
    [{ x: -19.2, z: 13.7 }, 1.4],
    [{ x: -18.8, z: 4.5 }, 1.0],
    [P(12.5, 1.5), 1.1],
    [{ x: -7.6, z: -13.4 }, 1.3], // v5: saiu do caminho dos caixotes
    [P(1.0, -10.5), 1.2],
    [{ x: -3.6, z: 17.2 }, 1.1], // v5: longe da boca da rua
    [P(17.0, 19.0), 1.0],
    [P(16.0, 9.0), 1.2],
  ];
  TREES.forEach(([p, sc]) => {
    tree(p.x, p.z, sc);
    solidCircles.push([p.x, p.z, 0.3 * sc, 99]); // tronco
  });

  // ---------- arbustos e flores além da cerca ----------
  {
    const bushM = M('#ffffff', null, 0, { vertexColors: true });
    const g0 = new THREE.IcosahedronGeometry(0.55, 0);
    for (let i = 0; i < 18; i++) {
      const s = -16 + rnd() * 32, t = T_FENCE + 1.5 + rnd() * 9;
      const p = P(s, t);
      const g = tint(g0.clone(), rnd() < 0.5 ? '#4b7a6c' : '#5a6650', { noise: 0.5 });
      const sx = 0.8 + rnd(), sy = 0.6 + rnd() * 0.5, sz = 0.8 + rnd();
      if (inRow(p.x, p.z, 0.6) || inStreet(p.x, p.z) || inGate(s)) { g.dispose(); continue; }
      const b = mesh(g, bushM, p.x, 0.3, p.z);
      b.scale.set(sx, sy, sz);
    }
    // florzinhas amarelas (pontos quentes, sem luz própria)
    const flowerG = new THREE.BoxGeometry(0.12, 0.12, 0.12);
    const flowerM = M('#5a4010', '#e8b860', 0.55);
    for (let i = 0; i < 26; i++) {
      const s = -15 + rnd() * 30, t = T_FENCE + 1 + rnd() * 10;
      const p = P(s, t);
      if (inRow(p.x, p.z, 0.2) || inStreet(p.x, p.z)) continue;
      mesh(flowerG, flowerM, p.x, 0.25, p.z);
    }
  }

  // ---------- caixotes e barril junto da parede ----------
  // v11: todos quebram (madeira); o de cima da pilha cai inteiro quando o de baixo quebra
  {
    const crateM = M('#6e5d48');
    const cr = [[8.6, 0.7, 0.9], [9.1, 1.5, 0.7], [8.7, 0.75, 0.6, 0.9], [-5.0, 0.6, 0.8]].map(([s, t, sz, y]) => {
      const p = P(s, t);
      const pr = prop('crate', 'wood', 1.2, s, [0.6, 0.53, 0.44]);
      pmesh(pr, 'box', new THREE.BoxGeometry(sz, sz, sz), crateM, p.x, (y || 0) + sz / 2, p.z).rotation.y = s;
      return pr;
    });
    cr[0].deps.push(cr[2].id); cr[2].support = cr[0].id;
    const p = P(-1.6, 0.6);
    const br = prop('barrel', 'barrel', 1.2, 0, [0.6, 0.53, 0.44]);
    pmesh(br, 'body', new THREE.CylinderGeometry(0.4, 0.4, 0.95, 12), crateM, p.x, 0.475, p.z);
    // aro escuro (vira um traço em volta; no estouro sai voando inteiro)
    pmesh(br, 'hoop', new THREE.CylinderGeometry(0.41, 0.41, 0.07, 12, 1, true), darkM, p.x, 0.72, p.z);
  }

  // ---------- grama densa (um único InstancedMesh) ----------
  // tufos de 4 folhas; normais para cima (iluminados como chão), base escura e
  // ponta clara: vira traços verticais e | / \ nas letras.
  {
    const pos = [], colv = [], nrm = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.3;
      const ox = Math.cos(a) * 0.14, oz = Math.sin(a) * 0.14;
      const ca = Math.cos(a + 1.2) * 0.06, sa = Math.sin(a + 1.2) * 0.06;
      const h = 0.3 + (k % 3) * 0.09;
      pos.push(ox - ca, 0, oz - sa, ox + ca, 0, oz + sa, ox * 1.8, h, oz * 1.8);
      colv.push(0.72, 0.72, 0.72, 0.72, 0.72, 0.72, 1.05, 1.05, 1.05);
      nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colv, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const gm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.8, blending: THREE.NoBlending });
    const R = 26;
    const want = 11500;
    const im = new THREE.InstancedMesh(g, gm, want);
    im.layers.set(layer);
    im.frustumCulled = false;
    im.renderOrder = -10; // v14: chão marcado antes das sombras
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const c = new THREE.Color();
    const base = new THREE.Color('#858569');
    let count = 0, tries = 0;
    while (count < want && tries < want * 4) {
      tries++;
      const x = (rnd() * 2 - 1) * R, z = (rnd() * 2 - 1) * R;
      const { s, t } = toST(x, z);
      // fora do pátio e da casa (com tufos ralos na borda do pátio)
      const inPatio = s > -12 && s < 11.5 && t > -0.2 && t < T_FENCE + 0.1;
      const inHouse = s > HOUSE.s0 - 0.3 && s < HOUSE.s1 + 0.3 && t > -HOUSE.depth - 0.3 && t <= 0.2;
      if (inHouse || t < -HOUSE.depth - 3) continue;
      if (inRow(x, z, 0.15)) continue;
      if (inStreet(x, z) && x < X0 + 2.6) continue; // a rua fica limpa (borda da praça com tufos)
      if (inPatio) {
        const edgeD = Math.min(s + 12, 11.5 - s, T_FENCE - t);
        if (edgeD > 1.2 || rnd() < 0.6) continue;
      }
      e.set((rnd() - 0.5) * 0.3, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.3);
      q.setFromEuler(e);
      const k = 0.8 + rnd() * 0.9;
      sc.set(k * (0.9 + rnd() * 0.5), k, k * (0.9 + rnd() * 0.5));
      v.set(x, 0, z);
      m4.compose(v, q, sc);
      im.setMatrixAt(count, m4);
      c.copy(base).multiplyScalar(0.7 + rnd() * 0.55);
      if (rnd() < 0.1) c.lerp(new THREE.Color('#5f8a78'), 0.4);
      im.setColorAt(count, c);
      count++;
    }
    im.count = count;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im);
  }

  // ---------- v12: o que pega fogo além da madeira de antes (fx/fire.js) ----------
  // Fardos de feno na boca da rua (ligam a cerca ao caixote solto e ao alpendre da casa 3), um alpendre
  // de palha nas casas 3 e 4 (o beco entre elas é o salto do fogo de um telhado para o outro) e um
  // telheiro de palha sobre a pilha de caixotes do casarão (junto do terceiro barril de pólvora).
  // Tudo é peça quebrável (mesma malha do v11): queima, escurece e no fim desaba.
  // p.burn: { kind: 'hay' | 'thatch', wall?: { x, y, z, nx, ny, nz } } (fire.js; o resto vem do material)
  {
    let seed3 = 777;
    const rnd3 = () => {
      seed3 = (seed3 + 0x6d2b79f5) | 0;
      let t = Math.imul(seed3 ^ (seed3 >>> 15), 1 | seed3);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const strawM = M('#ffffff', null, 0, { vertexColors: true });
    const cordM = M('#3b3326');
    // fardos de feno: caixa de palha com duas cordas escuras (viram traços)
    const HAY = [[-9.15, 10.85, 0.26], [-11.35, 9.55, 1.4], [-11.35, 7.45, 0]]; // da ponta da cerca ao caixote solto e à quina da casa 3 (em volta da poça)
    // v15: dois fardos junto dos postes do portão, do lado de dentro (na fuga da fase 1 o fogo neles segura os reforços)
    for (const sg of [1.25, 4.75]) { const q = P(sg, 11.45); HAY.push([q.x, q.z, TH]); }
    for (const [x, z, r] of HAY) {
      const pr = prop('hay', 'hay', 0.9, r, [0.62, 0.55, 0.36]);
      pr.burn = { kind: 'hay' };
      const g = tint(new THREE.BoxGeometry(1.0, 0.55, 0.62, 3, 2, 2), '#8c7a48', { noise: 0.3, dark: 0.25, y0: -0.275, h: 0.55, rand: rnd3 });
      pmesh(pr, 'box', g, strawM, x, 0.275, z).rotation.y = r;
      for (const o of [-0.25, 0.25]) {
        const c = pmesh(pr, 'trim', new THREE.BoxGeometry(0.05, 0.57, 0.64), cordM, x + Math.cos(r) * o, 0.276, z - Math.sin(r) * o);
        c.rotation.y = r;
      }
      const c = [x, z, 0.62, 0.6];
      solidCircles.push(c);
      pr.circles.push(c);
    }
    // palha: placa inclinada (alta na parede, baixa na beira), franja de ripas escuras na beira
    function thatch(pr, L, D, x, y, z, along, slope, parent) {
      const g = tint(new THREE.BoxGeometry(along === 'x' ? L : D, 0.13, along === 'x' ? D : L, 6, 1, 3), '#7d6c3e', { noise: 0.34, rand: rnd3 });
      const me = pmesh(pr, 'thatch', g, strawM, x, y, z, parent);
      if (along === 'z') me.rotation.z = -slope; else me.rotation.x = slope;
      return me;
    }
    // alpendre na fachada (x = X0, olhando +x): z0..z1, altura na parede yw, avanço d
    function awning(z0, z1, yw, d) {
      const pr = prop('awning', 'thatch', 3.2, 0, [0.55, 0.49, 0.32]);
      const slope = 0.22, zc = (z0 + z1) / 2, L = z1 - z0;
      const yc = yw - Math.sin(slope) * d / 2;
      pr.burn = { kind: 'thatch', wall: { x: X0 + 0.02, y: yw - 0.35, z: zc, nx: 1, ny: 0, nz: 0 } };
      thatch(pr, L, d, X0 + d / 2, yc, zc, 'z', slope);
      // caibros por baixo (escuros) e a beira
      for (let k = 0; k < 3; k++) {
        const b = pmesh(pr, 'beam', new THREE.BoxGeometry(d, 0.07, 0.07), darkM, X0 + d / 2, yc - 0.1, z0 + 0.25 + k * (L - 0.5) / 2);
        b.rotation.z = -slope;
      }
      pmesh(pr, 'beam', new THREE.BoxGeometry(0.08, 0.08, L), darkM, X0 + d - 0.05, yw - Math.sin(slope) * d - 0.06, zc);
      return pr;
    }
    awning(3.9, 6.9, 2.32, 1.15); //  casa 3 (terraço a 2,8 m)
    awning(10.8, 13.2, 2.22, 1.0); // casa 4 (terraço a 2,45 m)
    // telheiro do casarão: dois postes na frente, palha caindo para a praça (no referencial da casa)
    {
      const pr = prop('shed', 'thatch', 3.2, TH, [0.55, 0.49, 0.32]);
      const s0 = 7.85, s1 = 9.55, t0 = 0.12, t1 = 1.95, yw = 2.55, slope = 0.2;
      const D = t1 - t0, yc = yw - Math.sin(slope) * D / 2;
      const mid = P((s0 + s1) / 2, 0.15);
      pr.burn = { kind: 'thatch', wall: { x: mid.x, y: 1.8, z: mid.z, nx: N.x, ny: 0, nz: N.z } };
      thatch(pr, s1 - s0, D, (s0 + s1) / 2, yc, (t0 + t1) / 2, 'x', slope, frame);
      const yf = yw - Math.sin(slope) * D;
      for (const s of [s0 + 0.12, s1 - 0.12]) {
        pmesh(pr, 'post', new THREE.BoxGeometry(0.12, yf, 0.12), darkM, s, yf / 2, t1 - 0.12, frame);
        const w = P(s, t1 - 0.12), c = [w.x, w.z, 0.22, yf];
        solidCircles.push(c);
        pr.circles.push(c);
      }
      pmesh(pr, 'beam', new THREE.BoxGeometry(s1 - s0, 0.09, 0.09), darkM, (s0 + s1) / 2, yf - 0.02, t1 - 0.12, frame);
    }
  }

  mergeStatic();
  const propsMesh = buildProps();

  // ---------- colisão ----------
  // O casarão é girado: fica só com círculos (paredes e telhado inclinado não
  // são andáveis). As casas da fileira, caixotes, muro, degraus e sacada são
  // caixas (walls/platforms); para o game.js antigo elas também viram círculos.
  const BIG = 99; // altura "infinita": ninguém pula por cima
  // fachada do casarão
  for (let s = HOUSE.s0; s <= HOUSE.s1 + 0.01; s += 0.9) {
    const p = P(s, -0.2);
    solidCircles.push([p.x, p.z, 0.9, BIG]);
  }
  { const p = P(HOUSE.s1 + 0.4, -1.0); solidCircles.push([p.x, p.z, 1.2, BIG]); }
  // laterais e fundo do casarão (antes ninguém chegava lá; agora a rua dá a volta)
  for (let t = -1.1; t >= -HOUSE.depth + 0.19; t -= 0.9) {
    for (const s of [HOUSE.s0 + 0.2, HOUSE.s1 - 0.2]) { const p = P(s, t); solidCircles.push([p.x, p.z, 0.9, BIG]); }
  }
  for (let s = HOUSE.s0; s <= HOUSE.s1 + 0.01; s += 0.9) {
    const p = P(s, -HOUSE.depth + 0.2);
    solidCircles.push([p.x, p.z, 0.9, BIG]);
  }
  // torre do anexo
  { const p = P(5.5, -11.5); solidCircles.push([p.x, p.z, 2.9, BIG]); }
  // postes da varanda
  for (const sp of [-2.45, -0.05, 2.35, 4.75, 7.15]) { const p = P(sp, 1.0); solidCircles.push([p.x, p.z, 0.35, 3.6]); }
  // cerca (com o vão do portão)
  for (let s = FENCE.s0 - 0.5; s <= FENCE.s1 + 0.5; s += 0.9) {
    if (s > FENCE.gate0 + 0.2 && s < FENCE.gate1 - 0.2) continue;
    const p = P(s, T_FENCE + 0.3);
    const c = [p.x, p.z, 0.75, 1.3];
    solidCircles.push(c);
    fenceBays.bayAt(s).pr.circles.push(c); // v11: some junto com o vão
  }
  for (const c of lampCircles) solidCircles.push([c[0], c[1], c[2], 3.3]);

  // área andável no chão (o quadrado do game.js antigo cobre a mesma região)
  const bounds = { minx: -17.5, maxx: 15.5, minz: -15.5, maxz: 21.5 };
  const limit = 21.5;
  // game.js antigo: círculos de verdade + contorno das caixas
  const circles = solidCircles.concat(boxCircles);

  // ---------- pontos de partida ----------
  // herói na boca da rua, olhando para as casas (a praça fica à direita na tela)
  const spawn = { x: -8.4, z: 6.2, face: -Math.PI / 2 - 0.35 };
  // cavalo e inimigos na praça aberta entre o casarão e a cerca
  const ph = P(6.5, 6.5);
  const horseSpawn = { x: ph.x, z: ph.z, face: Math.atan2(-U.x, -U.z) };
  const enemySpawns = [P(-1.0, 7.0), P(3.0, 8.5), P(-5.0, 6.0), P(1.5, 4.2), P(5.5, 9.0)].map((p) => ({ x: p.x, z: p.z }));
  // v11: barris de pólvora (fx/kegs.js): dois juntos na cerca da praça (cadeia, quebram a cerca) e um junto da
  // pilha de caixotes na frente do casarão. Longe da boca da rua (onde o herói começa) e dos caixotes da casa 1.
  const kegSpots = [
    { x: -1.95, z: 7.25, rot: 0.4 }, { x: 0.05, z: 6.75, rot: 1.9 },
    { x: P(7.9, 1.5).x, z: P(7.9, 1.5).z, rot: 2.6 },
  ];

  // v11: volumes para o tiro (raio) além de walls: corpo do casarão e torre (caixas giradas)
  const obbST = (s0, s1, t0, t1, y1, kind) => {
    const c = Math.cos(TH), s = Math.sin(TH), m = P((s0 + s1) / 2, (t0 + t1) / 2);
    return { x: m.x, y: y1 / 2, z: m.z, hx: (s1 - s0) / 2, hy: y1 / 2, hz: (t1 - t0) / 2, c, s, kind };
  };
  const shotBoxes = [
    obbST(HOUSE.s0, HOUSE.s1, -HOUSE.depth, 0, HOUSE.wall, 'adobe'),
    obbST(5.5 - 2.1, 5.5 + 2.1, -11.5 - 2.1, -11.5 + 2.1, 8.5, 'adobe'),
  ];
  const breakables = { mesh: propsMesh, list: props, material: propM };

  return { circles, solidCircles, limit, bounds, platforms, walls, spawn, horseSpawn, enemySpawns, houses, breakables, shotBoxes, kegSpots };
}
