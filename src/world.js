// Cenário: casarão comprido numa vila à noite, inspirado no plano aberto do
// vídeo de referência. Fachada cinza-azulada com janelas em arco acesas
// (laranja, com caixilho em cruz lilás), telhado com beiral claro, caminho de
// pedra na frente, cerca roxa com postes de luz quente, árvore de copa teal e
// grama densa cobrindo o resto do chão.
//
// Tudo é geometria simples com MeshLambertMaterial (luz e cor normais) na
// layer do cenário; o pipeline de letras transforma isso em ASCII depois.
// Para o celular: poucos materiais (reaproveitados), cor por vértice para
// variar o tom, a grama é um único InstancedMesh, nenhuma sombra/textura.
//
// ctx: { THREE, scene, layer, addLight(x,y,z, raio, força, tremor, cor) }
// retorna { circles: [[x,z,r]], limit }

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
      scene.add(me);
    }
  }
  // pinta a geometria com uma cor por vértice (mais escuro embaixo, ruído leve)
  function tint(geo, base, opt = {}) {
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const b = new THREE.Color(base);
    for (let i = 0; i < n; i++) {
      const y = geo.attributes.position.getY(i);
      let k = 1 + (rnd() - 0.5) * (opt.noise || 0);
      if (opt.dark) k *= 1 - opt.dark * Math.max(0, Math.min(1, 1 - (y - (opt.y0 || 0)) / (opt.h || 1)));
      c.copy(b).multiplyScalar(k);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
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
  const T_FENCE = 11.3;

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
    mesh(geo, M('#ffffff', null, 0, { vertexColors: true }));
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
    mesh(geo, M('#ffffff', null, 0, { vertexColors: true }), -0.5, 0.012, Dp / 2 - 0.2, frame);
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
    const archGeo = (w, h) => {
      const s = new THREE.Shape();
      const r = w / 2;
      s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r);
      s.absarc(0, h - r, r, 0, Math.PI, false);
      s.lineTo(-r, 0);
      return new THREE.ShapeGeometry(s, 8);
    };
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

  // ---------- cerca roxa entre o pátio e a grama ----------
  const fenceM = M('#8572c8', '#2e2460', 0.45);
  const capM = M('#3a2008', '#ffc070', 1.3);
  {
    const s0 = -13, s1 = 13;
    const postG = new THREE.BoxGeometry(0.16, 1.15, 0.16);
    const capG = new THREE.BoxGeometry(0.2, 0.16, 0.2);
    const balG = new THREE.BoxGeometry(0.05, 0.8, 0.05);
    for (let s = s0; s <= s1 + 0.01; s += 2.0) {
      mesh(postG, fenceM, s, 0.575, T_FENCE, frame);
      mesh(capG, capM, s, 1.22, T_FENCE, frame);
    }
    // balaústres finos entre os postes
    for (let s = s0 + 0.33; s < s1; s += 0.33) {
      if (Math.abs(((s - s0) % 2.0)) < 0.1) continue;
      mesh(balG, fenceM, s, 0.45, T_FENCE, frame);
    }
    // corrimãos
    mesh(new THREE.BoxGeometry(s1 - s0, 0.08, 0.1), fenceM, 0, 0.98, T_FENCE, frame);
    mesh(new THREE.BoxGeometry(s1 - s0, 0.06, 0.08), fenceM, 0, 0.18, T_FENCE, frame);
  }

  // ---------- lampiões ----------
  const postM = M('#4c4856');
  const lampM = M('#3a2008', '#ffc070', 2.6);
  const LAMPS = [[-5.2, 2.4], [6.6, 2.6], [-2.4, 10.5]];
  const lampCircles = [];
  LAMPS.forEach(([s, t]) => {
    const p = P(s, t);
    mesh(new THREE.CylinderGeometry(0.07, 0.11, 2.7, 8), postM, p.x, 1.35, p.z);
    mesh(new THREE.BoxGeometry(0.34, 0.42, 0.34), lampM, p.x, 2.88, p.z);
    mesh(new THREE.ConeGeometry(0.3, 0.25, 4), postM, p.x, 3.22, p.z).rotation.y = Math.PI / 4;
    lampCircles.push([p.x, p.z, 0.4]);
  });

  // ---------- luzes pontuais (máx. 9) ----------
  // 4 janelas iluminam a fachada e o caminho, 3 lampiões, 2 postes da cerca
  [-4.2, 0.6, 5.4].forEach((s) => {
    const p = P(s, 1.3);
    addLight(p.x, 1.9, p.z, 4.2, 0.45, 0.04, '#ffa04a');
  });
  {
    const p = P(10.1, -3.7); // janela da empena
    addLight(p.x, 2.0, p.z, 3.5, 0.5, 0.04, '#ffa04a');
  }
  LAMPS.forEach(([s, t]) => {
    const p = P(s, t);
    addLight(p.x, 2.85, p.z, 5.0, 0.55, 0.1, '#ffae55');
  });
  [3.0, 9.0].forEach((s) => {
    const p = P(s, T_FENCE);
    addLight(p.x, 1.4, p.z, 2.4, 0.3, 0.08, '#ffb060');
  });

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
    [P(-7.3, -0.4), 1.4],
    [P(-13.5, 7.0), 1.0],
    [P(12.5, 1.5), 1.1],
    [P(-6.0, -9.5), 1.3],
    [P(1.0, -10.5), 1.2],
    [P(-9.0, 17.5), 1.1],
    [P(17.0, 19.0), 1.0],
    [P(16.0, 9.0), 1.2],
  ];
  TREES.forEach(([p, sc]) => tree(p.x, p.z, sc));

  // ---------- arbustos e flores além da cerca ----------
  {
    const bushM = M('#ffffff', null, 0, { vertexColors: true });
    const g0 = new THREE.IcosahedronGeometry(0.55, 0);
    for (let i = 0; i < 18; i++) {
      const s = -16 + rnd() * 32, t = T_FENCE + 1.5 + rnd() * 9;
      const p = P(s, t);
      const g = tint(g0.clone(), rnd() < 0.5 ? '#4b7a6c' : '#5a6650', { noise: 0.5 });
      const b = mesh(g, bushM, p.x, 0.3, p.z);
      b.scale.set(0.8 + rnd(), 0.6 + rnd() * 0.5, 0.8 + rnd());
    }
    // florzinhas amarelas (pontos quentes, sem luz própria)
    const flowerG = new THREE.BoxGeometry(0.12, 0.12, 0.12);
    const flowerM = M('#5a4010', '#e8b860', 0.55);
    for (let i = 0; i < 26; i++) {
      const s = -15 + rnd() * 30, t = T_FENCE + 1 + rnd() * 10;
      const p = P(s, t);
      mesh(flowerG, flowerM, p.x, 0.25, p.z);
    }
  }

  // ---------- caixotes e barril junto da parede ----------
  {
    const crateM = M('#6e5d48');
    [[8.6, 0.7, 0.9], [9.1, 1.5, 0.7], [8.7, 0.75, 0.6, 0.9], [-5.0, 0.6, 0.8]].forEach(([s, t, sz, y]) => {
      const p = P(s, t);
      mesh(new THREE.BoxGeometry(sz, sz, sz), crateM, p.x, (y || 0) + sz / 2, p.z).rotation.y = s;
    });
    const p = P(-1.6, 0.6);
    mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.95, 12), crateM, p.x, 0.475, p.z);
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
    const gm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const R = 26;
    const want = 11500;
    const im = new THREE.InstancedMesh(g, gm, want);
    im.layers.set(layer);
    im.frustumCulled = false;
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

  mergeStatic();

  // ---------- colisão ----------
  // fachada e cerca bloqueiam com fileiras de círculos (só onde cabem no quadrado andável)
  const limit = 7.1;
  const circles = [];
  const inside = (p) => Math.abs(p.x) < limit + 1 && Math.abs(p.z) < limit + 1;
  for (let s = HOUSE.s0; s <= HOUSE.s1 + 0.01; s += 0.9) {
    const p = P(s, -0.2);
    if (inside(p)) circles.push([p.x, p.z, 0.9]);
  }
  { const p = P(HOUSE.s1 + 0.4, -1.0); if (inside(p)) circles.push([p.x, p.z, 1.2]); }
  // postes da varanda
  for (const sp of [-2.45, -0.05, 2.35, 4.75, 7.15]) { const p = P(sp, 1.0); if (inside(p)) circles.push([p.x, p.z, 0.35]); }
  for (let s = -14; s <= 14; s += 0.9) {
    const p = P(s, T_FENCE + 0.3);
    if (inside(p)) circles.push([p.x, p.z, 0.75]);
  }
  return { circles: circles.concat(lampCircles), limit };
}
