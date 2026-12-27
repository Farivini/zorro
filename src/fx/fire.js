// v12: fogo que se espalha. Também vira letras: as chamas são desenhadas no próprio cenário (a textura
// pequena), então o pipeline escolhe a letra pela luz de cada célula da grade, presa ao mundo, como o resto.
//
// Técnica (a clássica do "fogo de demo", estudada nas peças da biblioteca ascii-magic, MIT; código nosso):
//  - CALOR que sobe e esfria: cada chama é uma plaquinha virada para a câmera (só gira em pé). O shader faz
//    um campo de calor: quente embaixo e no meio, esfriando com a altura, cortado por ruído que corre para
//    cima (as línguas sobem e se quebram) e com a altura de cada língua sorteada por coluna (a borda de cima
//    fica dentada, como no fogo de grade). O calor vira cor: vermelho escuro -> âmbar -> amarelo -> branco
//    amarelado no miolo. No pipeline, o claro vira letra cheia (@ M H #) e a borda vira + = ~ : rala, com a
//    cor apagada do mundo: o miolo fica branco amarelado e as bordas num âmbar apagado (o laranja forte
//    continua só da capa do herói).
//  - Fagulhas (. ' *) subindo na frente, fumaça escura (as mesmas bolhas da explosão) e luz que treme devagar
//    (o tremor rápido fazia as letras do mundo piscarem).
//
// O que espalha (nós de combustível): cada peça de madeira, barril, feno e palha (world.breakables) vira 1 a 3
// nós. Um nó queimando esquenta os nós perto (mais para cima e a favor do vento; a chuva atrasa um pouco);
// quando o calor passa do ponto da peça, ela pega. Cada nó queima um tempo (feno rápido e alto, palha longa);
// a peça escurece e brilha em brasa enquanto queima e, quando todos os nós dela apagam, desaba (pedaços
// pretos) deixando brasa no chão por uns segundos (que ainda espalha) e uma mancha de queimado.
// Explosão perto acende (o que ela quebrou vira brasa acesa no chão); fogo encostado num barril de pólvora
// acende o pavio. Teto de focos (P.maxBurn): com o teto cheio, o que ia pegar espera (o celular aguenta).
//
// Quem se queima: o herói no fogo leva um empurrão e um dano leve (com intervalo); os guardas não entram no
// fogo (F.hazards: círculos que o combate usa para afastá-los) e quem é pego cambaleia e perde vida.
//
// API: createFire(THREE, ctx) -> F
//   F.igniteAt(x, y, z, r?, power?)   acende o que estiver perto (debug/teste e outras fontes)
//   F.ignite(node)                    F.nodes (lista de nós)
//   F.onBlast(info)  F.onBreak(prop)  o game liga nas explosões e quebras do blast
//   F.update(dt)  F.reset()  F.stats()
//   F.lights[0..1] { x, y, z, k, r }   duas luzes do fogo (o game usa dois slots de luz)
//   F.hazards     [[x, z, r], ...]     onde está queimando no chão (reaproveitado)
//   F.enabled
// ctx: { scene, world, blast, kegs, emit, GL, envLayer, groundY(x,z,maxY), right (V3: direita da tela no
//        mundo), toCam (V3: chão na direção da câmera), wind {x,z}, rain() -> 0..1, hero() -> {x,y,z},
//        onHeroBurn(k, dx, dz), onGuardBurn(x, z, r), onEvent(nome, a, b), enabled, params }

export function createFire(THREE, ctx) {
  const P = {
    maxBurn: 14, //       focos queimando ao mesmo tempo (teto para o celular)
    tick: 0.1, //         s entre passos do espalhamento
    rate: 0.42, //        calor por segundo que um nó cheio passa para um vizinho colado
    cool: 0.05, //        calor que um nó perde por segundo quando nada o esquenta
    wind: 0.5, //         quanto o vento ajuda (a favor) ou atrapalha (contra)
    rainK: 0.75, //       espalhamento na chuva
    smoke: 0.9, //        bolhas de fumaça por segundo por nó cheio
    embers: 3.2, //       fagulhas por segundo por nó cheio
    heroCD: 0.9, //       s entre queimaduras do herói
    guardCD: 1.2, //      s entre queimaduras do mesmo guarda
    kegFuse: 1.6, //      s de fogo encostado no barril de pólvora até acender o pavio
    ...(ctx.params || {}),
  };
  const enabled = ctx.enabled !== false && !!ctx.blast;
  const F = { params: P, enabled, nodes: [], lights: [mkL(), mkL()], hazards: [], burning: 0 };
  function mkL() { return { x: 0, y: -50, z: 0, k: 0, r: 6, tx: 0, ty: -50, tz: 0, tk: 0, seed: Math.random() * 9 }; }
  const noop = () => null;
  if (!enabled) {
    Object.assign(F, { igniteAt: noop, ignite: noop, onBlast: noop, onBreak: noop, update: noop, reset: noop, stats: () => ({ burning: 0, nodes: 0, done: 0 }) });
    return F;
  }
  const V3 = THREE.Vector3;
  const scene = ctx.scene, world = ctx.world, B = ctx.blast, GL = ctx.GL;
  const emit = ctx.emit || (() => {});
  const groundY = ctx.groundY || (() => 0);
  const rnd = Math.random; // só visual e o sorteio do espalhamento fica fora (determinístico)
  const ev = (n, a, b) => { if (ctx.onEvent) ctx.onEvent(n, a, b); };
  const WX = ctx.wind ? ctx.wind.x : -0.28, WZ = ctx.wind ? ctx.wind.z : 0.28;
  const WN = Math.hypot(WX, WZ) || 1;
  const right = ctx.right || new V3(1, 0, -1).normalize();
  const toCam = ctx.toCam || new V3(1, 0, 1).normalize();
  let now = 0;

  // ---------------- combustível por material ----------------
  // fuel: s queimando; need: calor para pegar; R: alcance do calor (m); w, h: tamanho da chama (m)
  const FUEL = {
    wood: { fuel: 16, need: 1.0, R: 2.3, w: 1.25, h: 1.9 },
    barrel: { fuel: 18, need: 1.1, R: 2.2, w: 1.15, h: 2.0 },
    hay: { fuel: 12, need: 0.45, R: 3.0, w: 1.6, h: 2.5 },
    thatch: { fuel: 20, need: 0.7, R: 3.3, w: 1.45, h: 2.1 },
    ember: { fuel: 9, need: 0, R: 1.9, w: 0.95, h: 1.05 }, //  brasa no chão (o que desabou ou a explosão quebrou)
    powder: { fuel: 4.5, need: 0, R: 2.1, w: 1.5, h: 1.35 }, // pólvora espalhada do barril
  };

  // ---------------- nós ----------------
  const props = (world.breakables && world.breakables.list) || [];
  const nodes = F.nodes;
  function addNode(o) {
    const n = {
      id: nodes.length, prop: null, kind: 'wood', x: 0, y: 0, z: 0, gy: 0, heat: 0, st: 0, t: 0, fuel: 10, need: 1, R: 2,
      w: 1, h: 1, push: 0.2, I: 0, seed: rnd(), slot: -1, ground: true, emb: 0, smk: 0, dyn: false, recv: false, ...o,
    };
    nodes.push(n);
    return n;
  }
  for (const p of props) {
    const kind = p.mat === 'hay' ? 'hay' : p.mat === 'thatch' ? 'thatch' : p.mat === 'wood' ? 'wood' : p.mat === 'barrel' ? 'barrel' : null;
    if (!kind) continue;
    const f = FUEL[kind], o = p.obb;
    // eixo comprido da peça no mundo (a caixa da peça está no giro dela: x local = (c, -s), z local = (s, c))
    const alongX = o.hx >= o.hz, L = alongX ? o.hx : o.hz;
    const ax = alongX ? o.c : o.s, az = alongX ? -o.s : o.c;
    const cnt = kind === 'thatch' ? 3 : L > 0.75 ? 2 : 1;
    const thatch = kind === 'thatch';
    p.fireNodes = [];
    for (let k = 0; k < cnt; k++) {
      const u = cnt === 1 ? 0 : (k / (cnt - 1) - 0.5) * 2 * L * 0.62;
      const x = o.x + ax * u, z = o.z + az * u;
      // palha: a chama nasce em cima da placa; o resto, da metade de baixo da peça
      const y = thatch ? o.y + o.hy * (p.type === 'shed' ? 0.85 : 0.2) : o.y - o.hy * 0.45;
      const gy = groundY(x, z, o.y + o.hy + 0.2);
      const w = Math.min(f.w, (2 * L) / cnt + 0.7);
      const n = addNode({
        prop: p, kind, x, y: thatch ? y : Math.max(gy, y), z, gy, fuel: f.fuel * (0.9 + 0.2 * ((k * 0.37 + p.id * 0.61) % 1)),
        need: f.need, R: f.R, w, h: f.h, push: Math.max(o.hx, o.hz) * 0.25 + Math.min(o.hx, o.hz) + 0.12, ground: !thatch,
      });
      p.fireNodes.push(n);
    }
  }
  const NFIX = nodes.length;
  // brasas no chão: vagas fixas reaproveitadas
  const NDYN = 12;
  for (let i = 0; i < NDYN; i++) addNode({ dyn: true, st: 2, kind: 'ember' });

  // ---------------- chamas (uma malha, uma plaquinha por vaga) ----------------
  const MAXQ = P.maxBurn;
  const corner = new Float32Array(MAXQ * 4 * 2), aFire = new Float32Array(MAXQ * 4 * 4), aDim = new Float32Array(MAXQ * 4 * 4);
  const idx = new Uint16Array(MAXQ * 6);
  for (let q = 0; q < MAXQ; q++) {
    const c = [-1, 0, 1, 0, 1, 1, -1, 1];
    for (let j = 0; j < 8; j++) corner[q * 8 + j] = c[j];
    const b = q * 4;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], q * 6);
    for (let j = 0; j < 4; j++) aFire[(b + j) * 4 + 1] = -100;
  }
  const qGeo = new THREE.BufferGeometry();
  qGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXQ * 4 * 3), 3));
  qGeo.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  qGeo.setAttribute('aFire', new THREE.BufferAttribute(aFire, 4));
  qGeo.setAttribute('aDim', new THREE.BufferAttribute(aDim, 4));
  qGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  const qMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uRight: { value: right.clone() }, uToCam: { value: toCam.clone() } },
    vertexShader: `
      attribute vec2 aCorner; attribute vec4 aFire; attribute vec4 aDim;
      uniform vec3 uRight; uniform vec3 uToCam;
      varying vec2 vC; varying float vI; varying float vSeed; varying float vCols;
      void main(){
        vC = aCorner; vI = aFire.w; vSeed = aDim.z; vCols = max(1.0, aDim.x * 2.2);
        float hh = aDim.y * (0.55 + 0.45 * min(aFire.w, 1.0));
        vec3 p = aFire.xyz + uToCam * aDim.w + uRight * (aCorner.x * aDim.x * 0.5) + vec3(0.0, aCorner.y * hh, 0.0);
        if (aFire.w < 0.003) p.y = -100.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vC; varying float vI; varying float vSeed; varying float vCols;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main(){
        float t = uTime + vSeed * 17.0;
        float y = vC.y;
        // balanço que cresce com a altura
        float x = vC.x + sin(t * 2.3 + y * 3.5 + vSeed * 6.0) * 0.1 * y;
        // altura de cada língua sorteada por coluna (borda de cima dentada, como no fogo de grade)
        float top = 0.5 + 0.5 * vn(vec2(x * vCols + vSeed * 9.0, t * 1.6));
        // corpo: largo embaixo, fino em cima
        float wprof = mix(1.0, 0.22, pow(y, 1.15));
        float e = 1.0 - abs(x) / wprof;
        // ruído correndo para cima (duas oitavas): as línguas sobem e se quebram
        float n = vn(vec2(x * vCols * 1.6, y * 3.4 - t * 3.1)) * 0.62 + vn(vec2(x * vCols * 3.3 + 3.1, y * 6.8 - t * 5.4)) * 0.38;
        // esfria com a altura; brasa na base
        float heat = (e * 1.2 - (y / top) * 0.95 + (n - 0.5) * 0.95 + 0.12 * (1.0 - smoothstep(0.0, 0.16, y))) * vI;
        if (heat < 0.07) discard;
        // cor pelo calor (linear; o pipeline passa para tela): só o miolo chega no branco amarelado, o resto
        // fica abaixo do brilho que vira halo (senão a chama vira uma bola de luz borrada)
        vec3 c0 = vec3(0.14, 0.03, 0.008), c1 = vec3(0.5, 0.14, 0.03), c2 = vec3(0.86, 0.44, 0.11), c3 = vec3(1.0, 0.93, 0.74);
        vec3 c = heat < 0.28 ? mix(c0, c1, heat / 0.28) : heat < 0.72 ? mix(c1, c2, (heat - 0.28) / 0.44) : mix(c2, c3, min(1.0, (heat - 0.72) / 0.32));
        gl_FragColor = vec4(c, smoothstep(0.07, 0.24, heat));
      }`,
    transparent: true,
    depthWrite: false,
  });
  const quads = new THREE.Mesh(qGeo, qMat);
  quads.frustumCulled = false;
  quads.layers.set(ctx.envLayer);
  quads.renderOrder = 2;
  quads.visible = false;
  scene.add(quads);
  const slots = new Array(MAXQ).fill(null);
  let qDirty = false;
  function writeSlot(q, n) {
    const b = q * 4;
    for (let j = 0; j < 4; j++) {
      const i = (b + j) * 4;
      if (n) {
        aFire[i] = n.x; aFire[i + 1] = n.y; aFire[i + 2] = n.z; aFire[i + 3] = n.I;
        aDim[i] = n.w; aDim[i + 1] = n.h; aDim[i + 2] = n.seed; aDim[i + 3] = n.push;
      } else { aFire[i + 1] = -100; aFire[i + 3] = 0; }
    }
    qDirty = true;
  }

  // ---------------- madeira escurecendo e brilho de brasa ----------------
  const pMesh = world.breakables ? world.breakables.mesh : null;
  const colA = pMesh ? pMesh.geometry.attributes.color : null, emiA = pMesh ? pMesh.geometry.attributes.aEmi : null;
  const col0 = colA ? colA.array.slice() : null, emi0 = emiA ? emiA.array.slice() : null;
  const charred = new Set(); // peças com cor mexida (para o reset)
  function tintProp(p, ch, glow) {
    if (!colA || p.v0 == null) return;
    const ca = colA.array, ea = emiA.array, k = 1 - 0.82 * ch;
    for (let v = p.v0; v < p.v1; v++) {
      const i = v * 3;
      ca[i] = col0[i] * k; ca[i + 1] = col0[i + 1] * k; ca[i + 2] = col0[i + 2] * k;
      ea[i] = emi0[i] + 0.55 * glow; ea[i + 1] = emi0[i + 1] + 0.15 * glow; ea[i + 2] = emi0[i + 2] + 0.03 * glow;
    }
    colA.addUpdateRange(p.v0 * 3, (p.v1 - p.v0) * 3); colA.needsUpdate = true;
    emiA.addUpdateRange(p.v0 * 3, (p.v1 - p.v0) * 3); emiA.needsUpdate = true;
    charred.add(p);
  }
  // pedaços pretos: escurece as malhas da peça antes de quebrar (os pedaços saem delas)
  function charParts(p) {
    if (!p.col0) p.col0 = p.col.slice();
    p.col = [p.col0[0] * 0.22, p.col0[1] * 0.2, p.col0[2] * 0.18];
    for (const q of p.parts) {
      const a = q.geo.attributes.color;
      if (!q.c0) q.c0 = a.array.slice();
      for (let i = 0; i < a.array.length; i++) a.array[i] = q.c0[i] * 0.2;
      const e = q.geo.attributes.aEmi;
      if (e) { if (!q.e0) q.e0 = e.array.slice(); for (let i = 0; i < e.array.length; i += 3) { e.array[i] = 0.12; e.array[i + 1] = 0.025; e.array[i + 2] = 0.005; } }
    }
    p.chunks = null; p.whole = null; // refaz os pedaços com a cor queimada
    charred.add(p);
  }
  function uncharProps() {
    for (const p of props) p.fireBurnt = false;
    for (const p of charred) {
      if (p.col0) p.col = p.col0.slice();
      for (const q of p.parts) {
        if (q.c0) q.geo.attributes.color.array.set(q.c0);
        if (q.e0) q.geo.attributes.aEmi.array.set(q.e0);
      }
      if (p.col0 || p.parts.some((q) => q.c0)) { p.chunks = null; p.whole = null; }
    }
    charred.clear();
    if (colA) { colA.array.set(col0); colA.clearUpdateRanges(); colA.needsUpdate = true; emiA.array.set(emi0); emiA.clearUpdateRanges(); emiA.needsUpdate = true; }
  }

  // ---------------- pegar, queimar, apagar ----------------
  function ignite(n) {
    if (!n || n.st !== 0) return false;
    if (n.prop && n.prop.broken) { n.st = 2; return false; }
    if (F.burning >= P.maxBurn) { n.heat = Math.min(n.heat, n.need * 0.98); return false; }
    let q = slots.indexOf(null);
    if (q < 0) return false;
    slots[q] = n; n.slot = q;
    n.st = 1; n.t = 0; n.I = 0; n.emb = rnd(); n.smk = rnd();
    F.burning++;
    writeSlot(q, n);
    ev('pegou', n.id, n.kind);
    return true;
  }
  function release(n) {
    if (n.slot >= 0) { slots[n.slot] = null; writeSlot(n.slot, null); n.slot = -1; }
    if (n.st === 1) F.burning--;
    n.st = 2; n.I = 0;
  }
  // brasa acesa no chão (vaga reaproveitada; a mais fraca sai se precisar)
  function ember(x, z, kind, fuel, scale) {
    let best = null;
    for (let i = NFIX; i < nodes.length; i++) { const n = nodes[i]; if (n.st !== 1) { best = n; break; } }
    if (!best) return null;
    const f = FUEL[kind || 'ember'];
    const gy = groundY(x, z, 2);
    Object.assign(best, { kind: kind || 'ember', x, z, gy, y: gy, heat: 0, st: 0, fuel: fuel || f.fuel * (0.8 + 0.4 * rnd()), need: 0, R: f.R, w: f.w * (scale || 1), h: f.h * (scale || 1), push: 0.15, seed: rnd(), ground: true, prop: null });
    return ignite(best) ? best : (best.st = 2, null);
  }
  function burnOut(n) {
    const p = n.prop;
    release(n);
    if (!p) return;
    if (p.fireNodes.some((m) => m.st === 1)) return;
    if (p.broken) return;
    // o fogo corre pela peça: o que dela ainda não pegou pega agora (se o teto deixar)
    let more = false;
    for (const m of p.fireNodes) if (m.st === 0) { m.heat = m.need; if (ignite(m)) more = true; }
    if (more) return;
    p.fireBurnt = true;
    // peça apagou: desaba em pedaços pretos e deixa brasa e queimado
    charParts(p);
    tintProp(p, 1, 0);
    B.breakProp(p, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2, 0.12);
    const o = p.obb;
    if (p.burn && p.burn.wall) {
      const w = p.burn.wall;
      B.addDecal(w, { x: w.nx, y: w.ny, z: w.nz }, 1.1, 2);
      // a palha cai e continua queimando no chão
      for (const m of p.fireNodes) ember(m.x + toCam.x * 0.25, m.z + toCam.z * 0.25, 'ember', 6 + rnd() * 3, 0.9);
    } else {
      const gy = groundY(o.x, o.z, o.y + o.hy);
      B.addDecal({ x: o.x, y: gy, z: o.z }, { x: 0, y: 1, z: 0 }, Math.max(o.hx, o.hz) + 0.45, 2);
      ember(o.x, o.z, 'ember', 5 + rnd() * 3, 0.85);
    }
    ev('desabou', p.id, p.type);
  }

  // ---------------- explosão e quebra ----------------
  const recent = [];
  F.onBreak = function (p) {
    if (!p || !p.fireNodes || p.fireBurnt) return;
    const lit = p.fireNodes.some((n) => n.st === 1);
    for (const n of p.fireNodes) { if (n.st === 1) release(n); else n.st = 2; }
    if (lit) ember(p.obb.x, p.obb.z, 'ember', 6 + rnd() * 3, 0.9); // quebrou queimando: o fogo vai para o chão
    else recent.push(p);
  };
  F.onBlast = function (info) {
    if (!info) return;
    const R = info.radius * 1.25, pw = info.power == null ? 1 : info.power;
    // o que ela quebrou vira brasa acesa no chão
    for (const p of recent) {
      const d = Math.hypot(p.obb.x - info.x, p.obb.z - info.z);
      if (d < R && pw > 0.5) ember(p.obb.x, p.obb.z, 'ember', 6 + rnd() * 4, 1);
    }
    recent.length = 0;
    // pólvora espalhada no chão do barril
    if (pw >= 0.9) ember(info.x, info.z, 'powder', 4 + rnd() * 1.5, 1.1);
    // esquenta o que está perto (perto pega na hora)
    for (let i = 0; i < NFIX; i++) {
      const n = nodes[i];
      if (n.st !== 0) continue;
      const d = Math.hypot(n.x - info.x, (n.y - info.y) * 0.7, n.z - info.z);
      if (d >= R) continue;
      n.heat += 2.4 * pw * (1 - d / R) + 0.2;
      if (n.heat >= n.need) ignite(n);
    }
  };
  F.igniteAt = function (x, y, z, r, power) {
    const R = r || 1.2;
    let got = 0;
    for (let i = 0; i < NFIX; i++) {
      const n = nodes[i];
      if (n.st !== 0) continue;
      if (Math.hypot(n.x - x, n.y - y, n.z - z) < R) { n.heat = Math.max(n.heat, n.need); if (ignite(n)) got++; }
    }
    if (!got && power) { if (ember(x, z, 'ember', 6, 1)) got++; }
    return got;
  };
  F.ignite = (n) => ignite(n);

  // ---------------- quadro ----------------
  let acc = 0, tintAcc = 0, heroCD = 0;
  const kegHeat = new Map(), kegBack = new Map();
  const guardCDs = new Map();
  F.update = function (dt) {
    if (!(dt > 0)) return;
    now += dt;
    qMat.uniforms.uTime.value = now;
    recent.length = 0; // quebras de golpe ou tiro (não de explosão) não acendem nada
    // queima: intensidade sobe em ~1,4 s, segura e cai no último terço
    for (const n of nodes) {
      if (n.st !== 1) continue;
      // a peça quebrou sem passar pelo onBreak (o caixote de cima cai junto com o de baixo): o fogo vai
      // para o chão onde ela estava, em vez de ficar parado no ar
      if (n.prop && n.prop.broken) {
        const p = n.prop, lit = !p.fireBurnt;
        for (const m of p.fireNodes) { if (m.st === 1) release(m); else m.st = 2; }
        if (lit) { p.fireBurnt = true; ember(p.obb.x, p.obb.z, 'ember', 6 + rnd() * 3, 0.9); }
        continue;
      }
      n.t += dt;
      const f = n.t / n.fuel;
      if (f >= 1) { burnOut(n); continue; }
      const up = Math.min(1, n.t / 1.4);
      n.I = up * up * (3 - 2 * up) * (f < 0.62 ? 1 : 1 - ((f - 0.62) / 0.38) * 0.8) * (n.kind === 'powder' ? 1.15 : 1);
      if (n.slot >= 0) {
        const b = n.slot * 4;
        for (let j = 0; j < 4; j++) aFire[(b + j) * 4 + 3] = n.I;
        qDirty = true;
      }
      // fumaça escura subindo e fagulhas na frente
      n.smk -= dt * P.smoke * n.I;
      if (n.smk <= 0) {
        n.smk += 1;
        const p = B.puff(1, n.x + (rnd() - 0.5) * n.w * 0.5, n.y + n.h * (0.7 + 0.3 * rnd()), n.z, WX * 0.5, 0.7 + rnd() * 0.5, WZ * 0.5,
          2.6 + rnd() * 1.4, 0.35 + 0.2 * n.w, 1.0 + 0.6 * n.w, 0.1 + rnd() * 0.06, 0.7);
        if (p) p.rise = 0.7 + rnd() * 0.4;
      }
      n.emb -= dt * P.embers * n.I;
      while (n.emb <= 0) {
        n.emb += 1;
        const a = rnd() * Math.PI * 2, s = 0.25 + rnd() * 0.5, g = rnd();
        emit({ x: n.x + (rnd() - 0.5) * n.w * 0.7, y: n.y + n.h * (0.3 + 0.5 * rnd()), z: n.z, vx: Math.cos(a) * s + WX, vy: 1.4 + rnd() * 1.6, vz: Math.sin(a) * s + WZ,
          max: 0.7 + rnd() * 0.8, size: 0.13 + rnd() * 0.06, r: 0.95, gr: 0.72 + 0.18 * g, b: 0.42 + 0.2 * g, glyph: g < 0.5 ? GL.dot : g < 0.85 ? GL.tick : GL.star, grav: -0.04 });
      }
    }
    if (qDirty) {
      qDirty = false;
      quads.visible = F.burning > 0;
      qGeo.attributes.aFire.needsUpdate = true;
      qGeo.attributes.aDim.needsUpdate = true;
    }
    // espalha (passo fixo: o mesmo resultado em qualquer taxa de quadros)
    acc += dt;
    while (acc >= P.tick) { acc -= P.tick; spread(P.tick); }
    // madeira escurecendo e brasa (5 vezes por segundo)
    tintAcc += dt;
    if (tintAcc >= 0.2) {
      tintAcc = 0;
      for (const p of props) {
        if (!p.fireNodes || p.broken) continue;
        let ch = 0, gl = 0, any = false;
        for (const n of p.fireNodes) { if (n.st === 1) { any = true; ch = Math.max(ch, n.t / n.fuel); gl = Math.max(gl, n.I); } else if (n.st === 2) ch = Math.max(ch, 1); }
        if (any) tintProp(p, Math.min(1, ch * 1.15), gl * (0.6 + 0.4 * Math.sin(now * 3 + p.id)));
      }
    }
    hazards();
    lights(dt);
  };

  function spread(tk) {
    const rk = ctx.rain ? 1 - (1 - P.rainK) * Math.min(1, ctx.rain()) : 1;
    for (let i = 0; i < NFIX; i++) nodes[i].recv = false;
    for (const b of nodes) {
      if (b.st !== 1 || b.I < 0.05) continue;
      for (let i = 0; i < NFIX; i++) {
        const n = nodes[i];
        if (n.st !== 0) continue;
        const dx = n.x - b.x, dz = n.z - b.z, dy = n.y - b.y;
        const dh = Math.hypot(dx, dz);
        // o fogo sobe: o que está em cima pega mais fácil, o que está embaixo, mais difícil
        const d = dh + (dy > 0 ? dy * 0.35 : -dy * 1.1);
        if (d >= b.R) continue;
        const w = 1 - (d / b.R) * (d / b.R);
        const wind = dh > 0.1 ? 1 + P.wind * ((dx * WX + dz * WZ) / (dh * WN)) : 1;
        n.heat += tk * P.rate * w * b.I * wind * rk;
        n.recv = true;
      }
    }
    for (let i = 0; i < NFIX; i++) {
      const n = nodes[i];
      if (n.st !== 0) continue;
      if (n.prop && n.prop.broken) { n.st = 2; continue; }
      if (!n.recv) n.heat = Math.max(0, n.heat - tk * P.cool);
      else if (n.heat >= n.need) ignite(n);
    }
    // barril de pólvora com fogo encostado: acende o pavio
    const KG = ctx.kegs;
    if (KG && KG.list) {
      for (const k of KG.list) {
        if (k.state !== 'ok' && k.state !== 'aberto') { kegHeat.delete(k); kegBack.set(k, -1); continue; }
        // barril que acabou de voltar (os guardas voltaram): uns segundos sem pegar do fogo que ainda queima ali
        if (kegBack.get(k) === -1) kegBack.set(k, now + 8);
        if (now < (kegBack.get(k) || 0)) continue;
        let hot = false;
        for (const b of nodes) {
          if (b.st !== 1 || b.I < 0.45) continue;
          if (Math.hypot(b.x - k.x, b.z - k.z) < 0.5 + b.w * 0.5 + 0.35 && b.y < (k.gy || 0) + 1.6) { hot = true; break; }
        }
        const h = (kegHeat.get(k) || 0) + (hot ? tk : -tk * 0.5);
        if (h >= P.kegFuse) { kegHeat.delete(k); KG.ignite(k); ev('barril-no-fogo', k.i); } else kegHeat.set(k, Math.max(0, h));
      }
    }
  }

  // onde queima no chão: o combate afasta os guardas; herói e guardas dentro se queimam
  const tmpD = { x: 0, z: 0 };
  function hazards() {
    const H = F.hazards;
    H.length = 0;
    const hp = ctx.hero ? ctx.hero() : null;
    let hb = null, hbk = 0;
    for (const n of nodes) {
      if (n.st !== 1 || !n.ground || n.I < 0.3) continue;
      const r = n.w * 0.5 + 0.2;
      if (!n.haz) n.haz = [0, 0, 0];
      n.haz[0] = n.x; n.haz[1] = n.z; n.haz[2] = r;
      H.push(n.haz);
      // guarda: mesma força em que a chama começa a afastá-lo (senão ele sai antes de se queimar)
      if (ctx.onGuardBurn) ctx.onGuardBurn(n.x, n.z, r + 0.15);
      if (n.I < 0.45) continue;
      if (hp && hp.y < n.y + 1.3 && hp.y > n.y - 0.9) {
        const dx = hp.x - n.x, dz = hp.z - n.z, d = Math.hypot(dx, dz);
        if (d < r + 0.25 && n.I > hbk) { hbk = n.I; hb = n; tmpD.x = d > 1e-3 ? dx / d : 1; tmpD.z = d > 1e-3 ? dz / d : 0; }
      }
    }
    if (hb && now >= heroCD && ctx.onHeroBurn) {
      heroCD = now + P.heroCD;
      ctx.onHeroBurn(0.32 * Math.min(1, hbk), tmpD.x, tmpD.z);
      for (let i = 0; i < 6; i++) {
        const a = rnd() * Math.PI * 2;
        emit({ x: hp.x, y: hp.y + 0.5 + rnd() * 0.6, z: hp.z, vx: Math.cos(a) * 1.2, vy: 1 + rnd() * 1.5, vz: Math.sin(a) * 1.2, max: 0.4, size: 0.16, r: 1, gr: 0.85, b: 0.55, glyph: GL.star, grav: 0.2 });
      }
      ev('herói-queimou', hb.id);
    }
  }
  F.guardCD = function (e) { // o combate pergunta se já pode queimar este guarda de novo
    const t = guardCDs.get(e) || -9;
    if (now - t < P.guardCD) return false;
    guardCDs.set(e, now);
    return true;
  };

  // duas luzes: o foco mais forte (com os vizinhos) e o mais forte longe dele
  let pickAcc = 1, pk0 = null, pk1 = null, ps0 = 0, ps1 = 0;
  function lights(dt) {
    // escolhe os focos 5 vezes por segundo (a luz desliza até eles a cada quadro)
    pickAcc += dt;
    if (pickAcc >= 0.2) { pickAcc = 0; pickLights(); }
    const pick = [[pk0 && pk0.st === 1 ? pk0 : null, ps0], [pk1 && pk1.st === 1 ? pk1 : null, ps1]];
    for (let i = 0; i < 2; i++) {
      const L = F.lights[i], [n, s] = pick[i];
      if (n) { L.tx = n.x + toCam.x * 0.4; L.ty = n.y + n.h * 0.55; L.tz = n.z + toCam.z * 0.4; L.tk = Math.min(1.25, 0.45 + 0.35 * s) * Math.min(1, n.I * 1.5); }
      else L.tk = 0;
      const a = Math.min(1, dt * 3);
      if (L.k < 0.02 && L.tk > 0) { L.x = L.tx; L.y = L.ty; L.z = L.tz; }
      L.x += (L.tx - L.x) * a; L.y += (L.ty - L.y) * a; L.z += (L.tz - L.z) * a;
      // tremor lento e pequeno (o rápido fazia as letras do mundo piscarem)
      const fl = 1 + 0.12 * (Math.sin(now * 3.1 + L.seed) * 0.6 + Math.sin(now * 5.3 + L.seed * 2) * 0.4);
      L.k += (L.tk * fl - L.k) * Math.min(1, dt * 4);
      L.r = 3.6 + 1.8 * Math.min(1, L.tk);
    }
  }
  function pickLights() {
    let b0 = null, s0 = 0, b1 = null, s1 = 0;
    for (const n of nodes) {
      if (n.st !== 1) continue;
      let s = n.I;
      for (const m of nodes) if (m !== n && m.st === 1 && Math.abs(m.x - n.x) < 2.5 && Math.abs(m.z - n.z) < 2.5) s += m.I * 0.5;
      if (s > s0) { b1 = b0; s1 = s0; b0 = n; s0 = s; } else if (s > s1) { b1 = n; s1 = s; }
    }
    if (b1 && b0 && Math.hypot(b1.x - b0.x, b1.z - b0.z) < 3) {
      // o segundo tem que ficar longe do primeiro
      b1 = null; s1 = 0;
      for (const n of nodes) {
        if (n.st !== 1 || Math.hypot(n.x - b0.x, n.z - b0.z) < 3) continue;
        if (n.I > s1) { b1 = n; s1 = n.I; }
      }
    }
    pk0 = b0; ps0 = s0; pk1 = b1; ps1 = s1;
  }

  F.reset = function () {
    for (const n of nodes) { if (n.slot >= 0) { slots[n.slot] = null; writeSlot(n.slot, null); } n.slot = -1; n.heat = 0; n.t = 0; n.I = 0; n.st = n.dyn ? 2 : 0; }
    F.burning = 0;
    F.hazards.length = 0;
    for (const L of F.lights) { L.k = 0; L.tk = 0; }
    pk0 = pk1 = null; pickAcc = 1;
    recent.length = 0;
    kegHeat.clear(); kegBack.clear(); guardCDs.clear();
    uncharProps();
    quads.visible = false;
    qGeo.attributes.aFire.needsUpdate = true;
  };
  F.stats = function () {
    let done = 0, dyn = 0;
    for (let i = 0; i < NFIX; i++) if (nodes[i].st === 2) done++;
    for (let i = NFIX; i < nodes.length; i++) if (nodes[i].st === 1) dyn++;
    return { burning: F.burning, nodes: NFIX, done, embers: dyn };
  };
  F._debug = { quads, slots, FUEL, NFIX };
  return F;
}
