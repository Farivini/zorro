// Entrada do jogo: renderer, pós-processamento, controles e laço.
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect, ChromaticAberrationEffect,
} from 'postprocessing';
import nipplejs from 'nipplejs';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/jetbrains-mono/latin-800.css';
import './style.css';
import { createGame } from './game.js';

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
// As letras já saem em valores de tela (como na v1): sem conversão de cor na saída.
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const FONT = '"JetBrains Mono", ui-monospace, monospace';
try {
  await Promise.race([
    Promise.all([document.fonts.load('700 50px "JetBrains Mono"'), document.fonts.load('800 15px "JetBrains Mono"')]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);
} catch (e) { /* segue com a fonte do sistema */ }

// ---------- brilho (bloom) ----------
let savedFx = null;
try { savedFx = localStorage.getItem('zorro.fx'); } catch (e) { /* storage bloqueado */ }
let fxOn = params.get('fx') !== '0' && savedFx !== '0';

const opt = {
  THREE,
  makeCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  font: FONT,
  pixelRatio: 1,
  hdr: fxOn,
  onHit: (n, strong) => {
    $('hits').textContent = 'golpes no boneco: ' + n;
    $('slash').classList.add('hit');
    setTimeout(() => $('slash').classList.remove('hit'), 120);
    aberr = Math.max(aberr, strong ? 1 : 0.6);
    if (navigator.vibrate && params.get('vib') !== '0') navigator.vibrate(strong ? 28 : 14);
  },
};
const game = createGame(opt);

let composer = null, bloom = null, caPass = null, ca = null, aberr = 0;
function buildComposer() {
  const ext = renderer.extensions;
  if (!renderer.capabilities.isWebGL2 && !ext.has('EXT_color_buffer_half_float')) return false;
  if (!ext.has('EXT_color_buffer_half_float') && !ext.has('EXT_color_buffer_float')) return false; // sem HDR, sem brilho
  try {
    composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    composer.addPass(new RenderPass(game.scene, game.camera));
    bloom = new BloomEffect({
      mipmapBlur: true, luminanceThreshold: 0.96, luminanceSmoothing: 0.04, intensity: 1.35, radius: 0.72, levels: 6,
    });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.62 });
    composer.addPass(new EffectPass(game.camera, bloom, vignette));
    // aberração cromática só no impacto (passo próprio, desligado quando parado)
    ca = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0, 0), radialModulation: true, modulationOffset: 0.2,
    });
    caPass = new EffectPass(game.camera, ca);
    caPass.enabled = false;
    composer.addPass(caPass);
    return true;
  } catch (e) {
    console.warn('Pós-processamento indisponível, seguindo sem brilho.', e);
    composer = null;
    return false;
  }
}
function setFx(on) {
  fxOn = on && (composer || buildComposer());
  game.setHDR(!!fxOn);
  $('fx').setAttribute('aria-pressed', fxOn ? 'true' : 'false');
  try { localStorage.setItem('zorro.fx', fxOn ? '1' : '0'); } catch (e) { /* sem storage */ }
  resize();
}

// ---------- tamanho e qualidade adaptativa ----------
const maxDpr = Math.min(window.devicePixelRatio || 1, 2);
let dpr = params.has('dpr') ? Math.max(0.5, Math.min(3, +params.get('dpr') || 1)) : maxDpr;
function resize() {
  opt.pixelRatio = dpr;
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if (composer) composer.setSize(window.innerWidth, window.innerHeight, false);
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
    if (avg > 1 / 48 && dpr > 1) {
      dpr = Math.max(1, +(dpr - 0.25).toFixed(2));
      resize();
    } else if (avg <= 1 / 55 || dpr <= 1) {
      perf.settled = true;
    }
  }
}

// ---------- teclado ----------
const keys = new Set();
const isTouch = matchMedia('(pointer:coarse)').matches;
if (!isTouch) $('hint').textContent = 'WASD ou setas para andar, Shift corre, espaço golpeia, roda do mouse dá zoom.';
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
  if (e.code === 'Space' || e.code === 'KeyJ' || e.code === 'KeyK') { if (!e.repeat) game.slash(); e.preventDefault(); return; }
  if (e.key === '+' || e.key === '=') { game.zoomBy(1.15); return; }
  if (e.key === '-' || e.key === '_') { game.zoomBy(1 / 1.15); return; }
  if (e.code.startsWith('Arrow')) e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
canvas.addEventListener('wheel', (e) => { e.preventDefault(); game.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });

// ---------- joystick de toque (nipplejs) ----------
const joy = { on: false, x: 0, y: 0 };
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
});
stick.on('end', () => { joy.on = false; joy.x = 0; joy.y = 0; });

$('slash').addEventListener('pointerdown', (e) => { e.preventDefault(); game.slash(); });
$('slash').addEventListener('click', (e) => { if (e.detail === 0) game.slash(); }); // teclado/leitor de tela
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
let last = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
  last = now;
  const [kx, ky] = keyAxes();
  game.input.mx = joy.on ? joy.x : kx;
  game.input.my = joy.on ? joy.y : ky;
  game.input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  game.update(dt);

  if (fxOn && composer) {
    aberr = Math.max(0, aberr - dt * 5);
    caPass.enabled = aberr > 0.01;
    if (caPass.enabled) ca.offset.set(0.0028 * aberr, 0.0016 * aberr);
    composer.render(dt);
  } else {
    renderer.render(game.scene, game.camera);
  }

  adapt(dt);
  if (showFps) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fpsEl.textContent = Math.round(fpsN / fpsAcc) + ' fps · dpr ' + dpr; fpsAcc = 0; fpsN = 0; }
  }
  requestAnimationFrame(frame);
}

if (fxOn && !buildComposer()) fxOn = false;
game.setHDR(!!fxOn);
$('fx').setAttribute('aria-pressed', fxOn ? 'true' : 'false');
resize();
game.restore(null);
game.start();
msg.style.display = 'none';
last = performance.now();
requestAnimationFrame(frame);
