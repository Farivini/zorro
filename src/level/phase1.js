// v13: fase 1, "A praça" — é também o primeiro contato com o jogo (ensina jogando, sem tutorial à parte).
//
// História: nesta noite os guardas do comandante prenderam o carpinteiro da vila por imposto atrasado. Ele está
// numa jaula ao lado do casarão e vai para o presídio quando o dia nascer. O mascarado entra na vila para
// soltá-lo e fugir a cavalo.
//
// Roteiro (cada passo ensina uma coisa; a seta laranja aponta o próximo objetivo). v15: ensina sem caixa de
// texto: no primeiro "!" o tempo quase para e o botão de defesa pulsa; na primeira aparada o golpe pulsa; no
// primeiro escudo, o chute.
//   abertura  5 s de câmera, sem texto: da jaula na chuva até o herói na boca da rua (qualquer botão pula)
//   rua       um guarda azul sozinho: aparar o "!" (câmera lenta) e responder
//   corda     a rua fecha na boca da praça (carroças, caixotes, estacas): a corda de contrapeso da casa 2 é o
//             caminho. Cortar, segurar e subir até o terraço (espada vai para a bainha)
//   tábua     do terraço, uma tábua atravessa a rua até o alto da carroça grande da barricada
//   dados     embaixo, três guardas jogam dados (um com escudo). Cair do alto em cima de um derruba de vez;
//             o do escudo só abre com o chute, e aí o golpe racha a cabeça
//   praça     o escopeteiro mira no herói, erra, e a bala pega o barril junto dos dois guardas da praça
//   escopeta  agora ele: esquivar do tiro (linha pontilhada) e alcançá-lo na recarga
//   jaula     o último guarda tem a chave; depois, segurar o botão 1,5 s solta o carpinteiro
//   fuga      o sino toca e chegam dois guardas pelo portão: pôr fogo no feno do portão segura os dois lá fora;
//             assobiar chama o cavalo; a galope, pular a cerca
//   fim       tempo e aparadas
// Vida: 5 marcas (espada 1, bala 2, explosão e fogo 1 ou 2); cada encontro vencido devolve 1. Vida zero: as
// letras somem e ele volta no último ponto de volta (boca da rua, terraço, praça, jaula) com a vida cheia; o
// encontro em curso volta inteiro, os vencidos não voltam.
//
// API: createPhase1(THREE, api) -> F   (o game chama F.update(dt) todo quadro)
//   F.hp, F.max, F.stage, F.lock (sem controle), F.fade (0..1 letras sumindo), F.cam (alvo da câmera ou null)
//   F.objective ({ x, y, z } ou null), F.context ('cage' perto da jaula, 'fogo' no feno), F.cageHold (0..1),
//   F.done (fim), F.timeScale (câmera lenta do ensino), F.pulse ('defesa' | 'golpe' | 'chute' | null)
//   F.hurt(dmg), F.skip(), F.stats(), F.onEvent(nome, a, b) (eventos do combate)
// api: { scene, mat, C, createRig, createLocomotion, combat, horse, rope, envLayer, occLayer, emit, GL, world,
//        heroPos() -> {x,y,z}, riding() -> bool, respawn(x, y, z, face), shake(k), parries() -> n,
//        v15: kegAt(x, z) -> barril, ignite(x, y, z), actPressed() -> bool, sound(nome, força) }

// pontos da praça no mundo (mesmo referencial do world.js: casarão girado TH em volta de F0)
const TH = 0.26, F0 = { x: -2.8, z: -3.8 };
const U = { x: Math.cos(TH), z: -Math.sin(TH) }, N = { x: Math.sin(TH), z: Math.cos(TH) };
const PT = (s, t) => ({ x: F0.x + U.x * s + N.x * t, z: F0.z + U.z * s + N.z * t });
const tOf = (x, z) => (x - F0.x) * N.x + (z - F0.z) * N.z; // distância da fachada do casarão (a cerca fica em 12,1)

const CAGE = PT(-3.6, 3.0);
const GATE_OUT = PT(3.0, 14.4);
const BELL = PT(1.0, 12.1);

// v15: a rua fecha na boca da praça (carroças, caixotes e estacas). Atrás da barricada três guardas jogam
// dados; a corda da casa 2 leva ao terraço e uma tábua atravessa a rua até o alto da carroça grande, de onde
// dá para cair em cima de um deles.
const BAR_A = { x: -7.55, z: -2.1 }, BAR_B = { x: -8.35, z: 9.9 }; // da quina do casarão até a cerca
const CART = { minx: -8.35, maxx: -7.05, minz: 0.95, maxz: 2.05, y: 2.3 };
const PLANK = { minx: -12.05, maxx: -8.2, minz: 1.22, maxz: 1.78, y: 2.5 };
const TABLE = { x: -6.25, z: 2.7 };
const KEG_P = { x: 0.05, z: 6.75 }; // barril da cerca que o primeiro tiro acerta
const HAY_GATE = [PT(1.25, 11.45), PT(4.75, 11.45)];
const HOP_AT = PT(-1.5, 12.6); //       onde a seta manda pular a cerca a cavalo
const barX = (z) => BAR_A.x + (BAR_B.x - BAR_A.x) * (z - BAR_A.z) / (BAR_B.z - BAR_A.z);

// guardas da fase (group = encontro; hold = parado até o encontro começar; dormant = só aparece no sino)
export const PHASE1_SPAWNS = [
  { x: -9.4, z: 3.3, group: 'rua', temper: 'cauteloso', hold: true },
  { x: -6.85, z: 1.95, group: 'dados', temper: 'agressivo', hold: true },
  { x: -5.65, z: 2.3, group: 'dados', temper: 'cauteloso', hold: true, shield: true },
  { x: -6.2, z: 3.5, group: 'dados', temper: 'agressivo', hold: true },
  { x: -1.0, z: 6.2, group: 'praca', temper: 'agressivo', hold: true }, // junto do barril, fora da linha do tiro
  { x: 0.9, z: 6.9, group: 'praca', temper: 'cauteloso', hold: true },
  { x: 5.0, z: -2.2, group: 'escopeta', musket: true, hold: true },
  { x: CAGE.x + 1.6, z: CAGE.z + 1.3, group: 'jaula', temper: 'agressivo', hold: true, key: true, disarm: true }, // v16: arranca a espada
  { ...PT(3.4, 17.2), group: 'sino', temper: 'agressivo', dormant: true }, // v15: vêm de mais longe (dá tempo do fogo)
  { ...PT(2.2, 18.2), group: 'sino', temper: 'cauteloso', dormant: true },
];
export const PHASE1_START = { x: -9.7, z: 6.4, face: -Math.PI / 2 - 0.35 };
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

  // ---------- v15: barricada na boca da praça, carroça alta, tábua do terraço e mesa de dados ----------
  const W_ = api.world;
  const plankM = new THREE.MeshLambertMaterial({ color: '#8a6a44', emissive: '#2a1c0e' });
  const darkWoodM = new THREE.MeshLambertMaterial({ color: '#5c4630', emissive: '#1c140a' });
  const clothM = new THREE.MeshLambertMaterial({ color: '#7a6a56', emissive: '#22190f' });
  const bgrp = new THREE.Group();
  scene.add(bgrp);
  const box = (w, h, d, m, x, y, z, ry) => { const me = envMesh(new THREE.BoxGeometry(w, h, d), m, x, y, z, bgrp); if (ry) me.rotation.y = ry; return me; };
  const wallBox = (minx, maxx, minz, maxz, h) => { const w = { minx, maxx, minz, maxz, h, kind: 'wood' }; W_.walls.push(w); return w; };
  // L1: casarão -> cerca, em pedaços de ~1,5 m (alternando carroça tombada, pilha de caixotes, estacas)
  {
    const zs = [];
    for (let z = BAR_A.z; z < BAR_B.z + 0.55; z += 1.5) zs.push(z);
    let k = 0;
    for (const z0 of zs) {
      const z1 = Math.min(z0 + 1.5, BAR_B.z + 0.6);
      if (z1 > CART.minz && z0 < CART.maxz) {
        // pedaço que encosta na carroça: só a parte fora dela
        if (z0 < CART.minz) wallBox(barX(z0) - 0.4, barX(z0) + 0.4, z0, CART.minz, 2.2);
        if (z1 > CART.maxz) wallBox(barX(z1) - 0.4, barX(z1) + 0.4, CART.maxz, z1, 2.2);
      } else wallBox(Math.min(barX(z0), barX(z1)) - 0.4, Math.max(barX(z0), barX(z1)) + 0.4, z0, z1, 2.2);
      const zc = (z0 + z1) / 2, xc = barX(zc), len = z1 - z0;
      if (zc > CART.minz - 0.5 && zc < CART.maxz + 0.5) { k++; continue; }
      const kind = k % 3;
      if (kind === 0) { // carroça tombada de lado: tábuas do fundo e duas rodas
        box(0.18, 1.7, len * 0.95, darkWoodM, xc, 0.85, zc);
        box(0.6, 0.12, len * 0.95, plankM, xc + 0.2, 1.65, zc);
        for (const dz of [-len * 0.3, len * 0.3]) envMesh(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 10), darkWoodM, xc + 0.25, 0.75, zc + dz, bgrp).rotation.z = Math.PI / 2;
      } else if (kind === 1) { // pilha de caixotes
        box(0.8, 0.8, 0.8, plankM, xc, 0.4, zc - 0.35, 0.1);
        box(0.8, 0.8, 0.8, plankM, xc + 0.05, 0.4, zc + 0.45, -0.15);
        box(0.75, 0.75, 0.75, plankM, xc, 1.18, zc + 0.05, 0.3);
        box(0.6, 0.6, 0.6, darkWoodM, xc - 0.05, 1.85, zc - 0.1, 0.6);
      } else { // estacas pontudas e saco de areia
        for (let i = 0; i < 5; i++) box(0.12, 2.1, 0.12, darkWoodM, xc + (i & 1 ? 0.1 : -0.1), 1.05, z0 + (i + 0.5) * len / 5, 0).rotation.x = (i & 1 ? 0.15 : -0.15);
        box(0.7, 0.4, len * 0.85, clothM, xc - 0.2, 0.2, zc);
      }
      k++;
    }
  }
  // L2: fecha a rua para o norte, da casa 4 até a ponta da cerca
  {
    wallBox(-12.05, -8.05, 10.1, 10.7, 2.2);
    for (let x = -11.7; x < -8.4; x += 0.9) box(0.85, 0.85 + ((x * 7) % 1 + 1) % 1 * 0.6, 0.6, (Math.round(x * 3) & 1) ? plankM : darkWoodM, x, 0.6, 10.4, x * 0.7);
  }
  // carroça alta no meio da barricada: o topo é andável (só se chega pela tábua; não dá para agarrar do chão)
  {
    const cx = (CART.minx + CART.maxx) / 2, cz = (CART.minz + CART.maxz) / 2, w = CART.maxx - CART.minx, d = CART.maxz - CART.minz;
    wallBox(CART.minx, CART.maxx, CART.minz, CART.maxz, CART.y);
    W_.platforms.push({ minx: CART.minx, maxx: CART.maxx, minz: CART.minz, maxz: CART.maxz, y: CART.y, noGrab: true });
    box(w, 0.12, d, plankM, cx, CART.y - 0.06, cz);
    box(w, 1.2, 0.12, darkWoodM, cx, CART.y - 0.75, CART.minz + 0.06);
    box(w, 1.2, 0.12, darkWoodM, cx, CART.y - 0.75, CART.maxz - 0.06);
    box(w * 0.9, 0.7, d * 0.8, clothM, cx, CART.y - 1.6, cz); // carga embaixo, coberta
    for (const sx of [-1, 1]) for (const zz of [CART.minz, CART.maxz]) {
      envMesh(new THREE.CylinderGeometry(0.62, 0.62, 0.1, 12), darkWoodM, cx + sx * w * 0.28, 0.62, zz + (zz === CART.minz ? -0.06 : 0.06), bgrp).rotation.x = Math.PI / 2;
    }
  }
  // tábua do terraço da casa 2 até a carroça (anda por cima, espada na bainha)
  {
    W_.platforms.push({ minx: PLANK.minx, maxx: PLANK.maxx, minz: PLANK.minz, maxz: PLANK.maxz, y: PLANK.y, noGrab: true });
    const L = PLANK.maxx - PLANK.minx;
    box(L, 0.08, PLANK.maxz - PLANK.minz, plankM, (PLANK.minx + PLANK.maxx) / 2, PLANK.y - 0.04, (PLANK.minz + PLANK.maxz) / 2);
    for (let i = 1; i < 6; i++) box(0.04, 0.1, PLANK.maxz - PLANK.minz + 0.04, darkWoodM, PLANK.minx + (i * L) / 6, PLANK.y - 0.03, (PLANK.minz + PLANK.maxz) / 2);
  }
  // mesa de dados (barril de pé com tábua), um lampião em cima e os dados claros
  {
    box(0.9, 0.08, 0.7, plankM, TABLE.x, 0.78, TABLE.z, 0.3);
    envMesh(new THREE.CylinderGeometry(0.3, 0.34, 0.74, 10), darkWoodM, TABLE.x, 0.37, TABLE.z, bgrp);
    const diceM = new THREE.MeshLambertMaterial({ color: '#e8e0c8', emissive: '#5a5240' });
    box(0.09, 0.09, 0.09, diceM, TABLE.x + 0.1, 0.865, TABLE.z - 0.05, 0.4);
    box(0.09, 0.09, 0.09, diceM, TABLE.x - 0.12, 0.865, TABLE.z + 0.08, 1.1);
    const c = [TABLE.x, TABLE.z, 0.55, 0.85];
    if (W_.solidCircles) W_.solidCircles.push(c);
    if (W_.circles && W_.circles !== W_.solidCircles) W_.circles.push(c);
  }

  // ---------- v16: objetos junto da jaula (o guarda da chave arranca a espada: luta de mão até pegá-la) ----------
  // barril comum (vai na cabeça do guarda) e escada de madeira deitada (pegar e girar acerta em volta)
  if (api.pickups) {
    const bm = envMesh(new THREE.CylinderGeometry(0.3, 0.34, 0.8, 10), darkWoodM, 0, 0.4, 0, bgrp);
    envMesh(new THREE.CylinderGeometry(0.345, 0.345, 0.06, 10), plankM, 0, 0.22, 0, bm);
    envMesh(new THREE.CylinderGeometry(0.335, 0.335, 0.06, 10), plankM, 0, -0.22, 0, bm);
    const BX = -2.75, BZ = 0.35;
    bm.position.set(BX, 0.4, BZ);
    api.pickups.push({ kind: 'barril', x: BX, z: BZ, mesh: bm, gone: false, home: { x: BX, z: BZ, pos: bm.position.clone(), rot: bm.rotation.clone() } });
    const lad = new THREE.Group();
    bgrp.add(lad);
    for (const x of [-0.25, 0.25]) envMesh(new THREE.BoxGeometry(0.07, 2.3, 0.07), plankM, x, 0, 0, lad);
    for (let i = 0; i < 6; i++) envMesh(new THREE.BoxGeometry(0.5, 0.05, 0.05), darkWoodM, 0, -1.0 + i * 0.4, 0, lad);
    const LX = -3.7, LZ = -1.25;
    lad.position.set(LX, 0.05, LZ); lad.rotation.set(Math.PI / 2, 0.4, 0); // deitada no chão
    api.pickups.push({ kind: 'escada', x: LX, z: LZ, mesh: lad, gone: false, home: { x: LX, z: LZ, pos: lad.position.clone(), rot: lad.rotation.clone() } });
  }

  // ---------- carpinteiro (letras presas ao corpo, como os guardas) ----------
  const cRig = api.createRig(THREE, api.mat, api.C, { look: { name: 'carpinteiro', coat: [0.5, 0.44, 0.34], hat: 'bone' }, matCache: api.matCache });
  if (cRig.sword) cRig.sword.visible = false;
  scene.add(cRig.root);
  const cLoco = api.createLocomotion(THREE, { walkSpeed: 1.4, runSpeed: 3.4 });
  const LCTX = { screenRight: { x: 1, z: 0 }, screenUp: { x: 0, z: 1 }, moveScale: 1, lunge: 0 };
  const carp = { x: CAGE.x, z: CAGE.z, state: 'preso', t: 0, inp: { mx: 0, my: 0, run: false } };
  // v15: a rua está fechada; ele foge pela quina do casarão
  const ESCAPE = [{ x: CAGE.x - 1.0, z: CAGE.z - 0.9 }, { x: -6.9, z: -1.5 }, { x: -7.3, z: -2.0 }];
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
  const GROUPS = ['rua', 'dados', 'praca', 'escopeta', 'jaula', 'sino'];
  const clear = { rua: false, dados: false, praca: false, escopeta: false, jaula: false, sino: false };
  const started = { rua: false, dados: false, praca: false, escopeta: false, jaula: false, sino: false };
  const CPS = {
    rua: { x: PHASE1_START.x, y: 0, z: PHASE1_START.z, face: PHASE1_START.face },
    telhado: { x: -13.6, y: 2.6, z: 0.35, face: Math.PI },
    carroca: { x: -7.75, y: CART.y, z: (CART.minz + CART.maxz) / 2, face: Math.PI / 2 },
    praca: { x: -5.4, y: 0, z: 4.6, face: Math.PI / 2 },
    jaula: { x: CAGE.x + 2.2, y: 0, z: CAGE.z + 0.6, face: -Math.PI / 2 },
  };
  const seen = { roof: false, cart: false, praca: false };
  let freed = false, deadT = -1, introT = 0, endT = 0, lastHurtT = -9;
  // v15: ensina jogando: câmera lenta no primeiro "!" (defesa pulsando), depois golpe e chute
  F.timeScale = 1; F.pulse = null;
  const teach = { parry: 0, attack: 0, kick: 0, hands: 0, t: 0 };
  // v15: tiro com roteiro (barril da praça), feno no portão, pulo da cerca
  let shotState = 0, shotT = 0, hayLit = false, hayT = 0;
  F.hay = HAY_GATE; F.hopAt = HOP_AT;
  F.onEvent = function (n, a) {
    const en = typeof a === 'number' ? combat.enemies[a] : null;
    if (n === 'aviso' && teach.parry === 0 && en && en.group === 'rua') { teach.parry = 1; teach.t = 0; }
    else if (teach.parry === 1 && (n === 'aparou' || n === 'bloqueou' || n === 'herói-levou' || n.startsWith('esquiva'))) {
      teach.parry = 2;
      if ((n === 'aparou' || n === 'bloqueou') && teach.attack === 0) { teach.attack = 1; teach.t = 0; }
    } else if (teach.attack === 1 && (n === 'golpe' || n === 'contra')) teach.attack = 2;
    if (n === 'escudo' && teach.kick === 0) { teach.kick = 1; teach.t = 0; }
    if (n === 'desarmou' && !teach.hands) { teach.hands = 1; teach.t = 0; } // v16: espada voou: mão limpa
    else if (teach.hands === 1 && (n === 'golpe' || n === 'jogou')) teach.hands = 2;
    else if (teach.kick === 1 && (n === 'chute' || n === 'chutou')) teach.kick = 2;
    if (n === 'de-cima' && en && en.group === 'dados') startGroup('dados');
  };
  function teachUpdate(dt) {
    teach.t += dt;
    let goal = 1;
    F.pulse = null;
    if (teach.parry === 1) { goal = 0.16; F.pulse = 'defesa'; if (teach.t > 4.5) teach.parry = 2; }
    else if (teach.attack === 1) { goal = 0.4; F.pulse = 'golpe'; if (teach.t > 1.6) teach.attack = 2; }
    else if (teach.kick === 1) { goal = 0.35; F.pulse = 'chute'; if (teach.t > 2.4) teach.kick = 2; }
    else if (teach.hands === 1) { goal = 0.3; F.pulse = 'golpe'; if (teach.t > 2.0) teach.hands = 2; }
    // entra rápido na câmera lenta e sai um pouco mais devagar
    F.timeScale += (goal - F.timeScale) * Math.min(1, dt * (goal < F.timeScale ? 14 : 5));
    if (Math.abs(F.timeScale - 1) < 0.01) F.timeScale = 1;
  }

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
    if (shotState === 1) { shotState = 0; shotT = 0; } // mira com roteiro interrompida: começa de novo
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

    teachUpdate(dt);

    // ---- avanço pelo mapa ----
    const onRow = h.x < -12.05 && h.y > 2.0;
    if (onRow && !seen.roof) { seen.roof = true; if (F.checkpoint === 'rua') F.checkpoint = 'telhado'; }
    const onCart = h.y > CART.y - 0.2 && h.x > CART.minx - 0.1 && h.x < CART.maxx + 0.1 && h.z > CART.minz - 0.1 && h.z < CART.maxz + 0.1;
    if (onCart && !seen.cart) { seen.cart = true; if (F.checkpoint === 'rua' || F.checkpoint === 'telhado') F.checkpoint = 'carroca'; }
    const inPraca = h.x > barX(h.z) + 0.3 && h.y < 0.6 && tOf(h.x, h.z) > 0.6 && tOf(h.x, h.z) < 11.8;
    if (inPraca && !seen.praca) { seen.praca = true; if (F.checkpoint !== 'jaula') F.checkpoint = 'praca'; }
    // os do dado acordam quando ele pisa na praça perto da mesa (ou quando cai em cima de um)
    if (inPraca && Math.hypot(h.x - TABLE.x, h.z - TABLE.z) < 4.5) startGroup('dados');
    // ---- tiro com roteiro: o escopeteiro erra o herói e acerta o barril junto dos dois da praça ----
    shotUpdate(dt, h, inPraca);
    if (clear.praca) startGroup('escopeta');
    if (clear.escopeta || (clear.praca && Math.hypot(h.x - CAGE.x, h.z - CAGE.z) < 2.2)) startGroup('jaula');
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

    // ---- v15: fogo no feno do portão (só depois do sino) ----
    // (se o feno já pegou fogo por outro motivo, por exemplo a explosão do barril, conta como aceso)
    if (freed && !hayLit && api.fireNear && HAY_GATE.some((q) => api.fireNear(q.x, q.z, 0.4))) { hayLit = true; hayT = 0; }
    if (freed && !hayLit && !api.riding() && h.y < 0.5) {
      const q = nearestHay(h);
      if (Math.hypot(q.x - h.x, q.z - h.z) < 1.7) {
        F.context = 'fogo';
        if (api.actPressed && api.actPressed()) {
          hayLit = true; hayT = 0;
          for (const p of HAY_GATE) if (api.ignite) api.ignite(p.x, 0.4, p.z);
          if (api.sound) api.sound('fogo-acende', 1);
        }
      }
    }
    if (hayLit) {
      hayT += dt;
      // os reforços que ainda estão do lado de fora param diante do fogo
      for (const en of combat.enemies) if (en.group === 'sino' && en.alive && tOf(en.x, en.z) > 12.3) combat.halt(en.i);
    }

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
      if (bellT > 3.2) startGroup('sino'); // os de fora acordam; com o feno aceso ficam parados lá fora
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
      if (!seen.roof && !seen.cart) {
        F.stage = 'corda';
        if (api.rope && api.rope.ready) setObj(api.rope.stake.x + 0.3, 2.3, api.rope.stake.z);
        else setObj(-11.3, 2.6, -3.8); // caixotes da casa 1
        return;
      }
      F.stage = 'telhados';
      if (!seen.cart) { setObj((CART.minx + CART.maxx) / 2, CART.y + 1.0, (CART.minz + CART.maxz) / 2); return; }
      // em cima da carroça: a seta aponta o guarda de baixo (cair em cima derruba)
      const d = enemyOf('dados');
      if (d) setObj(d.x, 2.75, d.z); else setObj(-5.4, 2.4, 3.6);
      return;
    }
    if (!clear.dados) { F.stage = 'dados'; return; } // na luta, sem seta
    if (!clear.praca) { F.stage = 'praca'; if (shotState === 0) setObj(-4.8, 2.4, 4.6); return; }
    if (!clear.escopeta) { F.stage = 'escopeta'; e('escopeta'); return; }
    if (!clear.jaula) { F.stage = 'jaula'; if (!e('jaula')) setObj(CAGE.x, 2.9, CAGE.z); return; }
    if (!freed) { F.stage = 'jaula'; setObj(CAGE.x, 2.9, CAGE.z); return; }
    F.stage = 'fuga';
    // primeiro o feno do portão (segura os reforços), depois o cavalo e o pulo da cerca
    if (!hayLit && !api.riding()) { const q = nearestHay(h0()); setObj(q.x, 2.2, q.z); return; }
    if (!api.riding()) {
      const hp = api.horse.root.position;
      setObj(hp.x, 2.9, hp.z);
    } else setObj(HOP_AT.x, 2.2, HOP_AT.z);
  }
  function h0() { return api.heroPos(); }
  function nearestHay(h) {
    let b = HAY_GATE[0], bd = 1e9;
    for (const q of HAY_GATE) { const d = Math.hypot(q.x - h.x, q.z - h.z); if (d < bd) { bd = d; b = q; } }
    return b;
  }

  // v15: o escopeteiro mira no herói e o tiro passa e pega o barril perto dos dois guardas da praça
  function shotUpdate(dt, h, inPraca) {
    if (shotState === 2) return;
    if (!clear.dados || !inPraca) return;
    if (shotState === 0) {
      shotT += dt;
      const dk = Math.hypot(h.x - KEG_P.x, h.z - KEG_P.z);
      const dk2 = Math.hypot(h.x + 1.95, h.z - 7.25);
      const safe = dk > 3.6 && dk2 > 3.6;
      const keg = api.kegAt ? api.kegAt(KEG_P.x, KEG_P.z) : null;
      const musk = combat.enemies.findIndex((x) => x.group === 'escopeta' && x.alive);
      if (keg && musk >= 0 && safe && (dk < 8 || shotT > 2.5)) {
        if (combat.scriptShot(musk, { x: keg.x, y: 0.45, z: keg.z }, 1.1)) { shotState = 1; shotT = 0; }
      } else if (!keg || musk < 0 || shotT > 9) {
        // sem barril (já estourou) ou o herói não sai de perto: a luta da praça segue como antes
        shotState = 2; startGroup('praca');
      }
    } else if (shotState === 1) {
      shotT += dt;
      // depois do tiro: o escopeteiro já está na luta; os dois da praça (se sobrou alguém) também
      if (shotT > 1.6) { shotState = 2; startGroup('praca'); startGroup('escopeta'); }
    }
  }

  function free() {
    freed = true;
    F.checkpoint = 'jaula';
    carp.state = 'sai'; carp.t = 0; escI = 0;
    bellT = 0;
    if (api.sound) api.sound('sino', 1);
    if (api.sound) api.sound('jaula', 1);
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

  F.stats = () => ({ stage: F.stage, hp: F.hp, checkpoint: F.checkpoint, clear: { ...clear }, freed, seen: { ...seen }, deaths: F.deaths, time: F.time, shot: shotState, hayLit, teach: { ...teach } });
  F._debug = { cage: CAGE, gate: GATE_OUT, free, clear, started, seen, CPS, tOf, PT, cart: CART, plank: PLANK, table: TABLE, keg: KEG_P, hay: HAY_GATE, hopAt: HOP_AT, barX, teach };
  return F;
}
