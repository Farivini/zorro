// Combate com espada (v5): guardas da vila que cercam o mascarado, um ataca por vez,
// e o jogador apara no tempo, contra-ataca ou esquiva. Só a MECÂNICA do gênero
// (luta em ritmo com contra-ataque); desenho, poses, sons e interface são deste jogo.
//
// Contrato em docs/CONTRATO-v5.md (seção 4). ES module puro: THREE chega por parâmetro.
//
// Como funciona (uma luta)
// - Os inimigos ficam parados nos pontos de spawn. Quando o herói chega a ~9 m de um deles,
//   todos acordam, se aproximam e ficam EM VOLTA dele a 2.6–3.4 m, de frente para ele,
//   andando de lado (postura de luta do slash.js com passinhos ligados à distância).
// - Um DIRETOR escolhe um atacante por vez (intervalo de 0.9–1.7 s entre ataques). O atacante
//   dá um passo para perto (~1.9 m), levanta a espada e mostra o AVISO: um "!" de faíscas
//   laranja acima da cabeça e a lâmina dele acesa. Do começo do aviso até o impacto: ~0.55 s.
//   Nos últimos 0.25 s a lâmina fica mais clara e solta uma estrela: é a janela de aparar.
// - Defender (borda) dentro da janela = APARADA: faísca grande, choque de lâminas (onClash
//   forte), o herói faz o desvio curto e o inimigo CAMBALEIA. Abre o CONTRA-ATAQUE por 0.6 s:
//   apertar golpe nesse tempo lança o herói até o inimigo (dash) e o derruba com um golpe só
//   (onClash com força 1 = câmera lenta curta no game).
//   Defender fora da janela, ou segurando defender, só BLOQUEIA (faísca pequena, recua um pouco).
// - Esquiva (borda + direção do joystick, para trás se parado): ~2 m em 0.3 s, invencível por
//   0.25 s. Se começou até 0.3 s antes do impacto, o golpe passa no vazio, o inimigo se
//   desequilibra e abre a mesma janela de contra-ataque.
// - Golpes normais do herói (combo de 3) acertam o inimigo mais perto na frente. A mira é
//   assistida: ao apertar golpe, o herói vira para o inimigo mais perto dentro de ~60° e
//   ~2.6 m e desliza um pouco até ele. 3 de vida: golpes 1 e 2 tiram 1, o 3º tira 2 e quebra
//   a guarda. Às vezes o inimigo defende (não no 3º golpe, nem cambaleando).
// - Inimigo derrubado cai sentado para trás, se desfaz em letras/faíscas e some. Quando todos
//   caem, voltam 4 s depois nos spawns (para treinar).
//
// Integração no game.js (ordem dentro do update, com adt = dt já com hit-stop):
//   const K = createCombat(THREE, { scene, mat, C, createRig, createLocomotion, createSlash,
//     hero: { getPos, getFace, rig, slash: slashA }, spawns: world.enemySpawns, emit, glyphs: atlasInfo.named,
//     onHeroHit, onEnemyDown, onClash, screenRight, screenUp, circles: world.circles, bounds: world.bounds,
//     envLayer: LAYER_ENV });
//   por quadro:
//     slashA.update(adt);
//     K.update(adt, { mx, my, attack, parry, parryHeld, dodge }, { x, z, face, state: heroState, busy });
//     if (K.heroFace !== null) loco.setFace(K.heroFace);
//     v = loco.update(adt, input, { ..., moveScale: slashA.moveScale, lunge: slashA.lunge });
//     x += (v.vx + K.heroMove.vx) * adt; z += (v.vz + K.heroMove.vz) * adt;
//     collide(... + K.circles());  loco.pose(rig, adt); slashA.pose(rig, adt);
//   O golpe (game.slash()) vira input.attack = true (borda) e quem chama slashA.trigger() é o K.
//   O dano no boneco continua no onHit do slashA (checkHit), sem mudança.
//
// Desempenho: no máximo 4 inimigos; geometrias e materiais compartilhados entre todos
// (createRig com matCache); troca de material (aviso da lâmina, clarão do golpe) em vez de
// materiais por inimigo; nada é alocado por quadro; colisão por círculos; sem física.

export function createCombat(THREE, ctx) {
  const P = {
    max: 4, //               inimigos no máximo
    hp: 3, //                vida de cada um
    aggro: 9, //             m: herói a essa distância de um inimigo parado acorda todos
    leash: 22, //            m: herói longe disso de todos -> voltam para os spawns
    ringMin: 2.6, ringMax: 3.4, // m: raio do cerco
    near: 4.8, //            m: abaixo disso andam em postura de luta (de frente), acima andam normal
    strafe: 0.55, //         m/s andando de lado no cerco
    shuffleMax: 1.0, //      m/s máx. na postura
    closeDist: 1.9, //       m: distância do golpe do inimigo
    closeSpeed: 2.8, //      m/s do passo para perto antes do golpe
    warn: 0.55, //           s: do começo do aviso até o impacto
    parryWin: 0.25, //       s: aparar = apertar defender até isso antes do impacto
    parryLock: 0.45, //      s: apertos repetidos mais rápidos que isso não contam (sem apertar sem parar)
    counterWin: 0.6, //      s: depois de aparar/esquivar no tempo, apertar golpe nesse tempo = contra-ataque
    counterReach: 3.4, //    m: até onde o dash do contra-ataque vai buscar o alvo
    dodgeDist: 2.0, //       m
    dodgeInv: 0.25, //       s de invencibilidade
    dodgePerfect: 0.3, //    s: esquiva começada até isso antes do impacto abre o contra-ataque
    staggerT: 1.0, //        s cambaleando
    gap: [0.9, 1.7], //      s entre um ataque e o próximo
    firstGap: 1.1, //        s até o primeiro ataque depois de acordar
    heroReach: 2.4, //       m: alcance do golpe normal do herói
    heroCone: 0.3, //        cos do cone do golpe normal (~72°)
    assistRange: 2.6, //     m: mira assistida
    assistCone: 0.5, //      cos 60°
    assistStop: 1.55, //     m: desliza até essa distância do alvo
    blockChance: 0.3, //     chance do inimigo defender um golpe normal (1º e 2º)
    enemyReach: 2.6, //      m: alcance do golpe do inimigo
    enemyCone: 0.25, //      cos do cone do golpe do inimigo
    respawn: 4.0, //         s depois de todos caírem
    heroDmg: 1, //           dano no herói por golpe levado
    sepEnemy: 0.95, //       m entre inimigos
    sepHero: 1.0, //         m entre inimigo e herói
    bodyR: 0.45, //          raio de colisão do inimigo para o game (somado ao do herói no game)
  };
  if (ctx.params) Object.assign(P, ctx.params);

  const scene = ctx.scene;
  const hero = ctx.hero;
  const HS = hero.slash;
  const GL = ctx.glyphs || {};
  const emitFn = ctx.emit || (() => {});
  const noop = () => {};
  const onHeroHit = ctx.onHeroHit || noop, onEnemyDown = ctx.onEnemyDown || noop, onClash = ctx.onClash || noop;
  const onEvent = ctx.onEvent || null; // opcional (testes): onEvent(nome, dados)
  const sRight = ctx.screenRight || { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
  const sUp = ctx.screenUp || { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };
  const worldCircles = ctx.circles || null; // [[x,z,r]] opcional: casas, poço...
  const bounds = ctx.bounds || null; //        {minx,maxx,minz,maxz} opcional

  // aleatório com semente (lutas repetíveis nos testes)
  let seed = (ctx.seed >>> 0) || 0x2f6b3a1;
  function rnd() {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const wrapA = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  // ---------- materiais compartilhados ----------
  const cache = ctx.matCache || {};
  const C = ctx.C || 0.095;
  const LOOKS = [
    { name: 'guarda', coat: [0.62, 0.22, 0.22], hat: 'bone' }, //    casaco vinho, barretina
    { name: 'cabo', coat: [0.3, 0.42, 0.58], hat: 'capacete' }, //   casaco azul-ardósia, capacete
  ];
  const cE = C * 0.75;
  const mk = (key, o) => cache['m:' + key] || (cache['m:' + key] = ctx.mat(o));
  // lâmina no aviso (laranja) e na janela de aparar (quase branca): um material para todos (só um ataca por vez)
  const warnM = mk('bladeWarn', { cell: 0.05, baseCol: [1.0, 0.6, 0.25], emi: [0.95, 0.42, 0.08], fill: 0.45, glow: 1.2 });
  const hotM = mk('bladeHot', { cell: 0.05, baseCol: [1.0, 0.9, 0.7], emi: [1.25, 0.95, 0.55], fill: 0.6, glow: 2.0 });
  // clarão de quem levou golpe (troca o casaco por 0.1 s)
  const flashM = mk('flash', { cell: cE, baseCol: [1.0, 0.75, 0.5], emi: [0.95, 0.6, 0.3], fill: 0.2, double: true });

  // sombra redonda no cenário (igual à do herói), se o game passar a camada
  let blobGeo = null, blobMat = null;
  if (ctx.envLayer != null) {
    blobGeo = new THREE.CircleGeometry(0.55, 16);
    blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });
  }

  // ---------- inimigos ----------
  const spawns = (ctx.spawns || []).slice(0, P.max);
  const enemies = [];
  for (let i = 0; i < spawns.length; i++) {
    const look = LOOKS[i % LOOKS.length];
    const rig = ctx.createRig(THREE, ctx.mat, C, { look, matCache: cache });
    const loco = ctx.createLocomotion(THREE, { walkSpeed: 1.35, runSpeed: 3.6 });
    loco.params.hatW = 24;
    loco.params.hatZeta = 0.7;
    const slash = ctx.createSlash(THREE, {});
    scene.add(rig.root);
    let blob = null;
    if (blobGeo) {
      blob = new THREE.Mesh(blobGeo, blobMat);
      blob.rotation.x = -Math.PI / 2;
      blob.layers.set(ctx.envLayer);
      scene.add(blob);
    }
    const sx = spawns[i].x, sz = spawns[i].z;
    enemies.push({
      i, rig, root: rig.root, loco, slash, blob, look: look.name,
      spawn: { x: sx, z: sz },
      alive: true, hp: P.hp, x: sx, z: sz, face: 0, state: 'idle', t: 0,
      R: P.ringMin + (P.ringMax - P.ringMin) * ((i * 0.37) % 1), // raio próprio no cerco
      strafeDir: i % 2 ? 1 : -1, strafeT: 1.5 + i * 0.7,
      vx: 0, vz: 0, //            velocidade da postura (mundo, suavizada)
      atkK: 0, impactAt: 0, hot: false, hitsSeen: 0,
      flashT: 0, warnClock: 0, blockRow: 0, dIdx: 0,
      inp: { mx: 0, my: 0, run: false },
    });
  }
  const LCTX = { screenRight: { x: 1, z: 0 }, screenUp: { x: 0, z: 1 }, moveScale: 1, lunge: 0 };

  // ---------- estado da luta ----------
  let now = 0;
  let engaged = false;
  let attacker = null, nextAttackAt = 0, lastAttacker = null;
  let parryT = -1e9, parryPressT = -1e9, dodgeT = -1e9, attackBuf = -1e9;
  let counterE = null, counterUntil = -1e9, counterTarget = null;
  let heroHitsSeen = HS.hits || 0;
  let faceGoal = null, faceCur = 0, faceHoldUntil = 0, faceTrack = null;
  let assistUntil = 0, assistVx = 0, assistVz = 0;
  let respawnAt = -1;
  let hx = 0, hz = 0, hy = 0, hface = 0, heroOk = true;

  const K = {
    params: P,
    enemies,
    alive: enemies.length,
    heroMove: { vx: 0, vz: 0 }, // m/s extra do herói neste quadro (esquiva, dash, recuo, mira)
    heroFace: null, //            yaw para o game pôr no herói (loco.setFace) ou null
    heroAction: null, //          'parry' | 'dodge' | 'counter' | 'hit' | null
    heroInvincible: false,
    engaged: false,
    attacker: -1, //              índice do inimigo atacando, -1 se nenhum
    counterOpen: false, //        janela de contra-ataque aberta agora
  };

  // ---------- faíscas ----------
  const sp = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, max: 0.4, size: 0.2, r: 1, gr: 0.55, b: 0.15, glyph: 0, grav: 1 };
  function spark(x, y, z, vx, vy, vz, max, size, r, g, b, glyph, grav) {
    sp.x = x; sp.y = y; sp.z = z; sp.vx = vx; sp.vy = vy; sp.vz = vz; sp.max = max; sp.size = size;
    sp.r = r; sp.gr = g; sp.b = b; sp.glyph = glyph || 0; sp.grav = grav == null ? 1 : grav;
    emitFn(sp);
  }
  const SPK = [GL.star, GL.plus, GL.tick, GL.dot];
  const LET = [GL.slash, GL.back, GL.dash, GL.colon, GL.eq, GL.tilde, GL.plus];
  function burst(x, y, z, n, power, hot) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, s = (1.4 + rnd() * 3.4) * power;
      spark(x, y, z, Math.cos(a) * s, 1.2 + rnd() * 3 * power, Math.sin(a) * s, 0.3 + rnd() * 0.5, 0.15 + rnd() * 0.17,
        1.0, hot ? 0.75 + rnd() * 0.2 : 0.5 + rnd() * 0.15, hot ? 0.45 : 0.12, SPK[(rnd() * 4) | 0], 1);
    }
  }
  function ev(name, a, b) { if (onEvent) onEvent(name, a, b, now); }

  // ---------- ajudas ----------
  function distHero(e) { return Math.hypot(hx - e.x, hz - e.z); }
  function faceTo(x, z, hold) {
    const a = Math.atan2(x - hx, z - hz);
    if (faceGoal === null) faceCur = hface;
    faceGoal = a;
    faceHoldUntil = Math.max(faceHoldUntil, now + (hold || 0.25));
  }
  function nearestEnemy(maxD, dirx, dirz, cone) {
    let best = null, bd = maxD;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > bd || d < 1e-4) continue;
      if (dirx !== undefined && (dx * dirx + dz * dirz) / d < cone) continue;
      best = e; bd = d;
    }
    return best;
  }
  function setBlade(e, m) { if (e.rig.bladeMesh.material !== m) e.rig.bladeMesh.material = m; }
  function setFlash(e, on) {
    const m = on ? flashM : e.rig.coatMat;
    const list = e.rig.coatMeshes;
    if (list[0].material === m) return;
    for (let k = 0; k < list.length; k++) list[k].material = m;
  }
  function endAttack(e, extra) {
    if (attacker === e) {
      attacker = null;
      lastAttacker = e;
      nextAttackAt = now + P.gap[0] + rnd() * (P.gap[1] - P.gap[0]) + (extra || 0);
    }
    setBlade(e, e.rig.bladeMat);
    e.hot = false;
  }
  function openCounter(e) {
    counterE = e;
    counterUntil = now + P.counterWin;
    ev('janela', e.i);
  }

  // ---------- o herói ----------
  function heroInput(input) {
    HS.guardHeld = heroOk && !!input.parryHeld;
    if (input.attack) attackBuf = now;
    if (!heroOk) return;
    const act = HS.action;
    if (input.parry) {
      // aperto que conta para o tempo da aparada (apertar sem parar não vale)
      if (now - parryPressT > P.parryLock) parryT = now;
      parryPressT = now;
      if (!(act === 'hit' && HS.actionT < 0.25) && !HS.counterActive) {
        HS.parry();
        const t = attacker || nearestEnemy(4.5);
        if (t) faceTo(t.x, t.z, 0.35);
      }
    }
    if (input.dodge && !HS.counterActive && !(act === 'dodge' && HS.actionT < 0.28)) {
      const mx = input.mx || 0, my = input.my || 0;
      let dx, dz;
      if (Math.hypot(mx, my) > 0.2) { dx = sRight.x * mx + sUp.x * my; dz = sRight.z * mx + sUp.z * my; }
      else { dx = -Math.sin(hface); dz = -Math.cos(hface); }
      HS.dodge(dx, dz, hface, P.dodgeDist);
      dodgeT = now;
      faceGoal = null;
      ev('esquiva', dx.toFixed(2), dz.toFixed(2));
    }
    // golpe (com buffer de 0.25 s: apertou na esquiva/reação, sai quando der)
    if (now - attackBuf <= 0.25) {
      const a2 = HS.action;
      const blocked = HS.counterActive || (a2 === 'dodge' && HS.actionT < 0.24) || (a2 === 'hit' && HS.actionT < 0.28);
      if (!blocked) {
        attackBuf = -1e9;
        if (counterE && now <= counterUntil && counterE.alive && distHero(counterE) <= P.counterReach) startCounter(counterE);
        else normalAttack(input);
      }
    }
  }
  function startCounter(e) {
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1;
    HS.counter(dx / d, dz / d, Math.max(0, d - 1.05));
    counterTarget = e;
    counterE = null; counterUntil = -1e9;
    faceTrack = e;
    faceTo(e.x, e.z, 0.5);
    if (e.state === 'stagger') e.t = Math.min(e.t, 0.3); // segura o cambaleio até o golpe chegar
    ev('contra', e.i, d.toFixed(2));
  }
  function normalAttack(input) {
    // direção da mira: joystick se apontado, senão a frente do herói
    const mx = input.mx || 0, my = input.my || 0;
    let ax = Math.sin(hface), az = Math.cos(hface);
    if (Math.hypot(mx, my) > 0.3) {
      ax = sRight.x * mx + sUp.x * my; az = sRight.z * mx + sUp.z * my;
      const n = Math.hypot(ax, az); ax /= n; az /= n;
    }
    const t = nearestEnemy(P.assistRange, ax, az, P.assistCone);
    if (t) {
      faceTo(t.x, t.z, 0.3);
      const dx = t.x - hx, dz = t.z - hz, d = Math.hypot(dx, dz);
      if (d > P.assistStop + 0.05) {
        const go = Math.min(d - P.assistStop, 1.0), T = 0.14;
        assistVx = (dx / d) * go / T; assistVz = (dz / d) * go / T; assistUntil = now + T;
      }
    }
    HS.trigger();
  }
  function heroContact(kind) {
    // guardas ficam no chão: golpe dado de cima de um telhado (ou alto no pulo) não alcança
    if (hy > 0.6) { if (kind === 3) counterTarget = null; return; }
    if (kind === 3) {
      const e = counterTarget;
      counterTarget = null;
      if (e && e.alive && distHero(e) <= 2.7) { killEnemy(e, true); return; }
    }
    const fx = Math.sin(hface), fz = Math.cos(hface);
    let best = null, bd = P.heroReach;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > bd || (d > 0.3 && (dx * fx + dz * fz) / d < P.heroCone)) continue;
      best = e; bd = d;
    }
    if (best) struck(best, kind);
  }
  // inimigo levou um golpe normal do herói
  function struck(e, kind) {
    const dx = hx - e.x, dz = hz - e.z, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d;
    const px = e.x + fx * 0.35, pz = e.z + fz * 0.35, py = 1.25;
    const canBlock = (e.state === 'circle' || e.state === 'recover' || e.state === 'approach' || e.state === 'block') && kind !== 2;
    if (canBlock && rnd() < P.blockChance + 0.12 * e.blockRow) {
      e.blockRow = 0;
      e.face = Math.atan2(dx, dz); e.loco.setFace(e.face);
      e.slash.parry(); e.slash.deflect(false, fx, fz);
      e.state = 'block'; e.t = 0;
      burst(px, py + 0.15, pz, 10, 0.7, true);
      clashMark(px, py + 0.15, pz, 0.5);
      onClash(px, py + 0.15, pz, 0.25);
      ev('inimigo-defende', e.i);
      return;
    }
    e.blockRow++;
    e.hp -= kind === 2 ? 2 : 1;
    burst(px, py, pz, kind === 2 ? 30 : 20, kind === 2 ? 1.3 : 1.0, false);
    e.flashT = 0.1;
    if (attacker === e) endAttack(e, 0.3);
    if (counterE === e) { counterE = null; counterUntil = -1e9; }
    if (e.hp <= 0) { killEnemy(e, false); return; }
    onClash(px, py, pz, kind === 2 ? 0.6 : 0.45);
    e.slash.hitReact(fx, fz, e.face, kind === 2 ? 1.3 : 1);
    e.state = 'hit'; e.t = 0;
    ev('acerto', e.i, e.hp);
  }
  function killEnemy(e, counter) {
    const dx = hx - e.x, dz = hz - e.z, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d;
    const px = e.x + fx * 0.3, pz = e.z + fz * 0.3;
    e.alive = false; e.hp = 0;
    e.state = 'down'; e.t = 0;
    e.flashT = 0.12;
    e.slash.setStance(0, 0, 0);
    e.slash.down(fx, fz, e.face);
    if (attacker === e) endAttack(e, 0.6);
    if (counterE === e) { counterE = null; counterUntil = -1e9; }
    burst(px, 1.3, pz, counter ? 44 : 32, counter ? 1.6 : 1.3, counter);
    onClash(px, 1.3, pz, counter ? 1.0 : 0.7);
    K.alive--;
    onEnemyDown(e.i);
    ev(counter ? 'derrubou-contra' : 'derrubou', e.i);
  }

  // golpe do inimigo chegou no tempo do impacto
  function resolveAttack(e) {
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d; // do herói para o inimigo
    const ex = Math.sin(e.face), ez = Math.cos(e.face);
    const inFront = d < P.enemyReach && -(ex * fx + ez * fz) > P.enemyCone;
    const cx = hx + fx * 0.6, cz = hz + fz * 0.6, cy = 1.45; // ponto do choque de lâminas
    const inv = now - dodgeT < P.dodgeInv || HS.counterActive;
    const guarding = HS.action === 'guard' || HS.action === 'block' || HS.action === 'deflect';
    // esquiva no tempo vale mesmo que ela já tenha tirado o herói do alcance
    const dodgedInTime = now - dodgeT <= P.dodgePerfect && !HS.counterActive && heroOk && d < P.enemyReach + P.dodgeDist + 0.6;
    if ((!inFront || !heroOk) && !dodgedInTime) {
      ev('vazio', e.i);
      endAttack(e);
      e.state = 'recover'; e.t = 0;
    } else if (inv || dodgedInTime) {
      if (dodgedInTime) {
        ev('esquiva-no-tempo', e.i);
        e.slash.stagger(-fx, -fz, e.face, 0.85);
        e.state = 'stagger'; e.t = 0;
        openCounter(e);
        spark(e.x, 2.35, e.z, 0, 0.3, 0, 0.45, 0.42, 1.0, 0.85, 0.5, GL.star, 0);
        onClash(e.x, 1.5, e.z, 0.3);
      } else {
        ev('vazio', e.i);
        e.state = 'recover'; e.t = 0;
      }
      endAttack(e);
    } else if (now - parryT <= P.parryWin && HS.action !== 'hit') {
      // APARADA no tempo
      HS.deflect(true, fx, fz);
      faceTo(e.x, e.z, 0.4);
      e.slash.stagger(-fx, -fz, e.face, P.staggerT);
      e.state = 'stagger'; e.t = 0;
      endAttack(e);
      burst(cx, cy, cz, 36, 1.35, true);
      clashMark(cx, cy, cz, 0.95);
      onClash(cx, cy, cz, 0.8);
      openCounter(e);
      ev('aparou', e.i, (now - parryT).toFixed(3));
    } else if (guarding || HS.guardHeld) {
      HS.deflect(false, fx, fz);
      endAttack(e, 0.2);
      e.state = 'recover'; e.t = 0;
      burst(cx, cy, cz, 12, 0.8, true);
      clashMark(cx, cy, cz, 0.55);
      onClash(cx, cy, cz, 0.35);
      ev('bloqueou', e.i);
    } else {
      HS.hitReact(fx, fz, hface, 1);
      faceGoal = null;
      endAttack(e, 0.7);
      e.state = 'recover'; e.t = 0;
      burst(hx + fx * 0.2, 1.3, hz + fz * 0.2, 18, 1.0, false);
      onClash(hx, 1.3, hz, 0.5);
      hitDir.x = fx; hitDir.z = fz;
      onHeroHit(P.heroDmg, hitDir);
      ev('herói-levou', e.i);
    }
  }
  const hitDir = { x: 0, z: 0 };

  // ---------- inimigos: um quadro ----------
  function stanceMove(e, dt, dvx, dvz, turnRate) {
    // vira de frente para o herói (velocidade angular limitada) e anda na postura
    const want = Math.atan2(hx - e.x, hz - e.z);
    const df = wrapA(want - e.face);
    const step = clamp(df * (1 - Math.exp(-10 * dt)), -turnRate * dt, turnRate * dt);
    e.face = wrapA(e.face + step);
    const k = 1 - Math.exp(-6 * dt);
    e.vx += (dvx - e.vx) * k; e.vz += (dvz - e.vz) * k;
    const c = Math.cos(e.face), s = Math.sin(e.face);
    e.slash.setStance(1, e.vx * c - e.vz * s, e.vx * s + e.vz * c);
    e.x += e.vx * dt; e.z += e.vz * dt;
    e.loco.setFace(e.face);
    e.inp.mx = 0; e.inp.my = 0; e.inp.run = false;
  }
  function walkTo(e, dt, tx, tz, run) {
    const dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz);
    const m = d > 0.25 ? Math.min(1, d / 1.2) : 0;
    e.inp.mx = d > 1e-4 ? (dx / d) * m : 0; e.inp.my = d > 1e-4 ? (dz / d) * m : 0; e.inp.run = !!run;
    e.slash.setStance(0, 0, 0);
    e.vx = 0; e.vz = 0;
    return d;
  }
  function updateEnemy(e, dt) {
    if (e.state === 'gone') return;
    e.t += dt;
    const S = e.slash, dh = distHero(e);
    let walk = false; // true: anda pela locomoção (de frente para onde vai); false: postura de luta
    switch (e.state) {
      case 'idle':
        walk = true; walkTo(e, dt, e.x, e.z, false);
        break;
      case 'return':
        walk = true;
        if (walkTo(e, dt, e.spawn.x, e.spawn.z, false) < 0.4) { e.state = 'idle'; e.t = 0; }
        break;
      case 'approach': {
        walk = true;
        const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1;
        walkTo(e, dt, hx + (dx / d) * e.R, hz + (dz / d) * e.R, dh > 7);
        if (dh < P.near) { e.state = 'circle'; e.t = 0; }
        break;
      }
      case 'circle': {
        if (dh > P.near + 1.5) { e.state = 'approach'; e.t = 0; walk = true; break; }
        e.strafeT -= dt;
        if (e.strafeT <= 0) { e.strafeDir = -e.strafeDir; e.strafeT = 1.8 + rnd() * 2.2; }
        // radial (para o raio próprio) + tangencial (andar de lado) + afastar dos vizinhos no círculo
        const rx = (e.x - hx) / (dh || 1), rz = (e.z - hz) / (dh || 1);
        const tx = -rz, tz = rx;
        let vr = clamp((e.R - dh) * 1.6, -P.shuffleMax, P.shuffleMax);
        let vt = e.strafeDir * P.strafe;
        for (const o of enemies) {
          if (o === e || !o.alive) continue;
          const ox = o.x - hx, oz = o.z - hz, od = Math.hypot(ox, oz) || 1;
          const cosA = (ox * rx + oz * rz) / od;
          if (cosA > 0.6) { // vizinho a menos de ~53°: abre espaço
            const side = (ox * tx + oz * tz) >= 0 ? -1 : 1;
            vt += side * 0.9 * (cosA - 0.6) / 0.4;
          }
        }
        vt = clamp(vt, -P.shuffleMax, P.shuffleMax);
        stanceMove(e, dt, rx * vr + tx * vt, rz * vr + tz * vt, 7);
        break;
      }
      case 'close': {
        // passo para perto antes do golpe (sem aviso ainda)
        const rx = (hx - e.x) / (dh || 1), rz = (hz - e.z) / (dh || 1);
        const v = dh > P.closeDist ? P.closeSpeed : 0;
        stanceMove(e, dt, rx * v, rz * v, 9);
        if (dh <= P.closeDist + 0.05 || e.t > 0.75) {
          const tHit = S.strikes[e.atkK].tHit;
          e.windDur = Math.max(0.12, P.warn - tHit);
          S.windup(e.atkK, Math.min(0.22, e.windDur));
          setBlade(e, warnM);
          e.state = 'windup'; e.t = 0; e.warnClock = 0;
          e.impactAt = now + e.windDur + tHit;
          ev('aviso', e.i, (e.windDur + tHit).toFixed(3));
        }
        break;
      }
      case 'windup':
        stanceMove(e, dt, 0, 0, 8);
        warnFx(e, dt);
        if (e.t >= e.windDur) {
          S.trigger(e.atkK);
          e.hitsSeen = S.hits;
          e.state = 'strike'; e.t = 0;
        }
        break;
      case 'strike':
        stanceMove(e, dt, 0, 0, e.t < 0.06 ? 4 : 0.6);
        // avanço do corte (lunge do golpe) ao longo da frente
        e.x += Math.sin(e.face) * S.lunge * dt; e.z += Math.cos(e.face) * S.lunge * dt;
        if (!e.hot) warnFx(e, dt);
        if (S.hits !== e.hitsSeen) { e.hitsSeen = S.hits; resolveAttack(e); }
        else if (e.t > 0.7) { endAttack(e); e.state = 'recover'; e.t = 0; }
        break;
      case 'recover':
        stanceMove(e, dt, 0, 0, 5);
        if (e.t > 0.5) { e.state = 'circle'; e.t = 0; }
        break;
      case 'hit':
      case 'block':
        stanceMove(e, dt, 0, 0, 3);
        if (e.t > (e.state === 'hit' ? 0.55 : 0.4)) { e.state = 'circle'; e.t = 0; }
        break;
      case 'stagger':
        stanceMove(e, dt, 0, 0, 1.5);
        if (e.t > P.staggerT && counterTarget !== e) { e.state = 'recover'; e.t = 0; }
        break;
      case 'down':
        S.setStance(0, 0, 0);
        e.vx = 0; e.vz = 0;
        e.inp.mx = 0; e.inp.my = 0;
        e.loco.setFace(e.face);
        if (e.t > 1.0) { e.state = 'dissolve'; e.t = 0; e.dIdx = 0; }
        break;
      case 'dissolve':
        dissolve(e);
        break;
    }
    // deslocamento das ações (recuos, cambaleio, queda)
    e.x += S.moveVel.x * dt; e.z += S.moveVel.z * dt;
    // golpe acontecendo: o golpe manda; no aviso a lâmina já está trocada
    if ((e.state === 'strike' || e.state === 'windup') && !e.hot && now >= e.impactAt - P.parryWin) {
      e.hot = true;
      setBlade(e, hotM);
      // estrela na ponta da espada: "agora!"
      const s = Math.sin(e.face), c = Math.cos(e.face);
      spark(e.x + s * 0.5, 2.25, e.z + c * 0.5, 0, 0.2, 0, 0.3, 0.55, 1.0, 0.9, 0.55, GL.star, 0);
      ev('janela-aparar', e.i);
    }
    if (e.flashT > 0) { e.flashT -= dt; setFlash(e, e.flashT > 0); }
    // locomoção (andar normal ou parado por baixo da postura)
    LCTX.moveScale = S.moveScale;
    LCTX.lunge = 0;
    const v = e.loco.update(dt, e.inp, LCTX);
    if (walk) { e.x += v.vx * dt; e.z += v.vz * dt; e.face = e.loco.face; }
  }
  // "!" de letras acima da cabeça: barra e ponto, cada um desenhado 2x lado a lado (traço grosso).
  // Emite por tempo (30 por s, vida 0.08 s), não por quadro: o brilho é igual em qualquer FPS.
  // Na janela de aparar fica quase branco.
  function warnFx(e, dt) {
    e.warnClock -= dt;
    if (e.warnClock > 0) return;
    e.warnClock += 1 / 30;
    if (e.warnClock < 0) e.warnClock = 0;
    const hy = e.rig.pelvis.position.y + 0.95; // ~ topo do chapéu
    const r = 1.0, g = e.hot ? 0.88 : 0.58, b = e.hot ? 0.55 : 0.14;
    for (let k = -1; k <= 1; k += 2) {
      const ox = sRight.x * 0.022 * k, oz = sRight.z * 0.022 * k;
      spark(e.x + ox, hy + 0.52, e.z + oz, 0, 0, 0, 0.08, 0.5, r, g, b, GL.bar, 0);
      spark(e.x + ox, hy + 0.33, e.z + oz, 0, 0, 0, 0.08, 0.52, r, g, b, GL.dot, 0);
    }
  }
  // choque de lâminas: um "X" grande de / e \ no ponto do choque + estrela
  function clashMark(x, y, z, size) {
    spark(x, y, z, 0, 0, 0, 0.2, size, 1.0, 0.92, 0.7, GL.slash, 0);
    spark(x, y, z, 0, 0, 0, 0.2, size, 1.0, 0.92, 0.7, GL.back, 0);
    spark(x, y, z, 0, 0.2, 0, 0.3, size * 0.8, 1.0, 0.75, 0.35, GL.star, 0);
  }
  // desfaz em letras: some peça por peça de baixo para cima, cada uma solta letras que sobem
  const wp = new THREE.Vector3();
  function dissolve(e) {
    const list = e.rig.meshes, T = 0.65;
    const n = Math.min(list.length, Math.floor((list.length * e.t) / T));
    if (e.dIdx < n) e.root.updateMatrixWorld(true);
    const col = e.look === 'guarda' ? [1.0, 0.45, 0.42] : [0.55, 0.72, 1.0];
    while (e.dIdx < n) {
      const me = list[e.dIdx++];
      me.getWorldPosition(wp);
      me.visible = false;
      for (let k = 0; k < 3; k++) {
        spark(wp.x + (rnd() - 0.5) * 0.2, wp.y, wp.z + (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.8, 0.5 + rnd() * 0.9, (rnd() - 0.5) * 0.8,
          0.5 + rnd() * 0.5, 0.2 + rnd() * 0.12, col[0], col[1], col[2], LET[(rnd() * LET.length) | 0], -0.04);
      }
    }
    if (e.t >= T) {
      e.state = 'gone';
      e.root.visible = false;
      if (e.blob) e.blob.visible = false;
    }
  }

  // ---------- diretor de ataques ----------
  function director() {
    if (attacker || !engaged || !heroOk || now < nextAttackAt) return;
    if (HS.action === 'hit' || HS.counterActive || counterE) return;
    let pick = null, n = 0;
    for (const e of enemies) {
      if (!e.alive || e.state !== 'circle' || distHero(e) > P.near) continue;
      n++;
      // evita repetir o mesmo atacante quando há outros
      if (e === lastAttacker && n > 0 && pick) continue;
      if (!pick || rnd() < 1 / n || pick === lastAttacker) pick = e;
    }
    if (!pick) return;
    attacker = pick;
    pick.atkK = rnd() < 0.65 ? 0 : 1;
    pick.state = 'close'; pick.t = 0;
    ev('ataca', pick.i, pick.atkK);
  }

  // ---------- separação e colisão ----------
  function separate() {
    for (let a = 0; a < enemies.length; a++) {
      const e = enemies[a];
      if (e.state === 'gone') continue;
      // com o herói (não no cerco apertado do golpe)
      if (e.alive) {
        const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
        if (d < P.sepHero && d > 1e-4) { e.x = hx + (dx / d) * P.sepHero; e.z = hz + (dz / d) * P.sepHero; }
      }
      for (let b = a + 1; b < enemies.length; b++) {
        const o = enemies[b];
        if (o.state === 'gone') continue;
        const dx = o.x - e.x, dz = o.z - e.z, d = Math.hypot(dx, dz);
        if (d < P.sepEnemy && d > 1e-4) {
          const push = (P.sepEnemy - d) / 2;
          e.x -= (dx / d) * push; e.z -= (dz / d) * push; o.x += (dx / d) * push; o.z += (dz / d) * push;
        }
      }
      if (worldCircles) {
        for (let k = 0; k < worldCircles.length; k++) {
          const c = worldCircles[k], r = c[2] + 0.15;
          const dx = e.x - c[0], dz = e.z - c[1], d = Math.hypot(dx, dz);
          if (d < r && d > 1e-4) { e.x = c[0] + (dx / d) * r; e.z = c[1] + (dz / d) * r; }
        }
      }
      if (bounds) { e.x = clamp(e.x, bounds.minx, bounds.maxx); e.z = clamp(e.z, bounds.minz, bounds.maxz); }
    }
  }

  // ---------- quadro ----------
  K.update = function (dt, input, hi) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    now += dt;
    input = input || {};
    hi = hi || {};
    hx = hi.x || 0; hz = hi.z || 0; hy = hi.y || 0; hface = hi.face || 0;
    heroOk = (hi.state == null || hi.state === 'ground') && !hi.busy;

    // acordar / soltar
    if (!engaged) {
      for (const e of enemies) {
        if (e.alive && (e.state === 'idle' || e.state === 'return') && distHero(e) < P.aggro) { engaged = true; break; }
      }
      if (engaged) {
        nextAttackAt = now + P.firstGap;
        for (const e of enemies) if (e.alive && (e.state === 'idle' || e.state === 'return')) { e.state = 'approach'; e.t = 0; }
        ev('acordaram');
      }
    } else {
      let anyNear = false;
      for (const e of enemies) if (e.alive && distHero(e) < P.leash) anyNear = true;
      if (!anyNear && K.alive > 0) {
        engaged = false;
        for (const e of enemies) if (e.alive) { endAttack(e); e.state = 'return'; e.t = 0; }
        ev('soltaram');
      }
    }

    heroInput(input);
    if (HS.hits !== heroHitsSeen) { heroHitsSeen = HS.hits; heroContact(HS.hitKind); }
    // contra-ataque acabou (ou foi cancelado) sem acertar: solta o alvo para ele sair do cambaleio
    if (counterTarget && !HS.counterActive) counterTarget = null;
    if (counterE && (now > counterUntil || !counterE.alive)) { counterE = null; counterUntil = -1e9; }
    director();

    // volta de todos (antes de animar: quem volta já sai posado neste quadro)
    if (K.alive <= 0) {
      let allGone = true;
      for (const e of enemies) if (e.state !== 'gone') allGone = false;
      if (allGone && respawnAt < 0) respawnAt = now + P.respawn;
      if (respawnAt >= 0 && now >= respawnAt) { K.reset(); ev('voltaram'); }
    }

    for (const e of enemies) {
      const S = e.slash;
      S.update(dt);
      updateEnemy(e, dt);
    }
    separate();
    for (const e of enemies) {
      if (e.state === 'gone') continue;
      e.root.position.set(e.x, 0, e.z);
      e.root.rotation.y = e.face;
      e.loco.pose(e.rig, dt);
      e.slash.pose(e.rig, dt);
      if (e.blob) e.blob.position.set(e.x, 0.02, e.z);
    }

    // saídas para o herói
    let mvx = HS.moveVel.x, mvz = HS.moveVel.z;
    if (now < assistUntil && HS.active) { mvx += assistVx; mvz += assistVz; }
    K.heroMove.vx = mvx; K.heroMove.vz = mvz;
    if (faceTrack) {
      if (HS.counterActive && faceTrack.state !== 'gone') faceGoal = Math.atan2(faceTrack.x - hx, faceTrack.z - hz);
      else faceTrack = null;
    }
    if (faceGoal !== null) {
      const d = wrapA(faceGoal - faceCur);
      faceCur = wrapA(faceCur + clamp(d * (1 - Math.exp(-28 * dt)), -22 * dt, 22 * dt));
      K.heroFace = faceCur;
      if (Math.abs(d) < 0.01 && now > faceHoldUntil && !faceTrack) faceGoal = null;
    } else K.heroFace = null;
    const a = HS.action;
    K.heroAction = HS.counterActive ? 'counter' : a === 'guard' || a === 'block' || a === 'deflect' ? 'parry' : a === 'dodge' ? 'dodge' : a === 'hit' ? 'hit' : null;
    K.heroInvincible = now - dodgeT < P.dodgeInv || HS.counterActive;
    K.engaged = engaged;
    K.attacker = attacker ? attacker.i : -1;
    K.counterOpen = !!counterE && now <= counterUntil;
  };

  // círculos de colisão dos inimigos vivos para o game: [[x, z, r], ...] (mesmo array, sem alocar)
  const circ = enemies.map(() => [0, 0, P.bodyR]);
  const circOut = [];
  K.circles = function () {
    circOut.length = 0;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      circ[i][0] = e.x; circ[i][1] = e.z;
      circOut.push(circ[i]);
    }
    return circOut;
  };

  K.reset = function () {
    for (const e of enemies) {
      e.alive = true; e.hp = P.hp; e.x = e.spawn.x; e.z = e.spawn.z; e.state = 'idle'; e.t = 0;
      e.vx = 0; e.vz = 0; e.hot = false; e.flashT = 0; e.blockRow = 0; e.dIdx = 0;
      e.slash.clear();
      e.root.visible = true;
      for (const me of e.rig.meshes) me.visible = true;
      setFlash(e, false);
      setBlade(e, e.rig.bladeMat);
      if (e.blob) e.blob.visible = true;
      e.face = Math.atan2(hx - e.x, hz - e.z);
      e.loco.setFace(e.face);
      // letras aparecendo no lugar
      for (let k = 0; k < 10; k++) {
        const a = rnd() * Math.PI * 2;
        spark(e.x + Math.cos(a) * 0.4, 0.2 + rnd() * 1.6, e.z + Math.sin(a) * 0.4, 0, 0.4, 0, 0.6, 0.22, 0.7, 0.75, 0.85, LET[(rnd() * LET.length) | 0], 0);
      }
    }
    K.alive = enemies.length;
    engaged = false; attacker = null; lastAttacker = null; counterE = null; counterTarget = null; faceTrack = null;
    faceGoal = null; assistUntil = 0; counterUntil = -1e9;
    respawnAt = -1;
  };

  // pose inicial (antes do primeiro quadro)
  for (const e of enemies) {
    e.root.position.set(e.x, 0, e.z);
    e.loco.setFace(e.face);
    e.loco.pose(e.rig, 1 / 60);
  }
  return K;
}
