// v15: som feito na hora pelo navegador (Web Audio), sem arquivos: o jogo continua pequeno e abre rápido.
// Ruído filtrado faz chuva, vento da lâmina, trovão, explosão e tiro; senos e triângulos com parciais
// inarmônicas fazem o metal (aparada, escudo) e o sino. O navegador só deixa tocar depois de um toque ou
// tecla: unlock() é chamado no primeiro.
//
// API: createAudio() -> A
//   A.unlock()                 cria/retoma o contexto (no primeiro toque)
//   A.play(nome, força 0..1)   efeito curto: 'golpe', 'ataque', 'aparou', 'defendeu', 'escudo', 'acerto',
//                              'derrubou', 'chute', 'levou', 'aviso', 'tiro', 'explosao', 'trovao', 'sino',
//                              'assobio', 'corda', 'jaula', 'fogo-acende', 'cavalo-pulo', 'fim'
//   A.setLoops({ rain, fire, gallop })   volume dos sons contínuos (0..1), chamado todo quadro
//   A.muted / A.setMuted(b)

export function createAudio() {
  const A = { muted: false, ready: false };
  let ctx = null, master = null, sfx = null, noiseBuf = null;
  let rainG = null, rainF = null, fireG = null, crackT = 0, fireK = 0, gallopK = 0, gallopT = 0;

  function mkNoise() {
    const n = ctx.sampleRate * 2;
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  A.unlock = function () {
    if (!ctx) {
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = A.muted ? 0 : 0.85;
      // compressor leve: explosão e trovão não estouram no alto-falante do celular
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      master.connect(comp); comp.connect(ctx.destination);
      sfx = ctx.createGain(); sfx.gain.value = 1; sfx.connect(master);
      noiseBuf = mkNoise();
      // chuva: ruído contínuo passa-faixa, com volume regulado pelo jogo
      const rs = ctx.createBufferSource(); rs.buffer = noiseBuf; rs.loop = true;
      rainF = ctx.createBiquadFilter(); rainF.type = 'bandpass'; rainF.frequency.value = 2600; rainF.Q.value = 0.5;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 500;
      rainG = ctx.createGain(); rainG.gain.value = 0;
      rs.connect(rainF); rainF.connect(hp); hp.connect(rainG); rainG.connect(master);
      rs.start();
      // fogo: chiado baixo contínuo (os estalos são soltos no update)
      const fs = ctx.createBufferSource(); fs.buffer = noiseBuf; fs.loop = true; fs.playbackRate.value = 0.5;
      const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 700;
      fireG = ctx.createGain(); fireG.gain.value = 0;
      fs.connect(fl); fl.connect(fireG); fireG.connect(master);
      fs.start();
      A.ready = true;
    }
    if (ctx.state === 'suspended') ctx.resume();
  };
  A.setMuted = function (m) {
    A.muted = !!m;
    if (master) master.gain.setTargetAtTime(A.muted ? 0 : 0.85, ctx.currentTime, 0.05);
  };

  // ---------- peças ----------
  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  // ruído filtrado com envelope
  function noise(t, dur, type, f0, f1, q, peak, a, rate) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = rate || 1;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    const g = ctx.createGain();
    env(g, t, a || 0.005, peak, dur);
    s.connect(f); f.connect(g); g.connect(sfx);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.1);
  }
  // tom com queda de altura
  function tone(t, type, f0, f1, dur, peak, a) {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    const g = ctx.createGain();
    env(g, t, a || 0.003, peak, dur);
    o.connect(g); g.connect(sfx);
    o.start(t); o.stop(t + dur + 0.1);
  }
  // metal: parciais inarmônicas que somem em tempos diferentes
  function metal(t, base, peak, dec, bright) {
    const R = [1, 2.76, 5.4, 8.93, 13.34];
    for (let i = 0; i < R.length; i++) {
      const f = base * R[i] * (1 + (Math.random() - 0.5) * 0.01);
      if (f > 12000) continue;
      tone(t, 'sine', f, f * 0.995, dec * (1 - i * 0.14), peak * (i === 0 ? 0.6 : bright / (i + 0.6)), 0.001);
    }
    noise(t, 0.05, 'highpass', 5000, 3000, 0.7, peak * 0.6, 0.001);
  }

  A.play = function (name, k) {
    if (!ctx || A.muted) return;
    k = k == null ? 1 : Math.max(0, Math.min(1.5, k));
    const t = ctx.currentTime + 0.005;
    const v = 0.85 + Math.random() * 0.3; // variação para não soar igual toda vez
    switch (name) {
      case 'golpe': // vento da lâmina
        noise(t, 0.16 + 0.06 * k, 'bandpass', 900 * v, 3800 * v, 1.6, 0.32 * k, 0.03);
        break;
      case 'ataque': // golpe do guarda (mais grave)
        noise(t, 0.2, 'bandpass', 600 * v, 2200 * v, 1.3, 0.22 * k, 0.04);
        break;
      case 'aparou':
        metal(t, 880 * v, 0.42 * k, 0.9, 1.1);
        break;
      case 'defendeu':
        metal(t, 640 * v, 0.26 * k, 0.45, 0.7);
        break;
      case 'escudo': // madeira e aro: baque com um pouco de metal
        tone(t, 'triangle', 190 * v, 120, 0.18, 0.45 * k);
        noise(t, 0.12, 'lowpass', 1800, 400, 0.8, 0.35 * k, 0.002);
        metal(t, 520 * v, 0.12 * k, 0.3, 0.5);
        break;
      case 'acerto': // pano rasgando e baque surdo
        noise(t, 0.13, 'bandpass', 2200 * v, 800, 0.9, 0.34 * k, 0.002);
        tone(t, 'sine', 140 * v, 60, 0.16, 0.4 * k);
        break;
      case 'derrubou':
        noise(t, 0.2, 'bandpass', 2600 * v, 700, 0.8, 0.4 * k, 0.002);
        tone(t, 'sine', 110 * v, 45, 0.32, 0.55 * k);
        noise(t + 0.35, 0.25, 'lowpass', 500, 120, 0.7, 0.3 * k, 0.01, 0.6); // corpo no chão
        break;
      case 'chute':
        tone(t, 'sine', 95 * v, 50, 0.2, 0.7 * k);
        noise(t, 0.08, 'lowpass', 900, 200, 0.7, 0.35 * k, 0.002);
        break;
      case 'levou':
        tone(t, 'sine', 120 * v, 55, 0.22, 0.6 * k);
        noise(t, 0.12, 'bandpass', 1800, 600, 1, 0.3 * k, 0.002);
        break;
      case 'aviso': // tique curto e agudo quando o "!" aparece
        tone(t, 'triangle', 1900 * v, 1800, 0.12, 0.08 * k);
        break;
      case 'tiro':
        noise(t, 0.35, 'lowpass', 6000, 300, 0.6, 0.9 * k, 0.001);
        tone(t, 'sine', 160, 40, 0.3, 0.6 * k);
        noise(t + 0.08, 1.4, 'lowpass', 900, 150, 0.5, 0.12 * k, 0.05, 0.7); // eco
        break;
      case 'explosao':
        noise(t, 1.6 + 0.6 * k, 'lowpass', 2200, 60, 0.7, 1.0 * k, 0.003, 0.6);
        tone(t, 'sine', 70, 28, 1.2, 0.9 * k);
        noise(t, 0.25, 'highpass', 3000, 1500, 0.6, 0.35 * k, 0.001); // estilhaço
        break;
      case 'trovao': { // estalo seco e ronco que rola (um pouco depois do clarão)
        const d = 0.15 + Math.random() * 0.6;
        noise(t + d, 0.25, 'lowpass', 3000, 400, 0.6, 0.35 * k, 0.002);
        noise(t + d + 0.05, 3.2, 'lowpass', 420, 50, 0.9, 0.7 * k, 0.25, 0.5);
        break;
      }
      case 'sino':
        for (let i = 0; i < 3; i++) metal(t + i * 0.55, 420, 0.38 * k, 2.4, 0.9);
        break;
      case 'assobio':
        tone(t, 'sine', 1500, 2300, 0.22, 0.2 * k, 0.03);
        tone(t + 0.26, 'sine', 1700, 2600, 0.35, 0.22 * k, 0.03);
        break;
      case 'corda': // corte da amarra e o saco despencando
        noise(t, 0.08, 'highpass', 4000, 2500, 0.8, 0.3 * k, 0.001);
        noise(t + 0.1, 0.8, 'bandpass', 400, 1600, 2, 0.2 * k, 0.05);
        tone(t + 0.95, 'sine', 90, 40, 0.3, 0.5 * k);
        break;
      case 'jaula':
        metal(t, 300, 0.25 * k, 0.8, 0.6);
        noise(t + 0.05, 0.6, 'bandpass', 900, 1400, 4, 0.12 * k, 0.05); // rangido da porta
        break;
      case 'fogo-acende':
        noise(t, 0.7, 'lowpass', 400, 2500, 0.7, 0.45 * k, 0.05, 0.8);
        break;
      case 'cavalo-pulo':
        tone(t, 'sine', 80, 50, 0.25, 0.5 * k);
        noise(t, 0.2, 'lowpass', 700, 200, 0.6, 0.3 * k, 0.003);
        break;
      case 'fim':
        tone(t, 'triangle', 392, 392, 0.4, 0.2, 0.02);
        tone(t + 0.18, 'triangle', 523, 523, 0.5, 0.2, 0.02);
        tone(t + 0.36, 'triangle', 659, 659, 0.9, 0.22, 0.02);
        break;
      default:
        break;
    }
  };

  // sons contínuos: chuva, fogo (com estalos) e galope (batidas)
  A.setLoops = function (o, dt) {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (o.rain != null) rainG.gain.setTargetAtTime(A.muted ? 0 : 0.18 * o.rain, t, 0.3);
    fireK = o.fire || 0;
    fireG.gain.setTargetAtTime(A.muted ? 0 : 0.25 * fireK, t, 0.3);
    gallopK = o.gallop || 0;
    if (A.muted || !dt) return;
    crackT -= dt;
    if (fireK > 0.02 && crackT <= 0) {
      crackT = 0.04 + Math.random() * 0.25 / (0.3 + fireK);
      noise(t, 0.03, 'highpass', 2500 + Math.random() * 3000, 1500, 1, 0.2 * fireK * Math.random(), 0.001);
    }
    // galope: duas batidas por passada (gallopK ~ passadas por segundo)
    if (gallopK > 0.2) {
      gallopT -= dt;
      if (gallopT <= 0) {
        gallopT = 1 / (gallopK * 2);
        tone(t, 'sine', 85 + Math.random() * 20, 45, 0.12, 0.28);
        noise(t, 0.05, 'lowpass', 900, 300, 0.6, 0.15, 0.002);
      }
    }
  };
  return A;
}
