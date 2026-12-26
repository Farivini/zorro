// Golpe de espada (combo de 3) do mascarado.
// Contrato em ../CONTRATO.md. ES module puro: THREE chega por parâmetro.
//
// Ideia geral
// - Cada golpe é uma linha do tempo de poses-chave por canal (ângulos Euler):
//     guarda -> ANTECIPAÇÃO (prepara) -> CONTATO -> FOLLOW-THROUGH -> pausa -> guarda
//   Antecipação: ease-out (sai rápido, assenta na preparação).
//   Corte: Hermite que parte com velocidade 0 e chega no contato com velocidade alta (ease-in forte);
//   follow-through: sai do contato com a mesma velocidade e desacelera até parar (ease-out). Sem quebra de velocidade no contato.
//   Recuperação: quintic suave de volta à guarda, enquanto o weight cai.
// - Sobreposição: cada grupo de juntas lê a linha do tempo com um ATRASO próprio
//   (tronco 0, ombro +15 ms, cotovelo +32 ms, pulso +50 ms). A lâmina chega por último e "chicoteia".
// - Início/encadeamento: a pose de partida é capturada do que estava na tela e misturada (slerp) até
//   a pose de preparação ao longo da antecipação, então não há salto ao encadear.
// - Saída: S.pose faz slerp de quaternion da rotação atual (escrita pela locomoção) para a do golpe por weight.
//   Pernas e pelvis usam weight * legMix (base firme, mas o andar continua aparecendo).

export function createSlash(THREE, opts = {}) {
  const onHit = typeof opts.onHit === 'function' ? opts.onHit : () => {};

  // ---------------- parâmetros ajustáveis ----------------
  const P = {
    rise: 40, //             frequência (rad/s) da mola criticamente amortecida do weight (~95% em 0.12 s).
    //                       v4: era exponencial de 1ª ordem; a mola mantém a VELOCIDADE do weight contínua
    //                       (encadear na recuperação não dá tranco quando a pose do andar está longe da do golpe)
    fallTail: 0.12, //       quanto o weight continua caindo depois do fim da recuperação (s)
    comboReset: 0.35, //     apertar até X s depois do fim do golpe continua o combo; depois volta ao golpe 1
    moveScaleMin: 0.3, //    multiplicador de andar no auge do golpe
    legMix: 0.75, //         fração do weight aplicada em pelvis/pernas
    hitDelay: 0, //          contato = chegada do tronco no ponto de contato + isso (≈ pico de velocidade da ponta)
    antVelMax: 9.5, //        velocidade angular máxima na antecipação (rad/s); acima disso a antecipação estica
    timeScale: 1, //         >1 deixa tudo mais lento (debug), <1 mais rápido
    delay: { torso: 0, shoulder: 0.015, elbow: 0.032, wrist: 0.05, armL: 0.025, legs: 0 },
  };
  opts.params && Object.assign(P, opts.params);

  // ---------------- canais de pose ----------------
  // 0-2 pelvis rot | 3 dy | 4 dz | 5 stance | 6-8 spine | 9-11 chest | 12-14 ombroD | 15-16 cotoveloD x,y
  // 17-18 pulsoD x,z | 19-21 ombroE | 22 cotoveloE x | 23 avanço do pé da frente (m)
  const NCH = 24;
  function mk(o) {
    const a = new Float64Array(NCH);
    const put = (i, v) => v && v.forEach((x, k) => (a[i + k] = x));
    put(0, o.p); a[3] = o.dy || 0; a[4] = o.dz || 0; a[5] = o.st || 0;
    put(6, o.s); put(9, o.c); put(12, o.shR); put(15, o.elR); put(17, o.wrR);
    put(19, o.shL); a[22] = o.elL || 0; a[23] = o.ff || 0;
    return a;
  }
  // atraso de cada canal (sobreposição)
  const D = new Float64Array(NCH);
  function setDelays() {
    const d = P.delay;
    for (let i = 0; i < 12; i++) D[i] = d.torso;
    D[3] = D[4] = D[5] = D[23] = d.legs;
    D[12] = D[13] = D[14] = d.shoulder;
    D[15] = D[16] = d.elbow;
    D[17] = D[18] = d.wrist;
    D[19] = D[20] = D[21] = D[22] = d.armL;
  }
  setDelays();
  const maxDelay = () => Math.max(P.delay.torso, P.delay.shoulder, P.delay.elbow, P.delay.wrist, P.delay.armL);

  // Base das pernas (espaço do root): igual ao parado da locomoção v4 (idleXR/XL, idleZR/ZL, idleYawR/L).
  const BASE = { xR: -0.12, zR: 0.1, xL: 0.14, zL: -0.05, yawR: -0.08, yawL: 0.5 };
  opts.base && Object.assign(BASE, opts.base);

  // Poses (ângulos do braço direito achados por IK offline: pulso e ponta da espada em alvos no espaço do root).
  // GUARD: peito aberto como no andar v4 (chest −0.06), pelvis um pouco atrás (peso no pé de trás).
  const GUARD = mk({
    p: [0, 0, 0], dz: -0.02, s: [0.04, 0, 0], c: [-0.06, 0, 0],
    shR: [-0.27, 0.07, -0.07], elR: [-0.61, 0], wrR: [-0.53, 0.13],
    shL: [0.05, 0, 0.14], elL: -0.35,
  });

  const STRIKES = [
    {
      // 1) diagonal: cima-direita -> baixo-esquerda
      tA: 0.12, tC: 0.095, tF: 0.13, tH: 0.12, tR: 0.18,
      lunge: { peak: 2.4, pre: 0.04, post: 0.5 },
      wind: mk({
        p: [0.02, -0.25, 0], dy: 0.02, st: 0.35, s: [-0.05, -0.3, 0.05], c: [-0.05, -0.35, 0.04],
        shR: [-1.21, -0.39, 0.88], elR: [-1.45, -0.02], wrR: [-0.5, -0.18],
        shL: [-0.75, 0, 0.3], elL: -0.45, ff: 0.05,
      }),
      cont: mk({
        p: [0.08, 0.1, 0], dy: -0.07, dz: 0.03, st: 1, s: [0.12, 0.15, -0.04], c: [0.12, 0.2, -0.06],
        shR: [-0.88, 0.03, -0.34], elR: [-1.11, -0.02], wrR: [0.35, 0.19],
        shL: [0.45, 0, 0.55], elL: -0.5, ff: 0.2,
      }),
      fol: mk({
        p: [0.08, 0.3, 0], dy: -0.08, dz: 0.03, st: 1, s: [0.12, 0.35, -0.08], c: [0.15, 0.45, -0.08],
        shR: [-0.38, 0.01, -0.08], elR: [-0.9, 0], wrR: [0.01, 0.05],
        shL: [0.75, 0, 0.7], elL: -0.35, ff: 0.22,
      }),
    },
    {
      // 2) horizontal de volta (backhand): esquerda -> direita
      tA: 0.09, tC: 0.08, tF: 0.12, tH: 0.12, tR: 0.18,
      lunge: { peak: 2.0, pre: 0.03, post: 0.45 },
      wind: mk({
        p: [0.05, 0.3, 0], dy: -0.03, st: 0.6, s: [0.05, 0.4, 0], c: [0.05, 0.55, 0],
        shR: [-0.15, 0.38, -0.14], elR: [-1.9, -0.08], wrR: [0.33, 0.42],
        shL: [0.6, 0, 0.5], elL: -0.6, ff: 0.12,
      }),
      cont: mk({
        p: [0.08, 0, 0], dy: -0.06, dz: 0.03, st: 1, s: [0.1, -0.05, 0], c: [0.12, -0.1, 0],
        shR: [-1.47, 0.05, 0.08], elR: [-0.39, 0.01], wrR: [-0.01, 0.15],
        shL: [0.1, 0, 0.4], elL: -0.7, ff: 0.18,
      }),
      fol: mk({
        p: [0.08, -0.3, 0], dy: -0.07, dz: 0.03, st: 1, s: [0.1, -0.4, 0], c: [0.1, -0.55, 0],
        shR: [-1.53, 0.15, 0.06], elR: [-0.05, 0.23], wrR: [0.37, -0.57],
        shL: [-0.55, 0, 0.2], elL: -0.9, ff: 0.18,
      }),
    },
    {
      // 3) final forte: corte subindo (baixo-direita -> alto à frente), avanço maior e pausa
      tA: 0.14, tC: 0.09, tF: 0.15, tH: 0.2, tR: 0.26,
      lunge: { peak: 3.4, pre: 0.06, post: 0.7 },
      wind: mk({
        p: [0.12, -0.3, 0], dy: -0.11, st: 1, s: [0.12, -0.35, 0], c: [0.15, -0.45, 0],
        shR: [-0.57, 0.02, -0.02], elR: [-0.26, 0.03], wrR: [0.6, -0.57],
        shL: [-0.7, 0, 0.35], elL: -0.5, ff: 0.1,
      }),
      cont: mk({
        p: [0.08, 0.05, 0], dy: -0.06, dz: 0.05, st: 1, s: [0.08, 0.05, 0], c: [0.05, 0.1, 0],
        shR: [-1.14, -0.02, -0.04], elR: [-0.61, -0.05], wrR: [-0.41, 0],
        shL: [0.3, 0, 0.5], elL: -0.4, ff: 0.3,
      }),
      fol: mk({
        p: [-0.05, 0.15, 0], dy: 0, dz: 0.04, st: 0.8, s: [-0.08, 0.2, -0.04], c: [-0.12, 0.25, -0.04],
        shR: [-2.13, -0.02, -0.27], elR: [-0.06, 0.02], wrR: [0.16, -0.01],
        shL: [0.8, 0, 1.0], elL: -0.25, ff: 0.32,
      }),
    },
  ];

  // pré-calcula tempos das chaves e velocidade no contato por canal
  function prep(st) {
    const ts = P.timeScale;
    const tA = st.tA * ts, tC = st.tC * ts, tF = st.tF * ts, tH = st.tH * ts, tR = st.tR * ts;
    st.T = [0, tA, tA + tC, tA + tC + tF, tA + tC + tF + tH, tA + tC + tF + tH + tR];
    st.K = [GUARD, st.wind, st.cont, st.fol, st.fol, GUARD];
    st.v = new Float64Array(NCH);
    for (let i = 0; i < NCH; i++) {
      const d1 = st.cont[i] - st.wind[i], d2 = st.fol[i] - st.cont[i];
      // mesma direção antes e depois do contato: passa direto com velocidade; senão para no contato
      if (d1 * d2 > 0) st.v[i] = Math.sign(d1) * Math.min((2.6 * Math.abs(d1)) / tC, (2.6 * Math.abs(d2)) / tF);
      else st.v[i] = 0;
    }
    st.tHit = st.T[2] + P.hitDelay * ts;
    // pode encadear o próximo a partir do meio do follow-through (golpe 3 só depois da pausa)
    st.chainAt = st.final ? st.T[4] : st.T[2] + 0.55 * tF;
    // rastro: calibrado pela velocidade da ponta (> ~20 m/s) no teste
    st.trailOn = st.T[1] + 0.45 * tC;
    st.trailOff = st.T[2] + 0.45 * tF + 0.02 * ts;
    st.lungeFrom = st.T[1] - st.lunge.pre * ts;
    st.lungeTo = st.T[2] + st.lunge.post * tF;
    st.end = st.T[5]; // fim da recuperação (o weight ainda cai por fallTail)
  }
  STRIKES[2].final = true;
  STRIKES.forEach(prep);

  // ---------------- curvas ----------------
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (u) => u * u * (3 - 2 * u);
  const smoother = (u) => u * u * u * (u * (u * 6 - 15) + 10);
  // ease-out da antecipação: sai com 1.5x a velocidade média e assenta com velocidade 0 na preparação
  const easeAnt = (u) => 1.5 * u - 0.5 * u * u * u;
  // Hermite cúbica em u∈[0,1]; m0/m1 já em unidades do segmento
  function herm(u, p0, p1, m0, m1) {
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
  }
  function sample(st, i, tau) {
    const T = st.T, K = st.K;
    // antecipação: o alvo já é a preparação; o caminho até ela vem do slerp a partir da pose capturada (S.pose)
    if (tau < T[1]) return K[1][i];
    if (tau < T[2]) {
      const h = T[2] - T[1];
      return herm((tau - T[1]) / h, K[1][i], K[2][i], 0, st.v[i] * h); // corte: acelera
    }
    if (tau < T[3]) {
      const h = T[3] - T[2];
      return herm((tau - T[2]) / h, K[2][i], K[3][i], st.v[i] * h, 0); // follow-through: desacelera
    }
    if (tau < T[4]) return K[3][i] + (K[4][i] - K[3][i]) * smooth((tau - T[3]) / (T[4] - T[3]));
    if (tau < T[5]) return K[4][i] + (K[5][i] - K[4][i]) * smoother((tau - T[4]) / (T[5] - T[4]));
    return K[5][i];
  }

  // ---------------- juntas ----------------
  // classe 'up' usa weight; 'low' usa weight*legMix
  const JOINTS = [
    ['pelvis', 'low', 'torso'], ['spine', 'up', 'torso'], ['chest', 'up', 'torso'], ['neck', 'up', 'torso'],
    ['shoulderR', 'up', 'shoulder'], ['elbowR', 'up', 'elbow'], ['wristR', 'up', 'wrist'],
    ['shoulderL', 'up', 'armL'], ['elbowL', 'up', 'armL'],
    ['hipR', 'low', 'legs'], ['kneeR', 'low', 'legs'], ['ankleR', 'low', 'legs'],
    ['hipL', 'low', 'legs'], ['kneeL', 'low', 'legs'], ['ankleL', 'low', 'legs'],
  ];
  const NJ = JOINTS.length;
  const qCap = JOINTS.map(() => new THREE.Quaternion());
  const qOut = JOINTS.map(() => new THREE.Quaternion()); // pose do golpe (antes da mistura) do último quadro
  const qTmp = new THREE.Quaternion();
  const eul = new THREE.Euler(0, 0, 0, 'XYZ');
  const pelCap = new THREE.Vector3(), pelOut = new THREE.Vector3(), pelPos = new THREE.Vector3(), vTmp = new THREE.Vector3();
  const ch = new Float64Array(NCH);
  const euls = JOINTS.map(() => [0, 0, 0]);

  // IK de perna (2 ossos de 0.44 m) no espaço do pelvis. Escreve em out [hipX, hipZ, knee]
  const mPel = new THREE.Matrix4(), mInv = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  const LEG = 0.44;
  function legIK(side, foot, out) {
    vTmp.copy(foot).applyMatrix4(mInv);
    vTmp.x -= side * 0.12; vTmp.y += 0.02;
    let L = vTmp.length();
    const Lc = Math.min(Math.max(L, 0.3), 2 * LEG - 0.004);
    vTmp.multiplyScalar(Lc / Math.max(L, 1e-6));
    L = Lc;
    const ck = Math.min(1, Math.max(-1, (L * L) / (2 * LEG * LEG) - 1));
    const k = Math.acos(ck); // >= 0 sempre (dobra correta)
    const vy = -LEG * (1 + Math.cos(k)), vz = -LEG * Math.sin(k);
    const c = Math.asin(Math.min(0.9, Math.max(-0.9, vTmp.x / -vy)));
    let a = Math.atan2(vTmp.z, vTmp.y) - Math.atan2(vz, vy * Math.cos(c));
    if (a > Math.PI) a -= 2 * Math.PI;
    if (a < -Math.PI) a += 2 * Math.PI;
    out[0] = a; out[1] = c; out[2] = k;
  }
  const footR = new THREE.Vector3(), footL = new THREE.Vector3();
  const legR = [0, 0, 0], legL = [0, 0, 0];

  // ---------------- estado ----------------
  let idx = 0, t = 0, tau = 0, tAe = 0.1, queued = 0, hitDone = false, needCap = false;
  let lastIdx = -1, sinceEnd = 1e9, wRec = 1, haveOut = false, wVel = 0;

  const S = {
    weight: 0, moveScale: 1, lunge: 0, trail: false, active: false,
    comboIndex: 0, // golpe atual (0,1,2)
    phase: 'idle', // 'antecipacao' | 'corte' | 'follow' | 'pausa' | 'recuperacao' | 'idle'
    params: P,
    strikes: STRIKES,
  };

  // tempo do golpe: t é o relógio real desde o início; tau é o tempo na linha do tempo das chaves.
  // A antecipação pode ser esticada (tAe > tA) quando a pose de partida está longe da preparação,
  // para o braço nunca girar rápido demais ao encadear.
  const tauOf = (tt) => {
    const tA = STRIKES[idx].T[1];
    return tt < tAe ? (tt * tA) / tAe : tt - (tAe - tA);
  };
  function start(i) {
    idx = i; t = 0; tau = 0; tAe = STRIKES[i].T[1]; hitDone = false; needCap = true;
    if (STRIKES[i].final) queued = 0; // o golpe final zera o buffer (não recomeça o combo sem novo aperto)
    S.active = true; S.comboIndex = i;
  }

  S.trigger = function () {
    if (S.active) {
      if (tau >= STRIKES[idx].chainAt) start(idx < 2 ? idx + 1 : 0);
      else queued = Math.min(queued + 1, 2); // buffer (até 2 apertos): encadeia quando chegar a janela
    } else {
      const next = lastIdx >= 0 && lastIdx < 2 && sinceEnd <= P.comboReset ? lastIdx + 1 : 0;
      start(next);
    }
  };

  S.update = function (dt) {
    if (!(dt > 0)) dt = 0;
    if (!S.active) {
      sinceEnd += dt;
      S.weight = 0; S.moveScale = 1; S.lunge = 0; S.trail = false; S.phase = 'idle'; wVel = 0;
      return;
    }
    t += dt;
    tau = tauOf(t);
    let st = STRIKES[idx];
    if (!hitDone && tau >= st.tHit) { hitDone = true; onHit(idx); }
    if (queued > 0 && tau >= st.chainAt) {
      queued--;
      const carry = tau - st.chainAt; // mantém o tempo exato mesmo com dt grande
      start(idx < 2 ? idx + 1 : 0);
      t = tau = carry;
      st = STRIKES[idx];
    }
    const T = st.T;
    if (tau < T[4]) {
      // sobe por mola criticamente amortecida (subpassos ≤ 1/120 s: igual a 30, 60 ou 120 fps)
      const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n, k = P.rise;
      for (let i = 0; i < n; i++) {
        wVel += (k * k * (1 - S.weight) - 2 * k * wVel) * h;
        S.weight = Math.min(1, S.weight + wVel * h);
      }
      wRec = S.weight;
    } else {
      const u = clamp01((tau - T[4]) / (T[5] - T[4] + P.fallTail));
      const w0 = S.weight;
      S.weight = wRec * (1 - smoother(u));
      wVel = dt > 0 ? (S.weight - w0) / dt : 0;
      if (u >= 1) {
        S.active = false; S.weight = 0; lastIdx = idx; sinceEnd = tau - st.end; queued = 0;
      }
    }
    S.phase = !S.active ? 'idle' : tau < T[1] ? 'antecipacao' : tau < T[2] ? 'corte' : tau < T[3] ? 'follow' : tau < T[4] ? 'pausa' : 'recuperacao';
    S.moveScale = 1 - (1 - P.moveScaleMin) * S.weight;
    if (S.active && tau > st.lungeFrom && tau < st.lungeTo) {
      const s = Math.sin((Math.PI * (tau - st.lungeFrom)) / (st.lungeTo - st.lungeFrom));
      S.lunge = st.lunge.peak * s * s;
    } else S.lunge = 0;
    S.trail = S.active && tau >= st.trailOn && tau <= st.trailOff;
    S.tau = tau;
  };

  // escreve a pose. Roda DEPOIS de L.pose (que já escreveu a pose de andar).
  S.pose = function (rig /* , dt */) {
    if (!S.active && S.weight <= 0) { haveOut = false; return; }
    const st = STRIKES[idx];
    const wUp = S.weight, wLow = S.weight * P.legMix;

    // captura a pose de partida. Encadeando: a pose do golpe anterior (que já está misturada na tela pelo weight,
    // então a continuidade é exata). Começando do zero: a pose que a locomoção acabou de escrever.
    if (needCap) {
      for (let j = 0; j < NJ; j++) qCap[j].copy(haveOut ? qOut[j] : rig[JOINTS[j][0]].quaternion);
      pelCap.copy(haveOut ? pelOut : rig.pelvis.position);
      needCap = false;
      // estica a antecipação se a partida estiver longe da preparação (ex.: golpe 3 -> golpe 1)
      const W = st.wind;
      const tg = [[2, W[9], W[10], W[11]], [4, W[12], W[13], W[14]], [5, Math.min(0, W[15]), W[16], 0], [6, W[17], 0, W[18]], [7, W[19], W[20], W[21]]];
      let maxAng = 0;
      for (const [j, x, y, z] of tg) maxAng = Math.max(maxAng, qCap[j].angleTo(qTmp.setFromEuler(eul.set(x, y, z))));
      tAe = Math.max(st.T[1], (1.5 * maxAng) / P.antVelMax);
      tau = tauOf(t);
    }

    // canais no tempo de cada grupo (atrasos = sobreposição)
    for (let i = 0; i < NCH; i++) ch[i] = sample(st, i, tau - D[i]);

    // Euler de cada junta
    const E = euls;
    E[0][0] = ch[0]; E[0][1] = ch[1]; E[0][2] = ch[2];
    E[1][0] = ch[6]; E[1][1] = ch[7]; E[1][2] = ch[8];
    E[2][0] = ch[9]; E[2][1] = ch[10]; E[2][2] = ch[11];
    // pescoço compensa o tronco: cabeça fica olhando para frente/alvo
    E[3][0] = -0.55 * (ch[0] + ch[6] + ch[9]) + 0.06;
    E[3][1] = -0.6 * (ch[1] + ch[7] + ch[10]);
    E[3][2] = -0.5 * (ch[2] + ch[8] + ch[11]);
    E[4][0] = ch[12]; E[4][1] = ch[13]; E[4][2] = ch[14];
    E[5][0] = Math.min(0, ch[15]); E[5][1] = ch[16]; E[5][2] = 0;
    E[6][0] = ch[17]; E[6][1] = 0; E[6][2] = ch[18];
    E[7][0] = ch[19]; E[7][1] = ch[20]; E[7][2] = ch[21];
    E[8][0] = Math.min(0, ch[22]); E[8][1] = 0; E[8][2] = 0;

    // pelvis do golpe (antes da mistura) e pernas por IK: base aberta, pé direito à frente
    const ePel = qTmp.setFromEuler(eul.set(ch[0], ch[1], ch[2]));
    pelOut.set(0, rig.rest.pelvisY + ch[3], ch[4]);
    const eCapLeg = easeAnt(clamp01((tau - P.delay.legs) / st.T[1]));
    pelPos.copy(pelCap).lerp(pelOut, eCapLeg);
    mPel.compose(pelPos, ePel, one);
    mInv.copy(mPel).invert();
    const s = ch[5];
    // base = a do parado da locomoção (v4: pé direito 0.15 m à frente, esquerdo atrás e aberto),
    // então começar o golpe parado não faz os pés escorregarem; a base abre com o stance.
    footR.set(BASE.xR - 0.03 * s, 0.05, BASE.zR - 0.04 * s + ch[23]);
    footL.set(BASE.xL + 0.03 * s, 0.05, BASE.zL - 0.13 * s);
    legIK(-1, footR, legR);
    legIK(1, footL, legL);
    const pelPitch = ch[0];
    E[9][0] = legR[0]; E[9][1] = 0; E[9][2] = legR[1];
    E[10][0] = legR[2]; E[10][1] = 0; E[10][2] = 0;
    E[11][0] = -(pelPitch + legR[0] + legR[2]); E[11][1] = BASE.yawR; E[11][2] = -legR[1];
    E[12][0] = legL[0]; E[12][1] = 0; E[12][2] = legL[1];
    E[13][0] = legL[2]; E[13][1] = 0; E[13][2] = 0;
    E[14][0] = -(pelPitch + legL[0] + legL[2]); E[14][1] = BASE.yawL * (1 - 0.4 * s); E[14][2] = -legL[1];

    // mistura: captura -> golpe (ao longo da antecipação), depois locomoção -> golpe por weight
    for (let j = 0; j < NJ; j++) {
      const [name, cls, grp] = JOINTS[j];
      const jo = rig[name];
      const e = easeAnt(clamp01((tau - P.delay[grp]) / st.T[1]));
      qOut[j].setFromEuler(eul.set(E[j][0], E[j][1], E[j][2]));
      if (e < 1) qOut[j].copy(qTmp.copy(qCap[j]).slerp(qOut[j], e));
      jo.quaternion.slerp(qOut[j], cls === 'up' ? wUp : wLow);
    }
    pelOut.copy(pelPos);
    rig.pelvis.position.lerp(pelOut, wLow);
    haveOut = true;
  };

  return S;
}
