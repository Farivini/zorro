// Entrada do jogo: renderer, pós-processamento, controles e laço.
import * as THREE from 'three';
import nipplejs from 'nipplejs';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/jetbrains-mono/latin-800.css';
import './style.css';
import { createGame } from './game.js';
import { createAsciiPipeline } from './ascii/pipeline.js';

const $ = (i) => document.getElementById(i);
const msg = $('msg');
const fail = (t) => { msg.textContent = t; msg.classList.add('err'); msg.style.display = 'grid'; };
const params = new URLSearchParams(location.search);

const canvas = $('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, stencil: false, depth: true, powerPreference: 'high-performance',
  });
} catch (e) {
  fail('Este navegador não abriu o WebGL 2, que a cena precisa para desenhar.');
  throw e;
}
// As letras já saem em valores de tela: sem conversão de cor na saída.
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const FONT = '"JetBrains Mono", ui-monospace, monospace';
try {
  await Promise.race([
    Promise.all([document.fonts.load('700 50px "JetBrains Mono"'), document.fonts.load('800 15px "JetBrains Mono"')]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);
} catch (e) { /* segue com a fonte do sistema */ }

// ---------- brilho (halo das luzes, feito no próprio shader das letras) ----------
let savedFx = null;
try { savedFx = localStorage.getItem('zorro.fx'); } catch (e) { /* storage bloqueado */ }
let fxOn = params.get('fx') !== '0' && savedFx !== '0';

const opt = {
  THREE,
  makeCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  font: FONT,
  pixelRatio: 1,
  hdr: false,
  rain: params.get('chuva') !== '0', // ?chuva=0 desliga chuva e relâmpago
  lightning: params.get('raio') !== '0', // ?raio=0 só desliga o relâmpago
  cuts: params.get('cortes') !== '0', // ?cortes=0 tira os pedaços e as lascas dos cortes
  explosions: params.get('explosoes') !== '0', // ?explosoes=0 tira explosões e peças quebrando (v11)
  fire: params.get('fogo') !== '0', // ?fogo=0 tira o fogo que se espalha (v12)
  phase: params.get('livre') !== '1', // v13: fase 1 (A praça); ?livre=1 volta à cena livre de antes
  legible: params.get('nitido') !== '0', // v14: letras maiores no celular, chão calmo e contorno; ?nitido=0 desliga
  onHit: (n, strong) => {
    hud.dummy = n; drawHud();
    $('slash').classList.add('hit');
    setTimeout(() => $('slash').classList.remove('hit'), 120);
    if (navigator.vibrate && params.get('vib') !== '0') navigator.vibrate(strong ? 28 : 14);
  },
};
const vib = (ms) => { if (navigator.vibrate && params.get('vib') !== '0') navigator.vibrate(ms); };
const hud = { dummy: 0, down: 0, taken: 0 };
function drawHud() {
  const p = [];
  if (hud.down) p.push('guardas derrubados: ' + hud.down);
  if (hud.taken) p.push('golpes levados: ' + hud.taken);
  if (hud.dummy) p.push('boneco: ' + hud.dummy);
  $('hits').textContent = p.join(' · ');
}
opt.onEnemyDown = (f) => { hud.down = f.down; drawHud(); };
opt.onHeroHit = (f) => { hud.taken = f.taken; drawHud(); vib(40); };
opt.onClash = (s) => vib(10 + 30 * s);
const game = createGame(opt);
if (params.get('debug') === '1') window.game = game; // v11: ?debug=1 deixa o jogo no console (game.blast.explode...)
// v14: ?nitido=0 volta a imagem de antes (letra pequena, chão cheio, sem contorno) para comparar
const pipe = createAsciiPipeline(THREE, renderer, game.atlas, opt.legible === false ? { minCellCss: 0, ground: 0, outline: 0 } : {});
const GLOW = pipe.params.glow;
function setFx(on) {
  fxOn = on;
  pipe.uniforms.uGlow.value = on ? GLOW : 0;
  $('fx').setAttribute('aria-pressed', on ? 'true' : 'false');
  try { localStorage.setItem('zorro.fx', on ? '1' : '0'); } catch (e) { /* sem storage */ }
}

// ---------- tamanho e qualidade adaptativa ----------
// celular: o desenho é barato, mas tela de 2.6x é muito pixel; 1.5 já fica nítido
const isCoarse = matchMedia('(pointer:coarse)').matches;
const maxDpr = Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 2);
let dpr = params.has('dpr') ? Math.max(0.5, Math.min(3, +params.get('dpr') || 1)) : maxDpr;
function resize() {
  opt.pixelRatio = dpr;
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  game.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);

// mede o tempo de quadro e baixa a resolução se o celular não aguentar 50+ fps
const perf = { acc: 0, n: 0, t: 0, settled: params.has('dpr') };
function adapt(dt) {
  if (perf.settled) return;
  perf.t += dt;
  if (perf.t < 1.5) return; // espera a cena assentar
  perf.acc += dt; perf.n++;
  if (perf.acc >= 1.5) {
    const avg = perf.acc / perf.n;
    perf.acc = 0; perf.n = 0;
    if (avg > 1 / 48 && dpr > (isCoarse ? 0.75 : 1)) {
      dpr = Math.max(isCoarse ? 0.75 : 1, +(dpr - 0.25).toFixed(2));
      resize();
    } else if (avg <= 1 / 55 || dpr <= (isCoarse ? 0.75 : 1)) {
      perf.settled = true;
    }
  }
}

// ---------- teclado ----------
const keys = new Set();
if (!isCoarse) $('hint').textContent = 'WASD anda, Shift corre, espaço pula, J golpe, K defende (segure), L esquiva, F chuta, E ação (monta, corda, solta), roda dá zoom.';
const P1 = game.phase; // v13: fase 1 ligada (null na cena livre)
if (P1) {
  $('info').querySelector('b').textContent = 'El Enmascarado';
  $('info').childNodes.forEach((n) => { if (n.nodeType === 3) n.textContent = ''; });
  $('hint').hidden = true; $('hits').hidden = true;
  $('info').querySelectorAll('br').forEach((n) => n.remove());
  $('life').hidden = false;
}
function keyAxes() {
  let x = 0, y = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  const m = Math.hypot(x, y) || 1;
  return [x / m, y / m];
}
addEventListener('keydown', (e) => {
  const once = !e.repeat;
  if (e.code === 'KeyJ' || e.code === 'Enter') { if (once) game.slash(); e.preventDefault(); return; }
  if (e.code === 'Space') { if (once) game.input.jump = true; e.preventDefault(); return; }
  if (e.code === 'KeyK') { if (once) game.input.parry = true; keys.add(e.code); return; }
  if (e.code === 'KeyL' || e.code === 'KeyQ') { if (once) game.input.dodge = true; return; }
  if (e.code === 'KeyE') { if (once) game.input.act = true; keys.add(e.code); return; }
  if (e.code === 'KeyF') { if (once) game.kick(); return; }
  if (e.key === '+' || e.key === '=') { game.zoomBy(1.15); return; }
  if (e.key === '-' || e.key === '_') { game.zoomBy(1 / 1.15); return; }
  if (e.code.startsWith('Arrow')) e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
canvas.addEventListener('wheel', (e) => { e.preventDefault(); game.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });

// ---------- joystick de toque (nipplejs) ----------
const joy = { on: false, x: 0, y: 0, far: false };
const stick = nipplejs.create({
  zone: $('stick'),
  mode: 'dynamic',
  size: 120,
  threshold: 0.08,
  fadeTime: 160,
  multitouch: false,
  color: { front: 'rgba(160,180,255,.28)', back: 'rgba(52,64,106,.32)' },
});
stick.on('start', () => { joy.on = true; });
stick.on('move', (e) => {
  const v = e.data.vector, f = Math.min(1, e.data.force);
  const m = Math.hypot(v.x, v.y) || 1;
  joy.x = (v.x / m) * f; joy.y = (v.y / m) * f;
  joy.far = e.data.force > 1.25; // arrastou além do anel: corre
});
stick.on('end', () => { joy.on = false; joy.x = 0; joy.y = 0; joy.far = false; });

// botões de ação: aperto vale no pointerdown (rápido), "defender" vale enquanto segura
let runOn = false;
let parryTouch = false;
function press(id, fn) {
  const b = $(id);
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.classList.add('on'); fn(); });
  const up = () => b.classList.remove('on');
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  b.addEventListener('click', (e) => { if (e.detail === 0) fn(); }); // teclado/leitor de tela
}
press('jump', () => { game.input.jump = true; });
press('dodge', () => { game.input.dodge = true; });
// v13: botão de contexto: tocar faz a ação (montar, corda, assobio); segurar abre a jaula
let actTouch = false;
press('mount', () => { game.input.act = true; actTouch = true; });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('mount').addEventListener(ev, () => { actTouch = false; });
press('kick', () => game.kick());
press('parry', () => { game.input.parry = true; parryTouch = true; });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('parry').addEventListener(ev, () => { parryTouch = false; });
$('run').addEventListener('click', () => { runOn = !runOn; $('run').setAttribute('aria-pressed', runOn ? 'true' : 'false'); });

press('slash', () => game.slash());
$('zin').addEventListener('click', () => game.zoomBy(1.2));
$('zout').addEventListener('click', () => game.zoomBy(1 / 1.2));
$('fx').addEventListener('click', () => setFx(!fxOn));
$('full').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      try { await screen.orientation.lock('landscape'); } catch (e) { /* nem todo celular deixa */ }
    }
  } catch (e) { $('hint').textContent = 'Este navegador não deixou abrir em tela cheia.'; }
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- fps (abre com ?fps=1) ----------
const fpsEl = $('fps');
const showFps = params.get('fps') === '1';
if (showFps) fpsEl.hidden = false;
let fpsAcc = 0, fpsN = 0;

// ---------- laço ----------
const mountEl = $('mount'), mountLbl = mountEl.querySelector('small');
const rotEl = $('rot');
// ---------- v13: HUD da fase (vida, seta, dicas, título, derrota, fim) ----------
const lifeEl = $('life'), goalEl = $('goal'), tipEl = $('tip'), titleEl = $('title'), fadeEl = $('fade'), endEl = $('end');
const K_ = isCoarse ? { def: 'defender', gol: 'golpe', chu: 'chute', esq: 'esquiva', pul: 'pular', acao: 'o botão de ação' }
  : { def: 'defender (K)', gol: 'golpe (J)', chu: 'chute (F)', esq: 'esquiva (L)', pul: 'pular (espaço)', acao: 'ação (E)' };
const TIPS = {
  rua: ['O ! em cima do guarda avisa o golpe: segure {def} quando ele ficar branco', 'Logo depois de defender, {gol} responde na hora', '{chu} desequilibra o guarda: chute e corte em seguida'],
  corda: ['Uma corda desce do terraço da casa: vá até a estaca e use {acao}'],
  telhados: ['Lá em cima a espada fica na bainha. Pule ({pul}) para o telhado da casa ao lado e segure na beirada', 'Depois desça para a praça, onde estão os guardas'],
  praca: ['Dois guardas. O ~ é finta: espere o branco para defender', 'O - - > é estocada: {esq} para o lado e responda'],
  escopeta: ['A linha pontilhada é a mira da escopeta: saia dela ou use {esq} no tiro', 'Um golpe num barril perto dele faz o barril explodir'],
  jaula: ['O último guarda tem a chave da jaula', 'Segure {acao} na jaula para abrir'],
  fuga: ['O sino tocou e vêm reforços. Use {acao} para assobiar e chamar o cavalo', 'Monte e saia a galope pelo portão'],
};
const fillTip = (t) => t.replace(/\{(\w+)\}/g, (m, k) => K_[k] || m);
const tipSt = { stage: null, i: 0, t: 0, lines: null };
let lastHp = -1, endShown = false, endT = 0;
const vGoal = new THREE.Vector3();
function phaseHud(dt) {
  const P = P1;
  // vida: # cheias, . vazias
  if (P.hp !== lastHp) {
    lifeEl.innerHTML = '#'.repeat(P.hp) + '<i>' + '.'.repeat(P.max - P.hp) + '</i>';
    if (P.hp < lastHp) { lifeEl.classList.remove('hurt'); void lifeEl.offsetWidth; lifeEl.classList.add('hurt'); }
    lastHp = P.hp;
  }
  // título só na abertura
  const showTitle = P.stage === 'abertura';
  if (showTitle && titleEl.hidden) titleEl.hidden = false;
  titleEl.classList.toggle('off', !showTitle || P.time > 3.8);
  // letras somem na derrota (o shader apaga o cenário; isto escurece o resto)
  fadeEl.style.opacity = (Math.max(0, P.fade - 0.3) / 0.7 * 0.85).toFixed(3);
  // botão de ação enchendo enquanto segura na jaula
  const hold = game.context === 'soltar';
  mountEl.classList.toggle('hold', hold);
  if (hold) mountEl.style.setProperty('--hold', P.cageHold.toFixed(3));
  // dica do trecho: cada linha fica 6,5 s, depois some (uma vez por trecho)
  let st = P.stage;
  if (st === 'telhados' && P._debug.seen.house1) st = 'telhados2';
  if (st === 'jaula' && P._debug.clear.jaula) st = 'jaula2';
  if (st !== tipSt.stage) {
    tipSt.stage = st; tipSt.i = 0; tipSt.t = 0;
    const base = st === 'telhados2' ? TIPS.telhados.slice(1) : st === 'jaula2' ? TIPS.jaula.slice(1) : st === 'jaula' ? TIPS.jaula.slice(0, 1) : TIPS[st];
    tipSt.lines = base || null;
    if (tipSt.lines) { tipEl.textContent = fillTip(tipSt.lines[0]); tipEl.hidden = false; tipEl.classList.remove('off'); }
    else tipEl.classList.add('off');
  } else if (tipSt.lines) {
    tipSt.t += dt;
    if (tipSt.t > 6.5) {
      tipSt.t = 0; tipSt.i++;
      if (tipSt.i < tipSt.lines.length) tipEl.textContent = fillTip(tipSt.lines[tipSt.i]);
      else { tipEl.classList.add('off'); tipSt.lines = null; }
    }
  }
  // seta na borda da tela quando o objetivo está fora do quadro
  const o = P.objective;
  let showGoal = false;
  if (o && !P.lock) {
    vGoal.set(o.x, o.y, o.z).project(game.camera);
    const W = window.innerWidth, H = window.innerHeight;
    const inside = Math.abs(vGoal.x) < 0.92 && Math.abs(vGoal.y) < 0.88;
    if (!inside) {
      showGoal = true;
      const a = Math.atan2(vGoal.y, vGoal.x);
      const k = Math.min(0.9 / Math.max(Math.abs(Math.cos(a)), 1e-3), 0.84 / Math.max(Math.abs(Math.sin(a)), 1e-3));
      const sx = (Math.cos(a) * k * 0.5 + 0.5) * W, sy = (0.5 - Math.sin(a) * k * 0.5) * H;
      goalEl.style.transform = 'translate(' + (sx - 8).toFixed(0) + 'px,' + (sy - 16).toFixed(0) + 'px) rotate(' + (-a).toFixed(3) + 'rad)';
    }
  }
  if (goalEl.hidden === showGoal) goalEl.hidden = !showGoal;
  // fim
  if (P.done && !endShown) {
    endT += dt;
    if (endT > 1.8) {
      endShown = true;
      const t = Math.round(P.done.time), mm = Math.floor(t / 60), ss = String(t % 60).padStart(2, '0');
      $('endStats').innerHTML = 'tempo ' + mm + ':' + ss + '<br>aparadas ' + P.done.parries + (P.done.deaths ? '<br>quedas ' + P.done.deaths : '');
      endEl.hidden = false;
      tipEl.classList.add('off');
    }
  }
}
$('again').addEventListener('click', () => location.reload());
const postEl = $('posture'), postBar = postEl.querySelector('i'), slashEl = $('slash');
let wasBroken = false, wasBind = false, lastPost = -1;
let last = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
  last = now;
  const [kx, ky] = keyAxes();
  game.input.mx = joy.on ? joy.x : kx;
  game.input.my = joy.on ? joy.y : ky;
  game.input.run = runOn || keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.on && joy.far);
  game.input.parryHeld = parryTouch || keys.has('KeyK');
  game.input.actHeld = actTouch || keys.has('KeyE');
  // v13: celular em pé: aviso para deitar e o jogo espera
  const portrait = isCoarse && window.innerHeight > window.innerWidth * 1.05;
  if (rotEl.hidden === portrait) rotEl.hidden = !portrait;
  if (!portrait) game.update(dt);
  // botão de contexto: só aparece quando tem o que fazer (montar, descer, corda, soltar, assobio)
  const ctx = game.context;
  const showMount = !!ctx;
  if (mountEl.hidden === showMount) mountEl.hidden = !showMount;
  if (showMount && mountLbl.textContent !== ctx) mountLbl.textContent = ctx;
  if (P1) phaseHud(dt);
  // v8: barra de postura (só na luta, quando não está cheia), golpe pulsando no choque, vibração na guarda quebrada
  const d = game.duel;
  const showPost = d.engaged && d.posture < 0.99;
  if (postEl.hidden === showPost) postEl.hidden = !showPost;
  if (showPost && Math.abs(d.posture - lastPost) > 0.01) {
    lastPost = d.posture;
    postBar.style.transform = 'scaleX(' + d.posture.toFixed(2) + ')';
    postEl.classList.toggle('low', d.posture < 0.35);
  }
  if (d.bind !== wasBind) { wasBind = d.bind; slashEl.classList.toggle('bind', d.bind); if (d.bind) vib(20); }
  if (d.broken && !wasBroken) vib([30, 40, 30]);
  wasBroken = d.broken;

  pipe.render(game.scene, game.camera, game.frameInfo());

  adapt(dt);
  if (showFps) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fpsEl.textContent = Math.round(fpsN / fpsAcc) + ' fps · dpr ' + dpr; fpsAcc = 0; fpsN = 0; }
  }
  requestAnimationFrame(frame);
}

setFx(fxOn);
resize();
game.restore(null);
game.start();
msg.style.display = 'none';
last = performance.now();
requestAnimationFrame(frame);
