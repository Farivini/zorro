// v11 (parte 2): barris de pólvora. Também viram letras como o resto do cenário (layer do cenário).
//
// Barril escuro de aduelas com dois aros e uma faixa clara pintada no meio (a marca dele; nada de letra).
// O que acende:
//   - bala de escopeta no barril: estoura na hora
//   - espada: 2 golpes ABREM o barril (ele tomba um pouco e a pólvora escorre num rastro de '.' e ':'
//     no chão, uns 3,5 m para longe de quem bateu); mais um golpe no barril aberto solta faísca no aro e
//     acende na boca (pavio curto, ~0,7 s); golpe perto do rastro acende ali, e o fogo corre pelo rastro
//     até o barril (até ~1,2 s: dá tempo de sair do raio)
//   - bala no chão em cima do rastro acende o rastro
//   - outra explosão: o barril no raio estoura logo depois (cadeia), e o rastro no raio acende
// Pavio aceso: faísca laranja chiando ('*' '+' '.') correndo pelo rastro; depois B.explode no barril
// (raio 3 m, força 1): guardas caem, o herói é empurrado e se machuca se estiver dentro, peças quebram.
// reset() volta os barris (o game chama quando os guardas voltam).
//
// API: createKegs(THREE, ctx) -> KG
//   KG.list                                   barris { x, z, state: 'ok'|'aberto'|'aceso'|'foi', hits, ... }
//   KG.strike(x, z, face, reach)              golpe do herói chegou (reach < 0 = giro com raio -reach)
//   KG.ray(o, d, maxDist) -> { keg, dist, point, normal } | null   (reaproveitado)
//   KG.shot(keg)                              bala no barril
//   KG.sparkAt(x, z)                          faísca no chão (bala): acende rastro perto
//   KG.blastAt(info)                          explosão (acende rastros no raio; o barril vem pelo addTarget)
//   KG.ignite(keg, i?)                        acende (i = ponto do rastro; sem rastro, na boca)
//   KG.update(dt)   KG.reset()   KG.enabled
// ctx: { scene, world, blast, cuts (destroços), emit, GL, atlas, uPx, envLayer, occLayer, groundY(x,z,maxY),
//        spots: [{ x, z }], enabled, onEvent(nome, i) }

export function createKegs(THREE, ctx) {
  const P = {
    r: 0.34, h: 0.86, //       medidas do barril (m)
    colR: 0.62, //             raio da colisão (como os outros círculos do mundo)
    radius: 3, power: 1, //    explosão
    fuseMin: 0.6, fuseMax: 1.2, fuseV: 3.0, // pavio: mínimo/máximo (s) e velocidade do fogo no rastro (m/s)
    trailN: 14, trailStep: 0.26, // rastro de pólvora: pontos e espaço entre eles (~3,6 m)
    hitCD: 0.12, //            s: contatos mais rápidos que isso contam uma vez
    shotTol: 0.45, //          m acima da tampa que ainda conta como bala no barril
    chain: [0.16, 0.34], //    s: atraso da cadeia (perto -> longe)
    ...(ctx.params || {}),
  };
  const enabled = ctx.enabled !== false && !!ctx.blast;
  const KG = { params: P, enabled, list: [], onEvent: ctx.onEvent || null };
  const noop = () => null;
  if (!enabled) {
    Object.assign(KG, { strike: () => 0, ray: noop, shot: noop, sparkAt: noop, blastAt: noop, ignite: noop, update: noop, reset: noop });
    return KG;
  }
  const B = ctx.blast, scene = ctx.scene, GL = ctx.GL, emit = ctx.emit || (() => {}), debris = ctx.cuts || null;
  const world = ctx.world || {};
  const groundY = ctx.groundY || (() => 0);
  const atlas = ctx.atlas;
  const rnd = Math.random; // só visual e o rastro
  const ev = (n, i) => { if (KG.onEvent) KG.onEvent(n, i); };
  const EM = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, max: 0.3, size: 0.2, r: 1, gr: 1, b: 1, glyph: 0, grav: 1 };
  function spark(x, y, z, vx, vy, vz, max, size, r, g, b, glyph, grav) {
    EM.x = x; EM.y = y; EM.z = z; EM.vx = vx; EM.vy = vy; EM.vz = vz; EM.max = max; EM.size = size;
    EM.r = r; EM.gr = g; EM.b = b; EM.glyph = glyph; EM.grav = grav;
    emit(EM);
  }

  // ---------- malha: barril de torno com cor por vértice (aduela escura, aros mais escuros, faixa clara) ----------
  const H = P.h, R = P.r;
  const prof = [
    [0.0, 0], [R * 0.8, 0], [R * 0.86, 0.08], [R * 0.88, 0.1], [R * 0.9, 0.16], [R * 0.94, 0.2], [R * 0.99, 0.37], [R, 0.38],
    [R, 0.5], [R * 0.99, 0.51], [R * 0.94, 0.66], [R * 0.9, 0.7], [R * 0.88, 0.76], [R * 0.86, 0.78], [R * 0.8, H], [R * 0.3, H + 0.01], [0, H + 0.01],
  ];
  const cBody = [0.37, 0.3, 0.23], cHoop = [0.16, 0.15, 0.15], cBand = [0.86, 0.83, 0.73], cTop = [0.46, 0.39, 0.3];
  const colAt = (y, r) => {
    if (y >= H - 1e-3 && r < R * 0.81) return cTop;
    if ((y > 0.095 && y < 0.165) || (y > 0.695 && y < 0.765)) return cHoop;
    if (y > 0.375 && y < 0.505) return cBand;
    return cBody;
  };
  const geo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  {
    const pos = geo.attributes.position, n = pos.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const c = colAt(y, Math.hypot(x, z));
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const STAVE = new THREE.Color(0.4, 0.32, 0.24), BAND = new THREE.Color(0.85, 0.82, 0.72), POWDER = new THREE.Color(0.8, 0.78, 0.72);
  const SPL = [GL.bar, GL.slash, GL.back, GL.dash];

  // ---------- rastro de pólvora: letras soltas no chão (mistura normal, sem fundo) ----------
  const spots = ctx.spots || [];
  const NT = Math.max(1, spots.length * P.trailN);
  const tPos = new Float32Array(NT * 3), tCol = new Float32Array(NT * 4), tSize = new Float32Array(NT), tGly = new Float32Array(NT);
  for (let i = 0; i < NT; i++) tPos[i * 3 + 1] = -50;
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
  tGeo.setAttribute('aCol', new THREE.BufferAttribute(tCol, 4));
  tGeo.setAttribute('aSize', new THREE.BufferAttribute(tSize, 1));
  tGeo.setAttribute('aGlyph', new THREE.BufferAttribute(tGly, 1));
  const tMat = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uN: { value: atlas.N }, uPx: ctx.uPx || { value: 40 } },
    vertexShader: `
      attribute vec4 aCol; attribute float aSize; attribute float aGlyph;
      uniform float uPx; varying vec4 vCol; varying float vGlyph;
      void main(){ vCol = aCol; vGlyph = aGlyph;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPx; }`,
    fragmentShader: `
      uniform sampler2D uAtlas; uniform float uN;
      varying vec4 vCol; varying float vGlyph;
      void main(){
        vec2 c = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
        float m = texture2D(uAtlas, vec2((vGlyph + c.x) / uN, c.y)).r;
        float a = m * vCol.a;
        if (a < 0.05) discard;
        gl_FragColor = vec4(vCol.rgb, a);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const tPts = new THREE.Points(tGeo, tMat);
  tPts.frustumCulled = false;
  tPts.visible = false;
  scene.add(tPts);
  let tDirty = false;
  const V = atlas.variants;
  const POWDER_G = [GL.colon, GL.dot, GL.colon, 1 * V + 3, GL.colon]; // : . : , :

  // ---------- barris ----------
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const gy = groundY(s.x, s.z, 0.5);
    const me = new THREE.Mesh(geo, mat);
    me.position.set(s.x, gy, s.z);
    me.rotation.y = s.rot || i * 1.3;
    me.layers.set(ctx.envLayer);
    if (ctx.occLayer != null) me.layers.enable(ctx.occLayer);
    scene.add(me);
    const circle = [s.x, s.z, P.colR, H];
    if (world.solidCircles) world.solidCircles.push(circle);
    if (world.circles && world.circles !== world.solidCircles) world.circles.push(circle);
    const k = {
      i, x: s.x, z: s.z, gy, rot0: me.rotation.y, mesh: me, circle, state: 'ok', hits: 0, lastHit: -9,
      fuse: 0, flame: -1, flameV: 0, trail0: i * P.trailN, trailN: 0, wob: 0, sputter: 0, target: null,
    };
    k.target = { x: s.x, y: gy + H / 2, z: s.z, r: R, keg: k, onBlast: (f) => chainHit(k, f) };
    B.addTarget(k.target);
    KG.list.push(k);
  }
  let now = 0;

  function chainHit(k, f) {
    if (k.state === 'foi' || !(f > 0.05)) return;
    const d = P.chain[0] + (P.chain[1] - P.chain[0]) * Math.min(1, Math.max(0, 1 - f));
    if (k.state === 'aceso') { k.fuse = Math.min(k.fuse, d); return; }
    k.state = 'aceso'; k.fuse = d; k.flame = -1;
    ev('cadeia', k.i);
  }
  function hitFx(k, fx, fz) {
    if (!debris) return;
    debris.chip(k.x - fx * R, k.gy + 0.5, k.z - fz * R, 6, -fx, -fz, 0.7, STAVE, 0.2, SPL);
    // faísca da lâmina no aro (laranja, como as do combate)
    for (let j = 0; j < 4; j++) {
      const a = rnd() * Math.PI * 2;
      spark(k.x - fx * R, k.gy + 0.72, k.z - fz * R, Math.cos(a) * 1.6, 1 + rnd() * 1.5, Math.sin(a) * 1.6, 0.3, 0.18, 1.0, 0.62, 0.2, j & 1 ? GL.star : GL.plus, 1);
    }
  }
  // abre o barril: tomba um pouco para longe de quem bateu e a pólvora escorre num rastro
  function openKeg(k, ux, uz) {
    k.state = 'aberto';
    k.mesh.rotation.set(uz * 0.3, k.rot0, -ux * 0.3, 'YXZ');
    let a = Math.atan2(uz, ux), x = k.x + ux * (R + 0.08), z = k.z + uz * (R + 0.08);
    const curve = (rnd() - 0.5) * 0.12;
    k.trailN = P.trailN;
    for (let j = 0; j < P.trailN; j++) {
      const q = k.trail0 + j;
      tPos[q * 3] = x + (rnd() - 0.5) * 0.07; tPos[q * 3 + 1] = groundY(x, z, 0.4) + 0.035; tPos[q * 3 + 2] = z + (rnd() - 0.5) * 0.07;
      const g = 0.85 + rnd() * 0.3;
      tCol[q * 4] = POWDER.r * g; tCol[q * 4 + 1] = POWDER.g * g; tCol[q * 4 + 2] = POWDER.b * g; tCol[q * 4 + 3] = 0.95;
      tSize[q] = (j < 3 ? 0.32 : 0.28) - j * 0.005;
      tGly[q] = POWDER_G[(j * 3 + k.i) % POWDER_G.length];
      a += curve + (rnd() - 0.5) * 0.18;
      x += Math.cos(a) * P.trailStep; z += Math.sin(a) * P.trailStep;
    }
    tDirty = true;
    if (debris) debris.chip(k.x + ux * R, k.gy + 0.4, k.z + uz * R, 8, ux, uz, 0.5, POWDER, 0.14);
    ev('aberto', k.i);
  }
  // acende: i = ponto do rastro onde pegou fogo (o fogo corre até o barril); sem rastro, na boca
  function ignite(k, i) {
    if (k.state !== 'ok' && k.state !== 'aberto') return false;
    const j = i == null || k.trailN === 0 ? 0 : Math.max(0, Math.min(k.trailN - 1, i));
    k.state = 'aceso';
    const dist = (j + 1) * P.trailStep + R;
    k.fuse = Math.max(P.fuseMin, Math.min(P.fuseMax, dist / P.fuseV));
    k.flame = k.trailN > 0 ? j : -1;
    k.flameV = k.trailN > 0 ? (j + 1) / k.fuse : 0;
    k.sputter = 0;
    ev('aceso', k.i);
    return true;
  }
  const pt = new THREE.Vector3();
  function explodeKeg(k) {
    k.state = 'foi';
    k.mesh.visible = false;
    k.circle[0] = 1e6; k.circle[1] = 1e6;
    B.removeTarget(k.target);
    clearTrail(k);
    if (debris) {
      debris.chip(k.x, k.gy + 0.5, k.z, 18, rnd() - 0.5, rnd() - 0.5, 1.6, STAVE, 0.24, SPL);
      debris.chip(k.x, k.gy + 0.45, k.z, 6, rnd() - 0.5, rnd() - 0.5, 1.4, BAND, 0.2, SPL);
    }
    ev('estourou', k.i);
    pt.set(k.x, k.gy + 0.45, k.z);
    B.explode(pt, P.radius, P.power, { source: k.target });
  }
  function clearTrail(k) {
    for (let j = 0; j < P.trailN; j++) { const q = k.trail0 + j; tPos[q * 3 + 1] = -50; tSize[q] = 0; }
    k.trailN = 0; k.flame = -1;
    tDirty = true;
  }

  KG.ignite = (k, i) => ignite(k, i);
  KG.strike = function (hx, hz, face, reach) {
    const fx = Math.sin(face), fz = Math.cos(face);
    let n = 0;
    for (const k of KG.list) {
      if (k.state !== 'ok' && k.state !== 'aberto') continue;
      const dx = k.x - hx, dz = k.z - hz, d = Math.hypot(dx, dz) || 1e-4;
      const hit = reach < 0 ? d < -reach + R : d < reach + R && (d < 0.6 || (dx * fx + dz * fz) / d > 0.3);
      if (hit) {
        if (now - k.lastHit < P.hitCD) continue;
        k.lastHit = now; k.hits++; n++;
        hitFx(k, -dx / d, -dz / d);
        if (k.state === 'ok') {
          if (k.hits >= 2) openKeg(k, dx / d, dz / d);
          else { k.wob = 1; ev('racha', k.i); }
        } else ignite(k, 0); // faísca no aro acende a pólvora da boca
        continue;
      }
      // lâmina perto do rastro: acende ali
      if (k.state === 'aberto' && k.trailN > 0) {
        const bx = hx + fx * 1.1, bz = hz + fz * 1.1;
        let bj = -1, bd = 0.9;
        for (let j = 0; j < k.trailN; j++) {
          const q = k.trail0 + j, dd = Math.hypot(tPos[q * 3] - bx, tPos[q * 3 + 2] - bz);
          if (dd < bd) { bd = dd; bj = j; }
        }
        if (bj >= 0) { ignite(k, bj); n++; }
      }
    }
    return n;
  };
  const RH = { keg: null, dist: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
  // raio contra os barris (cilindro em pé); nmax = distância máxima
  KG.ray = function (o, d, maxDist) {
    let best = maxDist == null ? 60 : maxDist, bk = null;
    const hl = Math.hypot(d.x, d.z);
    if (hl < 1e-6) return null;
    for (const k of KG.list) {
      if (k.state === 'foi') continue;
      const ox = o.x - k.x, oz = o.z - k.z;
      const a = d.x * d.x + d.z * d.z, b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - R * R;
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t < 0 || t >= best) continue;
      // a bala vem na altura do peito: o barril conta um pouco acima da tampa (de propósito, senão a bala
      // que passa pelo herói nunca pega o barril atrás dele)
      const y = o.y + d.y * t - k.gy;
      if (y < 0 || y > H + P.shotTol) continue;
      best = t; bk = k;
    }
    if (!bk) return null;
    RH.keg = bk; RH.dist = best;
    RH.point.set(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
    RH.normal.set(RH.point.x - bk.x, 0, RH.point.z - bk.z).normalize();
    return RH;
  };
  KG.shot = function (k) {
    if (!k || k.state === 'foi') return;
    if (debris) debris.chip(k.x, k.gy + 0.5, k.z, 5, rnd() - 0.5, rnd() - 0.5, 0.8, STAVE, 0.2, SPL);
    k.state = 'aceso'; k.fuse = 0.05; k.flame = -1;
    ev('baleado', k.i);
  };
  KG.sparkAt = function (x, z) {
    for (const k of KG.list) {
      if (k.state !== 'aberto') continue;
      for (let j = 0; j < k.trailN; j++) {
        const q = k.trail0 + j;
        if (Math.hypot(tPos[q * 3] - x, tPos[q * 3 + 2] - z) < 0.5) { ignite(k, j); break; }
      }
    }
  };
  KG.blastAt = function (info) {
    if (!info) return;
    for (const k of KG.list) {
      if (k.state !== 'aberto' || k.trailN === 0) continue;
      let bj = -1, bd = info.radius;
      for (let j = 0; j < k.trailN; j++) {
        const q = k.trail0 + j, dd = Math.hypot(tPos[q * 3] - info.x, tPos[q * 3 + 2] - info.z);
        if (dd < bd) { bd = dd; bj = j; }
      }
      if (bj >= 0) ignite(k, bj);
    }
  };

  KG.update = function (dt) {
    if (!(dt > 0)) return;
    now += dt;
    for (const k of KG.list) {
      if (k.wob > 0) {
        k.wob = Math.max(0, k.wob - dt * 3);
        const w = Math.sin(now * 40) * 0.06 * k.wob;
        if (k.state === 'ok') k.mesh.rotation.set(w, k.rot0, w * 0.6);
      }
      if (k.state !== 'aceso') continue;
      k.fuse -= dt;
      // fogo correndo no rastro: o que já queimou some
      let fx = k.x, fz = k.z, fy = k.gy + H + 0.05;
      if (k.flame >= 0) {
        k.flame -= k.flameV * dt;
        const fi = Math.max(0, k.flame);
        for (let j = Math.ceil(fi); j < k.trailN; j++) { const q = k.trail0 + j; if (tSize[q] !== 0) { tSize[q] = 0; tPos[q * 3 + 1] = -50; tDirty = true; } }
        if (k.flame > 0) {
          const j0 = Math.floor(fi), j1 = Math.min(k.trailN - 1, j0 + 1), u = fi - j0;
          const q0 = k.trail0 + j0, q1 = k.trail0 + j1;
          fx = tPos[q0 * 3] + (tPos[q1 * 3] - tPos[q0 * 3]) * u;
          fz = tPos[q0 * 3 + 2] + (tPos[q1 * 3 + 2] - tPos[q0 * 3 + 2]) * u;
          fy = groundY(fx, fz, 0.4) + 0.12;
        } else { fx = k.x; fz = k.z; fy = k.gy + H * 0.6; }
      }
      // chiado: faísca laranja por tempo (30 por s)
      k.sputter -= dt;
      while (k.sputter <= 0) {
        k.sputter += 1 / 30;
        spark(fx, fy, fz, 0, 0.1, 0, 0.09, 0.36, 1.0, 0.66, 0.22, GL.star, 0);
        const a = rnd() * Math.PI * 2;
        spark(fx, fy, fz, Math.cos(a) * 1.1, 1.0 + rnd() * 1.2, Math.sin(a) * 1.1, 0.22, 0.15, 1.0, 0.75, 0.35, rnd() < 0.5 ? GL.plus : GL.dot, 0.8);
      }
      if (k.fuse <= 0) explodeKeg(k);
    }
    if (tDirty) {
      tDirty = false;
      let any = false;
      for (let i = 0; i < NT; i++) if (tSize[i] > 0) { any = true; break; }
      tPts.visible = any;
      const at = tGeo.attributes;
      at.position.needsUpdate = true; at.aCol.needsUpdate = true; at.aSize.needsUpdate = true; at.aGlyph.needsUpdate = true;
    }
  };

  KG.reset = function () {
    for (const k of KG.list) {
      k.state = 'ok'; k.hits = 0; k.lastHit = -9; k.fuse = 0; k.wob = 0;
      k.mesh.visible = true;
      k.mesh.rotation.set(0, k.rot0, 0);
      k.circle[0] = k.x; k.circle[1] = k.z;
      clearTrail(k);
      B.addTarget(k.target);
    }
  };
  KG._debug = { tPos, tSize };
  return KG;
}
