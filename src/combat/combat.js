// Combate com espada (v8): guardas da vila que cercam o mascarado, um ataca por vez, e o jogador apara,
// segura a defesa, esquiva, prende a lâmina e responde. Só a MECÂNICA do gênero (luta em ritmo com
// resposta); desenho, poses, sinais e interface são deste jogo. Estudo em docs/estudo-combate.md.
//
// Contrato em docs/CONTRATO-v5.md (seção 4). ES module puro: THREE chega por parâmetro.
//
// Como funciona (uma luta)
// - Os inimigos ficam parados nos spawns. Quando o herói chega perto, todos acordam e o CERCAM, de frente
//   para ele, andando de lado. Cada um tem um TEMPERAMENTO (casaco vinho = agressivo, azul = cauteloso):
//   o agressivo cerca curto, ataca com pausas curtas, gosta de combo e finta, aceita choque de lâminas e
//   responde quando defende; o cauteloso cerca largo, recua (depois de levar, quando o herói encosta, e às
//   vezes sai do afundo), defende mais e prefere estocada. Os dois avançam e recuam no cerco (marcha/recuo).
// - Um DIRETOR escolhe um atacante por vez e o TIPO de ataque (sorteio com peso do temperamento, nunca o
//   mesmo tipo duas vezes seguidas). Cada tipo tem um AVISO próprio de letras laranja:
//     corte alto  "!"  sobre a cabeça      -> aparar, segurar ou esquivar
//     estocada    "- - >" na cintura       -> esquiva de LADO (melhor: ele passa reto), aparar, segurar
//     combo duplo "!!"                     -> aparar os dois (o 2º abre a resposta)
//     finta       "~" piscando sobre o "!" -> NÃO segurar a defesa (vira batida e quebra a guarda);
//                                             esperar a lâmina ficar BRANCA e aparar
//   A lâmina fica laranja no aviso e quase branca na janela de aparar (0.25 s antes do impacto).
// - Defender (borda) na janela = APARADA: faísca grande, o inimigo cambaleia e abre a RESPOSTA por 0.6 s
//   (apertar golpe nesse tempo, ou já durante a aparada, lança o herói até ele e derruba com um golpe só).
//   Segurar defender BLOQUEIA, mas gasta POSTURA (K.heroPosture 0..1, volta sozinha sem defender); postura
//   zero ou batida da finta = GUARDA QUEBRADA (~0.5 s sem defesa; dá para esquivar).
// - Esquiva (borda + direção do joystick): ~2 m, invencível 0.25 s; no tempo abre a resposta (contra estocada
//   só se for de lado; recuar só escapa).
// - CHOQUE DE ESPADAS: golpe do herói e golpe do inimigo no mesmo tempo prendem as lâminas (o agressivo às
//   vezes prende de propósito). Apertar golpe rápido empurra; vencer cambaleia o inimigo com resposta longa,
//   perder quebra a guarda. Esquivar solta.
// - Golpes do herói variam pelo contexto (quem escolhe é este módulo, via slash.chooser e dashAttack):
//     joystick para o inimigo  -> estocada        joystick de lado -> corte lateral daquele lado
//     joystick para trás        -> corte recuando  inimigos dos dois lados -> giro (acerta todos em volta)
//     inimigo a 2.6–4.8 m       -> afundo (estocada que cobre a distância)
//     sem joystick              -> combo de 3 com variações (nunca o mesmo golpe 2x seguidas, nem a mesma
//                                  sequência do combo anterior)
//   O passo 3 do combo (e o corte alto encadeado) tira 2 e não pode ser defendido. Vida 3.
// - Respostas e quedas variadas: resposta diagonal, em estocada (depois de esquivar a estocada) ou em corte
//   alto (depois de vencer o choque); cada uma derruba de um jeito (gira e cai, ajoelha, senta para trás).
//   O último inimigo cai em câmera lenta (onClash força 1).
//
// Integração no game.js (ordem dentro do update, com adt = dt já com hit-stop) — igual à v5:
//   slashA.update(adt);
//   K.update(adt, { mx, my, attack, parry, parryHeld, dodge }, { x, z, y, face, state: heroState, busy });
//   if (K.heroFace !== null) loco.setFace(K.heroFace);
//   v = loco.update(adt, input, { ..., moveScale: slashA.moveScale, lunge: slashA.lunge });
//   x += (v.vx + K.heroMove.vx) * adt; z += (v.vz + K.heroMove.vz) * adt; ...
//   O golpe (game.slash()) vira input.attack = true (borda) e quem chama slashA.trigger()/dashAttack() é o K.
//   O dano no boneco continua no onHit do slashA (checkHit): onHit recebe o PASSO do combo (2 = forte).
//
// Desempenho: no máximo 4 inimigos; geometrias e materiais compartilhados (createRig com matCache); troca
// de material em vez de materiais por inimigo; nada é alocado por quadro; colisão por círculos; sem física.

import { CLASSES } from '../ascii/atlas.js';

export function createCombat(THREE, ctx) {
  const P = {
    max: 4, //               inimigos no máximo
    hp: 3, //                vida de cada um
    aggro: 9, //             m: herói a essa distância de um inimigo parado acorda todos
    leash: 22, //            m: herói longe disso de todos -> voltam para os spawns
    near: 4.8, //            m: abaixo disso andam em postura de luta (de frente), acima andam normal
    shuffleMax: 1.0, //      m/s máx. na postura
    closeSpeed: 2.8, //      m/s do passo para perto antes do golpe
    parryWin: 0.25, //       s: aparar = apertar defender até isso antes do impacto
    parryLock: 0.45, //      s: apertos repetidos mais rápidos que isso não contam (sem apertar sem parar)
    counterWin: 0.6, //      s: depois de aparar/esquivar no tempo, apertar golpe nesse tempo = resposta
    counterWinLong: 0.85, // s: idem depois de esquiva lateral na estocada ou de vencer o choque
    counterReach: 3.4, //    m: até onde o dash da resposta vai buscar o alvo
    dodgeDist: 2.0, //       m
    dodgeInv: 0.25, //       s de invencibilidade
    dodgePerfect: 0.3, //    s: esquiva começada até isso antes do impacto abre a resposta
    staggerT: 1.0, //        s cambaleando
    gap: [0.9, 1.7], //      s entre um ataque e o próximo (vezes o temperamento de quem atacou)
    firstGap: 1.1, //        s até o primeiro ataque depois de acordar
    heroReach: 2.4, //       m: alcance do golpe normal do herói
    thrustReach: 2.9, //     m: alcance da estocada do herói
    heroCone: 0.3, //        cos do cone do golpe normal (~72°)
    assistRange: 2.6, //     m: mira assistida
    assistCone: 0.5, //      cos 60°
    assistStop: 1.55, //     m: desliza até essa distância do alvo
    lungeMin: 2.6, lungeMax: 4.8, // m: afundo para alvo nessa distância
    spinR: 2.8, //           m: raio do giro
    spinCD: 2.5, //          s entre um giro e outro
    respawn: 4.0, //         s depois de todos caírem
    heroDmg: 1, //           dano no herói por golpe levado
    sepEnemy: 0.95, //       m entre inimigos
    sepHero: 1.0, //         m entre inimigo e herói
    bodyR: 0.45, //          raio de colisão do inimigo para o game (somado ao do herói no game)
    // v8
    doubleGap: 0.22, //      s: do 1º contato do combo duplo até começar o 2º golpe
    feintPause: 0.4, //      s: da finta (meio golpe) até o impacto de verdade
    riposteWarn: 0.42, //    s: aviso da resposta do inimigo depois de defender o herói
    postureRegen: 0.2, //    por s, depois de postureDelay sem bloquear
    postureDelay: 1.2, //    s
    brokenT: 0.5, //         s de guarda quebrada (sem defender nem golpear)
    brokenDodge: 0.2, //     s: depois disso já pode esquivar com a guarda quebrada
    bindMax: 1.8, //         s: choque de espadas dura no máximo isso
    bindPress: 0.2, //       quanto cada aperto de golpe empurra (vence em 1)
    bindSpace: 1.35, //      m entre herói e inimigo com as lâminas presas
    bindWindow: 0.16, //     s: golpe do herói e do inimigo com impactos até isso de diferença = choque
    forceAtk: null, //       só testes: força o tipo de ataque do inimigo
    // v11: escopeteiro (spawn com musket: true)
    mDist: 10, mFar: 12, //  m: distância que ele mantém do herói (8 a 12) e acima disso volta a se aproximar
    mMinD: 4.5, mMaxD: 14, // m: só mira com o herói nessa faixa
    mMelee: 2.3, //          m: mais perto que isso dá coronhada (no lugar do tiro)
    mFirst: 2.5, //          s: do começo da luta até o primeiro tiro
    mGap: 5.5, //            s entre um tiro e a próxima mira (de qualquer escopeteiro)
    aimT: 1.3, //            s mirando (linha laranja) até o fogo na caçoleta
    reaimT: 0.85, //         s da mira de novo depois de falhar
    aimFollow: 6, //         1/s: a mira segue o herói com atraso (esquivar cedo não adianta)
    panT: 0.12, //           s do fogo na caçoleta até o tiro sair
    misfire: 0.2, //         chance de falhar (fogo na caçoleta, sem bala)
    misfireWet: 0.3, //      idem com chuva (pólvora molhada)
    reprimeT: 1.1, //        s escorvando de novo depois de falhar
    reloadT: 7, //           s de recarga (vulnerável)
    reloadBack: 1.6, //      s do começo da recarga recuando, se o herói estiver perto
    ballV: 90, //            m/s da bala (rastro visível uns quadros)
    ballR: 0.35, //          m: herói até isso da linha do tiro leva a bala
    ballMax: 60, //          m
    ballDmg: 1, ballPosture: 0.3,
    forceMisfire: null, //   só testes: true/false força a falha
    // v13: chute (desequilibra e abre a resposta em corte alto que racha a cabeça)
    kickHit: 0.17, //        s do aperto até o pé chegar
    kickReach: 1.75, //      m
    kickCone: 0.35, //       cos do cone (~70°)
    kickCD: 0.9, //          s entre chutes
    kickWin: 1.1, //         s de resposta depois do chute
  };
  if (ctx.params) Object.assign(P, ctx.params);

  // ataques do inimigo (cada um com aviso, distância, alcance e custo de postura no bloqueio)
  const ATK = {
    alto: { warn: 0.55, close: 1.9, reach: 2.6, cone: 0.25, cost: 0.34 },
    estocada: { warn: 0.62, close: 2.55, reach: 3.3, cone: 0.55, cost: 0.25 },
    duplo: { warn: 0.55, close: 1.9, reach: 2.6, cone: 0.25, cost: 0.22 },
    finta: { warn: 0.55, close: 1.9, reach: 2.6, cone: 0.25, cost: 0.34 },
    coronha: { warn: 0.6, close: 1.7, reach: 2.3, cone: 0.3, cost: 0.3 }, // v11: escopeteiro de perto
  };
  const ATK_TYPES = ['alto', 'estocada', 'duplo', 'finta'];
  // temperamentos: pesos dos ataques, cerco, pausa, chance de defender/prender/responder/recuar
  const TEMPERS = {
    agressivo: { ring: [2.3, 2.9], gap: 0.75, w: [3, 1.2, 3, 2], block: 0.22, bind: 0.3, riposte: 0.55, retreat: 0, evade: 0,
      strafe: 0.65, press: 0.35, drift: 0.55 },
    cauteloso: { ring: [3.0, 3.7], gap: 1.25, w: [2, 3, 1, 1.2], block: 0.45, bind: 0.06, riposte: 0.35, retreat: 0.6, evade: 0.35,
      strafe: 0.5, press: 0, drift: 0.4 },
  };
  const ttls = ctx.tempers || ['agressivo', 'cauteloso'];

  const scene = ctx.scene;
  const hero = ctx.hero;
  const HS = hero.slash;
  const GL = ctx.glyphs || {};
  const FLAT = CLASSES.flat();
  const G_GT = FLAT.indexOf('>'), G_LT = FLAT.indexOf('<');
  const emitFn = ctx.emit || (() => {});
  const noop = () => {};
  const onHeroHit = ctx.onHeroHit || noop, onEnemyDown = ctx.onEnemyDown || noop, onClash = ctx.onClash || noop;
  const onEvent = ctx.onEvent || null; // opcional (testes): onEvent(nome, dados)
  // v9: cortes (buracos no corpo, pedaços soltos, lascas de letra); só visual, não muda a luta
  const cuts = ctx.cuts || null;
  const frnd = Math.random; //  sorteio só do visual (não gasta o rnd da luta)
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
  // sorteio com pesos (w[i] = 0 tira a opção); sem alocar
  function pickW(w, n) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += w[i];
    if (sum <= 0) return 0;
    let r = rnd() * sum;
    for (let i = 0; i < n; i++) { r -= w[i]; if (r < 0) return i; }
    return n - 1;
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
  // v11: escopeteiro de jaqueta de couro (cor de couro apagada), capacete
  const MUSKET_LOOK = { name: 'escopeteiro', coat: [0.5, 0.43, 0.34], hat: 'capacete' };
  const cE = C * 0.75;
  const mk = (key, o) => cache['m:' + key] || (cache['m:' + key] = ctx.mat(o));
  // lâmina no aviso (laranja) e na janela de aparar (quase branca): um material para todos (só um ataca por vez)
  const warnM = mk('bladeWarn', { cell: 0.05, baseCol: [1.0, 0.6, 0.25], emi: [0.95, 0.42, 0.08], fill: 0.45, glow: 1.2, glyph: 'bar' });
  const hotM = mk('bladeHot', { cell: 0.05, baseCol: [1.0, 0.9, 0.7], emi: [1.25, 0.95, 0.55], fill: 0.6, glow: 2.0, glyph: 'bar' });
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
  let mWarnM = null, mHotM = null; // v11: aviso no cano (sem a letra fixa da lâmina)
  for (let i = 0; i < spawns.length; i++) {
    const isM = !!spawns[i].musket;
    // v13: o spawn pode escolher o temperamento (vinho = agressivo, azul = cauteloso)
    const sT = spawns[i].temper;
    const look = isM ? MUSKET_LOOK : sT === 'agressivo' ? LOOKS[0] : sT === 'cauteloso' ? LOOKS[1] : LOOKS[i % LOOKS.length];
    const tname = isM ? 'cauteloso' : sT || ttls[i % ttls.length];
    const tp = typeof tname === 'object' ? Object.assign({}, TEMPERS.agressivo, tname) : TEMPERS[tname] || TEMPERS.agressivo; // objeto: só testes
    const rig = ctx.createRig(THREE, ctx.mat, C, isM ? { look, matCache: cache, musket: true } : { look, matCache: cache });
    if (isM && !mWarnM) {
      mWarnM = mk('barrelWarn', { cell: 0.045, baseCol: [1.0, 0.6, 0.25], emi: [0.95, 0.42, 0.08], fill: 0.45, glow: 1.2 });
      mHotM = mk('barrelHot', { cell: 0.045, baseCol: [1.0, 0.9, 0.7], emi: [1.25, 0.95, 0.55], fill: 0.6, glow: 2.0 });
    }
    const loco = ctx.createLocomotion(THREE, { walkSpeed: 1.35, runSpeed: 3.6 });
    loco.params.hatW = 24;
    loco.params.hatZeta = 0.7;
    const slash = ctx.createSlash(THREE, {});
    scene.add(rig.root);
    // v15: guarda de escudo: um broquel redondo na frente do peito, do lado esquerdo. Golpe de frente quica nele;
    // o chute arranca o escudo (vira pedaço que cai) e aí ele apanha como os outros
    if (spawns[i].shield && !isM) {
      const sg = new THREE.Group();
      sg.position.set(0.24, -0.06, 0.26);
      sg.rotation.set(Math.PI / 2, 0, -0.25);
      rig.chest.add(sg);
      const shM = mk('shield', { cell: 0.06, baseCol: [0.55, 0.5, 0.42], emi: [0.3, 0.27, 0.22], fill: 0.2, noise: 0.35 });
      const rimM = mk('shieldRim', { cell: 0.045, baseCol: [0.78, 0.8, 0.86], emi: [0.5, 0.52, 0.58], fill: 0.3 });
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.045, 18), shM);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.022, 4, 22), rimM);
      rim.rotation.x = Math.PI / 2;
      const boss = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), rimM);
      boss.position.y = 0.03;
      sg.add(disc); sg.add(rim); sg.add(boss);
      rig.shield = sg;
      rig.meshes.push(disc, rim, boss);
    }
    if (cuts) { cuts.prepare(rig.meshes); rig.cut = { hidden: [] }; }
    let blob = null;
    if (blobGeo) {
      blob = new THREE.Mesh(blobGeo, blobMat);
      blob.rotation.x = -Math.PI / 2;
      blob.layers.set(ctx.envLayer);
      scene.add(blob);
    }
    const sx = spawns[i].x, sz = spawns[i].z;
    const R0 = isM ? P.mDist : tp.ring[0] + (tp.ring[1] - tp.ring[0]) * ((i * 0.37) % 1);
    enemies.push({
      i, rig, root: rig.root, loco, slash, blob, look: look.name, temper: typeof tname === 'string' ? tname : 'teste', T: tp,
      spawn: { x: sx, z: sz },
      alive: true, hp: P.hp, x: sx, z: sz, face: 0, state: 'idle', t: 0,
      R: R0, Rgoal: R0, Rt: 1 + i * 0.6, //       raio do cerco (muda: marcha e recuo)
      strafeDir: i % 2 ? 1 : -1, strafeT: 1.5 + i * 0.7,
      vx: 0, vz: 0, //            velocidade da postura (mundo, suavizada)
      atk: 'alto', A: ATK.alto, seq0: 0, seq1: 1, seqI: 0, pending: false, nextTrig: 0,
      windDur: 0, warnDur: 0.55, fakeAt: 0, fakeDone: false,
      impactAt: 0, hot: false, hitsSeen: 0, lastK: -1,
      flashT: 0, warnClock: 0, warnN: 0, blockRow: 0, dIdx: 0,
      counterHint: 0, //          resposta que o herói vai usar contra ele (3, 7, 8)
      riposteAt: -1, retreatCD: 0, retreatV: 2.3, retreatT: 0.45, deathV: 0,
      inp: { mx: 0, my: 0, run: false },
      wM: isM ? mWarnM : warnM, hM: isM ? mHotM : hotM,
      // v11: escopeta
      musket: isM, M: isM ? rig.musket : null, loaded: true, reloadLeft: 0, losT: 0,
      aimDur: P.aimT, aimN: 0, aimClock: 0, locked: false, lockAt: 0, miss: false, recoil: 0, dotClock: 0,
      aim: isM ? new THREE.Vector3() : null, lockO: isM ? new THREE.Vector3() : null, lockD: isM ? new THREE.Vector3() : null,
      muzzle: isM ? new THREE.Vector3(sx, 1.5, sz) : null, pan: isM ? new THREE.Vector3(sx, 1.5, sz) : null,
      mp: isM ? { pos: new THREE.Vector3(), q: new THREE.Quaternion(), w: 0, init: false } : null,
      ballSeen: 0,
      // v13: fases. group = encontro; hold = parado e visível até K.release(group); dormant = invisível até K.wake(group)
      group: spawns[i].group || null, hold: !!spawns[i].hold, dormant: !!spawns[i].dormant, key: !!spawns[i].key,
      kickedAt: -1e9,
      shield: !!rig.shield, //  v15: escudo na mão (cai com o chute)
      disarm: !!spawns[i].disarm, disarmDone: false, // v16: bate forte na lâmina e a espada voa (uma vez)
      blindT: 0, bumpCD: 0, flyT: 0, flyX: 0, flyZ: 0, // v16: barril na cabeça; arremessado
    });
  }
  const LCTX = { screenRight: { x: 1, z: 0 }, screenUp: { x: 0, z: 1 }, moveScale: 1, lunge: 0 };

  // ---------- estado da luta ----------
  let now = 0;
  let engaged = false, fightAttacks = 0, lastAtkType = -1;
  let attacker = null, nextAttackAt = 0, lastAttacker = null;
  let parryT = -1e9, parryPressT = -1e9, dodgeT = -1e9, attackBuf = -1e9, atkMx = 0, atkMy = 0;
  let dodgeDx = 0, dodgeDz = 0;
  let counterE = null, counterUntil = -1e9, counterTarget = null, lastCounterK = -1, lastDeath = -1;
  let heroHitsSeen = HS.hits || 0;
  let faceGoal = null, faceCur = 0, faceHoldUntil = 0, faceTrack = null;
  let assistUntil = 0, assistVx = 0, assistVz = 0;
  let respawnAt = -1;
  let hx = 0, hz = 0, hy = 0, hface = 0, heroOk = true;
  // v8: postura, guarda quebrada, choque de espadas, giro, escolha dos golpes do herói
  let posture = 1, lastBlockT = -1e9, brokenUntil = -1e9, postureFxClock = 0;
  let bindE = null, bindT = 0, bindBar = 0, bindFxClock = 0;
  let spinOn = false, spinBase = 0, lastSpinT = -1e9;
  let dashTarget = null;
  let intentK = 0, intentSide = 0, intentT = -1e9; // 0 nada, 1 estocada, 2 lateral, 3 giro
  const comboSeq = [-1, -1, -1], lastCombo = [-1, -1, -1];
  // v11: escopeta (um mirando por vez, divide a vez com as espadas), bala em voo, empurrão no herói
  let musketE = null, musketNext = 0, ballId = 0;
  const ball = { on: false, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0, s: 0, end: 0, heroDone: false, from: null, t0: 0,
    hit: { point: new THREE.Vector3(), normal: new THREE.Vector3(), dist: 0, kind: null, prop: null, keg: null } };
  let kbVx = 0, kbVz = 0, kbT = 0;
  let kickT = -1e9, kickPending = false;

  const K = {
    params: P,
    enemies,
    alive: enemies.length,
    heroMove: { vx: 0, vz: 0 }, // m/s extra do herói neste quadro (esquiva, dash, recuo, mira, choque)
    heroFace: null, //            yaw para o game pôr no herói (loco.setFace) ou null
    heroAction: null, //          'parry' | 'dodge' | 'counter' | 'hit' | v8: 'bind' | 'broken' | 'attack' | null
    heroInvincible: false,
    engaged: false,
    attacker: -1, //              índice do inimigo atacando, -1 se nenhum
    attackType: null, //          v8: tipo do ataque em curso ('alto' | 'estocada' | 'duplo' | 'finta') ou null
    counterOpen: false, //        janela de resposta aberta agora
    // v8 (para HUD opcional no game/main; o jogo já mostra tudo em letras na cena)
    heroPosture: 1, //            0..1: postura da defesa segurada
    heroBroken: false, //         guarda quebrada agora
    bindActive: false, //         lâminas presas agora (apertar golpe rápido)
    bindBar: 0, //                -1..1: quem está vencendo o choque (1 = herói vence)
    // v11 (o game liga): fx = { ray(o, d, max) -> hit | null, impact(hit), shot(o, d), pan(p, falhou) };
    // onStrike(x, z, face, reach) a cada golpe do herói que chega (barris); wet = chuva (pólvora molhada)
    fx: null,
    onStrike: null,
    onReset: null, //             chamado quando os guardas voltam (barris voltam junto)
    wet: false,
    musketAim: -1, //             índice do escopeteiro mirando, -1 se nenhum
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
  function nearestEnemy(maxD, dirx, dirz, cone, minD) {
    let best = null, bd = maxD;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > bd || d < (minD || 1e-4)) continue;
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
      nextAttackAt = now + (P.gap[0] + rnd() * (P.gap[1] - P.gap[0])) * e.T.gap + (extra || 0);
    }
    setBlade(e, e.rig.bladeMat);
    e.hot = false; e.pending = false;
  }
  function openCounter(e, hint, long) {
    counterE = e;
    counterUntil = now + (long ? P.counterWinLong : P.counterWin);
    e.counterHint = hint || 0;
    ev('janela', e.i);
  }
  function guarding() {
    const a = HS.action;
    return a === 'guard' || a === 'block' || a === 'deflect' || HS.guardHeld;
  }
  // guarda quebrada (postura zero, batida da finta ou choque perdido)
  function breakGuard(fx, fz, why) {
    posture = 0; lastBlockT = now;
    brokenUntil = now + P.brokenT;
    HS.guardHeld = false;
    HS.guardBreak(fx, fz, hface);
    faceGoal = null;
    const cx = hx + fx * 0.5, cz = hz + fz * 0.5;
    for (let k = 0; k < 8; k++) {
      const a = rnd() * Math.PI * 2;
      spark(cx, 1.5, cz, Math.cos(a) * 2.2, 1 + rnd() * 2, Math.sin(a) * 2.2, 0.45, 0.3, 1.0, 0.45, 0.12, k & 1 ? GL.slash : GL.back, 1);
    }
    onClash(cx, 1.5, cz, 0.5);
    ev('guarda-quebrou', why);
  }

  // ---------- o herói ----------
  function heroInput(input) {
    const broken = now < brokenUntil;
    HS.guardHeld = heroOk && !!input.parryHeld && !broken && !bindE;
    if (bindE) { bindInput(input); return; }
    if (input.attack) { attackBuf = now; atkMx = input.mx || 0; atkMy = input.my || 0; }
    if (!heroOk) return;
    const act = HS.action;
    if (input.parry && !broken) {
      // aperto que conta para o tempo da aparada (apertar sem parar não vale)
      if (now - parryPressT > P.parryLock) parryT = now;
      parryPressT = now;
      if (!(act === 'hit' && HS.actionT < 0.25) && !HS.counterActive) {
        HS.parry();
        const t = attacker || nearestEnemy(4.5);
        if (t) faceTo(t.x, t.z, 0.35);
      }
    }
    // v13: chute (não com a guarda quebrada nem no meio de outro golpe)
    if (input.kick && !broken && !HS.counterActive && !HS.dashing && now - kickT > P.kickCD && !(act === 'hit' && HS.actionT < 0.28)) {
      kickT = now; kickPending = true;
      const t = nearestEnemy(2.6);
      if (t) faceTo(t.x, t.z, 0.3);
      HS.kick();
      ev('chutou');
    }
    if (input.dodge && !HS.counterActive && !(act === 'dodge' && HS.actionT < 0.28) && !(broken && HS.actionT < P.brokenDodge)) {
      const mx = input.mx || 0, my = input.my || 0;
      let dx, dz;
      if (Math.hypot(mx, my) > 0.2) { dx = sRight.x * mx + sUp.x * my; dz = sRight.z * mx + sUp.z * my; }
      else { dx = -Math.sin(hface); dz = -Math.cos(hface); }
      const n = Math.hypot(dx, dz) || 1;
      dodgeDx = dx / n; dodgeDz = dz / n;
      HS.dodge(dx, dz, hface, P.dodgeDist);
      dodgeT = now;
      faceGoal = null;
      ev('esquiva', dx.toFixed(2), dz.toFixed(2));
    }
    // RESPOSTA IMEDIATA: golpe apertado durante uma aparada que ainda vai resolver (lâmina dele já branca)
    // espera a aparada e sai como resposta, em vez de virar golpe normal
    const waitParry = !!attacker && attacker.hot && now - parryT <= P.parryWin && (act === 'guard' || act === 'deflect');
    // golpe (com buffer de 0.25 s: apertou na esquiva/reação, sai quando der)
    if (now - attackBuf <= (waitParry ? 0.4 : 0.25) && !waitParry) {
      const a2 = HS.action;
      const blocked = HS.counterActive || HS.dashing || (a2 === 'dodge' && HS.actionT < 0.24) || (a2 === 'hit' && HS.actionT < 0.28) ||
        (a2 === 'broken' && now < brokenUntil);
      if (!blocked) {
        attackBuf = -1e9;
        if (counterE && now <= counterUntil && counterE.alive && distHero(counterE) <= P.counterReach) startCounter(counterE);
        else normalAttack();
      }
    }
  }
  // escolhe a resposta: depois de esquivar a estocada -> estocada; depois de vencer o choque -> corte alto;
  // senão diagonal / corte alto / estocada sem repetir a anterior
  const CK = [3, 8, 7], CW = [3, 2, 1.5];
  const cw = [0, 0, 0];
  function startCounter(e) {
    let k = e.counterHint;
    if (K.unarmed && !K.prop) k = 13; // v16: resposta de mão: gancho que joga o guarda
    else if (k !== 7 && k !== 8) {
      for (let i = 0; i < 3; i++) cw[i] = CK[i] === lastCounterK ? 0 : CW[i];
      k = CK[pickW(cw, 3)];
    }
    lastCounterK = k;
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1;
    HS.counter(dx / d, dz / d, Math.max(0, d - 1.05), k);
    counterTarget = e;
    counterE = null; counterUntil = -1e9;
    faceTrack = e;
    faceTo(e.x, e.z, 0.5);
    if (e.state === 'stagger') e.t = Math.min(e.t, 0.3); // segura o cambaleio até o golpe chegar
    ev('contra', e.i, HS.strikeNames[k]);
    ev('golpe', HS.strikeNames[k]);
  }
  // direção do joystick no mundo (normalizada) ou null
  let jx = 0, jz = 0;
  function stickDir(mx, my) {
    if (Math.hypot(mx, my) <= 0.5) return false;
    jx = sRight.x * mx + sUp.x * my; jz = sRight.z * mx + sUp.z * my;
    const n = Math.hypot(jx, jz) || 1; jx /= n; jz /= n;
    return true;
  }
  // inimigos dos dois lados (a até 2.8 m, em direções quase opostas): o giro vale a pena
  function surrounded() {
    for (let a = 0; a < enemies.length; a++) {
      const e = enemies[a];
      if (!e.alive) continue;
      const ax = e.x - hx, az = e.z - hz, ad = Math.hypot(ax, az);
      if (ad > 2.8 || ad < 1e-3) continue;
      for (let b = a + 1; b < enemies.length; b++) {
        const o = enemies[b];
        if (!o.alive) continue;
        const bx = o.x - hx, bz = o.z - hz, bd = Math.hypot(bx, bz);
        if (bd > 2.8 || bd < 1e-3) continue;
        if ((ax * bx + az * bz) / (ad * bd) < -0.3) return true;
      }
    }
    return false;
  }
  function normalAttack() {
    // direção da mira: joystick se apontado, senão a frente do herói
    const fx = Math.sin(hface), fz = Math.cos(hface);
    const hasStick = stickDir(atkMx, atkMy);
    let ax = fx, az = fz;
    if (hasStick) { ax = jx; az = jz; }
    let t = nearestEnemy(P.assistRange, ax, az, P.assistCone);
    if (!t && hasStick) t = nearestEnemy(P.assistRange, fx, fz, P.assistCone); // joystick de lado: mantém o alvo da frente
    if (!t) t = nearestEnemy(2.2); // alguém colado fora da mira: vira para ele
    intentK = 0; intentSide = 0; intentT = now;
    // AFUNDO: ninguém perto na mira, mas alguém a 2.6–4.8 m: estocada que cobre a distância
    if (!t && !HS.active && !K.unarmed) { // v16: sem espada não há afundo (os golpes de mão são curtos)
      const far = nearestEnemy(P.lungeMax, ax, az, 0.75, P.lungeMin - 0.2);
      if (far) {
        const dx = far.x - hx, dz = far.z - hz, d = Math.hypot(dx, dz);
        HS.dashAttack(4, dx / d, dz / d, d - 1.25, 0);
        dashTarget = far;
        faceTo(far.x, far.z, 0.45);
        comboSeq[0] = 4; comboSeq[1] = comboSeq[2] = -1;
        ev('golpe', 'afundo');
        // o cauteloso às vezes sai da medida recuando (o afundo passa no vazio)
        if (far.T.evade > 0 && (far.state === 'circle' || far.state === 'recover') && rnd() < far.T.evade) startRetreat(far, 3.4, 0.5);
        return;
      }
    }
    if (t) {
      // v16: de mão limpa com o guarda só atrás sai cotovelada para trás: não vira para ele
      if (!(K.unarmed && !K.prop && enemyBehind())) faceTo(t.x, t.z, 0.3);
      const dx = t.x - hx, dz = t.z - hz, d = Math.hypot(dx, dz);
      const tx = dx / d, tz = dz / d;
      if (hasStick) {
        const rel = jx * tx + jz * tz;
        if (rel > 0.72) intentK = 1; //                                     para o inimigo: estocada
        else if (rel > -0.5) { intentK = 2; intentSide = jx * tz - jz * tx; } // de lado: corte daquele lado
        else if (!HS.active && !K.unarmed) {
          // para trás: corte recuando (passo atrás cortando; volta para a medida)
          const k = rnd() < 0.5 ? 1 : 0;
          HS.dashAttack(k, -tx, -tz, 0.6, 1);
          comboSeq[0] = k; comboSeq[1] = comboSeq[2] = -1;
          ev('golpe', 'recuando');
          return;
        }
      }
      if (intentK === 0 && now - lastSpinT > P.spinCD && surrounded()) intentK = 3;
      // cada golpe começa sem resto do deslizamento anterior (senão o passo de lado vai somando)
      assistVx = 0; assistVz = 0; assistUntil = 0;
      if (d > P.assistStop + 0.05) {
        const go = Math.min(d - P.assistStop, 1.0), T = 0.14;
        assistVx = tx * go / T; assistVz = tz * go / T; assistUntil = now + T;
      }
      // passo de lado junto com o corte lateral
      if (intentK === 2) { assistVx += jx * 2.2; assistVz += jz * 2.2; assistUntil = now + 0.16; }
    }
    HS.trigger();
  }
  // HS.chooser: golpe de cada passo do combo. Intenção do último aperto (joystick/cerco) primeiro, senão
  // sorteio controlado: nunca o mesmo golpe 2x seguidas, e o combo não repete a sequência do anterior.
  const POOL_K = [[0, 6, 4], [1, 0, 4], [2, 6, 2]];
  const POOL_W = [[3, 2, 2], [3, 1.5, 1.2], [3, 2.5, 0]];
  const pw = [0, 0, 0];
  // v16: sem espada na mão. K.unarmed = mão limpa; K.prop = 'escada' | 'ripa' | null (o que ele segura)
  K.unarmed = false; K.prop = null;
  function enemyBehind() {
    const fx = Math.sin(hface), fz = Math.cos(hface);
    let front = false, back = false;
    for (const e of enemies) {
      if (!e.alive || e.dormant) continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > 1.9) continue;
      const c = (dx * fx + dz * fz) / (d || 1);
      if (c > 0.3) front = true; else if (c < -0.3) back = true;
    }
    return back && !front;
  }
  function chooseStrike(step, prev) {
    if (K.unarmed && K.prop === 'escada') { ev('golpe', 'escada', step); return 5; } // escada: gira e acerta em volta
    if (K.unarmed && !K.prop) {
      // mão limpa: jab, cruzado, gancho; guarda só atrás = cotovelada para trás
      const k = enemyBehind() ? 12 : step === 0 ? 9 : step === 1 ? 10 : 11;
      ev('golpe', HS.strikeNames[k], step);
      return k;
    }
    if (step === 0) { lastCombo[0] = comboSeq[0]; lastCombo[1] = comboSeq[1]; lastCombo[2] = comboSeq[2]; comboSeq[0] = comboSeq[1] = comboSeq[2] = -1; }
    let k = -1;
    const fresh = now - intentT < 0.6;
    if (fresh && intentK === 3 && now - lastSpinT > P.spinCD) { k = 5; lastSpinT = now; }
    else if (fresh && intentK === 1) k = prev === 4 ? 6 : 4;
    else if (fresh && intentK === 2) { k = intentSide > 0 ? 0 : 1; if (k === prev) k = k === 0 ? 1 : 0; }
    if (k < 0) {
      const s = step > 2 ? 2 : step, ks = POOL_K[s], ws = POOL_W[s];
      for (let i = 0; i < 3; i++) {
        let w = ks[i] === prev ? 0 : ws[i];
        // mesma sequência do combo anterior até aqui: quase não repete
        if (w > 0 && step >= 1 && lastCombo[0] === comboSeq[0] && (step === 1 || lastCombo[1] === comboSeq[1]) && lastCombo[step] === ks[i]) w *= 0.15;
        pw[i] = w;
      }
      k = ks[pickW(pw, 3)];
    }
    if (step <= 2) comboSeq[step] = k;
    ev('golpe', HS.strikeNames[k], step);
    return k;
  }
  HS.chooser = chooseStrike;

  function heroContact(kind, stp) {
    // guardas ficam no chão: golpe dado de cima de um telhado (ou alto no pulo) não alcança
    if (hy > 0.6) { counterTarget = null; dashTarget = null; return; }
    const st = HS.strikes[kind] || HS.strikes[0];
    // v11: o golpe também pega o que não é guarda (barril de pólvora); alcance < 0 = giro em volta
    if (K.onStrike) K.onStrike(hx, hz, hface, st.spin ? -P.spinR : st.thrust ? P.thrustReach : stp === 3 ? 2.8 : P.heroReach);
    if (st.counter) {
      const e = counterTarget;
      counterTarget = null;
      if (e && e.alive && distHero(e) <= 2.7) {
        if (st.fist) { throwEnemy(e); return; }
        if (K.unarmed && K.prop && K.onPropHit) K.onPropHit(K.prop, e.i); // v16: resposta com a ripa também gasta a ripa
        killEnemy(e, true, kind === 7 ? 1 : kind === 8 ? 0 : 2); return;
      }
    }
    if (st.spin) {
      // giro: todos em volta
      let n = 0;
      for (const e of enemies) if (e.alive && distHero(e) <= P.spinR) { struck(e, kind, 2); n++; }
      ev('giro-acertou', n);
      return;
    }
    const reach = st.thrust ? P.thrustReach : stp === 3 ? 2.8 : P.heroReach;
    const fx = Math.sin(hface), fz = Math.cos(hface);
    let best = null, bd = reach;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > bd || (d > 0.3 && (st.back ? -(dx * fx + dz * fz) / d < 0.3 : (dx * fx + dz * fz) / d < P.heroCone))) continue;
      best = e; bd = d;
    }
    dashTarget = null;
    if (!best) return;
    // golpe dos dois no mesmo tempo: as lâminas se prendem
    if (best === attacker && (best.state === 'strike' || best.state === 'windup') && Math.abs(best.impactAt - now) < P.bindWindow) {
      startBind(best, 'tempo');
      return;
    }
    struck(best, kind, stp);
  }
  // inimigo levou um golpe do herói (kind = golpe, stp = passo do combo)
  function struck(e, kind, stp) {
    const dx = hx - e.x, dz = hz - e.z, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d;
    const px = e.x + fx * 0.35, pz = e.z + fz * 0.35, py = 1.25;
    const st = HS.strikes[kind] || HS.strikes[0];
    const heavy = stp === 2 || (st.heavy && stp >= 1);
    // v15: escudo de frente segura qualquer golpe de espada (até o forte): a lâmina quica e sai faísca
    if (e.shield && !st.spin && e.state !== 'stagger' && (Math.sin(e.face) * fx + Math.cos(e.face) * fz) > 0.1) {
      e.face = Math.atan2(dx, dz); e.loco.setFace(e.face);
      e.slash.parry(); e.slash.deflect(false, fx, fz);
      if (attacker !== e) { e.state = 'block'; e.t = 0; }
      burst(px, py, pz, 16, 1.0, true);
      clashMark(px, py, pz, 0.7);
      onClash(px, py, pz, 0.4, -fx, -fz, null);
      ev('escudo', e.i);
      return;
    }
    if (K.unarmed && K.onPropHit && K.prop) K.onPropHit(K.prop, e.i);
    const canBlock = (e.state === 'circle' || e.state === 'recover' || e.state === 'approach' || e.state === 'block' || e.state === 'retreat') && !heavy && !(e.blindT > 0);
    if (canBlock && !st.spin && stp !== 3) {
      // o agressivo às vezes prende a lâmina de propósito (choque); senão pode defender
      if (!e.musket && e.T.bind > 0 && rnd() < e.T.bind * 0.5 && !bindE && !attacker) { startBind(e, 'aceitou'); return; }
      // v11: o escopeteiro defende mal (a arma não é espada)
      if (rnd() < (e.T.block + 0.12 * e.blockRow) * (st.thrust ? 0.6 : 1) * (e.musket ? 0.5 : 1)) {
        e.blockRow = 0;
        e.face = Math.atan2(dx, dz); e.loco.setFace(e.face);
        e.slash.parry(); e.slash.deflect(false, fx, fz);
        e.state = 'block'; e.t = 0;
        burst(px, py + 0.15, pz, 10, 0.7, true);
        clashMark(px, py + 0.15, pz, 0.5);
        onClash(px, py + 0.15, pz, 0.25, -fx, -fz, null);
        ev('inimigo-defende', e.i);
        // troca de golpes: defendeu e responde logo (aviso curto)
        // (não responde enquanto o escopeteiro mira: um ataque por vez)
        if (!e.musket && !attacker && !bindE && rnd() < e.T.riposte && !musketE) e.riposteAt = now + 0.22;
        return;
      }
    }
    e.blockRow++;
    e.riposteAt = -1;
    e.hp -= heavy ? 2 : 1;
    if (cuts && !K.unarmed) cutBody(e, kind, heavy, fx, fz, e.hp <= 0);
    burst(px, py, pz, heavy ? 30 : 20, heavy ? 1.3 : 1.0, false);
    e.flashT = 0.1;
    if (attacker === e) endAttack(e, 0.3);
    if (counterE === e) { counterE = null; counterUntil = -1e9; }
    if (e.hp <= 0) {
      let v = (rnd() * 3) | 0;
      if (v === lastDeath) v = (v + 1) % 3;
      killEnemy(e, false, v);
      return;
    }
    onClash(px, py, pz, heavy ? 0.6 : 0.45, -fx, -fz, e.root);
    e.slash.hitReact(fx, fz, e.face, heavy ? 1.3 : 1, kind);
    if (e.blindT > 0) e.state = 'blind'; // v16: com o barril na cabeça continua às cegas
    else { e.state = 'hit'; e.t = 0; }
    ev('acerto', e.i, e.hp);
  }
  // ---------- v9: o corte tira pedaços ----------
  // altura (m) e lado do corte de cada golpe do herói: diagonal, de volta, subindo, resposta,
  // estocada, giro, corte alto, resposta em estocada, resposta em corte alto
  const CUT_Y = [1.5, 1.12, 1.22, 1.42, 1.32, 1.08, 1.56, 1.32, 1.56];
  const CUT_SIDE = [0.12, -0.14, 0.06, 0.12, 0, -0.16, 0.05, 0, 0.05];
  const cutP = new THREE.Vector3();
  const cutCol = new THREE.Color();
  function cutBody(e, kind, heavy, fx, fz, dying) {
    // fx,fz: do guarda para o herói. A lâmina empurra para longe do herói.
    const y = CUT_Y[kind] == null ? 1.3 : CUT_Y[kind];
    const sd = CUT_SIDE[kind] || 0;
    cutP.set(e.x + fx * 0.17 - fz * sd, y + (frnd() - 0.5) * 0.08, e.z + fz * 0.17 + fx * sd);
    e.root.updateMatrixWorld(true);
    cuts.wound(e.rig.meshes, cutP, heavy || dying ? 0.15 : 0.105);
    cuts.partColor(e.rig.coatMat, cutCol);
    cuts.chip(cutP.x, cutP.y, cutP.z, heavy ? 20 : 13, -fx, -fz, heavy ? 1.25 : 1.0, cutCol, 0.16);
    const R = e.rig, own = R.cut;
    const px = -fz, pz = fx; // lado
    if (heavy && !dying) {
      // golpe forte: primeiro o chapéu voa; depois o antebraço sem espada
      if (R.hat && R.hat.visible) {
        cuts.sever(R.hat, { x: -fx * 1.5 + px * 0.5, y: 3.3, z: -fz * 1.5 + pz * 0.5 }, 11, own);
      } else if (R.elbowL && R.elbowL.visible) {
        cuts.sever(R.elbowL, { x: -fx * 1.7 + px * 0.9, y: 2.2, z: -fz * 1.7 + pz * 0.9 }, 9, own);
        R.elbowL.getWorldPosition(cutP);
        cuts.chip(cutP.x, cutP.y, cutP.z, 10, -fx, -fz, 0.9, cutCol, 0.15);
      }
    }
  }
  // queda: a espada cai da mão, o chapéu sai, e no golpe que vira o jogo o braço vai junto
  function cutDown(e, fx, fz, big) {
    const R = e.rig, own = R.cut;
    const px = -fz, pz = fx;
    e.root.updateMatrixWorld(true);
    if (R.sword && R.sword.visible) cuts.sever(R.sword, { x: -fx * 1.1 + px * 0.6, y: 1.6, z: -fz * 1.1 + pz * 0.6 }, 7, own);
    if (R.hat && R.hat.visible) cuts.sever(R.hat, { x: -fx * 1.2 - px * 0.5, y: 3.0, z: -fz * 1.2 - pz * 0.5 }, 10, own);
    if (big && R.elbowL && R.elbowL.visible) cuts.sever(R.elbowL, { x: -fx * 1.9 + px, y: 2.4, z: -fz * 1.9 + pz }, 10, own);
    cuts.partColor(R.coatMat, cutCol);
    cutP.set(e.x + fx * 0.15, 1.3, e.z + fz * 0.15);
    cuts.wound(R.meshes, cutP, 0.17);
    cuts.chip(cutP.x, cutP.y, cutP.z, big ? 30 : 22, -fx, -fz, big ? 1.45 : 1.2, cutCol, 0.17);
  }

  // v16: resposta de mão: o guarda é jogado (voa ~2 m na direção do golpe) e fica no chão
  let flySeq = 0;
  function throwEnemy(e) {
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1;
    killEnemy(e, true, 2);
    e.flyT = 0.45; e.flyX = (dx / d) * 5.2; e.flyZ = (dz / d) * 5.2; e.flyId = ++flySeq;
    ev('jogou', e.i);
  }
  // v16: esbarrão (colega cego, guarda arremessado): cambaleia; forte = perde 1 de vida
  function bump(o, fromX, fromZ, hard) {
    if (!o.alive) return;
    const dx = o.x - fromX, dz = o.z - fromZ, d = Math.hypot(dx, dz) || 1;
    if (attacker === o) endAttack(o, 0.4);
    if (hard) o.hp -= 1;
    if (o.hp <= 0) { killEnemy(o, false, 0, { x: fromX, z: fromZ }); return; }
    if (o.state === 'blind') return;
    o.slash.stagger(dx / d, dz / d, o.face, P.staggerT);
    o.state = 'stagger'; o.t = 0; o.kickedAt = -1e9;
    burst(o.x, 1.2, o.z, 10, 0.8, false);
  }
  // v16: barril na cabeça do guarda i: fica cego dur segundos
  K.blind = function (i, dur) {
    const e = enemies[i];
    if (!e || !e.alive || e.dormant || e.musket) return false;
    if (attacker === e) endAttack(e, 0.5);
    if (bindE === e) releaseBind();
    e.hold = false;
    e.state = 'blind'; e.t = 0; e.wanderT = 0; e.blindT = dur || 4; e.bumpCD = 0.4; e.wx = e.x; e.wz = e.z;
    e.slash.setStance(0, 0, 0);
    ev('cego', e.i);
    return true;
  };
  K.nearest = function (x, z, r) {
    let best = null, bd = r;
    for (const e of enemies) { if (!e.alive || e.dormant) continue; const d = Math.hypot(e.x - x, e.z - z); if (d < bd) { bd = d; best = e; } }
    return best;
  };
  const DEATH = ['senta', 'ajoelha', 'gira'];
  // from (v11, opcional): {x, z} de onde veio a força (explosão); sem ele, do herói
  function killEnemy(e, counter, variant, from) {
    const ox = from ? from.x : hx, oz = from ? from.z : hz;
    const dx = ox - e.x, dz = oz - e.z, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d;
    const px = e.x + fx * 0.3, pz = e.z + fz * 0.3;
    if (bindE === e) releaseBind();
    e.alive = false; e.hp = 0;
    e.state = 'down'; e.t = 0;
    e.flashT = 0.12;
    e.riposteAt = -1;
    e.deathV = variant;
    lastDeath = variant;
    e.slash.setStance(0, 0, 0);
    e.slash.down(fx, fz, e.face, variant);
    if (cuts && !K.unarmed) cutDown(e, fx, fz, counter || variant === 2);
    // v13: resposta logo depois do chute: o corte alto racha a cabeça (v16: de mão limpa só derruba)
    if (counter && now - e.kickedAt < P.kickWin + 0.8 && !K.unarmed) { if (cuts) headSplit(e, fx, fz); ev('rachou', e.i); }
    e.blindT = 0;
    if (attacker === e) endAttack(e, 0.6);
    if (counterE === e) { counterE = null; counterUntil = -1e9; }
    K.alive--;
    burst(px, 1.3, pz, counter ? 44 : 32, counter ? 1.6 : 1.3, counter);
    // finalização: resposta ou ÚLTIMO inimigo = câmera lenta curta no game (força 1)
    onClash(px, 1.3, pz, counter || K.alive <= 0 ? 1.0 : 0.7, -fx, -fz, e.root);
    onEnemyDown(e.i);
    ev(counter ? 'derrubou-contra' : 'derrubou', e.i, DEATH[variant]);
  }

  // v13: o corte alto depois do chute abre a cabeça de cima a baixo (fenda de letras faltando, lascas
  // claras e o chapéu partido voando); a cabeça fica no lugar, rachada
  function headSplit(e, fx, fz) {
    const R = e.rig, own = R.cut;
    e.root.updateMatrixWorld(true);
    R.head.getWorldPosition(cutP);
    if (R.hat && R.hat.visible) cuts.sever(R.hat, { x: -fx * 0.6, y: 4.2, z: -fz * 0.6 }, 14, own);
    const px = -fz * 0.012, pz = fx * 0.012;
    for (let k = 0; k < 6; k++) {
      const y = cutP.y + 0.16 - k * 0.07;
      // fenda um pouco torta: o corte desce em diagonal leve
      kickP.set(cutP.x + fx * 0.05 + px * (k - 2.5), y, cutP.z + fz * 0.05 + pz * (k - 2.5));
      cuts.wound(R.meshes, kickP, 0.075);
    }
    cuts.partColor(R.coatMat, cutCol);
    cuts.chip(cutP.x, cutP.y + 0.05, cutP.z, 26, -fx, -fz, 1.4, cutCol, 0.15);
    for (let k = 0; k < 14; k++) {
      const a = rnd() * Math.PI * 2;
      spark(cutP.x, cutP.y + 0.1, cutP.z, Math.cos(a) * 1.4 - fx, 1.5 + rnd() * 2, Math.sin(a) * 1.4 - fz, 0.5, 0.2, 0.95, 0.92, 0.85, k & 1 ? GL.bar : GL.colon, 1);
    }
  }
  const kickP = new THREE.Vector3();
  // o pé chegou: o inimigo na frente perde o equilíbrio (mesmo defendendo ou mirando), larga o ataque e abre
  // uma resposta longa em corte alto
  function kickLands() {
    const fx = Math.sin(hface), fz = Math.cos(hface);
    let best = null, bd = P.kickReach;
    for (const e of enemies) {
      if (!e.alive || e.state === 'down' || e.state === 'gone' || e.state === 'idle') continue;
      const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz);
      if (d > bd || (d > 0.3 && (dx * fx + dz * fz) / d < P.kickCone)) continue;
      best = e; bd = d;
    }
    if (!best) { ev('chute-no-ar'); return; }
    const e = best;
    const dx = hx - e.x, dz = hz - e.z, d = Math.hypot(dx, dz) || 1, gx = dx / d, gz = dz / d;
    if (bindE === e) releaseBind();
    if (attacker === e) endAttack(e, 0.6);
    if (musketE === e) cancelAim(e);
    e.riposteAt = -1;
    e.kickedAt = now;
    e.flashT = 0.08;
    if (e.shield) {
      // v15: o chute arranca o escudo
      e.shield = false;
      const R = e.rig;
      e.root.updateMatrixWorld(true);
      if (cuts) cuts.sever(R.shield, { x: -gx * 2.2 - gz * 0.8, y: 2.6, z: -gz * 2.2 + gx * 0.8 }, 9, R.cut);
      else R.shield.visible = false;
      ev('escudo-caiu', e.i);
    }
    e.slash.stagger(gx, gz, e.face, P.staggerT * 1.3);
    e.state = 'stagger'; e.t = 0;
    e.counterHint = 8; // corte alto
    counterE = e; counterUntil = now + P.kickWin;
    const px = e.x + gx * 0.4, pz = e.z + gz * 0.4;
    for (let k = 0; k < 10; k++) {
      const a = rnd() * Math.PI * 2;
      spark(px, 0.9 + rnd() * 0.3, pz, Math.cos(a) * 1.2 - gx * 1.5, 0.6 + rnd(), Math.sin(a) * 1.2 - gz * 1.5, 0.35, 0.2, 0.85, 0.8, 0.72, k & 1 ? GL.dot : GL.tick, 1);
    }
    onClash(px, 1.0, pz, 0.5, -gx, -gz, e.root);
    ev('chute', e.i);
  }

  // ---------- choque de espadas ----------
  function startBind(e, why) {
    if (attacker === e) { attacker = null; lastAttacker = e; }
    setBlade(e, e.rig.bladeMat); e.hot = false; e.pending = false; e.riposteAt = -1;
    bindE = e; bindT = 0; bindBar = 0; bindFxClock = 0;
    e.state = 'bind'; e.t = 0;
    e.slash.bindHeld = true; e.slash.bind();
    HS.guardHeld = false;
    HS.bindHeld = true; HS.bind();
    counterE = null; counterUntil = -1e9; counterTarget = null; dashTarget = null;
    faceTo(e.x, e.z, 0.4);
    const mx = (hx + e.x) / 2, mz = (hz + e.z) / 2;
    burst(mx, 1.9, mz, 24, 1.1, true);
    clashMark(mx, 1.9, mz, 0.9);
    onClash(mx, 1.9, mz, 0.6);
    ev('choque', e.i, why);
  }
  function releaseBind() {
    const e = bindE;
    if (!e) return;
    bindE = null;
    e.slash.bindHeld = false; e.slash.bindPush = 0;
    HS.bindHeld = false; HS.bindPush = 0;
  }
  function bindInput(input) {
    if (input.dodge && heroOk) {
      // esquivar solta as lâminas (sem vencedor)
      const e = bindE;
      releaseBind();
      e.state = 'recover'; e.t = 0;
      ev('choque-solto', e.i);
      // a esquiva sai no mesmo quadro
      const mx = input.mx || 0, my = input.my || 0;
      let dx, dz;
      if (Math.hypot(mx, my) > 0.2) { dx = sRight.x * mx + sUp.x * my; dz = sRight.z * mx + sUp.z * my; }
      else { dx = -Math.sin(hface); dz = -Math.cos(hface); }
      const n = Math.hypot(dx, dz) || 1;
      dodgeDx = dx / n; dodgeDz = dz / n;
      HS.dodge(dx, dz, hface, P.dodgeDist);
      dodgeT = now;
      return;
    }
    if (input.attack) {
      bindBar += P.bindPress;
      const e = bindE, mx = (hx + e.x) / 2, mz = (hz + e.z) / 2;
      burst(mx, 1.9, mz, 5, 0.6, true);
      ev('empurra', bindBar.toFixed(2));
    }
  }
  function bindUpdate(dt) {
    const e = bindE;
    if (!e) return;
    bindT += dt;
    bindBar -= e.T.drift * dt;
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d; // herói -> inimigo
    if (!heroOk || !e.alive) { releaseBind(); e.state = 'recover'; e.t = 0; ev('choque-solto', e.i); return; }
    HS.bindPush = clamp(bindBar, -1, 1); e.slash.bindPush = -HS.bindPush;
    faceGoal = Math.atan2(dx, dz); faceHoldUntil = now + 0.2;
    // distância das lâminas presas (quem vence empurra o outro um pouco)
    const want = P.bindSpace + 0.2 * HS.bindPush, k = 1 - Math.exp(-10 * dt);
    const nd = d + (want - d) * k;
    e.x = hx + fx * nd; e.z = hz + fz * nd;
    // faíscas no cruzamento, por tempo (mais fortes perto do fim)
    bindFxClock -= dt;
    if (bindFxClock <= 0) {
      bindFxClock += 0.07;
      if (bindFxClock < 0) bindFxClock = 0;
      const mx = hx + fx * nd * 0.5, mz = hz + fz * nd * 0.5, a = rnd() * Math.PI * 2, pw = 0.5 + 0.5 * Math.abs(bindBar);
      spark(mx, 1.95, mz, Math.cos(a) * 1.6 * pw, 0.6 + rnd() * 1.5, Math.sin(a) * 1.6 * pw, 0.3, 0.2, 1.0, 0.75, 0.35, rnd() < 0.5 ? GL.star : GL.plus, 1);
    }
    if (bindBar >= 1) {
      // venceu: empurra a lâmina dele para fora, ele cambaleia e abre resposta longa (em corte alto)
      releaseBind();
      e.slash.stagger(-fx, -fz, e.face, 1.2);
      e.state = 'stagger'; e.t = -0.2;
      HS.deflect(true, fx, fz);
      const mx = hx + fx * nd * 0.5, mz = hz + fz * nd * 0.5;
      burst(mx, 1.9, mz, 36, 1.4, true);
      clashMark(mx, 1.9, mz, 1.0);
      onClash(mx, 1.9, mz, 0.8);
      openCounter(e, 8, true);
      ev('choque-venceu', e.i, bindT.toFixed(2));
    } else if (bindBar <= -1 || bindT >= P.bindMax) {
      // perdeu: a guarda dele vence, a do herói quebra
      releaseBind();
      e.state = 'recover'; e.t = 0;
      breakGuard(fx, fz, 'choque');
      nextAttackAt = Math.min(nextAttackAt, now + (e.T.press > 0 ? 0.3 : 0.9));
      ev('choque-perdeu', e.i, bindT.toFixed(2));
    }
  }

  // golpe do inimigo chegou no tempo do impacto. Devolve true se o ataque CONTINUA (1º golpe do duplo).
  function resolveAttack(e) {
    const A = e.A;
    const last = !(e.atk === 'duplo' && e.seqI === 0);
    const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d; // do herói para o inimigo
    const ex = Math.sin(e.face), ez = Math.cos(e.face);
    const inFront = d < A.reach && -(ex * fx + ez * fz) > A.cone;
    const cx = hx + fx * 0.6, cz = hz + fz * 0.6, cy = e.atk === 'estocada' ? 1.2 : 1.45; // ponto do choque de lâminas
    const inv = now - dodgeT < P.dodgeInv || HS.counterActive;
    // esquiva no tempo vale mesmo que ela já tenha tirado o herói do alcance
    const dodgedInTime = now - dodgeT <= P.dodgePerfect && !HS.counterActive && heroOk && d < A.reach + P.dodgeDist + 0.6;
    const broken = now < brokenUntil;
    if ((!inFront || !heroOk) && !dodgedInTime) {
      ev('vazio', e.i);
      endAttack(e);
      return false;
    }
    if (inv || dodgedInTime) {
      if (dodgedInTime && e.atk === 'estocada') {
        // contra estocada só a esquiva de LADO deixa ele passar reto; recuar só escapa
        if (Math.abs(dodgeDx * fx + dodgeDz * fz) < 0.6) {
          ev('esquiva-lateral', e.i);
          e.slash.stagger(-fx, -fz, e.face, 1.3);
          e.state = 'stagger'; e.t = -0.3;
          openCounter(e, 7, true);
          spark(e.x, 2.35, e.z, 0, 0.3, 0, 0.5, 0.45, 1.0, 0.85, 0.5, GL.star, 0);
          onClash(e.x, 1.3, e.z, 0.35);
        } else ev('vazio', e.i);
      } else if (dodgedInTime) {
        ev('esquiva-no-tempo', e.i);
        e.slash.stagger(-fx, -fz, e.face, 0.85);
        e.state = 'stagger'; e.t = 0;
        openCounter(e, 0, false);
        spark(e.x, 2.35, e.z, 0, 0.3, 0, 0.45, 0.42, 1.0, 0.85, 0.5, GL.star, 0);
        onClash(e.x, 1.5, e.z, 0.3);
      } else ev('vazio', e.i);
      endAttack(e);
      return false;
    }
    // o herói estava no meio do próprio corte, de frente para ele: as lâminas se encontram (choque)
    const hf = Math.sin(hface) * fx + Math.cos(hface) * fz;
    const committed = HS.phase === 'corte' || HS.phase === 'follow' || (HS.phase === 'antecipacao' && HS.tau > 0.06);
    if (HS.active && !HS.counterActive && !HS.spinning && !HS.dashing && committed && hf > 0.3 && !bindE) {
      startBind(e, 'tempo');
      return false;
    }
    // v16: o guarda que desarma: a primeira vez que a lâmina dele bate na espada (aparada ou defesa), ela voa
    if (e.disarm && K.onDisarm && !e.disarmDone && !K.unarmed && last && ((now - parryT <= P.parryWin && HS.action !== 'hit') || guarding()) && !broken) {
      e.disarmDone = true;
      HS.deflect(false, fx, fz);
      burst(cx, cy, cz, 30, 1.3, true);
      clashMark(cx, cy, cz, 0.9);
      onClash(cx, cy, cz, 0.7);
      endAttack(e, 0.9);
      nextAttackAt = Math.max(nextAttackAt, now + 1.2);
      if (K.onDisarm) K.onDisarm(-fx, -fz);
      ev('desarmou', e.i);
      return false;
    }
    if (now - parryT <= P.parryWin && HS.action !== 'hit' && !broken) {
      // APARADA no tempo
      HS.deflect(true, fx, fz);
      faceTo(e.x, e.z, 0.4);
      posture = Math.min(1, posture + 0.15);
      if (!last) {
        // 1º golpe do duplo: desvia e espera o 2º (o próximo aperto volta a contar já)
        burst(cx, cy, cz, 22, 1.0, true);
        clashMark(cx, cy, cz, 0.7);
        onClash(cx, cy, cz, 0.45);
        parryPressT = -1e9; parryT = -1e9;
        ev('aparou', e.i, 'duplo-1');
        return true;
      }
      e.slash.stagger(-fx, -fz, e.face, P.staggerT);
      e.state = 'stagger'; e.t = 0;
      burst(cx, cy, cz, 36, 1.35, true);
      clashMark(cx, cy, cz, 0.95);
      onClash(cx, cy, cz, 0.8);
      endAttack(e);
      openCounter(e, 0, e.atk === 'finta');
      ev('aparou', e.i, (now - parryT).toFixed(3));
      return false;
    }
    if (guarding() && !broken) {
      // BLOQUEIO: segura, mas gasta postura; sem postura a guarda quebra
      posture -= e.lastK === 6 ? A.cost * 1.6 : A.cost; // corte de cima é pesado
      lastBlockT = now;
      if (posture <= 0) {
        endAttack(e);
        breakGuard(fx, fz, 'postura');
        if (e.T.press > 0) nextAttackAt = now + 0.35; // o agressivo aproveita
        return false;
      }
      HS.deflect(false, fx, fz);
      burst(cx, cy, cz, 12, 0.8, true);
      clashMark(cx, cy, cz, 0.55);
      // rachadura na guarda: quanto menos postura, mais letras quebradas
      const nCr = posture < 0.35 ? 6 : 3;
      for (let k = 0; k < nCr; k++) spark(cx, cy + 0.1, cz, (rnd() - 0.5) * 2, 0.5 + rnd(), (rnd() - 0.5) * 2, 0.35, 0.22, 1.0, 0.5, 0.15, k & 1 ? GL.slash : GL.back, 1);
      onClash(cx, cy, cz, 0.35);
      ev('bloqueou', e.i, posture.toFixed(2));
      if (last) endAttack(e, 0.2);
      return !last;
    }
    HS.hitReact(fx, fz, hface, 1, e.atk);
    faceGoal = null;
    endAttack(e, 0.7);
    burst(hx + fx * 0.2, 1.3, hz + fz * 0.2, 18, 1.0, false);
    if (cuts) { cutCol.setRGB(0.82, 0.82, 0.86); cuts.chip(hx + fx * 0.15, 1.3, hz + fz * 0.15, 7, -fx, -fz, 0.8, cutCol, 0.15); }
    onClash(hx, 1.3, hz, 0.5, -fx, -fz, null);
    hitDir.x = fx; hitDir.z = fz;
    onHeroHit(P.heroDmg, hitDir);
    ev('herói-levou', e.i, e.atk);
    return false;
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
  function startRetreat(e, speed, dur) {
    e.state = 'retreat'; e.t = 0;
    e.retreatV = speed || 2.3; e.retreatT = dur || 0.45;
    e.retreatCD = now + 1.6;
    ev('recua', e.i);
  }
  // começa o golpe k do ataque em curso (aviso já mostrado): o impacto chega em tHit
  function fire(e, k) {
    e.slash.trigger(k);
    e.hitsSeen = e.slash.hits;
    e.impactAt = now + e.slash.strikes[k].tHit;
    e.lastK = k;
    e.state = 'strike'; e.t = 0;
  }
  function updateEnemy(e, dt) {
    if (e.state === 'gone') return;
    e.t += dt;
    // v16: o tempo de cego corre mesmo fora do estado 'blind' (um chute ou golpe interrompe a andança)
    if (e.blindT > 0 && e.state !== 'blind') { e.blindT -= dt; if (e.blindT <= 0) { e.blindT = 0; ev('barril-caiu', e.i); } }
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
        if (dh < (e.musket ? P.mFar : P.near)) { e.state = 'circle'; e.t = 0; }
        break;
      }
      case 'circle': {
        if (e.musket) { walk = musketKeep(e, dt, dh); break; }
        if (dh > P.near + 1.5) { e.state = 'approach'; e.t = 0; walk = true; break; }
        // resposta depois de defender o herói (troca de golpes)
        if (e.riposteAt >= 0) {
          if (now >= e.riposteAt && !attacker && !bindE && !musketE && heroOk) { e.riposteAt = -1; beginAttack(e, 'alto', P.riposteWarn); ev('resposta', e.i); break; }
          if (now > e.riposteAt + 0.6) e.riposteAt = -1;
        }
        // cauteloso: herói encostou -> recua para a medida
        if (e.T.retreat > 0 && dh < 1.9 && now > e.retreatCD && attacker !== e) { startRetreat(e, 2.6, 0.4); break; }
        // marcha e recuo: o raio do cerco muda de tempos em tempos (o agressivo às vezes encosta de repente)
        e.Rt -= dt;
        if (e.Rt <= 0) {
          e.Rt = 1.6 + rnd() * 1.6;
          const r = e.T.ring;
          e.Rgoal = e.T.press > 0 && rnd() < e.T.press ? r[0] - 0.45 : r[0] + rnd() * (r[1] - r[0]);
        }
        e.R += clamp(e.Rgoal - e.R, -0.9 * dt, 0.9 * dt);
        e.strafeT -= dt;
        if (e.strafeT <= 0) { e.strafeDir = -e.strafeDir; e.strafeT = 1.8 + rnd() * 2.2; }
        // radial (para o raio próprio) + tangencial (andar de lado) + afastar dos vizinhos no círculo
        const rx = (e.x - hx) / (dh || 1), rz = (e.z - hz) / (dh || 1);
        const tx = -rz, tz = rx;
        const vr = clamp((e.R - dh) * 1.6, -P.shuffleMax, P.shuffleMax);
        let vt = e.strafeDir * e.T.strafe;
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
      case 'retreat': {
        // passo para trás rápido, ainda de frente para o herói
        const rx = (e.x - hx) / (dh || 1), rz = (e.z - hz) / (dh || 1);
        const v = e.retreatV * Math.max(0, 1 - e.t / e.retreatT);
        stanceMove(e, dt, rx * v, rz * v, 8);
        if (e.t > e.retreatT) { e.state = 'circle'; e.t = 0; e.R = Math.max(e.R, dh); }
        break;
      }
      case 'close': {
        // passo para perto antes do golpe (sem aviso ainda); a estocada para mais longe
        const rx = (hx - e.x) / (dh || 1), rz = (hz - e.z) / (dh || 1);
        const cd = e.A.close;
        const v = dh > cd ? P.closeSpeed : dh < cd - 0.6 ? -1.2 : 0;
        stanceMove(e, dt, rx * v, rz * v, 9);
        if ((dh <= cd + 0.05 && dh >= cd - 0.7) || e.t > 0.75) {
          const tHit = S.strikes[e.seq0].tHit;
          e.windDur = Math.max(0.12, e.warnDur - tHit);
          S.windup(e.seq0, Math.min(0.22, e.windDur));
          setBlade(e, e.wM);
          e.state = 'windup'; e.t = 0; e.warnClock = 0; e.warnN = 0;
          e.impactAt = now + e.windDur + tHit;
          if (e.atk === 'finta') { e.fakeAt = e.impactAt; e.impactAt += P.feintPause; e.fakeDone = false; }
          ev('aviso', e.i, (e.impactAt - now).toFixed(3), e.atk);
        }
        break;
      }
      case 'windup':
        stanceMove(e, dt, 0, 0, 8);
        warnFx(e, dt);
        if (e.atk === 'finta') {
          // meio golpe chega na hora em que um golpe de verdade chegaria
          if (now >= e.fakeAt - 0.09) { S.feint(e.seq0); e.state = 'feint'; e.t = 0; }
        } else if (e.t >= e.windDur) fire(e, e.seq0);
        break;
      case 'feint':
        stanceMove(e, dt, 0, 0, 8);
        warnFx(e, dt);
        if (!e.fakeDone && now >= e.fakeAt) {
          e.fakeDone = true;
          const dx = e.x - hx, dz = e.z - hz, d = Math.hypot(dx, dz) || 1;
          if (heroOk && d < 2.7 && guarding() && now >= brokenUntil && !bindE) {
            // BATIDA na lâmina: quem segurou a defesa perde a guarda
            const mx = hx + (dx / d) * 0.6, mz = hz + (dz / d) * 0.6;
            clashMark(mx, 1.5, mz, 0.6);
            burst(mx, 1.5, mz, 14, 0.9, true);
            breakGuard(dx / d, dz / d, 'batida');
            ev('batida', e.i);
          } else ev('finta', e.i);
        }
        if (now >= e.impactAt - S.strikes[e.seq0].tHit) fire(e, e.seq0);
        break;
      case 'strike':
        stanceMove(e, dt, 0, 0, e.t < 0.06 ? 4 : 0.6);
        // avanço do corte (lunge do golpe) ao longo da frente
        e.x += Math.sin(e.face) * S.lunge * dt; e.z += Math.cos(e.face) * S.lunge * dt;
        if (!e.hot) warnFx(e, dt);
        if (e.pending) {
          // 2º golpe do duplo
          if (now >= e.nextTrig) { e.seqI = 1; fire(e, e.seq1); e.hot = false; setBlade(e, e.wM); e.pending = false; ev('segundo', e.i); }
        } else if (S.hits !== e.hitsSeen) {
          e.hitsSeen = S.hits;
          const goOn = resolveAttack(e);
          if (goOn && e.state === 'strike' && e.alive) { e.pending = true; e.nextTrig = now + P.doubleGap; }
          else if (e.state === 'strike') { e.state = 'recover'; e.t = 0; }
        } else if (e.t > 0.7) { endAttack(e); e.state = 'recover'; e.t = 0; }
        break;
      case 'recover':
        stanceMove(e, dt, 0, 0, 5);
        if (e.t > 0.5) { e.state = 'circle'; e.t = 0; }
        break;
      case 'hit':
      case 'block':
        stanceMove(e, dt, 0, 0, 3);
        if (e.t > (e.state === 'hit' ? 0.55 : 0.4)) {
          const back = e.T.retreat > 0 && e.riposteAt < 0 && rnd() < (e.state === 'hit' ? e.T.retreat : e.T.retreat * 0.5);
          if (back) startRetreat(e, 2.4, 0.45);
          else { e.state = 'circle'; e.t = 0; }
        }
        break;
      case 'bind':
        stanceMove(e, dt, 0, 0, 6);
        break;
      // v11: escopeta
      case 'aim':
        aimUpdate(e, dt);
        break;
      case 'recoil':
        stanceMove(e, dt, 0, 0, 0.5);
        if (e.t > 0.45) startReload(e);
        break;
      case 'reprime':
        stanceMove(e, dt, 0, 0, 4);
        dotsFx(e, dt);
        if (e.t > P.reprimeT) {
          if (musketE === e && heroOk && !bindE && dh >= 2.5 && dh <= P.mMaxD) { e.state = 'aim'; e.t = 0; e.aimDur = P.reaimT; e.locked = false; ev('mira', e.i, 're'); }
          else cancelAim(e);
        }
        break;
      case 'reload': {
        // recua um pouco se o herói estiver perto, depois para e soca a bala (vulnerável)
        e.reloadLeft -= dt;
        if (e.t < P.reloadBack && dh < 7) {
          const rx = (e.x - hx) / (dh || 1), rz = (e.z - hz) / (dh || 1);
          stanceMove(e, dt, rx * 1.0, rz * 1.0, 4);
        } else stanceMove(e, dt, 0, 0, 2);
        dotsFx(e, dt);
        if (e.reloadLeft <= 0) { e.reloadLeft = 0; e.loaded = true; e.state = 'circle'; e.t = 0; ev('carregou', e.i); }
        break;
      }
      case 'blind': {
        // v16: barril na cabeça: anda às cegas, esbarra nos colegas; quando o barril cai, fica tonto
        walk = true;
        e.blindT -= dt; e.bumpCD -= dt;
        if (e.t > e.wanderT) { e.t = 0; e.wanderT = 0.6 + rnd() * 0.7; const a = rnd() * Math.PI * 2; e.wx = e.x + Math.cos(a) * 1.6; e.wz = e.z + Math.sin(a) * 1.6; }
        walkTo(e, dt, e.wx, e.wz, false);
        if (e.bumpCD <= 0) for (const o of enemies) {
          // contato: a separação dos guardas (P.sepEnemy) não deixa chegarem mais perto que isso
          if (o === e || !o.alive || o.dormant || Math.hypot(o.x - e.x, o.z - e.z) > P.sepEnemy + 0.12) continue;
          e.bumpCD = 0.9;
          bump(o, e.x, e.z); bump(e, o.x, o.z);
          ev('esbarrou', e.i, o.i);
          break;
        }
        if (e.blindT <= 0) { e.blindT = 0; e.state = 'stagger'; e.t = 0; e.slash.stagger(Math.sin(e.face), Math.cos(e.face), e.face, P.staggerT); if (K.onUnblind) K.onUnblind(e.i); ev('barril-caiu', e.i); }
        break;
      }
      case 'stagger':
        stanceMove(e, dt, 0, 0, 1.5);
        if (e.t > (now - e.kickedAt < P.kickWin + 0.05 ? P.kickWin : P.staggerT) && counterTarget !== e) { e.state = 'recover'; e.t = 0; }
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
    // v16: arremessado: voa uns metros e derruba quem estiver no caminho
    if (e.flyT > 0) {
      const k = Math.min(1, e.flyT / 0.45);
      e.x += e.flyX * k * dt; e.z += e.flyZ * k * dt;
      e.flyT -= dt;
      for (const o of enemies) {
        if (o === e || !o.alive || o.dormant || o.state === 'stagger' || o.thrownBy === e.flyId || Math.hypot(o.x - e.x, o.z - e.z) > P.sepEnemy + 0.12) continue;
        o.thrownBy = e.flyId; // um arremesso acerta cada colega uma vez só (o cego não cambaleia, então não basta o estado)
        bump(o, e.x, e.z, true);
        ev('derrubou-outro', o.i);
      }
    }
    // golpe acontecendo: o golpe manda; no aviso a lâmina já está trocada
    if ((e.state === 'strike' || e.state === 'windup' || e.state === 'feint') && !e.hot && !e.pending && now >= e.impactAt - P.parryWin) {
      e.hot = true;
      setBlade(e, e.hM);
      // estrela na ponta da espada: "agora!"
      const s = Math.sin(e.face), c = Math.cos(e.face);
      spark(e.x + s * 0.5, e.atk === 'estocada' ? 1.35 : 2.25, e.z + c * 0.5, 0, 0.2, 0, 0.3, 0.55, 1.0, 0.9, 0.55, GL.star, 0);
      ev('janela-aparar', e.i);
    }
    if (e.flashT > 0) { e.flashT -= dt; setFlash(e, e.flashT > 0); }
    // locomoção (andar normal ou parado por baixo da postura)
    LCTX.moveScale = S.moveScale;
    LCTX.lunge = 0;
    const v = e.loco.update(dt, e.inp, LCTX);
    if (walk) { e.x += v.vx * dt; e.z += v.vz * dt; e.face = e.loco.face; }
  }
  // AVISO de letras laranja (por tempo: 30 por s, vida 0.08 s; brilho igual em qualquer FPS). Na janela
  // de aparar fica quase branco. Cada tipo tem o seu:
  //   alto "!"   duplo "!!"   finta "~" piscando sobre o "!"   estocada "- - >" na cintura apontando o herói
  function warnFx(e, dt) {
    e.warnClock -= dt;
    if (e.warnClock > 0) return;
    e.warnClock += 1 / 30;
    if (e.warnClock < 0) e.warnClock = 0;
    e.warnN++;
    const r = 1.0, g = e.hot ? 0.88 : 0.58, b = e.hot ? 0.55 : 0.14;
    if (e.atk === 'estocada') {
      const dx = hx - e.x, dz = hz - e.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
      const yy = 1.05;
      for (let k = 0; k < 3; k++) {
        const o = 0.45 + 0.28 * k;
        spark(e.x + ux * o, yy, e.z + uz * o, 0, 0, 0, 0.08, 0.36, r, g, b, GL.dash, 0);
      }
      const sx = ux * sRight.x + uz * sRight.z; // para que lado da tela ele aponta
      spark(e.x + ux * 1.32, yy, e.z + uz * 1.32, 0, 0, 0, 0.08, 0.44, r, g, b, sx >= 0 ? G_GT : G_LT, 0);
      return;
    }
    const hy0 = e.rig.pelvis.position.y + 0.95; // ~ topo do chapéu
    const nEx = e.atk === 'duplo' ? 2 : 1;
    for (let m = 0; m < nEx; m++) {
      const off = nEx === 2 ? (m ? 0.1 : -0.1) : 0;
      for (let k = -1; k <= 1; k += 2) {
        const ox = sRight.x * (0.022 * k + off), oz = sRight.z * (0.022 * k + off);
        spark(e.x + ox, hy0 + 0.52, e.z + oz, 0, 0, 0, 0.08, 0.5, r, g, b, GL.bar, 0);
        spark(e.x + ox, hy0 + 0.33, e.z + oz, 0, 0, 0, 0.08, 0.52, r, g, b, GL.dot, 0);
      }
    }
    if (e.atk === 'finta' && (e.warnN >> 2) % 2 === 0) {
      spark(e.x, hy0 + 0.78, e.z, 0, 0, 0, 0.08, 0.5, r, g * 0.9, b, GL.tilde, 0);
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
      // v9: as letras do corpo caem e ficam no chão
      if (cuts) { cuts.chipsFromMesh(me, 4, 0.45, null); continue; }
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

  // ---------- v11: escopeteiro ----------
  // Fica a 8–12 m de frente para o herói, andando de lado devagar; recua se ele encosta (e dá coronhada de
  // perto). Mira com linha laranja pontilhada da boca até o herói (a mira segue com atraso), a linha fica
  // clara e TRAVA no fogo da caçoleta ('*'); a bala sai panT depois. Quem ainda estiver na linha (até ballR)
  // leva, a não ser que esteja invencível na esquiva. Aparar não segura bala. Falha (fogo na caçoleta, sem
  // bala) é finta: escorva de novo e mira outra vez. Depois do tiro recarrega devagar (vulnerável).
  function musketKeep(e, dt, dh) {
    if (dh > P.mFar + 3) { e.state = 'approach'; e.t = 0; return true; }
    if (!e.loaded) { startReload(e); return false; }
    // herói encostou: recua para a medida (a coronhada sai pelo diretor)
    if (dh < 3.2 && dh > P.mMelee && now > e.retreatCD && attacker !== e) { startRetreat(e, 2.4, 0.55); return false; }
    e.strafeT -= dt;
    if (e.strafeT <= 0) { e.strafeDir = -e.strafeDir; e.strafeT = 2.2 + 1.6 * ((e.i * 0.61 + now * 0.13) % 1); }
    const rx = (e.x - hx) / (dh || 1), rz = (e.z - hz) / (dh || 1);
    const vr = clamp((e.R - dh) * 0.8, -1.0, 1.0), vt = e.strafeDir * 0.35;
    stanceMove(e, dt, rx * vr - rz * vt, rz * vr + rx * vt, 5);
    return false;
  }
  function startReload(e) {
    e.state = 'reload'; e.t = 0;
    if (!(e.reloadLeft > 0)) e.reloadLeft = P.reloadT;
    ev('recarrega', e.i);
  }
  // linha de tiro livre: nada do cenário no caminho e nenhum companheiro na frente
  const sO = new THREE.Vector3(), sD = new THREE.Vector3();
  function clearShot(e, dh) {
    const ux = (hx - e.x) / (dh || 1), uz = (hz - e.z) / (dh || 1);
    sO.set(e.x + ux * 0.9, 1.5, e.z + uz * 0.9);
    const L = Math.max(0.1, dh - 0.9);
    sD.set(hx - sO.x, 1.25 - sO.y, hz - sO.z).normalize();
    if (K.fx && K.fx.ray) {
      const h = K.fx.ray(sO, sD, L);
      if (h && h.dist < L - 0.5) return false;
    }
    for (const o of enemies) {
      if (o === e || !o.alive) continue;
      const ax = o.x - sO.x, az = o.z - sO.z, al = ax * ux + az * uz;
      if (al > 0.3 && al < L - 0.3 && Math.abs(ax * uz - az * ux) < 0.6) return false;
    }
    return true;
  }
  function musketDirector() {
    if (musketE || !engaged || !heroOk || bindE || attacker || now < musketNext) return;
    if (HS.counterActive || counterE) return;
    for (const e of enemies) {
      if (!e.musket || !e.alive || !e.loaded || e.state !== 'circle') continue;
      const dh = distHero(e);
      if (dh < P.mMinD || dh > P.mMaxD || now < e.losT) continue;
      e.losT = now + 0.3;
      if (!clearShot(e, dh)) continue;
      musketE = e;
      e.state = 'aim'; e.t = 0; e.aimDur = P.aimT; e.locked = false; e.aimClock = 0; e.aimN = 0;
      e.aim.set(hx, 1.25, hz);
      ev('mira', e.i, dh.toFixed(1));
      return;
    }
  }
  function cancelAim(e) {
    if (musketE === e) { musketE = null; musketNext = now + 1.5; }
    if (e.state === 'aim' || e.state === 'reprime') { e.state = 'circle'; e.t = 0; }
    ev('baixou', e.i);
  }
  function aimUpdate(e, dt) {
    stanceMove(e, dt, 0, 0, e.locked ? 0 : 6);
    if (e.scripted) {
      // v15: tiro com roteiro (a fase escolhe o alvo, por exemplo um barril): mira vai até ele e sempre dispara
      const k = 1 - Math.exp(-P.aimFollow * 1.6 * dt), q = e.scripted;
      if (!e.locked) {
        e.aim.x += (q.x - e.aim.x) * k; e.aim.y += (q.y - e.aim.y) * k; e.aim.z += (q.z - e.aim.z) * k;
        if (e.t >= e.aimDur) { e.aim.set(q.x, q.y, q.z); lockShot(e); e.miss = false; }
      } else if (e.t >= e.lockAt + P.panT) { e.scripted = null; shoot(e); return; }
    } else if (!e.locked) {
      const k = 1 - Math.exp(-P.aimFollow * dt);
      e.aim.x += (hx - e.aim.x) * k; e.aim.z += (hz - e.aim.z) * k; e.aim.y = 1.25;
      if (e.t >= e.aimDur) {
        // herói no ar/telhado: segura a mira um pouco; demora demais, abaixa
        if (heroOk) lockShot(e);
        else if (e.t > e.aimDur + 1.2) { cancelAim(e); return; }
      }
    } else if (e.t >= e.lockAt + P.panT) {
      if (e.miss) {
        // falhou: fumacinha na caçoleta e nada mais
        for (let k = 0; k < 4; k++) spark(e.pan.x, e.pan.y + 0.05, e.pan.z, (frnd() - 0.5) * 0.6, 0.5 + frnd() * 0.6, (frnd() - 0.5) * 0.6, 0.35, 0.18, 0.62, 0.62, 0.6, k & 1 ? GL.dot : GL.tick, -0.1);
        if (K.fx && K.fx.pan) K.fx.pan(e.pan, true);
        e.state = 'reprime'; e.t = 0;
        ev('falhou', e.i);
        return;
      }
      shoot(e);
      return;
    }
    aimFx(e, dt);
  }
  function lockShot(e) {
    e.locked = true; e.lockAt = e.t;
    e.lockO.copy(e.muzzle);
    e.lockD.set(e.aim.x - e.muzzle.x, e.aim.y - e.muzzle.y, e.aim.z - e.muzzle.z);
    if (e.lockD.lengthSq() < 1e-6) e.lockD.set(Math.sin(e.face), 0, Math.cos(e.face));
    e.lockD.normalize();
    e.miss = P.forceMisfire != null ? !!P.forceMisfire : rnd() < (K.wet ? P.misfireWet : P.misfire);
    // fogo na caçoleta: '*' claro no fecho (agora é esquivar)
    spark(e.pan.x, e.pan.y + 0.04, e.pan.z, 0, 0.3, 0, 0.2, 0.62, 1.0, 0.86, 0.5, GL.star, 0);
    for (let k = 0; k < 3; k++) spark(e.pan.x, e.pan.y + 0.05, e.pan.z, (frnd() - 0.5) * 1.2, 0.8 + frnd(), (frnd() - 0.5) * 1.2, 0.18, 0.16, 1.0, 0.7, 0.3, GL.dot, 0.6);
    if (K.fx && K.fx.pan) K.fx.pan(e.pan, false);
    ev('caçoleta', e.i);
  }
  function shoot(e) {
    const b = ball;
    b.on = true; b.from = e; b.s = 0; b.heroDone = false; b.t0 = now; ballId++;
    b.ox = e.lockO.x; b.oy = e.lockO.y; b.oz = e.lockO.z;
    b.dx = e.lockD.x; b.dy = e.lockD.y; b.dz = e.lockD.z;
    b.end = P.ballMax; b.hit.kind = null;
    if (K.fx && K.fx.ray) {
      const h = K.fx.ray(e.lockO, e.lockD, P.ballMax);
      if (h) {
        b.end = h.dist; b.hit.dist = h.dist; b.hit.kind = h.kind; b.hit.prop = h.prop || null; b.hit.keg = h.keg || null;
        b.hit.point.copy(h.point); b.hit.normal.copy(h.normal);
      }
    }
    // clarão claro na boca + letras para frente
    spark(e.muzzle.x, e.muzzle.y, e.muzzle.z, 0, 0, 0, 0.07, 0.75, 1.0, 0.97, 0.85, GL.star, 0);
    for (let k = 0; k < 6; k++) {
      const s = 4 + frnd() * 5;
      spark(e.muzzle.x, e.muzzle.y, e.muzzle.z, b.dx * s + (frnd() - 0.5), b.dy * s + frnd() * 0.6, b.dz * s + (frnd() - 0.5), 0.09 + frnd() * 0.06, 0.2, 1.0, 0.92, 0.7, k & 1 ? GL.plus : GL.dot, 0.2);
    }
    if (K.fx && K.fx.shot) K.fx.shot(e.muzzle, e.lockD);
    e.loaded = false; e.reloadLeft = P.reloadT; e.recoil = 1;
    e.state = 'recoil'; e.t = 0;
    musketE = null;
    musketNext = now + P.mGap;
    nextAttackAt = Math.max(nextAttackAt, now + 0.7);
    ev('tiro', e.i);
  }
  // bala em voo: anda ballV*dt pela linha; quem estiver nela primeiro (herói ou guarda) leva; senão bate no cenário
  function ballUpdate(dt) {
    const b = ball;
    if (!b.on) return;
    const s0 = b.s, s1 = s0 + P.ballV * dt;
    let cur = s0;
    for (let guard = 0; guard < 8 && b.on; guard++) {
      // próximo na linha entre cur e s1
      let best = Infinity, who = null;
      if (!b.heroDone) {
        const al = (hx - b.ox) * b.dx + (1.25 - b.oy) * b.dy + (hz - b.oz) * b.dz;
        if (al <= s1) {
          if (al > cur) { best = al; who = HERO_T; } else b.heroDone = true; // passou por trás de quem atirou
        }
      }
      for (const o of enemies) {
        if (!o.alive || o === b.from || o.ballSeen === ballId) continue;
        const al = (o.x - b.ox) * b.dx + (1.25 - b.oy) * b.dy + (o.z - b.oz) * b.dz;
        if (al <= cur || al > s1 || al >= best) continue;
        const px = b.ox + b.dx * al, pz = b.oz + b.dz * al;
        if (Math.hypot(o.x - px, o.z - pz) < 0.42) { best = al; who = o; }
      }
      if (b.end <= s1 && b.end < best) {
        streak(cur, b.end);
        b.on = false;
        if (b.hit.kind && K.fx && K.fx.impact) K.fx.impact(b.hit);
        ev('bala-bateu', b.hit.kind || 'nada');
        return;
      }
      if (!who) break;
      streak(cur, best);
      cur = best;
      if (who === HERO_T) {
        b.heroDone = true;
        const px = b.ox + b.dx * best, pz = b.oz + b.dz * best;
        const perp = Math.hypot(hx - px, hz - pz);
        const inv = now - dodgeT < P.dodgeInv || HS.counterActive;
        if (perp < P.ballR && hy < 1.2 && !inv) { heroShot(b); b.on = false; return; }
        ev(now - dodgeT < 0.6 ? 'esquiva-tiro' : 'tiro-passou', perp.toFixed(2));
      } else {
        who.ballSeen = ballId;
        guardShot(who, b.dx, b.dz);
        b.on = false;
        return;
      }
    }
    if (b.on) { streak(cur, s1); b.s = s1; }
  }
  const HERO_T = {};
  // rastro da bala: letras '-' claras (na direção do tiro na tela), uma a cada 0.5 m
  function streak(a, b2) {
    const B0 = ball;
    const sx = B0.dx * sRight.x + B0.dz * sRight.z, sy = B0.dx * sUp.x + B0.dz * sUp.z + B0.dy * 0.7;
    const ang = Math.abs(Math.atan2(sy, sx)) % Math.PI;
    const g = ang < 0.39 || ang > 2.75 ? GL.dash : ang < 1.18 ? GL.slash : ang < 1.96 ? GL.bar : GL.back;
    for (let s = a; s < b2; s += 0.5) {
      spark(B0.ox + B0.dx * s, B0.oy + B0.dy * s, B0.oz + B0.dz * s, 0, 0, 0, 0.07, 0.3, 0.95, 0.95, 0.88, g, 0);
    }
  }
  function heroShot(b) {
    const fx = -b.dx, fz = -b.dz, n = Math.hypot(fx, fz) || 1; // do herói para quem atirou
    if (bindE) releaseBind();
    HS.hitReact(fx / n, fz / n, hface, 1.4, 'estocada');
    faceGoal = null;
    posture = Math.max(0, posture - P.ballPosture); lastBlockT = now;
    kbVx = -fx / n * 3.2; kbVz = -fz / n * 3.2; kbT = 0.22;
    spark(hx, 1.3, hz, 0, 0.2, 0, 0.16, 0.6, 1.0, 0.9, 0.7, GL.star, 0);
    burst(hx - fx * 0.1, 1.3, hz - fz * 0.1, 16, 1.0, false);
    if (cuts) { cutCol.setRGB(0.82, 0.82, 0.86); cuts.chip(hx, 1.3, hz, 8, -fx / n, -fz / n, 1.0, cutCol, 0.15); }
    hitDir.x = fx / n; hitDir.z = fz / n;
    onHeroHit(P.ballDmg, hitDir);
    ev('herói-baleado', b.from ? b.from.i : -1);
  }
  const shotFrom = { x: 0, z: 0 };
  function guardShot(o, dx, dz) {
    const n = Math.hypot(dx, dz) || 1, fx = -dx / n, fz = -dz / n; // do guarda para de onde veio
    o.hp -= 2;
    burst(o.x + fx * 0.2, 1.3, o.z + fz * 0.2, 18, 1.0, false);
    if (cuts) { cuts.partColor(o.rig.coatMat, cutCol); cutP.set(o.x + fx * 0.15, 1.3, o.z + fz * 0.15); o.root.updateMatrixWorld(true); cuts.wound(o.rig.meshes, cutP, 0.12); cuts.chip(cutP.x, cutP.y, cutP.z, 12, -fx, -fz, 1.1, cutCol, 0.16); }
    ev('guarda-baleado', o.i, o.hp);
    if (o.hp <= 0) { shotFrom.x = o.x + fx; shotFrom.z = o.z + fz; killEnemy(o, false, 0, shotFrom); return; }
    if (bindE === o) releaseBind();
    if (attacker === o) endAttack(o, 0.6);
    if (musketE === o) cancelAim(o);
    o.riposteAt = -1; o.flashT = 0.1;
    o.slash.hitReact(fx, fz, o.face, 1.4, 'estocada');
    o.state = 'hit'; o.t = 0;
  }
  // LINHA DE MIRA: pontos laranja da boca do cano até o herói, andando na direção dele; '*' no fim.
  // Travada (fogo na caçoleta): fica quase branca. Por tempo (30 por s, vida 0.08 s), igual em qualquer FPS.
  function aimFx(e, dt) {
    if (e.t < 0.25 && !e.locked) return; // ainda levantando a arma
    e.aimClock -= dt;
    if (e.aimClock > 0) return;
    e.aimClock += 1 / 30;
    if (e.aimClock < 0) e.aimClock = 0;
    e.aimN++;
    const O = e.locked ? e.lockO : e.muzzle;
    let ux, uy, uz, L;
    if (e.locked) {
      ux = e.lockD.x; uy = e.lockD.y; uz = e.lockD.z;
      L = Math.max(1, (hx - O.x) * ux + (1.25 - O.y) * uy + (hz - O.z) * uz);
    } else {
      ux = e.aim.x - O.x; uy = e.aim.y - O.y; uz = e.aim.z - O.z;
      L = Math.hypot(ux, uy, uz) || 1; ux /= L; uy /= L; uz /= L;
    }
    const r = 1.0, g = e.locked ? 0.9 : 0.58, bl = e.locked ? 0.6 : 0.14;
    const off = (e.aimN * 0.09) % 0.65;
    let n = 0;
    for (let s = 0.45 + off; s < L - 0.4 && n < 18; s += 0.65, n++) spark(O.x + ux * s, O.y + uy * s, O.z + uz * s, 0, 0, 0, 0.08, 0.34, r, g, bl, GL.dot, 0);
    spark(O.x + ux * L, O.y + uy * L, O.z + uz * L, 0, 0, 0, 0.08, 0.5, r, g, bl, GL.star, 0);
  }
  // '...' cinza sobre a cabeça (recarga e escorva): não é aviso, é a janela do herói
  function dotsFx(e, dt) {
    e.dotClock -= dt;
    if (e.dotClock > 0) return;
    e.dotClock += 0.1;
    if (e.dotClock < 0) e.dotClock = 0;
    const n = 1 + (Math.floor(e.t / 0.35) % 3), y = e.rig.pelvis.position.y + 1.5;
    for (let k = 0; k < n; k++) {
      const o = (k - 1) * 0.13;
      spark(e.x + sRight.x * o, y, e.z + sRight.z * o, 0, 0, 0, 0.11, 0.32, 0.62, 0.64, 0.7, GL.dot, 0);
    }
  }

  // ---------- v11: pose da escopeta ----------
  // A arma fica no peito do guarda; a pose (posição e giro) é pensada no espaço do corpo (root, +z frente) e
  // convertida para o peito; as duas mãos vão até ela por IK de dois ossos (cotovelo para o lado/baixo).
  //   anca: na cintura, boca para cima e para a frente     mira: no ombro, cano para a mira
  //   recarga: em pé na frente, coronha no chão, vareta socando    coronhada: atravessada, soleira para a frente
  const mT = new THREE.Vector3(), mDir = new THREE.Vector3(), mUp = new THREE.Vector3(), mX = new THREE.Vector3(), mY = new THREE.Vector3();
  const mQ = new THREE.Quaternion(), mBasis = new THREE.Matrix4(), mRootInv = new THREE.Matrix4(), mChest = new THREE.Matrix4();
  const mToChest = new THREE.Matrix4(), mGun = new THREE.Matrix4(), mLocal = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1), mS = new THREE.Vector3();
  const hR = new THREE.Vector3(), hL = new THREE.Vector3(), tmpV = new THREE.Vector3();
  function gunTarget(e) {
    const st = e.state, c = Math.cos(e.face), s = Math.sin(e.face);
    let rate = 12;
    mUp.set(0, 1, 0);
    if (st === 'aim' || st === 'recoil') {
      let wx, wy, wz;
      if (e.locked || st === 'recoil') { wx = e.lockD.x; wy = e.lockD.y; wz = e.lockD.z; }
      else { wx = e.aim.x - e.x; wy = e.aim.y - 1.47; wz = e.aim.z - e.z; }
      mDir.set(c * wx - s * wz, wy, s * wx + c * wz);
      mDir.y = Math.max(-0.5, Math.min(0.4, mDir.y / (Math.hypot(mDir.x, mDir.z) || 1)));
      mDir.z = Math.max(0.35, mDir.z);
      mDir.normalize();
      const rc = e.recoil;
      mT.set(-0.1, 1.47 + 0.05 * rc, 0.3 - 0.14 * rc);
      mDir.y += 0.4 * rc; mDir.normalize();
      rate = st === 'recoil' ? 30 : 10;
    } else if (st === 'reload' && e.reloadLeft > 1.0) {
      mT.set(-0.04, 0.38, 0.36); mDir.set(0, 1, 0.1).normalize(); mUp.set(0, 0, -1);
      rate = 7;
    } else if ((st === 'close' || st === 'windup' || st === 'strike' || st === 'recover') && e.atk === 'coronha') {
      const jab = st === 'strike' && now >= e.impactAt - 0.1 && now < e.impactAt + 0.25;
      if (jab) { mT.set(-0.08, 1.32, 0.42); rate = 32; } else { mT.set(-0.12, 1.22, -0.06); rate = 10; }
      mDir.set(0.1, 0.12, -1).normalize();
    } else {
      mT.set(-0.16, 1.02, 0.22); mDir.set(0.28, 0.62, 0.73).normalize();
    }
    // base: z = cano, y = em cima do cano
    mX.crossVectors(mUp, mDir);
    if (mX.lengthSq() < 1e-6) mX.set(1, 0, 0);
    mX.normalize();
    mY.crossVectors(mDir, mX);
    mBasis.makeBasis(mX, mY, mDir);
    mQ.setFromRotationMatrix(mBasis);
    return rate;
  }
  // IK de dois ossos no espaço do peito: ombro -> cotovelo (0.34) -> mão (0.35); pole = para onde o cotovelo vai
  const qS = new THREE.Quaternion(), qE = new THREE.Quaternion(), qI = new THREE.Quaternion(), aX = new THREE.Vector3(1, 0, 0);
  const iU = new THREE.Vector3(), iF = new THREE.Vector3(), iP = new THREE.Vector3(), iT = new THREE.Vector3(), iZ = new THREE.Vector3(), iX = new THREE.Vector3(), iY = new THREE.Vector3();
  function solveArm(sh, el, wr, T, px, py, pz, w) {
    if (w <= 0) return;
    const a = 0.34, b2 = 0.35;
    iT.subVectors(T, sh.position);
    let d = iT.length();
    if (d < 1e-4) return;
    iT.multiplyScalar(1 / d);
    d = clamp(d, 0.12, a + b2 - 0.002);
    const cosA = clamp((a * a + d * d - b2 * b2) / (2 * a * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    iP.set(px, py, pz);
    iP.addScaledVector(iT, -iP.dot(iT));
    if (iP.lengthSq() < 1e-6) iP.set(0, -1, 0).addScaledVector(iT, -iT.y);
    iP.normalize();
    iU.copy(iT).multiplyScalar(cosA).addScaledVector(iP, sinA); // braço
    // antebraço: do cotovelo até o alvo (com a distância já limitada)
    iF.copy(iT).multiplyScalar(d).addScaledVector(iU, -a).normalize();
    const beta = Math.acos(clamp(iU.dot(iF), -1, 1));
    iY.copy(iU).negate();
    iZ.copy(iF).addScaledVector(iU, -iF.dot(iU));
    if (iZ.lengthSq() < 1e-8) iZ.copy(iP);
    iZ.normalize();
    iX.crossVectors(iY, iZ);
    mBasis.makeBasis(iX, iY, iZ);
    qS.setFromRotationMatrix(mBasis);
    qE.setFromAxisAngle(aX, -beta);
    sh.quaternion.slerp(qS, w);
    el.quaternion.slerp(qE, w);
    wr.quaternion.slerp(qI, w);
  }
  function musketPose(e, dt) {
    const R = e.rig, MK = e.M, gun = MK.group, mp = e.mp;
    e.recoil = Math.max(0, e.recoil - dt * 3.5);
    const rate = gunTarget(e);
    if (!mp.init) { mp.init = true; mp.pos.copy(mT); mp.q.copy(mQ); }
    else { const k = 1 - Math.exp(-rate * dt); mp.pos.lerp(mT, k); mp.q.slerp(mQ, k); }
    const dead = e.state === 'down' || e.state === 'dissolve' || e.state === 'gone';
    mp.w += ((dead ? 0 : 1) - mp.w) * (1 - Math.exp(-8 * dt));
    // corpo -> peito
    e.root.updateMatrixWorld(true);
    mRootInv.copy(e.root.matrixWorld).invert();
    mChest.multiplyMatrices(mRootInv, R.chest.matrixWorld);
    mToChest.copy(mChest).invert();
    if (!dead) {
      mGun.compose(mp.pos, mp.q, ONE);
      mLocal.multiplyMatrices(mToChest, mGun);
      mLocal.decompose(gun.position, gun.quaternion, mS);
    }
    gun.updateMatrix();
    // mãos
    const ramming = e.state === 'reload' && e.reloadLeft > 1.0 && e.t > 0.6;
    MK.rod.visible = ramming;
    if (ramming) {
      const o = 0.4 * (0.5 - 0.5 * Math.cos((e.t - 0.6) * Math.PI * 2 / 0.75));
      MK.rod.position.z = 0.7 + o;
      hR.set(0, 0.032, 1.09 + o).applyMatrix4(gun.matrix);
      hL.set(0, 0.0, 0.78).applyMatrix4(gun.matrix);
      solveArm(R.shoulderR, R.elbowR, R.wristR, hR, -1, -0.2, 0.2, mp.w);
      solveArm(R.shoulderL, R.elbowL, R.wristL, hL, 0.7, -0.7, 0, mp.w);
    } else {
      hR.copy(MK.grip).applyMatrix4(gun.matrix);
      const aiming = e.state === 'aim' || e.state === 'recoil';
      // na recarga sem vareta (começo e fim) a esquerda segura o cano perto da boca
      if (e.state === 'reload' && e.reloadLeft > 1.0) hL.set(0, 0, 0.78).applyMatrix4(gun.matrix);
      else hL.copy(MK.fore).applyMatrix4(gun.matrix);
      solveArm(R.shoulderR, R.elbowR, R.wristR, hR, aiming ? -1 : -0.7, aiming ? -0.25 : -0.7, aiming ? 0 : -0.1, mp.w);
      solveArm(R.shoulderL, R.elbowL, R.wristL, hL, 0.25, -1, 0, mp.w);
    }
    // boca e caçoleta no mundo (para a mira e o tiro)
    gun.updateMatrixWorld(true);
    e.muzzle.copy(MK.muzzle).applyMatrix4(gun.matrixWorld);
    e.pan.copy(MK.pan).applyMatrix4(gun.matrixWorld);
  }

  // ---------- diretor de ataques ----------
  const aw = [0, 0, 0, 0];
  const ALTO_K = [0, 1, 6];
  // começa um ataque do tipo pedido (passo para perto -> aviso -> golpe(s))
  function beginAttack(e, type, warn) {
    attacker = e;
    e.atk = type; e.A = ATK[type]; e.seqI = 0; e.pending = false; e.riposteAt = -1;
    e.warnDur = warn || e.A.warn;
    if (type === 'estocada' || type === 'coronha') e.seq0 = 4; // coronhada: o tempo da estocada, a pose é da arma
    else if (type === 'duplo') { e.seq0 = 0; e.seq1 = 1; }
    else if (type === 'finta') e.seq0 = rnd() < 0.5 ? 0 : 6;
    else {
      // corte alto: diagonal, revés ou de cima, sem repetir o último
      let k = ALTO_K[(rnd() * 3) | 0];
      if (k === e.lastK) k = k === 6 ? 0 : 6;
      e.seq0 = k;
    }
    if (type !== 'coronha') lastAtkType = ATK_TYPES.indexOf(type);
    fightAttacks++;
    e.state = 'close'; e.t = 0;
    ev('ataca', e.i, type);
  }
  function director() {
    if (attacker || bindE || !engaged || !heroOk || now < nextAttackAt || musketE) return;
    if (HS.action === 'hit' || HS.counterActive || counterE) return;
    let pick = null, n = 0;
    for (const e of enemies) {
      if (!e.alive || e.state !== 'circle' || distHero(e) > P.near) continue;
      if (e.musket && distHero(e) > P.mMelee) continue; // v11: escopeteiro só ataca de perto (coronhada)
      n++;
      // evita repetir o mesmo atacante quando há outros
      if (e === lastAttacker && n > 0 && pick) continue;
      if (!pick || rnd() < 1 / n || pick === lastAttacker) pick = e;
    }
    if (!pick) return;
    if (pick.musket) { beginAttack(pick, 'coronha'); return; }
    // tipo: pesos do temperamento, nunca o mesmo tipo 2x seguidas; o 1º ataque da luta é sempre o corte alto
    let ti = 0;
    if (P.forceAtk) ti = Math.max(0, ATK_TYPES.indexOf(P.forceAtk)); // só testes
    else if (fightAttacks > 0) {
      for (let i = 0; i < 4; i++) aw[i] = i === lastAtkType ? 0 : pick.T.w[i];
      ti = pickW(aw, 4);
    }
    beginAttack(pick, ATK_TYPES[ti]);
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
      // v12: fogo no chão (guarda vivo não entra)
      const HZ = K.hazards;
      if (HZ && e.alive) {
        for (let k = 0; k < HZ.length; k++) {
          const c = HZ[k], r = c[2] + 0.3;
          const dx = e.x - c[0], dz = e.z - c[1], d = Math.hypot(dx, dz);
          if (d < r && d > 1e-4) {
            // estava dentro da chama: guarda o contato para o burnAt (o empurrão vem antes da queimadura)
            if (d < c[2] + 0.15) e.fireHit = now;
            e.x = c[0] + (dx / d) * r; e.z = c[1] + (dz / d) * r;
          }
        }
      }
      if (bounds) { e.x = clamp(e.x, bounds.minx, bounds.maxx); e.z = clamp(e.z, bounds.minz, bounds.maxz); }
    }
  }

  // ---------- quadro ----------
  // v10: LINHA DA APARADA (só pose). O herói apara na linha do golpe que vem (o da finta é o golpe de verdade
  // que vem depois; no duplo, o 2º golpe); cada inimigo apara na linha do golpe atual do herói.
  //   golpe (índice em slash.strikes) -> linha: diagonal/subida/resposta-diagonal 'dentro' (vem pela esquerda
  //   de quem defende), revés/giro 'fora', estocadas 'baixo', cortes de cima 'cima'.
  const LINE_OF = ['dentro', 'fora', 'dentro', 'dentro', 'baixo', 'fora', 'cima', 'baixo', 'cima'];
  function parryLines() {
    const a = attacker;
    HS.parryLine = a ? LINE_OF[a.atk === 'duplo' && (a.seqI === 1 || a.pending) ? a.seq1 : a.seq0] || null : null;
    const ln = HS.active && HS.strikeIndex >= 0 ? LINE_OF[HS.strikeIndex] || null : null;
    for (const e of enemies) e.slash.parryLine = ln;
  }
  // v10: EN GARDE do herói na luta (só pose): a postura do slash por cima do andar. Some correndo; andando,
  // as pernas ficam com a locomoção (stanceLegs 0); parado, a base do en garde (peso no pé de trás).
  let gHx = 0, gHz = 0, gSp = 0, gInit = false;
  const sstep = (x) => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };
  function heroEnGarde(dt) {
    if (!gInit) { gInit = true; gHx = hx; gHz = hz; }
    const sp = Math.min(12, Math.hypot(hx - gHx, hz - gHz) / dt);
    gHx = hx; gHz = hz;
    gSp += (sp - gSp) * (1 - Math.exp(-10 * dt));
    const on = engaged && heroOk && K.alive > 0;
    HS.setStance(on ? 1 - sstep((gSp - 2.2) / 1.8) : 0, 0, 0);
    HS.stanceLegs = 1 - sstep((gSp - 0.15) / 0.5);
    HS.stanceTiming = false; // o en garde do herói não entra na conta de tempo do golpe (fica igual à v9)
  }

  K.update = function (dt, input, hi) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    now += dt;
    input = input || {};
    hi = hi || {};
    hx = hi.x || 0; hz = hi.z || 0; hy = hi.y || 0; hface = hi.face || 0;
    heroOk = (hi.state == null || hi.state === 'ground') && !hi.busy;

    // acordar / soltar
    // v13: quem está segurado (hold, até K.release) não acorda; acordando um guarda de um encontro (group),
    // acordam só os do mesmo encontro (sem group: todos, como antes)
    if (!engaged) {
      let trig = null;
      for (const e of enemies) {
        if (e.alive && !e.hold && (e.state === 'idle' || e.state === 'return') && distHero(e) < P.aggro) { trig = e; break; }
      }
      if (trig) {
        engaged = true;
        nextAttackAt = now + P.firstGap;
        musketNext = now + P.mFirst;
        fightAttacks = 0;
        for (const e of enemies) {
          if (e.alive && !e.hold && (e.state === 'idle' || e.state === 'return') && (!trig.group || e.group === trig.group)) { e.state = 'approach'; e.t = 0; }
        }
        ev('acordaram', trig.group);
      }
    } else {
      if (P.phase) {
        // v13: na fase, outro encontro que chega perto entra na luta (os do mesmo encontro juntos)
        for (const e of enemies) {
          if (!e.alive || e.hold || e.state !== 'idle' || distHero(e) >= P.aggro) continue;
          for (const o of enemies) if (o.alive && !o.hold && o.state === 'idle' && (!e.group || o.group === e.group)) { o.state = 'approach'; o.t = 0; }
          if (e.musket) musketNext = Math.max(musketNext, now + P.mFirst);
          ev('acordaram', e.group);
        }
      }
      let anyNear = false;
      for (const e of enemies) if (e.alive && distHero(e) < P.leash && !(P.phase && e.state === 'idle')) anyNear = true;
      if (!anyNear && P.phase) {
        // v13: na fase ninguém mais acordado (caíram ou ficaram parados): a luta acaba, sem voltar ninguém
        engaged = false;
        if (bindE) releaseBind();
        if (musketE) cancelAim(musketE);
        for (const e of enemies) if (e.alive && e.state !== 'idle') { endAttack(e); e.state = 'return'; e.t = 0; e.riposteAt = -1; }
        ev('soltaram');
      } else if (!anyNear && K.alive > 0) {
        engaged = false;
        if (bindE) releaseBind();
        if (musketE) cancelAim(musketE);
        for (const e of enemies) if (e.alive) { endAttack(e); e.state = 'return'; e.t = 0; e.riposteAt = -1; }
        ev('soltaram');
      }
    }

    parryLines();
    heroEnGarde(dt);
    heroInput(input);
    if (kickPending && HS.action !== 'kick') kickPending = false; // apanhou, esquivou ou defendeu no meio: o chute não sai
    if (kickPending && now - kickT >= P.kickHit) { kickPending = false; if (heroOk) kickLands(); }
    if (HS.hits !== heroHitsSeen) { heroHitsSeen = HS.hits; heroContact(HS.hitKind, HS.hitStep); }
    // resposta acabou (ou foi cancelada) sem acertar: solta o alvo para ele sair do cambaleio
    if (counterTarget && !HS.counterActive) counterTarget = null;
    if (counterE && (now > counterUntil || !counterE.alive)) { counterE = null; counterUntil = -1e9; }
    bindUpdate(dt);
    // a ação de choque foi cortada (esquiva, levou golpe...): solta
    if (bindE && HS.action !== 'bind') { const e = bindE; releaseBind(); e.state = 'recover'; e.t = 0; ev('choque-solto', e.i); }
    // guarda quebrada acabou: o herói se recompõe com um pouco de postura
    if (brokenUntil > 0 && now >= brokenUntil && posture < 0.4) { posture = 0.4; brokenUntil = -1e9; }
    // postura volta sozinha sem defender
    if (!guarding() && now - lastBlockT > P.postureDelay && now >= brokenUntil) posture = Math.min(1, posture + P.postureRegen * dt);
    // guarda cansada: letras de rachadura na lâmina enquanto segura com pouca postura (por tempo)
    if (posture < 0.35 && guarding()) {
      postureFxClock -= dt;
      if (postureFxClock <= 0) {
        postureFxClock += 0.12;
        if (postureFxClock < 0) postureFxClock = 0;
        const fx = Math.sin(hface), fz = Math.cos(hface);
        spark(hx + fx * 0.45, 1.75, hz + fz * 0.45, (rnd() - 0.5) * 0.6, 0.4, (rnd() - 0.5) * 0.6, 0.3, 0.2, 1.0, 0.4, 0.12, GL.tick, 0.5);
      }
    }
    director();
    // v11: escopeta (solta a vez se quem mirava apanhou/caiu; nada de tiro com as lâminas presas)
    if (musketE && (!musketE.alive || (musketE.state !== 'aim' && musketE.state !== 'reprime'))) { musketE = null; musketNext = Math.max(musketNext, now + 2.0); }
    if (musketE && bindE) cancelAim(musketE);
    musketDirector();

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
      if (e.musket) musketPose(e, dt);
      if (e.blob) e.blob.position.set(e.x, 0.02, e.z);
    }
    ballUpdate(dt);

    // saídas para o herói
    let mvx = HS.moveVel.x, mvz = HS.moveVel.z;
    if (now < assistUntil && HS.active) { mvx += assistVx; mvz += assistVz; }
    if (kbT > 0) { kbT -= dt; mvx += kbVx; mvz += kbVz; } // v11: empurrão (bala, explosão)
    K.heroMove.vx = mvx; K.heroMove.vz = mvz;
    if (faceTrack) {
      if (HS.counterActive && faceTrack.state !== 'gone') faceGoal = Math.atan2(faceTrack.x - hx, faceTrack.z - hz);
      else faceTrack = null;
    }
    if (dashTarget && HS.dashing && dashTarget.alive) faceGoal = Math.atan2(dashTarget.x - hx, dashTarget.z - hz);
    if (HS.spinning) {
      // GIRO: uma volta inteira (a lâmina vai na frente); a face sai direto do ângulo do golpe
      if (!spinOn) { spinOn = true; spinBase = faceGoal !== null ? faceCur : hface; faceGoal = null; }
      faceCur = wrapA(spinBase + HS.spinAngle);
      K.heroFace = faceCur;
    } else {
      if (spinOn) { spinOn = false; faceCur = wrapA(spinBase + HS.spinAngle); }
      if (faceGoal !== null) {
        const d = wrapA(faceGoal - faceCur);
        faceCur = wrapA(faceCur + clamp(d * (1 - Math.exp(-28 * dt)), -22 * dt, 22 * dt));
        K.heroFace = faceCur;
        if (Math.abs(d) < 0.01 && now > faceHoldUntil && !faceTrack) faceGoal = null;
      } else K.heroFace = null;
    }
    const a = HS.action;
    K.heroAction = HS.counterActive ? 'counter' : a === 'bind' ? 'bind' : a === 'broken' ? 'broken' : a === 'guard' || a === 'block' || a === 'deflect' ? 'parry' :
      a === 'dodge' ? 'dodge' : a === 'hit' ? 'hit' : HS.active ? 'attack' : null;
    K.heroInvincible = now - dodgeT < P.dodgeInv || HS.counterActive;
    K.engaged = engaged;
    K.attacker = attacker ? attacker.i : -1;
    K.attackType = attacker ? attacker.atk : null;
    K.counterOpen = !!counterE && now <= counterUntil;
    K.heroPosture = posture;
    K.heroBroken = now < brokenUntil;
    K.bindActive = !!bindE;
    K.bindBar = bindE ? clamp(bindBar, -1, 1) : 0;
    K.musketAim = musketE ? musketE.i : -1;
  };

  // v11: explosão em (x, z) com raio r e força power (1 = barril de pólvora).
  // Força no guarda k = power * (1 - d / r): de 0,45 para cima ele cai (gira se for perto),
  // abaixo disso cambaleia para longe. Devolve quantos guardas pegou.
  const blastFrom = { x: 0, z: 0 };
  K.blast = function (x, z, r, power) {
    if (!(r > 0)) return 0;
    blastFrom.x = x; blastFrom.z = z;
    const pw = power == null ? 1 : power;
    let n = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      const k = pw * (1 - d / r);
      if (k <= 0.05) continue;
      n++;
      const fx = d > 1e-4 ? dx / d : 0, fz = d > 1e-4 ? dz / d : 1;
      if (k >= 0.45) {
        killEnemy(e, false, k > 0.75 ? 2 : 0, blastFrom);
        continue;
      }
      // cambaleia: reação de golpe forte para longe da explosão, perde a vez de atacar
      stagger(e, fx, fz, k);
      ev('explosao', e.i, k);
    }
    return n;
  };
  function stagger(e, fx, fz, k) {
    if (bindE === e) releaseBind();
    if (attacker === e) endAttack(e, 0.6);
    if (counterE === e) { counterE = null; counterUntil = -1e9; }
    e.riposteAt = -1;
    e.flashT = 0.1;
    e.slash.hitReact(fx, fz, e.face, 1 + k * 1.5, 'alto');
    e.state = 'hit'; e.t = 0;
  }

  // v12: fogo. K.hazards = [[x, z, r]] (lista do fx/fire.js, o game liga): os guardas não entram no fogo
  // (o separate os empurra para fora). K.burnAt(x, z, r, pode): guarda dentro do fogo cambaleia para fora e
  // perde 1 de vida (pode(e) diz se já passou o intervalo dele).
  K.hazards = null;
  K.burnAt = function (x, z, r, can) {
    let n = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
      // dentro agora, ou empurrado para fora desta chama neste quadro (separate roda antes)
      const hit = d < r || (e.fireHit != null && now - e.fireHit < 0.05 && d < r + 0.4);
      if (!hit) continue;
      if (can && !can(e)) continue;
      e.fireHit = null;
      n++;
      e.hp -= 1;
      ev('queimou', e.i, e.hp);
      blastFrom.x = x; blastFrom.z = z;
      if (e.hp <= 0) { killEnemy(e, false, 0, blastFrom); continue; }
      stagger(e, d > 1e-4 ? dx / d : 0, d > 1e-4 ? dz / d : 1, 0.3);
    }
    return n;
  };

  // v11: explosão pegou o herói (k = força 0..1, dx,dz = para onde empurra): reação de golpe forte, empurrão,
  // postura e dano (esquivando no tempo: só metade do empurrão, sem dano). No telhado alto não pega.
  K.heroBlast = function (k, dx, dz) {
    if (!(k > 0) || hy > 1.2) return false;
    const n = Math.hypot(dx, dz) || 1;
    dx /= n; dz /= n;
    const inv = now - dodgeT < P.dodgeInv;
    if (heroOk) {
      if (bindE) { const e = bindE; releaseBind(); e.state = 'recover'; e.t = 0; }
      HS.hitReact(-dx, -dz, hface, 1 + k, 'alto');
      faceGoal = null;
      const v = (3 + 5 * k) * (inv ? 0.5 : 1);
      kbVx = dx * v; kbVz = dz * v; kbT = 0.25;
      posture = Math.max(0, posture - 0.5 * k); lastBlockT = now;
    }
    if (!inv && k > 0.15) { hitDir.x = -dx; hitDir.z = -dz; onHeroHit(k > 0.7 ? 2 : 1, hitDir); }
    ev('herói-explosão', k.toFixed(2));
    return true;
  };

  // círculos de colisão dos inimigos vivos para o game: [[x, z, r], ...] (mesmo array, sem alocar)
  const circ = enemies.map(() => [0, 0, P.bodyR, 1.75]);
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

  // volta um guarda ao spawn, inteiro (letras aparecendo no lugar)
  function revive(e) {
      e.alive = true; e.hp = P.hp; e.x = e.spawn.x; e.z = e.spawn.z; e.state = 'idle'; e.t = 0;
      e.vx = 0; e.vz = 0; e.hot = false; e.pending = false; e.flashT = 0; e.blockRow = 0; e.dIdx = 0; e.riposteAt = -1; e.scripted = null;
      e.blindT = 0; e.flyT = 0; e.disarmDone = false;
      e.R = e.Rgoal = e.musket ? P.mDist : e.T.ring[0] + (e.T.ring[1] - e.T.ring[0]) * ((e.i * 0.37) % 1);
      if (e.musket) { e.loaded = true; e.reloadLeft = 0; e.locked = false; e.recoil = 0; e.mp.init = false; e.mp.w = 0; e.M.rod.visible = false; }
      e.slash.clear();
      e.root.visible = true;
      for (const me of e.rig.meshes) me.visible = true;
      if (cuts) cuts.restore(e.rig.cut, e.rig.meshes);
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
      e.kickedAt = -1e9;
      e.shield = !!e.rig.shield;
      if (e.rig.shield) e.rig.shield.visible = true;
  }
  function calm() {
    if (bindE) releaseBind();
    engaged = false; attacker = null; lastAttacker = null; counterE = null; counterTarget = null; faceTrack = null;
    faceGoal = null; assistUntil = 0; counterUntil = -1e9; dashTarget = null;
    respawnAt = -1;
    posture = 1; brokenUntil = -1e9;
    musketE = null; ball.on = false; kbT = 0;
  }
  K.reset = function () {
    gInit = false;
    for (const e of enemies) {
      if (e.dormant) continue; // v13: quem ainda não entrou na fase continua fora
      revive(e);
    }
    K.alive = 0;
    for (const e of enemies) if (e.alive) K.alive++;
    calm();
    if (K.onReset) K.onReset();
  };
  // v13: fases (encontros). release(g): os segurados do encontro g passam a acordar quando o herói chega perto.
  // wake(g): os dormentes de g entram (aparecem no spawn) e acordam pelo mesmo critério. retry(lista): o herói
  // voltou a um ponto de volta: os encontros da lista voltam inteiros ao spawn e a luta acaba (os outros ficam
  // como estão). left(g): quantos de g ainda estão de pé.
  function hide(e) {
    e.alive = false; e.state = 'gone'; e.root.visible = false;
    if (e.blob) e.blob.visible = false;
  }
  for (const e of enemies) if (e.dormant) hide(e);
  K.alive = 0;
  for (const e of enemies) if (e.alive) K.alive++;
  K.release = function (g) { for (const e of enemies) if (e.group === g) e.hold = false; };
  K.wake = function (g) {
    for (const e of enemies) {
      if (e.group !== g || !e.dormant) continue;
      e.dormant = false; e.hold = false;
      revive(e);
      K.alive++;
    }
  };
  K.retry = function (groups) {
    for (const e of enemies) {
      if (e.dormant || !groups.includes(e.group)) continue;
      if (!e.alive) K.alive++;
      revive(e);
    }
    calm();
  };
  // v15: o herói caiu de cima (pulo do alto) em cima ou bem perto de um guarda: derruba num golpe só
  // (resposta com a cabeça rachada). Devolve o guarda derrubado ou null.
  // v15: tiro com roteiro: o escopeteiro i mira no ponto q por dur segundos e dispara (sem falhar)
  K.scriptShot = function (i, q, dur) {
    const e = enemies[i];
    if (!e || !e.musket || !e.alive || e.dormant) return false;
    if (musketE && musketE !== e) return false;
    musketE = e;
    e.loaded = true; e.scripted = { x: q.x, y: q.y, z: q.z };
    e.state = 'aim'; e.t = 0; e.aimDur = dur || 1; e.locked = false; e.aimClock = 0; e.aimN = 0;
    e.aim.set(e.x + Math.sin(e.face) * 3, 1.25, e.z + Math.cos(e.face) * 3);
    ev('mira', e.i, 'roteiro');
    return true;
  };
  // v15: segura de novo um guarda (fica parado onde está até release)
  K.halt = function (i) {
    const e = enemies[i];
    if (!e || !e.alive || e.dormant || e.hold || attacker === e || musketE === e) return false;
    if (e.state !== 'idle' && e.state !== 'approach' && e.state !== 'return' && e.state !== 'circle') return false;
    e.hold = true; e.state = 'idle'; e.t = 0;
    return true;
  };
  K.takedown = function (x, z, r) {
    let best = null, bd = r || 1.4;
    for (const e of enemies) {
      if (!e.alive || e.state === 'gone' || e.state === 'down' || e.dormant) continue;
      const d = Math.hypot(e.x - x, e.z - z);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) return null;
    best.hold = false;
    best.kickedAt = now;
    if (best.shield) { best.shield = false; if (best.rig.shield) best.rig.shield.visible = false; }
    killEnemy(best, true, 1, { x, z });
    ev('de-cima', best.i);
    return best;
  };
  K.left = function (g) { let n = 0; for (const e of enemies) if (e.group === g && e.alive) n++; return n; };
  K.sleeping = function (g) { for (const e of enemies) if (e.group === g && (e.dormant || e.hold)) return true; return false; };

  // pose inicial (antes do primeiro quadro)
  for (const e of enemies) {
    e.root.position.set(e.x, 0, e.z);
    e.loco.setFace(e.face);
    e.loco.pose(e.rig, 1 / 60);
  }
  return K;
}
