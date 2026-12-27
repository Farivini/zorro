// Travessia: pulo, queda, pouso em telhados, agarrar beirada e subir.
//
// Lógica pura (sem malha e sem alocar nada por quadro). Usa as caixas que o
// world.js devolve:
//   world.platforms [{minx,maxx,minz,maxz,y}]  topos andáveis
//   world.walls     [{minx,maxx,minz,maxz,h}]  volumes sólidos do chão até h
//   world.solidCircles (ou world.circles) [[x,z,r,h?]] obstáculos redondos (r já
//                   inclui o corpo, como no game.js antigo; h ausente = infinito)
//   world.bounds    {minx,maxx,minz,maxz}      (ou world.limit, quadrado)
//
// T.state: 'ground' | 'air' | 'hang' | 'climb'
// T.pos   pé do herói no mundo (y = altura), T.vel velocidade
// T.update(dt, input, horiz):
//   input: { mx, my, jump (borda), run }
//   horiz: { vx, vz } velocidade horizontal desejada (da locomoção do chão)
//          { fx, fz } direção para onde o herói olha (opcional)
//
// Convenções: +y para cima, metros, segundos. Rosto do herói: yaw = atan2(dx, dz).

// suavização (smoothstep) entre a e b
function ss(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

export function createTraversal(THREE, world, opts = {}) {
  const P = {
    gravity: -22,      // m/s²
    jump: 7.0,         // m/s para cima (sobe ~1,11 m)
    airAccel: 4.5,     // m/s² de controle aéreo (leve)
    radius: 0.3,       // raio do corpo contra paredes
    stepUp: 0.36,      // sobe degrau/meio-fio sem pular
    stepDown: 0.36,    // desce degrau sem virar queda
    support: 0.12,     // folga do pé na borda da plataforma (fica em pé até 12 cm para fora)
    airSnap: 0.15,     // no ar, pé até 15 cm abaixo do topo ainda pousa (sobe na borda)
    coyote: 0.1,       // pulo ainda vale logo depois de sair da borda
    jumpBuffer: 0.12,  // pulo apertado pouco antes de pousar sai no pouso
    chest: 1.3,        // altura do peito acima do pé
    grabBelow: 0.5,    // peito pode estar até 0,5 m abaixo do topo
    grabAbove: 0.3,    // ... e até 0,3 m acima
    grabDist: 0.5,     // distância máxima do pé até a face da parede (corpo encostado ~0,3)
    grabMinY: 2.1,     // só beiradas altas penduram (abaixo disso é pular em cima)
    grabMargin: 0.2,   // não agarra rente ao canto
    hangDrop: 1.95,    // pé fica 1,95 m abaixo do topo pendurado
    hangOff: 0.32,     // pé afastado da parede pendurado
    hangInput: 0.18,   // espera antes de aceitar joystick no pendurado (deixa a pose ler)
    climbTime: 0.6,
    climbIn: 0.35,     // termina 0,35 m para dentro do telhado
    regrab: 0.35,      // depois de soltar, não agarra de novo por esse tempo
    ...opts,
  };

  const platforms = world.platforms || [];
  const walls = world.walls || [];
  const T = {
    state: 'ground',
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    ledge: { x: 0, z: 0, y: 0, nx: 0, nz: 1 },
    t: 0,
    vy: 0,
    landing: 0,        // 0..1: força do último pouso, decaindo
    face: null,        // em hang/climb: yaw para olhar a parede (null fora disso)
    params: P,
    circles: world.solidCircles || world.circles || [],
    extraCircles: [],  // obstáculos móveis do jogo ([x,z,r,h?], ex.: boneco, cavalo); pode trocar o array
    onLand: opts.onLand || null,   // (velocidadeDeImpacto)
    onGrab: opts.onGrab || null,   // (ledge)
    onJump: opts.onJump || null,
  };
  if (world.bounds) T.bounds = world.bounds;
  else { const L = world.limit || 1e9; T.bounds = { minx: -L, maxx: L, minz: -L, maxz: L }; }

  let coyote = 0, jumpBuf = 0, regrab = 0;
  // pendurado/subindo: alvo do pendurado e ponto de partida da subida
  const hang = { x: 0, y: 0, z: 0, top: 0, sx: 0, sy: 0, sz: 0, ex: 0, ez: 0, plat: -1 };

  // ---------- consultas ----------
  // topo mais alto que contém (x,z) com y <= maxY (folga m na borda); 0 = chão
  let lastPlat = -1; // índice da plataforma achada pela última consulta (-1 = chão)
  function supportY(x, z, maxY, m) {
    let best = 0;
    lastPlat = -1;
    for (let i = 0; i < platforms.length; i++) {
      const p = platforms[i];
      if (p.y > maxY || p.y <= best) continue;
      if (x >= p.minx - m && x <= p.maxx + m && z >= p.minz - m && z <= p.maxz + m) { best = p.y; lastPlat = i; }
    }
    return best;
  }
  T.groundY = (x, z, maxY) => supportY(x, z, maxY == null ? Infinity : maxY, 0);

  // círculos [x, z, r, h?]: r já inclui o corpo (como no game.js antigo)
  function circlesOut(C, tol) {
    const p = T.pos, v = T.vel;
    for (let i = 0; i < C.length; i++) {
      const c = C[i];
      const h = c.length > 3 ? c[3] : Infinity;
      if (h <= p.y + tol) continue;
      const dx = p.x - c[0], dz = p.z - c[1];
      const d2 = dx * dx + dz * dz, r = c[2];
      if (d2 >= r * r || d2 < 1e-10) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      p.x = c[0] + nx * r; p.z = c[1] + nz * r;
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) { v.x -= vn * nx; v.z -= vn * nz; }
    }
  }

  // empurra o corpo para fora das paredes mais altas que (pé + tol); zera a
  // velocidade que entra na parede. Duas passadas resolvem cantos.
  function collide(tol) {
    const R = P.radius, p = T.pos, v = T.vel;
    for (let it = 0; it < 2; it++) {
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i];
        if (w.h <= p.y + tol) continue;
        const cx = p.x < w.minx ? w.minx : p.x > w.maxx ? w.maxx : p.x;
        const cz = p.z < w.minz ? w.minz : p.z > w.maxz ? w.maxz : p.z;
        let dx = p.x - cx, dz = p.z - cz;
        const d2 = dx * dx + dz * dz;
        let nx, nz, pen;
        if (d2 > 1e-10) {
          if (d2 >= R * R) continue;
          const d = Math.sqrt(d2);
          nx = dx / d; nz = dz / d; pen = R - d;
        } else {
          // centro dentro da caixa: sai pela face mais próxima
          const a = p.x - w.minx, b = w.maxx - p.x, c = p.z - w.minz, e = w.maxz - p.z;
          const m = Math.min(a, b, c, e);
          if (m === a) { nx = -1; nz = 0; } else if (m === b) { nx = 1; nz = 0; } else if (m === c) { nx = 0; nz = -1; } else { nx = 0; nz = 1; }
          pen = m + R;
        }
        p.x += nx * pen; p.z += nz * pen;
        const vn = v.x * nx + v.z * nz;
        if (vn < 0) { v.x -= vn * nx; v.z -= vn * nz; }
      }
      circlesOut(T.circles, tol);
      circlesOut(T.extraCircles, tol);
    }
    const B = T.bounds;
    if (p.x < B.minx) { p.x = B.minx; if (v.x < 0) v.x = 0; }
    if (p.x > B.maxx) { p.x = B.maxx; if (v.x > 0) v.x = 0; }
    if (p.z < B.minz) { p.z = B.minz; if (v.z < 0) v.z = 0; }
    if (p.z > B.maxz) { p.z = B.maxz; if (v.z > 0) v.z = 0; }
  }

  // procura uma beirada para agarrar (no ar). ix,iz = direção de intenção (normalizada)
  function tryGrab(ix, iz) {
    const p = T.pos, chest = p.y + P.chest;
    let best = -1, bestD = 1e9, bnx = 0, bnz = 0, bx = 0, bz = 0;
    for (let i = 0; i < platforms.length; i++) {
      const q = platforms[i];
      if (q.y < P.grabMinY || q.noGrab) continue; // v15: noGrab = só se chega por cima (tábua, carroça)
      if (chest < q.y - P.grabBelow || chest > q.y + P.grabAbove) continue;
      const mg = P.grabMargin;
      // quatro faces: distância do pé até a face, do lado de fora
      for (let f = 0; f < 4; f++) {
        let d, nx = 0, nz = 0, ex, ez;
        if (f === 0) { d = p.x - q.maxx; nx = 1; if (p.z < q.minz + mg || p.z > q.maxz - mg) continue; ex = q.maxx; ez = p.z; }
        else if (f === 1) { d = q.minx - p.x; nx = -1; if (p.z < q.minz + mg || p.z > q.maxz - mg) continue; ex = q.minx; ez = p.z; }
        else if (f === 2) { d = p.z - q.maxz; nz = 1; if (p.x < q.minx + mg || p.x > q.maxx - mg) continue; ex = p.x; ez = q.maxz; }
        else { d = q.minz - p.z; nz = -1; if (p.x < q.minx + mg || p.x > q.maxx - mg) continue; ex = p.x; ez = q.minz; }
        if (d < -0.15 || d > P.grabDist) continue;
        // indo para a parede (intenção contra a normal)
        if (-(ix * nx + iz * nz) < 0.3) continue;
        if (d < bestD) { bestD = d; best = i; bnx = nx; bnz = nz; bx = ex; bz = ez; }
      }
    }
    if (best < 0) return false;
    const q = platforms[best];
    const L = T.ledge;
    L.x = bx; L.z = bz; L.y = q.y; L.nx = bnx; L.nz = bnz;
    hang.plat = best;
    hang.top = q.y;
    hang.x = bx + bnx * P.hangOff;
    hang.z = bz + bnz * P.hangOff;
    // pé 1,95 m abaixo do topo, mas nunca abaixo do que estiver embaixo (chão, sacada, caixote)
    hang.y = Math.max(q.y - P.hangDrop, supportY(hang.x, hang.z, q.y - 0.5, 0));
    T.state = 'hang'; T.t = 0;
    T.vel.set(0, 0, 0);
    jumpBuf = 0; // o mesmo aperto não agarra e sobe de uma vez
    T.face = Math.atan2(-bnx, -bnz);
    if (T.onGrab) T.onGrab(L);
    return true;
  }

  function land(impact) {
    T.state = 'ground'; T.t = 0;
    T.vel.y = 0;
    const k = Math.min(1, Math.max(0, (impact - 2.5) / 10));
    if (k > T.landing) T.landing = k;
    if (T.onLand) T.onLand(impact);
  }

  function doJump(vx, vz) {
    T.state = 'air'; T.t = 0;
    T.vel.set(vx, P.jump, vz);
    jumpBuf = 0; coyote = 0;
    if (T.onJump) T.onJump();
  }

  // ---------- passo ----------
  T.update = (dt, input, horiz) => {
    if (!(dt > 0)) return;
    const p = T.pos, v = T.vel;
    const hvx = horiz ? horiz.vx || 0 : 0, hvz = horiz ? horiz.vz || 0 : 0;
    const fx = horiz && horiz.fx != null ? horiz.fx : 0, fz = horiz && horiz.fz != null ? horiz.fz : 0;
    T.t += dt;
    T.landing *= Math.exp(-dt * 3.2);
    if (input && input.jump) jumpBuf = P.jumpBuffer; else jumpBuf = Math.max(0, jumpBuf - dt);
    coyote = Math.max(0, coyote - dt);
    regrab = Math.max(0, regrab - dt);

    if (T.state === 'ground') {
      T.face = null;
      v.x = hvx; v.z = hvz; v.y = 0;
      p.x += v.x * dt; p.z += v.z * dt;
      collide(P.stepUp);
      const g = supportY(p.x, p.z, p.y + P.stepUp, P.support);
      if (g >= p.y - P.stepDown) p.y = g; // sobe/desce degrau
      else { T.state = 'air'; T.t = 0; coyote = P.coyote; }
      if (jumpBuf > 0) doJump(v.x, v.z);
    } else if (T.state === 'air') {
      T.face = null;
      // pulo de "coiote": saiu da borda andando e apertou logo depois
      if (coyote > 0 && jumpBuf > 0 && v.y <= 0) doJump(v.x, v.z);
      // controle aéreo leve: puxa a velocidade horizontal para a desejada com aceleração limitada
      let dvx = hvx - v.x, dvz = hvz - v.z;
      const dl = Math.hypot(dvx, dvz), mx = P.airAccel * dt;
      if (dl > mx) { dvx *= mx / dl; dvz *= mx / dl; }
      v.x += dvx; v.z += dvz;
      const prevY = p.y;
      // integração exata da parábola (a altura do pulo não depende do FPS)
      p.y += (v.y + 0.5 * P.gravity * dt) * dt;
      v.y += P.gravity * dt;
      p.x += v.x * dt; p.z += v.z * dt;
      // Pouso (antes da colisão), em duas consultas:
      // 1) topos que estavam abaixo do pé no quadro anterior, com folga igual ao
      //    raio do corpo: quem sobe encostado num caixote ou chega com o corpo na
      //    beira do telhado pousa, e o pé é puxado para dentro até ficar apoiado
      //    (no máximo ~0,2 m). Quem sai andando da borda não é puxado de volta.
      // 2) folga pequena, mas aceita topo até 15 cm acima do pé (sobe na borda).
      if (v.y <= 1.0) {
        let g = supportY(p.x, p.z, prevY - 1e-4, P.radius);
        let gi = lastPlat;
        if (!(p.y <= g)) { g = supportY(p.x, p.z, Math.max(prevY, p.y) + P.airSnap, P.support); gi = lastPlat; }
        lastPlat = gi;
        if (p.y <= g) {
          if (lastPlat >= 0) {
            const q = platforms[lastPlat], m = P.support - 0.04;
            p.x = Math.min(q.maxx + m, Math.max(q.minx - m, p.x));
            p.z = Math.min(q.maxz + m, Math.max(q.minz - m, p.z));
          }
          p.y = g; land(-Math.min(0, v.y)); if (jumpBuf > 0) doJump(v.x, v.z);
        }
      }
      collide(T.state === 'ground' ? P.stepUp : 0.02);
      if (T.state === 'air' && regrab <= 0) {
        // intenção: velocidade + joystick + (parado) para onde olha
        let ix = v.x + hvx * 0.6, iz = v.z + hvz * 0.6;
        if (Math.hypot(v.x, v.z) < 0.5 && Math.hypot(hvx, hvz) < 0.3) { ix += fx * 0.8; iz += fz * 0.8; }
        const il = Math.hypot(ix, iz);
        if (il > 0.1) tryGrab(ix / il, iz / il);
      }
    } else if (T.state === 'hang') {
      v.set(0, 0, 0);
      // encaixa suave no ponto do pendurado
      const k = 1 - Math.exp(-dt * 18);
      p.x += (hang.x - p.x) * k; p.y += (hang.y - p.y) * k; p.z += (hang.z - p.z) * k;
      const L = T.ledge;
      const hl = Math.hypot(hvx, hvz);
      const into = hl > 0.25 ? -(hvx * L.nx + hvz * L.nz) / hl : 0;
      if (jumpBuf > 0 || (T.t > P.hangInput && into > 0.5)) {
        // sobe
        jumpBuf = 0;
        T.state = 'climb'; T.t = 0;
        hang.sx = p.x; hang.sy = p.y; hang.sz = p.z;
        hang.ex = L.x - L.nx * P.climbIn; hang.ez = L.z - L.nz * P.climbIn;
      } else if (T.t > P.hangInput && into < -0.3) {
        // solta para trás e cai
        T.state = 'air'; T.t = 0;
        v.set(L.nx * 1.2, 0, L.nz * 1.2);
        regrab = P.regrab;
        T.face = null;
      }
    } else if (T.state === 'climb') {
      v.set(0, 0, 0);
      const u = Math.min(1, T.t / P.climbTime);
      // sobe primeiro (puxa o corpo), depois põe o pé para dentro
      const ky = ss(0, 0.68, u), kh = ss(0.42, 1, u);
      p.y = hang.sy + (hang.top - hang.sy) * ky;
      p.x = hang.sx + (hang.ex - hang.sx) * kh;
      p.z = hang.sz + (hang.ez - hang.sz) * kh;
      if (u >= 1) {
        p.set(hang.ex, hang.top, hang.ez);
        T.state = 'ground'; T.t = 0; T.face = null;
        if (T.landing < 0.15) T.landing = 0.15;
      }
    }
    T.vy = v.y;
  };

  T.setPos = (x, y, z) => {
    T.pos.set(x, y == null ? supportY(x, z, Infinity, 0) : y, z);
    T.vel.set(0, 0, 0);
    T.state = 'ground'; T.t = 0; T.face = null;
    coyote = 0; jumpBuf = 0; regrab = 0;
    // se nasceu no ar, cai
    const g = supportY(T.pos.x, T.pos.z, T.pos.y + P.stepUp, P.support);
    if (T.pos.y > g + P.stepDown) T.state = 'air';
    else T.pos.y = Math.max(T.pos.y, g);
  };

  return T;
}
