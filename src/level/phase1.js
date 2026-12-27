// v13: fase 1, "A praça" — é também o primeiro contato com o jogo (ensina jogando, sem tutorial à parte).
//
// História: nesta noite os guardas do comandante prenderam o carpinteiro da vila por imposto atrasado. Ele está
// numa jaula ao lado do casarão e vai para o presídio quando o dia nascer. O mascarado entra na vila para
// soltá-lo e fugir a cavalo.
//
// Roteiro (cada passo ensina uma coisa; a seta laranja aponta o próximo objetivo):
//   abertura  5 s de câmera, sem texto: da jaula na chuva até o herói na boca da rua (qualquer botão pula)
//   rua       um guarda azul sozinho: aparar o "!" e responder; o boneco de treino fica na praça
//   corda     corda de contrapeso na casa 2: cortar, segurar e subir até o terraço (espada vai para a bainha)
//   telhados  pular do terraço da casa 2 para o da casa 1 (pendurar e subir) e descer na praça
//   praça     um vinho e um azul juntos: finta "~", estocada "- - >", esquiva; o chute abre a resposta
//   escopeta  o escopeteiro perto do barril: esquivar do tiro (linha pontilhada); o barril pode ajudar
//   jaula     o último guarda tem a chave; depois, segurar o botão 1,5 s solta o carpinteiro
//   sino      o sino toca e chegam dois guardas pelo portão; assobiar chama o cavalo; sair pelo portão a cavalo
//   fim       tempo e aparadas
// Vida: 5 marcas (espada 1, bala 2, explosão e fogo 1 ou 2); cada encontro vencido devolve 1. Vida zero: as
// letras somem e ele volta no último ponto de volta (boca da rua, terraço, praça, jaula) com a vida cheia; o
// encontro em curso volta inteiro, os vencidos não voltam.
//
// API: createPhase1(THREE, api) -> F   (o game chama F.update(dt) todo quadro)
//   F.hp, F.max, F.stage, F.lock (sem controle), F.fade (0..1 letras sumindo), F.cam (alvo da câmera ou null)
//   F.objective ({ x, y, z } ou null), F.context ('cage' perto da jaula), F.cageHold (0..1), F.done (fim)
//   F.hurt(dmg), F.skip(), F.stats()
// api: { scene, mat, C, createRig, createLocomotion, combat, horse, rope, envLayer, occLayer, emit, GL, world,
//        heroPos() -> {x,y,z}, riding() -> bool, respawn(x, y, z, face), shake(k), parries() -> n }

// pontos da praça no mundo (mesmo referencial do world.js: casarão girado TH em volta de F0)
const TH = 0.26, F0 = { x: -2.8, z: -3.8 };
const U = { x: Math.cos(TH), z: -Math.sin(TH) }, N = { x: Math.sin(TH), z: Math.cos(TH) };
const PT = (s, t) => ({ x: F0.x + U.x * s + N.x * t, z: F0.z + U.z * s + N.z * t });
const tOf = (x, z) => (x - F0.x) * N.x + (z - F0.z) * N.z; // distância da fachada do casarão (a cerca fica em 12,1)

const CAGE = PT(-3.6, 3.0);
const GATE_OUT = PT(3.0, 14.4);
const BELL = PT(1.0, 12.1);

// guardas da fase (group = encontro; hold = parado até o encontro começar; dormant = só aparece no sino)
export const PHASE1_SPAWNS = [
  { x: -9.4, z: 3.3, group: 'rua', temper: 'cauteloso', hold: true },
  { x: -1.0, z: 3.4, group: 'praca', temper: 'agressivo', hold: true },
  { x: 1.3, z: 4.0, group: 'praca', temper: 'cauteloso', hold: true },
  { x: 5.0, z: -2.2, group: 'escopeta', musket: true, hold: true },
  { x: CAGE.x + 1.6, z: CAGE.z + 1.3, group: 'jaula', temper: 'agressivo', hold: true, key: true },
  { ...PT(3.0, 14.2), group: 'sino', temper: 'agressivo', dormant: true },
  { ...PT(2.4, 15.2), group: 'sino', temper: 'cauteloso', dormant: true },
];
export const PHASE1_START = { x: -8.4, z: 6.2, face: -Math.PI / 2 - 0.35 };
// corda na fachada da casa 2 (x da fachada -12, terraço a 2,6 m)
export const PHASE1_ROPE = { wallX: -12, z: 0.35, roofY: 2.6, roofX: -12.75 };

export function createPhase1(THREE, api) {
  const scene = api.scene, combat = api.combat, emit = api.emit || (() => {}), GL = api.GL || {};
  const MAX = 5;
  const F = {
    hp: MAX, max: MAX, stage: 'abertura', lock: true, fade: 0, cam: null, objective: null, context: null, cageHold: 0,
    done: null, time: 0, deaths: 0, checkpoint: 'rua',
  };

  // ---------- jaula (cenário) ----------
  const ironM = new THREE.MeshLambertMaterial({ color: '#a4aac0', emissive: '#30354c' });
  const woodM = new THREE.MeshLambertMaterial({ color: '#7a5c3c', emissive: '#2c1e10' });
  const cage = new THREE.Group();
  cage.position.set(CAGE.x, 0, CAGE.z);
  cage.rotation.y = TH;
  scene.add(cage);
  const envMesh = (geo, m, x, y, z, parent) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.layers.set(api.envLayer);
    if (api.occLayer != null) me.layers.enable(api.occLayer);
    (parent || cage).add(me);
    return me;
  };
  const W = 1.5, H = 2.1;
  envMesh(new THREE.BoxGeometry(W + 0.2, 0.14, W + 0.2), woodM, 0, 0.07, 0);
  envMesh(new THREE.BoxGeometry(W + 0.2, 0.12, W + 0.2), woodM, 0, H, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) envMesh(new THREE.BoxGeometry(0.1, H, 0.1), woodM, sx * W / 2, H / 2, sz * W / 2);
  const barG = new THREE.BoxGeometry(0.07, H - 0.2, 0.07);
  // três lados de barras; o lado da praça (+t, z local +) é a porta
  for (let k = 1; k < 5; k++) {
    const u = -W / 2 + (k * W) / 5;
    envMesh(barG, ironM, u, H / 2, -W / 2);
    envMesh(barG, ironM, -W / 2, H / 2, u);
    envMesh(barG, ironM, W / 2, H / 2, u);
  }
  const door = new THREE.Group();
  door.position.set(-W / 2, 0, W / 2);
  cage.add(door);
  for (let k = 1; k < 5; k++) envMesh(barG, ironM, (k * W) / 5, H / 2, 0, door);
  envMesh(new THREE.BoxGeometry(W, 0.06, 0.06), ironM, W / 2, H * 0.55, 0, door);
  // cadeado: um quadradinho claro na porta
  envMesh(new THREE.BoxGeometry(0.12, 0.14, 0.08), new THREE.MeshLambertMaterial({ color: '#b8a070', emissive: '#3a2a10' }), W - 0.1, H * 0.5, 0.04, door);
  const cageCircle = [CAGE.x, CAGE.z, 1.0, H];
  if (api.world.solidCircles) api.world.solidCircles.push(cageCircle);
  if (api.world.circles && api.world.circles !== api.world.solidCircles) api.world.circles.push(cageCircle);

  // ---------- carpinteiro (letras presas ao corpo, como os guardas) ----------
  const cRig = api.createRig(THREE, api.mat, api.C, { look: { name: 'carpinteiro', coat: [0.5, 0.44, 0.34], hat: 'bone' }, matCache: api.matCache });
  if (cRig.sword) cRig.sword.visible = false;
  scene.add(cRig.root);
  const cLoco = api.createLocomotion(THREE, { walkSpeed: 1.4, runSpeed: 3.4 });
  const LCTX = { screenRight: { x: 1, z: 0 }, screenUp: { x: 0, z: 1 }, moveScale: 1, lunge: 0 };
  const carp = { x: CAGE.x, z: CAGE.z, state: 'preso', t: 0, inp: { mx: 0, my: 0, run: false } };
  const ESCAPE = [{ x: CAGE.x - 3.0, z: CAGE.z + 3.6 }, { x: -11.0, z: 8.9 }, { x: -13.6, z: 8.9 }];
  let escI = 0;
  cLoco.setFace(TH + Math.PI);

  // ---------- sino no poste do portão ----------
  const bell = new THREE.Group();
  bell.position.set(BELL.x, 1.9, BELL.z);
  scene.add(bell);
  envMesh(new THREE.BoxGeometry(0.08, 0.6, 0.08), woodM, 0, 0.3, 0, bell);
  envMesh(new THREE.BoxGeometry(0.5, 0.07, 0.07), woodM, 0.22, 0.6, 0, bell);
  const bellCup = envMesh(new THREE.CylinderGeometry(0.07, 0.15, 0.22, 10, 1, true), new THREE.MeshLambertMaterial({ color: '#8a7a4a', side: THREE.DoubleSide }), 0.42, 0.46, 0, bell);
  let bellT = -1;

  // ---------- seta do objetivo (letras laranja, presa ao mundo, balançando) ----------
  const arrowM = api.mat({ cell: 0.045, baseCol: [1.0, 0.5, 0.12], emi: [0.95, 0.4, 0.06], fill: 0.4, sat: 1.4 });
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.36, 4), arrowM);
  arrow.rotation.x = Math.PI; // ponta para baixo
  arrow.visible = false;
  scene.add(arrow);

  // ---------- encontros e pontos de volta ----------
  const GROUPS = ['rua', 'praca', 'escopeta', 'jaula', 'sino'];
  const clear = { rua: false, praca: false, escopeta: false, jaula: false, sino: false };
  const started = { rua: false, praca: false, escopeta: false, jaula: false, sino: false };
  const CPS = {
    rua: { x: PHASE1_START.x, y: 0, z: PHASE1_START.z, face: PHASE1_START.face },
    telhado: { x: -13.6, y: 2.6, z: 0.35, face: Math.PI },
    praca: { x: -6.6, y: 0, z: 1.6, face: Math.PI / 2 },
    jaula: { x: CAGE.x + 2.2, y: 0, z: CAGE.z + 0.6, face: -Math.PI / 2 },
  };
  const seen = { roof: false, house1: false, praca: false };
  let freed = false, deadT = -1, introT = 0, endT = 0, lastHurtT = -9;

  F.hurt = function (dmg) {
    if (F.lock || deadT >= 0 || F.done) return;
    F.hp = Math.max(0, F.hp - (dmg || 1));
    lastHurtT = F.time;
    if (F.hp <= 0) { deadT = 0; F.deaths++; }
  };
  F.skip = function () { if (F.stage === 'abertura') introT = 99; };

  function heal(n) { F.hp = Math.min(MAX, F.hp + n); }
  function startGroup(g) {
    if (started[g]) return;
    started[g] = true;
    if (g === 'sino') combat.wake('sino'); else combat.release(g);
  }

  function respawn() {
    const c = CPS[F.checkpoint];
    api.respawn(c.x, c.y, c.z, c.face);
    F.hp = MAX;
    // o encontro em curso volta inteiro (os vencidos não voltam)
    const redo = [];
    for (const g of GROUPS) if (started[g] && !clear[g]) redo.push(g);
    combat.retry(redo);
    if (F.checkpoint === 'rua' || F.checkpoint === 'telhado') { if (api.rope) api.rope.reset(); }
  }

  const tmp = { x: 0, y: 0, z: 0 };
  function setObj(x, y, z) { tmp.x = x; tmp.y = y; tmp.z = z; F.objective = tmp; }
  function enemyOf(g) { for (const e of combat.enemies) if (e.group === g && e.alive) return e; return null; }

  F.update = function (dt) {
    if (!(dt > 0)) return;
    F.time += F.done ? 0 : dt;
    const h = api.heroPos();

    // ---- abertura: câmera da jaula até o herói ----
    if (F.stage === 'abertura') {
      introT += dt;
      const u = Math.min(1, introT / 5);
      const e = u * u * (3 - 2 * u);
      const k = Math.min(1, Math.max(0, (u - 0.25) / 0.75));
      const kk = k * k * (3 - 2 * k);
      F.cam = { x: CAGE.x + (h.x - CAGE.x) * kk, y: 1.2, z: CAGE.z + (h.z - CAGE.z) * kk, zoom: 1.25 - 0.4 * e };
      if (introT >= 5) { F.stage = 'rua'; F.cam = null; F.lock = false; startGroup('rua'); }
    }

    // ---- derrota: letras somem, volta no ponto ----
    if (deadT >= 0) {
      deadT += dt;
      F.lock = true;
      if (deadT < 1.0) F.fade = Math.min(1, deadT / 0.8);
      else if (deadT < 1.0 + dt * 1.5) respawn();
      else F.fade = Math.max(0, 1 - (deadT - 1.0) / 0.45);
      if (deadT > 1.5) { deadT = -1; F.fade = 0; F.lock = false; }
    }

    // ---- quem já caiu ----
    for (const g of GROUPS) {
      if (started[g] && !clear[g] && combat.left(g) === 0 && !combat.sleeping(g)) {
        clear[g] = true;
        if (g !== 'sino') heal(1);
      }
    }

    // ---- avanço pelo mapa ----
    const onRow = h.x < -12.05 && h.y > 2.0;
    if (onRow && !seen.roof) { seen.roof = true; if (F.checkpoint === 'rua') F.checkpoint = 'telhado'; }
    if (onRow && h.z < -3.0 && h.y > 2.9) seen.house1 = true;
    const inPraca = h.x > -7.6 && h.y < 0.6 && tOf(h.x, h.z) > 0.6 && tOf(h.x, h.z) < 11.8 && h.z < 7.4;
    if (inPraca && !seen.praca) { seen.praca = true; F.checkpoint = 'praca'; }
    if (seen.praca || clear.rua) startGroup('praca');
    if (clear.praca) startGroup('escopeta');
    if (clear.escopeta || (clear.praca && Math.hypot(h.x - CAGE.x, h.z - CAGE.z) < 3.5)) startGroup('jaula');
    if (clear.escopeta && F.checkpoint !== 'jaula' && F.checkpoint !== 'fuga') F.checkpoint = 'jaula';

    // ---- jaula: segurar 1,5 s para soltar ----
    F.context = null;
    const nearCage = Math.hypot(h.x - CAGE.x, h.z - CAGE.z) < 2.0 && h.y < 0.5;
    if (!freed && clear.jaula && nearCage && !api.riding()) {
      F.context = 'cage';
      if (api.holding()) {
        F.cageHold = Math.min(1, F.cageHold + dt / 1.5);
        if (Math.random() < 0.3) emit({ x: CAGE.x + N.x * 0.8, y: 1.05, z: CAGE.z + N.z * 0.8, vx: (Math.random() - 0.5), vy: 0.8, vz: (Math.random() - 0.5), max: 0.25, size: 0.14, r: 1, gr: 0.8, b: 0.45, glyph: GL.star, grav: 0.5 });
        if (F.cageHold >= 1) free();
      } else F.cageHold = Math.max(0, F.cageHold - dt * 2);
    } else F.cageHold = 0;

    // ---- carpinteiro ----
    carpUpdate(dt);
    // ---- sino ----
    if (bellT >= 0) {
      bellT += dt;
      bellCup.rotation.z = Math.sin(bellT * 14) * 0.5 * Math.max(0, 1 - bellT / 3);
      if (bellT < 2.4 && Math.floor(bellT * 5) !== Math.floor((bellT - dt) * 5)) {
        for (let k = 0; k < 5; k++) {
          const a = Math.random() * Math.PI * 2;
          emit({ x: BELL.x + 0.4, y: 2.3, z: BELL.z, vx: Math.cos(a) * 1.6, vy: 0.6 + Math.random(), vz: Math.sin(a) * 1.6, max: 0.5, size: 0.2, r: 1, gr: 0.6, b: 0.2, glyph: k & 1 ? GL.plus : GL.star, grav: 0.2 });
        }
        api.shake(0.05);
      }
      if (bellT > 0.8) startGroup('sino');
    }

    // ---- fim: a cavalo, do outro lado do portão ----
    if (!F.done && freed && api.riding() && tOf(h.x, h.z) > 13.6) {
      F.done = { time: F.time, parries: api.parries(), deaths: F.deaths };
      F.stage = 'fim';
    }
    if (F.done) {
      endT += dt;
      F.lock = endT > 1.4; // deixa o cavalo passar do portão e para
      F.objective = null;
    } else objective();

    // ---- seta ----
    if (F.objective && deadT < 0 && !F.lock) {
      arrow.visible = true;
      arrow.position.set(F.objective.x, F.objective.y + 0.18 * Math.sin(F.time * 4), F.objective.z);
      arrow.rotation.y = F.time * 1.5;
    } else arrow.visible = false;
  };

  function objective() {
    F.objective = null;
    if (F.stage === 'abertura') return;
    const e = (g) => { const x = enemyOf(g); if (x) setObj(x.x, 2.75, x.z); return !!x; };
    if (!clear.rua) { e('rua'); F.stage = 'rua'; return; }
    if (!seen.praca) {
      if (!seen.roof) {
        F.stage = 'corda';
        if (api.rope && api.rope.ready) setObj(api.rope.stake.x + 0.3, 2.3, api.rope.stake.z);
        else setObj(-11.3, 2.6, -3.8); // caixotes da casa 1
        return;
      }
      if (!seen.house1) { F.stage = 'telhados'; setObj(-14.0, 4.6, -4.8); return; }
      F.stage = 'telhados'; setObj(-3.2, 2.4, 2.2); return;
    }
    if (!clear.praca) { F.stage = 'praca'; return; } // na luta, sem seta
    if (!clear.escopeta) { F.stage = 'escopeta'; e('escopeta'); return; }
    if (!clear.jaula) { F.stage = 'jaula'; if (!e('jaula')) setObj(CAGE.x, 2.9, CAGE.z); return; }
    if (!freed) { F.stage = 'jaula'; setObj(CAGE.x, 2.9, CAGE.z); return; }
    F.stage = 'fuga';
    if (!api.riding()) {
      const hp = api.horse.root.position;
      setObj(hp.x, 2.9, hp.z);
    } else setObj(GATE_OUT.x, 2.6, GATE_OUT.z);
  }

  function free() {
    freed = true;
    F.checkpoint = 'jaula';
    carp.state = 'sai'; carp.t = 0; escI = 0;
    bellT = 0;
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * Math.PI * 2;
      emit({ x: CAGE.x, y: 1.1, z: CAGE.z, vx: Math.cos(a) * 2, vy: 1 + Math.random() * 2, vz: Math.sin(a) * 2, max: 0.5, size: 0.18, r: 1, gr: 0.85, b: 0.5, glyph: k & 1 ? GL.dot : GL.star, grav: 1 });
    }
    cageCircle[2] = 0.75; // porta aberta: dá para encostar
  }

  function carpUpdate(dt) {
    carp.t += dt;
    if (freed) door.rotation.y += (-1.9 - door.rotation.y) * Math.min(1, dt * 4);
    let mx = 0, my = 0;
    if (carp.state === 'sai') {
      const p = ESCAPE[escI];
      const dx = p.x - carp.x, dz = p.z - carp.z, d = Math.hypot(dx, dz);
      if (d < 0.4) { escI++; if (escI >= ESCAPE.length) { carp.state = 'foi'; cRig.root.visible = false; } }
      else { mx = dx / d; my = dz / d; }
    }
    if (carp.state === 'foi') return;
    carp.inp.mx = mx; carp.inp.my = my; carp.inp.run = carp.state === 'sai';
    const v = cLoco.update(dt, carp.inp, LCTX);
    carp.x += v.vx * dt; carp.z += v.vz * dt;
    cRig.root.position.set(carp.x, 0, carp.z);
    cRig.root.rotation.y = cLoco.face;
    cLoco.pose(cRig, dt);
    // preso: cabeça baixa, ombros caídos
    if (carp.state === 'preso') { cRig.neck.rotation.x += 0.35; cRig.chest.rotation.x += 0.12; }
  }

  F.stats = () => ({ stage: F.stage, hp: F.hp, checkpoint: F.checkpoint, clear: { ...clear }, freed, seen: { ...seen }, deaths: F.deaths, time: F.time });
  F._debug = { cage: CAGE, gate: GATE_OUT, free, clear, started, seen, CPS, tOf };
  return F;
}
