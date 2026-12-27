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
// - v8: golpes novos (4 estocada/afundo, 5 giro, 6 corte alto, 7 e 8 respostas em estocada e corte alto);
//   o passo do combo (0,1,2) e o golpe (índice em STRIKES) são separados: S.chooser(step, anterior) escolhe
//   o golpe de cada passo (o combate faz isso pelo contexto). S.dashAttack = golpe com deslocamento próprio.
//   Ações novas: S.bind (lâminas presas), S.guardBreak (guarda quebrada), S.feint (finta do inimigo),
//   S.down(..., variante 0/1/2). onHit recebe o PASSO (2 = golpe forte; 3 = resposta/afundo).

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
    // v10: PESO DA LÂMINA no golpe. Mola amortecida no pulso (x e z) movida pela aceleração angular do braço:
    // a mão vai na frente e a lâmina atrasa; perto do contato a mola endurece (o pulso "estala" e alcança);
    // no follow-through a lâmina passa um pouco e assenta. Só a pose: o contato continua vindo das fases.
    lag: {
      gain: 1.0, //   quanto da aceleração do braço vira atraso do pulso (no corte)
      gainFol: 0.55, // idem no follow-through (a passada fica pequena)
      kArm: 0.7, //   peso do ombro/cotovelo (eixos quase paralelos ao do pulso) na aceleração
      w0: 16, //      rad/s no começo do corte (mole: mais atraso)
      wSnap: 60, //   rad/s no contato (duro: alcança)
      zCut: 0.7, //   amortecimento no corte
      wFol: 30, zFol: 0.5, // follow-through: passa um pouco e assenta
      wRec: 18, zRec: 0.8, //  pausa e recuperação
      limX: 0.32, limZ: 0.22, // rad (limite suave)
    },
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
  // v10: GUARD = EN GARDE de esgrima (é onde o golpe volta na recuperação e a postura de luta).
  //   Tronco de lado (ombro direito à frente), bacia para trás e joelhos dobrados (peso no pé de trás).
  //   Mão da espada na altura do peito baixo (pulso em (−0.17, 1.22, 0.43)), cotovelo perto do corpo,
  //   ponta subindo para o peito/garganta de quem está na frente (ponta em (−0.02, 1.48, 1.47)).
  //   Braço livre levantado atrás para equilíbrio (cotovelo na altura do ombro, ao lado e atrás; mão subindo até
  //   a altura da cabeça): só na postura de luta (A_STANCE, mais abaixo). O ombro livre dele fica longe (~3 rad)
  //   da mão atrás das costas do andar, então a postura mistura esse ombro em 2 etapas (ver stanceLayer); nos
  //   golpes e ações o braço livre continua o de antes (perto de tudo, sem virada de quaternion na mistura).
  const EG = {
    p: [0, 0.12, 0], dy: -0.06, dz: -0.04, st: 0.5, s: [0.02, 0.1, 0], c: [0, 0.1, 0],
    shR: [-0.17, 0.22, -0.31], elR: [-1.51, -0.2], wrR: [-0.12, -0.39],
    shL: [-0.61, 0.13, 1.78], elL: -1.32,
  };
  const GUARD = mk({ ...EG, shL: [0.05, 0, 0.14], elL: -0.35 });
  // guarda da v9 (só para a conta de tempo do esticamento da antecipação: ver "sombra de tempo" abaixo)
  const GUARD_OLD = mk({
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
    st.tHit = st.T[2] + (P.hitDelay + (st.hitLag || 0)) * ts; // v8: hitLag = espera o pulso chegar (golpes de braço longo)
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
  // v5: contra-ataque (índice 3, fora do combo): mesmo traçado do golpe 1, mais
  // aberto e mais rápido; o deslocamento até o alvo vem de S.moveVel (dash).
  STRIKES.push({
    tA: 0.13, tC: 0.07, tF: 0.17, tH: 0.22, tR: 0.3, final: true, noStretch: true, counter: true,
    lunge: { peak: 0, pre: 0, post: 0.3 },
    wind: mk({
      p: [0.06, -0.35, 0], dy: -0.04, st: 0.7, s: [-0.02, -0.4, 0.05], c: [-0.04, -0.5, 0.05],
      shR: [-1.45, -0.45, 0.95], elR: [-1.5, -0.02], wrR: [-0.55, -0.2],
      shL: [-0.85, 0, 0.35], elL: -0.5, ff: 0.12,
    }),
    cont: mk({
      p: [0.12, 0.15, 0], dy: -0.1, dz: 0.05, st: 1, s: [0.16, 0.2, -0.05], c: [0.15, 0.3, -0.06],
      shR: [-0.95, 0.03, -0.38], elR: [-1.05, -0.02], wrR: [0.38, 0.2],
      shL: [0.55, 0, 0.65], elL: -0.5, ff: 0.3,
    }),
    fol: mk({
      p: [0.12, 0.45, 0], dy: -0.12, dz: 0.05, st: 1, s: [0.15, 0.5, -0.1], c: [0.18, 0.62, -0.1],
      shR: [-0.3, 0.01, -0.05], elR: [-0.85, 0], wrR: [0.05, 0.05],
      shL: [0.9, 0, 0.85], elL: -0.3, ff: 0.34,
    }),
  });

  // v8: golpes novos (ângulos do braço por IK offline como os outros: pulso e ponta em alvos no espaço do root)
  // 4) ESTOCADA (afundo): ombro direito recolhido atrás, ponta já apontada; no contato o braço estica
  //    reto à frente na altura do peito e o pé da frente avança muito (o corpo baixa).
  const THRUST = {
    tA: 0.11, tC: 0.07, tF: 0.12, tH: 0.14, tR: 0.2, thrust: true,
    lunge: { peak: 3.0, pre: 0.05, post: 0.6 },
    wind: mk({
      p: [0, -0.35, 0], dy: -0.05, st: 0.8, s: [0, -0.3, 0], c: [-0.02, -0.4, 0],
      shR: [-0.4, 1.03, -0.06], elR: [-1.46, -0.01], wrR: [-0.13, 0.11],
      shL: [-0.35, 0, 0.55], elL: -0.6, ff: 0.02,
    }),
    cont: mk({
      p: [0.1, 0.25, 0], dy: -0.14, dz: 0.08, st: 1, s: [0.12, 0.2, 0], c: [0.1, 0.25, 0],
      shR: [-1.4, -0.32, -0.5], elR: [-1.03, 0.02], wrR: [0.47, 0],
      shL: [0.6, 0, 0.9], elL: -0.2, ff: 0.4,
    }),
    fol: mk({
      p: [0.12, 0.3, 0], dy: -0.17, dz: 0.1, st: 1, s: [0.14, 0.25, 0], c: [0.12, 0.3, 0],
      shR: [-1.66, -0.44, -0.64], elR: [-1.05, 0.04], wrR: [0.56, 0.03],
      shL: [0.7, 0, 1.0], elL: -0.15, ff: 0.45,
    }),
  };
  // 5) GIRO: espada recolhida baixa à esquerda, depois braço estendido para a direita; quem gira o corpo
  //    inteiro (uma volta) é o combate, via S.spinAngle -> face do herói. A lâmina vai na frente do giro.
  const SPIN = {
    tA: 0.1, tC: 0.08, tF: 0.3, tH: 0.08, tR: 0.22, spin: true, final: true,
    lunge: { peak: 1.0, pre: 0.02, post: 0.8 },
    wind: mk({
      p: [0.1, 0.35, 0], dy: -0.12, st: 1, s: [0.1, 0.3, 0], c: [0.08, 0.4, 0],
      shR: [0.57, 0.73, -1.54], elR: [-2.01, -0.01], wrR: [-0.04, 0.11],
      shL: [0.2, 0, 0.3], elL: -0.7, ff: 0.1,
    }),
    cont: mk({
      p: [0.08, -0.15, 0], dy: -0.1, st: 1, s: [0.08, -0.15, 0], c: [0.06, -0.2, 0],
      shR: [-1.09, -0.49, -0.33], elR: [-1.1, 0], wrR: [0.36, -0.23],
      shL: [-0.2, 0, 0.9], elL: -0.3, ff: 0.12,
    }),
    fol: mk({
      p: [0.06, -0.2, 0], dy: -0.08, st: 1, s: [0.06, -0.2, 0], c: [0.04, -0.25, 0],
      shR: [-0.94, -0.46, -0.32], elR: [-1.31, -0.03], wrR: [0.43, -0.05],
      shL: [-0.2, 0, 0.95], elL: -0.3, ff: 0.12,
    }),
  };
  // 6) CORTE ALTO (de cima para baixo): espada sobe acima da cabeça com a ponta para trás, desce pela
  //    frente na altura da cabeça e termina baixa na frente, com o corpo dobrado para a frente.
  const OVER = {
    tA: 0.14, tC: 0.08, tF: 0.14, tH: 0.16, tR: 0.22, heavy: true, hitLag: 0.05,
    lunge: { peak: 2.6, pre: 0.05, post: 0.55 },
    wind: mk({
      p: [-0.04, -0.1, 0], st: 0.6, s: [-0.08, -0.1, 0], c: [-0.12, -0.15, 0],
      shR: [-2.14, -0.04, 0.32], elR: [-0.99, 0.05], wrR: [-0.98, -0.12],
      shL: [-0.9, 0, 0.35], elL: -0.6, ff: 0.05,
    }),
    cont: mk({
      p: [0.1, 0.05, 0], dy: -0.08, dz: 0.04, st: 1, s: [0.12, 0.05, 0], c: [0.15, 0.05, 0],
      shR: [-1.62, 0.88, -0.56], elR: [-1.36, -0.11], wrR: [1.15, 0.03],
      shL: [0.3, 0, 0.5], elL: -0.5, ff: 0.22,
    }),
    fol: mk({
      p: [0.15, 0.05, 0], dy: -0.16, dz: 0.06, st: 1, s: [0.2, 0.05, 0], c: [0.22, 0.05, 0],
      shR: [-0.35, -0.36, 0.74], elR: [-1.68, 0], wrR: [0.67, -0.19],
      shL: [0.6, 0, 0.7], elL: -0.35, ff: 0.28,
    }),
  };
  const asCounter = (b, tm) => ({ ...b, ...tm, final: true, noStretch: true, counter: true, lunge: { peak: 0, pre: 0, post: 0.3 } });
  STRIKES.push(THRUST, SPIN, OVER); //                                                   4, 5, 6
  STRIKES.push(asCounter(THRUST, { tA: 0.1, tC: 0.06, tF: 0.16, tH: 0.24, tR: 0.3 })); // 7: resposta em estocada
  STRIKES.push(asCounter(OVER, { tA: 0.13, tC: 0.07, tF: 0.16, tH: 0.24, tR: 0.3 })); //   8: resposta em corte alto
  // v16: MÃOS LIMPAS (espada guardada ou caída). Golpes curtos de mão, mesma linha do tempo dos cortes:
  //  9 jab (mão esquerda, rápido), 10 cruzado (direita reta com giro do tronco), 11 gancho (de baixo, forte),
  //  12 cotovelada para trás (guarda atrás), 13 resposta de mão (gancho que joga o guarda)
  const FIST_GUARD = { shR: [-0.95, 0.35, 0.45], elR: [-2.0, 0], wrR: [0, 0], shL: [-1.15, 0, 0.25], elL: -1.6 };
  const JAB = {
    tA: 0.07, tC: 0.05, tF: 0.07, tH: 0.06, tR: 0.14, fist: true,
    lunge: { peak: 1.3, pre: 0.02, post: 0.4 },
    wind: mk({ p: [0.02, 0.1, 0], dy: -0.03, st: 0.6, s: [0, 0.1, 0], c: [0, 0.15, 0], ...FIST_GUARD, shL: [-0.7, 0, 0.3], elL: -1.9, ff: 0.05 }),
    cont: mk({ p: [0.05, -0.2, 0], dy: -0.05, dz: 0.04, st: 1, s: [0.05, -0.2, 0], c: [0.06, -0.3, 0], ...FIST_GUARD, shL: [-1.55, 0, 0.05], elL: -0.05, ff: 0.2 }),
    fol: mk({ p: [0.05, -0.22, 0], dy: -0.05, dz: 0.04, st: 1, s: [0.05, -0.22, 0], c: [0.06, -0.32, 0], ...FIST_GUARD, shL: [-1.5, 0, 0.05], elL: -0.15, ff: 0.2 }),
  };
  const CROSS = {
    tA: 0.08, tC: 0.06, tF: 0.09, tH: 0.07, tR: 0.16, fist: true,
    lunge: { peak: 1.8, pre: 0.03, post: 0.45 },
    wind: mk({ p: [0.03, -0.3, 0], dy: -0.04, st: 0.7, s: [0, -0.25, 0], c: [-0.03, -0.35, 0], shR: [-0.8, 0.45, 0.35], elR: [-2.1, 0], wrR: [0, 0], shL: [-1.2, 0, 0.2], elL: -1.5, ff: 0.08 }),
    cont: mk({ p: [0.1, 0.35, 0], dy: -0.07, dz: 0.05, st: 1, s: [0.1, 0.35, 0], c: [0.12, 0.45, -0.05], shR: [-1.55, -0.1, -0.05], elR: [-0.06, 0], wrR: [0, 0], shL: [-0.5, 0, 0.35], elL: -1.7, ff: 0.3 }),
    fol: mk({ p: [0.1, 0.4, 0], dy: -0.08, dz: 0.05, st: 1, s: [0.1, 0.4, 0], c: [0.12, 0.5, -0.05], shR: [-1.5, -0.12, -0.05], elR: [-0.15, 0], wrR: [0, 0], shL: [-0.45, 0, 0.4], elL: -1.7, ff: 0.3 }),
  };
  const HOOK = {
    tA: 0.12, tC: 0.07, tF: 0.12, tH: 0.16, tR: 0.22, fist: true, heavy: true, final: true,
    lunge: { peak: 2.2, pre: 0.05, post: 0.55 },
    wind: mk({ p: [0.12, -0.35, 0], dy: -0.14, st: 1, s: [0.12, -0.3, 0], c: [0.16, -0.4, 0], shR: [-0.15, 0.25, 0.35], elR: [-1.7, 0], wrR: [0, 0], shL: [-1.1, 0, 0.2], elL: -1.5, ff: 0.1 }),
    cont: mk({ p: [-0.04, 0.3, 0], dy: -0.03, dz: 0.05, st: 1, s: [-0.08, 0.3, 0], c: [-0.14, 0.38, 0], shR: [-1.75, 0.1, -0.2], elR: [-1.45, 0], wrR: [0, 0], shL: [-0.4, 0, 0.45], elL: -1.6, ff: 0.3 }),
    fol: mk({ p: [-0.08, 0.35, 0], dy: 0, dz: 0.05, st: 0.9, s: [-0.12, 0.35, 0], c: [-0.2, 0.42, 0], shR: [-2.3, 0.05, -0.2], elR: [-1.1, 0], wrR: [0, 0], shL: [-0.3, 0, 0.5], elL: -1.5, ff: 0.3 }),
  };
  const ELBOW = {
    tA: 0.08, tC: 0.06, tF: 0.1, tH: 0.1, tR: 0.18, fist: true, back: true,
    lunge: { peak: 0, pre: 0, post: 0.3 },
    wind: mk({ p: [0, -0.2, 0], dy: -0.04, st: 0.6, s: [0, -0.2, 0], c: [0, -0.3, 0], shR: [-1.1, 0.3, 0.5], elR: [-2.3, 0], wrR: [0, 0], shL: [-1.1, 0, 0.25], elL: -1.6, ff: 0 }),
    cont: mk({ p: [0, 0.55, 0], dy: -0.08, st: 1, s: [0.02, 0.6, 0], c: [0.04, 0.8, 0], shR: [0.75, 0.45, -0.35], elR: [-2.4, 0], wrR: [0, 0], shL: [-0.9, 0, 0.4], elL: -1.4, ff: -0.1 }),
    fol: mk({ p: [0, 0.6, 0], dy: -0.08, st: 1, s: [0.02, 0.65, 0], c: [0.04, 0.9, 0], shR: [0.85, 0.45, -0.35], elR: [-2.4, 0], wrR: [0, 0], shL: [-0.9, 0, 0.4], elL: -1.4, ff: -0.1 }),
  };
  STRIKES.push(JAB, CROSS, HOOK, ELBOW); //                                              9, 10, 11, 12
  STRIKES.push({ ...asCounter(HOOK, { tA: 0.1, tC: 0.06, tF: 0.14, tH: 0.24, tR: 0.3 }), fist: true, heavy: true }); // 13
  STRIKES.forEach(prep);
  // nomes (testes/relatório)
  const STRIKE_NAMES = ['diagonal', 'revés', 'subida', 'resposta-diagonal', 'estocada', 'giro', 'corte-alto', 'resposta-estocada', 'resposta-alto',
    'jab', 'cruzado', 'gancho', 'cotovelada', 'resposta-mão'];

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
  // v10: SOMBRA DE TEMPO. O golpe estica a antecipação conforme a distância da pose de partida até a preparação
  // (peito, ombro/cotovelo/pulso da espada, ombro livre). As poses novas (en garde, aparadas por linha, peso da
  // lâmina) mudariam essa distância e, com ela, o quadro do contato. Para o tempo do jogo ficar igual ao da v9, essas
  // 5 juntas são calculadas também com as poses da v9 (sem a mola do pulso), só para essa conta. Não vai para a tela.
  const TJ = [2, 4, 5, 6, 7], NT = TJ.length;
  const mkQ = () => Array.from({ length: NT }, () => new THREE.Quaternion());
  const qT = mkQ(), qTCap = mkQ(), qTOut = mkQ(), qTCapA = mkQ(), qTA = mkQ(), qTShown = mkQ(), qTSt = mkQ();
  const chT = new Float64Array(30);
  // canais -> quaternion de uma das 5 juntas (mesma tradução do golpe e das ações)
  function tq(c, t, out) {
    const j = TJ[t];
    if (j === 2) eul.set(c[9], c[10], c[11]);
    else if (j === 4) eul.set(c[12], c[13], c[14]);
    else if (j === 5) eul.set(Math.min(0, c[15]), c[16], 0);
    else if (j === 6) eul.set(c[17], 0, c[18]);
    else eul.set(c[19], c[20], c[21]);
    return out.setFromEuler(eul);
  }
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
  // idx = golpe (índice em STRIKES) na tela; step = passo do combo (0,1,2). v8: o passo e o golpe são coisas
  // diferentes (o passo 0 pode ser diagonal, estocada ou corte alto): quem escolhe é S.chooser(step).
  let idx = 0, t = 0, tau = 0, tAe = 0.1, queued = 0, hitDone = false, needCap = false;
  let lastIdx = -1, sinceEnd = 1e9, wRec = 1, haveOut = false, wVel = 0;
  let step = 0, lastStep = -1, prevPicked = -1, dashMode = false;
  // v10: peso da lâmina (desvio do pulso em relação à linha do tempo, rad) e velocidades
  let lagX = 0, lagVX = 0, lagZ = 0, lagVZ = 0, lagTau = 0;

  const S = {
    weight: 0, moveScale: 1, lunge: 0, trail: false, active: false,
    comboIndex: 0, // passo do combo do golpe atual (0,1,2) ou 3 em resposta/afundo
    phase: 'idle', // 'antecipacao' | 'corte' | 'follow' | 'pausa' | 'recuperacao' | 'idle'
    params: P,
    strikes: STRIKES,
    strikeNames: STRIKE_NAMES,
    // v5
    hits: 0, //          conta os contatos (cada golpe soma 1 no quadro do contato); quem usa compara com o valor anterior
    hitKind: -1, //      índice (STRIKES) do último golpe que fez contato (0,1,2 combo; 3 contra-ataque; v8: 4..8)
    hitStep: -1, //      v8: passo do combo desse contato (0,1,2) ou 3 (resposta/afundo)
    action: null, //     ação na tela: 'guard' | 'deflect' | 'block' | 'dodge' | 'hit' | 'stagger' | 'down' | 'windup' | v13: 'kick'
    //                   | v8: 'bind' (lâminas presas) | 'broken' (guarda quebrada) | null
    actionT: 0, //       tempo (s) dentro da ação
    guardHeld: false, // quem chama põe true enquanto segura defender (a guarda fica levantada)
    moveVel: { x: 0, z: 0 }, // m/s no MUNDO: esquiva, dash do contra-ataque, recuos. O game soma no corpo.
    counterActive: false, // true durante o golpe de contra-ataque (qualquer das 3 respostas)
    // v8
    strikeIndex: -1, //  golpe atual (STRIKES) enquanto active, senão -1
    dashing: false, //   true durante golpe com deslocamento próprio (resposta, afundo, corte recuando)
    spinAngle: 0, //     giro: ângulo (rad, negativo = sentido do corte) a somar na face do herói; 0 fora do giro
    spinning: false, //  true enquanto o giro manda na face
    chooser: null, //    function(step) -> índice em STRIKES para esse passo do combo (null: passo = golpe, como na v5)
    bindHeld: false, //  quem chama põe true enquanto as lâminas estão presas (S.bind)
    bindPush: 0, //      -1..1: quem está vencendo o choque (inclina o corpo para frente/trás)
  };
  S.dodgeVel = S.moveVel; // nome do contrato (é o mesmo objeto)

  // tempo do golpe: t é o relógio real desde o início; tau é o tempo na linha do tempo das chaves.
  // A antecipação pode ser esticada (tAe > tA) quando a pose de partida está longe da preparação,
  // para o braço nunca girar rápido demais ao encadear.
  const tauOf = (tt) => {
    const tA = STRIKES[idx].T[1];
    return tt < tAe ? (tt * tA) / tAe : tt - (tAe - tA);
  };
  function start(i, stp) {
    // v5: se uma ação (defesa/esquiva/reação) está na tela, o golpe parte EXATAMENTE
    // da pose mostrada (peso 1 na hora) e a ação acaba; sem ação, igual à v4.
    if (actK !== null || aW > 0) {
      capShown = true; haveOut = false; actK = null; aW = 0; mvK = 0; S.action = null;
      S.weight = 1; wVel = 0;
    }
    idx = i; t = 0; tau = 0; tAe = STRIKES[i].T[1]; hitDone = false; needCap = true;
    lagX = lagVX = lagZ = lagVZ = 0; lagTau = 0;
    step = stp == null ? (i < 3 ? i : 3) : stp;
    dashMode = false; dashOn = false;
    // o golpe final (ou o último passo) zera o buffer (não recomeça o combo sem novo aperto)
    if (STRIKES[i].final || step >= 2) queued = 0;
    S.active = true; S.comboIndex = step; S.strikeIndex = i;
  }
  // golpe do passo s do combo: quem chama escolhe (variações), senão o clássico 0,1,2
  function pick(s) {
    let k = s;
    // S.classic (no ar / no telhado): só o combo clássico 0,1,2, com o mesmo buffer e reset de sempre
    if (S.chooser && !S.classic) {
      const c = S.chooser(s, prevPicked);
      if (typeof c === 'number' && c >= 0 && c < STRIKES.length && !STRIKES[c].counter) k = c;
    }
    // v16: sem espada na mão (S.weapon = 'fist' | 'escada'): no ar/telhado o combo também é de mão (ou o giro da escada)
    if (S.classic && S.weapon === 'fist') k = s === 0 ? 9 : s === 1 ? 10 : 11;
    else if (S.classic && S.weapon === 'escada') k = 5;
    prevPicked = k;
    return k;
  }
  // próximo passo depois do golpe atual (golpe final ou passo 2 fecham o combo)
  const nextStep = () => (STRIKES[idx].final || step >= 2 ? 0 : step + 1);

  S.trigger = function (force) {
    if (typeof force === 'number' && force >= 0 && force < STRIKES.length) {
      // v5 (inimigos): começa o golpe pedido, cortando o que estiver acontecendo
      if (S.active) { S.active = false; haveOut = false; capShown = true; S.weight = 1; wVel = 0; }
      queued = 0;
      start(force, force < 3 ? force : 0);
      return;
    }
    if (S.active) {
      if (tau >= STRIKES[idx].chainAt) { const n = nextStep(); start(pick(n), n); }
      else queued = Math.min(queued + 1, 2); // buffer (até 2 apertos): encadeia quando chegar a janela
    } else {
      const n = lastStep >= 0 && lastStep < 2 && sinceEnd <= P.comboReset ? lastStep + 1 : 0;
      start(pick(n), n);
    }
  };
  // passo do combo que o próximo trigger() vai usar (a escolha do golpe olha isso)
  S.peekStep = function () {
    if (S.active) return nextStep();
    return lastStep >= 0 && lastStep < 2 && sinceEnd <= P.comboReset ? lastStep + 1 : 0;
  };

  function strikeUpdate(dt) {
    if (!(dt > 0)) dt = 0;
    if (!S.active) {
      sinceEnd += dt;
      S.weight = 0; S.moveScale = 1; S.lunge = 0; S.trail = false; S.phase = 'idle'; wVel = 0;
      return;
    }
    t += dt;
    tau = tauOf(t);
    let st = STRIKES[idx];
    if (!hitDone && tau >= st.tHit) { hitDone = true; S.hits++; S.hitKind = idx; S.hitStep = dashMode || st.counter ? 3 : step; onHit(S.hitStep); }
    if (queued > 0 && tau >= st.chainAt) {
      queued--;
      const carry = tau - st.chainAt; // mantém o tempo exato mesmo com dt grande
      const n = nextStep();
      start(pick(n), n);
      t = tau = carry;
      st = STRIKES[idx];
    }
    bladeLag(st);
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
        S.active = false; S.weight = 0; lastIdx = idx; lastStep = STRIKES[idx].final || st.counter ? 2 : step; sinceEnd = tau - st.end; queued = 0; S.strikeIndex = -1;
      }
    }
    S.phase = !S.active ? 'idle' : tau < T[1] ? 'antecipacao' : tau < T[2] ? 'corte' : tau < T[3] ? 'follow' : tau < T[4] ? 'pausa' : 'recuperacao';
    S.moveScale = 1 - (1 - P.moveScaleMin) * S.weight;
    if (S.active && tau > st.lungeFrom && tau < st.lungeTo) {
      const s = Math.sin((Math.PI * (tau - st.lungeFrom)) / (st.lungeTo - st.lungeFrom));
      S.lunge = st.lunge.peak * s * s;
    } else S.lunge = 0;
    S.trail = S.active && !st.fist && tau >= st.trailOn && tau <= st.trailOff;
    S.tau = tau;
  }

  // v10: peso da lâmina. Integra a mola do pulso de lagTau até tau em subpassos de ≤ 1/240 s; a aceleração
  // vem da própria linha do tempo (sample é função do tempo), então 30, 60 e 120 fps dão o mesmo resultado.
  // o'' = −w²·o − 2ζw·o' − gain·a (a = aceleração angular do pulso + kArm·ombro/cotovelo): o atraso é contra
  // a aceleração (a lâmina "fica para trás" quando o braço arranca e "passa" quando ele freia).
  const LH = 0.004;
  function accAt(st, i, ta) {
    const ti = ta - D[i];
    return (sample(st, i, ti + LH) - 2 * sample(st, i, ti) + sample(st, i, ti - LH)) / (LH * LH);
  }
  function bladeLag(st) {
    if (tau <= lagTau) { lagTau = tau; return; } //   recomeço / antecipação esticada: nada a integrar
    const L = P.lag, T = st.T;
    const span = tau - lagTau, n = Math.max(1, Math.ceil(span / (1 / 240) - 1e-9)), h = span / n;
    for (let k = 1; k <= n; k++) {
      const ta = lagTau + h * k;
      // corte: a mola endurece até o CONTATO (tHit; no corte alto o contato vem 50 ms depois do fim do corte)
      let w, z, g = L.gainFol;
      const tH = Math.max(T[2], st.tHit);
      if (ta < T[1]) { w = L.wRec; z = L.zRec; }
      else if (ta < tH) { const u = (ta - T[1]) / (tH - T[1]); w = L.w0 + (L.wSnap - L.w0) * u * u; z = L.zCut; g = L.gain; }
      else if (ta < T[3]) { w = L.wFol; z = L.zFol; }
      else { w = L.wRec; z = L.zRec; }
      if (st.thrust) g *= 0.4; // estocada: a ponta fica na linha (quase sem chicote)
      const aX = accAt(st, 17, ta) + L.kArm * (accAt(st, 12, ta) + accAt(st, 15, ta));
      const aZ = accAt(st, 18, ta) + L.kArm * accAt(st, 14, ta);
      lagVX += (-w * w * lagX - 2 * z * w * lagVX - g * aX) * h; lagX += lagVX * h;
      lagVZ += (-w * w * lagZ - 2 * z * w * lagVZ - g * aZ) * h; lagZ += lagVZ * h;
    }
    lagTau = tau;
  }
  // canal da linha do tempo com a guarda da v9 no fim (sombra de tempo)
  function sampleL(st, i, ta) {
    const T = st.T;
    if (ta < T[4]) return sample(st, i, ta);
    if (ta < T[5]) return st.fol[i] + (GUARD_OLD[i] - st.fol[i]) * smoother((ta - T[4]) / (T[5] - T[4]));
    return GUARD_OLD[i];
  }
  // limite suave (sem quina): ~linear perto de 0, encosta em ±lim
  const soft = (x, lim) => lim * Math.tanh(x / lim);

  // escreve a pose. Roda DEPOIS de L.pose (que já escreveu a pose de andar).
  function strikePose(rig) {
    if (!S.active && S.weight <= 0) { haveOut = false; return; }
    const st = STRIKES[idx];
    const wUp = S.weight, wLow = S.weight * P.legMix;

    // captura a pose de partida. Encadeando: a pose do golpe anterior (que já está misturada na tela pelo weight,
    // então a continuidade é exata). Começando do zero: a pose que a locomoção acabou de escrever.
    if (needCap) {
      if (capShown && haveShown) {
        for (let j = 0; j < NJ; j++) qCap[j].copy(qShown[j]);
        pelCap.copy(pelShown);
      } else {
        for (let j = 0; j < NJ; j++) qCap[j].copy(haveOut ? qOut[j] : rig[JOINTS[j][0]].quaternion);
        pelCap.copy(haveOut ? pelOut : rig.pelvis.position);
      }
      // v10: a conta do esticamento usa a sombra de tempo (poses da v9, sem a mola do pulso)
      for (let k = 0; k < NT; k++) qTCap[k].copy(capShown && haveShown ? qTShown[k] : haveOut ? qTOut[k] : qT[k]);
      capShown = false;
      needCap = false;
      // estica a antecipação se a partida estiver longe da preparação (ex.: golpe 3 -> golpe 1)
      const W = st.wind;
      const tg = [[2, W[9], W[10], W[11]], [4, W[12], W[13], W[14]], [5, Math.min(0, W[15]), W[16], 0], [6, W[17], 0, W[18]], [7, W[19], W[20], W[21]]];
      let maxAng = 0;
      for (const [j, x, y, z] of tg) maxAng = Math.max(maxAng, qTCap[TJ.indexOf(j)].angleTo(qTmp.setFromEuler(eul.set(x, y, z))));
      // golpe com deslocamento próprio (resposta, afundo) não estica: o dash é medido no tempo das chaves
      tAe = st.noStretch || dashMode ? st.T[1] : Math.max(st.T[1], (1.5 * maxAng) / P.antVelMax);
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
    // v10: pulso com o peso da lâmina (atraso/passada da mola)
    E[6][0] = ch[17] + soft(lagX, P.lag.limX); E[6][1] = 0; E[6][2] = ch[18] + soft(lagZ, P.lag.limZ);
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
    // sombra de tempo: mesmas 5 juntas com a guarda da v9 na recuperação e sem a mola do pulso
    for (let i = 9; i < 22; i++) chT[i] = sampleL(st, i, tau - D[i]);
    for (let k = 0; k < NT; k++) {
      tq(chT, k, qTOut[k]);
      const e = easeAnt(clamp01((tau - P.delay[JOINTS[TJ[k]][2]]) / st.T[1]));
      if (e < 1) qTOut[k].copy(qTmp.copy(qTCap[k]).slerp(qTOut[k], e));
      qT[k].slerp(qTOut[k], wUp);
    }
    pelOut.copy(pelPos);
    rig.pelvis.position.lerp(pelOut, wLow);
    haveOut = true;
  }


  // ============================================================================
  // v5: DEFESA, ESQUIVA, CONTRA-ATAQUE E REAÇÕES (camada de ações) + POSTURA
  // ============================================================================
  // Ordem das camadas em S.pose (cada uma mistura por peso por cima da anterior):
  //   locomoção (L.pose, antes) -> postura de luta (inimigos, stW) -> golpe (weight) -> ação (aW)
  // Uma ação começa EXATAMENTE da pose que estava na tela (qShown, gravada no fim de
  // cada S.pose) com peso 1 na hora e vai por chaves até a pose da ação; no fim o peso
  // cai suave e revela o que está embaixo. Começar um golpe por cima de uma ação faz o
  // mesmo no sentido contrário (start() acima). Sem nada disso o herói sai igual à v4.
  //
  // Canais das ações: os 24 do golpe + 24 pé D sobe | 25 pé E sobe | 26 pé D lado (x)
  // | 27 pé E lado (x) | 28 pé E frente (z) | 29 cabeça (pitch extra).
  const NA = 30;
  function mkA(o, from) {
    const a = new Float64Array(NA);
    if (from) for (let i = 0; i < NCH; i++) a[i] = from[i];
    const put = (i, v) => v && v.forEach((x, k) => (a[i + k] = x));
    if (o.p) put(0, o.p);
    if (o.dy != null) a[3] = o.dy;
    if (o.dz != null) a[4] = o.dz;
    if (o.st != null) a[5] = o.st;
    if (o.s) put(6, o.s);
    if (o.c) put(9, o.c);
    if (o.shR) put(12, o.shR);
    if (o.elR) put(15, o.elR);
    if (o.wrR) put(17, o.wrR);
    if (o.shL) put(19, o.shL);
    if (o.elL != null) a[22] = o.elL;
    if (o.ff != null) a[23] = o.ff;
    if (o.lfR != null) a[24] = o.lfR;
    if (o.lfL != null) a[25] = o.lfL;
    if (o.fxR != null) a[26] = o.fxR;
    if (o.fxL != null) a[27] = o.fxL;
    if (o.fzL != null) a[28] = o.fzL;
    if (o.hd != null) a[29] = o.hd;
    return a;
  }
  // Poses (braço direito por IK offline: pulso e ponta da espada em alvos no espaço do root)
  // guarda alta: lâmina atravessada na frente do peito/rosto, em diagonal, ponta para cima-esquerda
  const A_GUARD = mkA({
    p: [0.03, 0.1, 0], dy: -0.06, st: 0.6, s: [0.04, 0.15, 0], c: [0, 0.2, 0],
    shR: [-0.25, 0.36, -0.85], elR: [-2.3, 0.01], wrR: [0.17, 0.05],
    shL: [-0.1, 0, 0.32], elL: -0.55, hd: -0.03,
  });
  // desvio firme (aparada no tempo): bate a lâmina dele para cima e para fora
  const A_DEFLECT = mkA({
    p: [-0.05, -0.12, 0], dy: -0.04, st: 0.75, s: [-0.06, -0.15, 0], c: [-0.1, -0.25, 0],
    shR: [-0.95, 0.05, 0.12], elR: [-1.41, 0], wrR: [-0.11, 0.11],
    shL: [0.25, 0, 0.6], elL: -0.35, ff: -0.04, hd: -0.08,
  });
  const A_DEFLECT2 = mkA({
    p: [-0.06, -0.18, 0], dy: -0.05, st: 0.8, s: [-0.08, -0.2, 0], c: [-0.12, -0.32, 0],
    shR: [-1.15, 0.05, 0.3], elR: [-1.2, 0], wrR: [-0.05, 0.15],
    shL: [0.3, 0, 0.7], elL: -0.3, ff: -0.05, hd: -0.06,
  });
  // bloqueio (defendeu fora do tempo): a guarda cede um pouco para trás
  const A_BLOCK = mkA({
    p: [-0.06, 0.12, 0], dy: -0.09, dz: -0.05, st: 0.75, s: [-0.05, 0.15, 0], c: [-0.12, 0.2, 0],
    shR: [-0.05, 0.4, -0.74], elR: [-2.1, 0], wrR: [-0.02, 0.1],
    shL: [-0.15, 0, 0.5], elL: -0.6, hd: 0.05,
  });
  // postura de luta (andando de lado / herói parado na luta). v10: é o EN GARDE (mesma pose do GUARD do golpe):
  // ponta para o peito/garganta do oponente, mão no peito baixo, braço livre levantado atrás.
  const A_STANCE = mkA({ ...EG, st: 0.55 });
  // fim das ações (esquiva, reação, cambaleio): en garde com o braço livre de antes (a postura levanta ele depois)
  const A_READY = mkA({ ...EG, st: 0.55, shL: [0.15, 0, 0.3], elL: -0.55 });
  // postura da v9 (sombra de tempo)
  const A_STANCE_OLD = mkA({
    p: [0.03, 0.12, 0], dy: -0.05, st: 0.55, s: [0.06, 0.1, 0], c: [0.02, 0.1, 0],
    shR: [-0.01, 0, 0.01], elR: [-1.34, 0.03], wrR: [-0.61, 0],
    shL: [0.15, 0, 0.3], elL: -0.55,
  });

  // v10: APARADAS POR LINHA. Quem chama põe S.parryLine (linha do golpe que vem) antes de S.parry()/S.deflect():
  //   'dentro' quarta alta: o golpe vem alto pela esquerda do herói (diagonal). Mão cruza para a esquerda, ponta para cima.
  //   'fora'   sexta/terça alta: vem alto pela direita (revés). Mão à direita na altura do ombro, ponta para cima.
  //   'cima'   quinta: vem de cima (corte alto). Lâmina deitada acima do chapéu, mão à direita.
  //   'baixo'  segunda: estocada. Ponta para baixo e para fora; a batida varre a lâmina dele para o lado.
  // Cada linha: G guarda (segura), B1/B2 batida da aparada no tempo, K bloqueio (cede para trás). Braço direito
  // por IK offline (pulso e ponta em alvos no espaço do root, tronco de cada linha); braço livre o das guardas de antes.
  // Sem linha (ninguém atacando) fica a guarda alta genérica (A_GUARD).
  const FREE = { shL: [-0.1, 0, 0.32], elL: -0.55 }, FREE_B = { shL: [0.25, 0, 0.6], elL: -0.35 };
  const T_IN = { p: [0.02, 0.04, 0], dy: -0.07, dz: -0.03, st: 0.6, s: [0.03, 0.04, 0], c: [0, 0.04, 0] };
  const T_OUT = { p: [0, 0.12, 0], dy: -0.06, dz: -0.04, st: 0.6, s: [0.02, 0.1, 0], c: [0, 0.1, 0] };
  const T_UP = { p: [-0.03, 0.1, 0], dy: -0.09, dz: -0.05, st: 0.65, s: [-0.03, 0.1, 0], c: [-0.03, 0.1, 0] };
  const T_LO = { p: [0.04, 0.14, 0], dy: -0.09, dz: -0.04, st: 0.7, s: [0.05, 0.1, 0], c: [0.03, 0.12, 0] };
  const yieldT = (T, dy) => ({ ...T, dy, dz: -0.08, st: 0.75, hd: 0.04 });
  const LINES = {
    dentro: {
      G: mkA({ ...T_IN, ...FREE, shR: [-0.83, 0.58, 0.13], elR: [-1.53, -0.03], wrR: [-0.61, -0.33], hd: -0.03 }),
      B1: mkA({ ...T_IN, ...FREE_B, shR: [-1.19, 0.37, 0.49], elR: [-0.96, 0.02], wrR: [-0.6, -0.01], ff: -0.04, hd: -0.08 }),
      B2: mkA({ ...T_IN, ...FREE_B, shR: [-1.05, 0.56, 0.39], elR: [-1.17, 0.02], wrR: [-0.61, 0], ff: -0.05, hd: -0.06 }),
      K: mkA({ ...yieldT(T_IN, -0.1), ...FREE, shR: [-0.67, 0.72, 0.14], elR: [-1.68, 0], wrR: [-0.71, -0.27] }),
    },
    fora: {
      G: mkA({ ...T_OUT, ...FREE, shR: [-0.4, -0.21, -0.56], elR: [-1.9, -0.07], wrR: [-0.5, -0.51], hd: -0.03 }),
      B1: mkA({ ...T_OUT, ...FREE_B, shR: [-0.6, -0.25, -0.79], elR: [-1.57, -0.12], wrR: [-0.35, -0.67], ff: -0.04, hd: -0.08 }),
      B2: mkA({ ...T_OUT, ...FREE_B, shR: [-0.47, -0.39, -0.62], elR: [-1.71, -0.07], wrR: [-0.48, -0.74], ff: -0.05, hd: -0.06 }),
      K: mkA({ ...yieldT(T_OUT, -0.1), ...FREE, shR: [-0.15, -0.35, -0.43], elR: [-2.14, -0.04], wrR: [-0.64, -0.5] }),
    },
    cima: {
      G: mkA({ ...T_UP, ...FREE, shR: [-0.99, 0.77, -1.54], elR: [-0.88, 0.2], wrR: [-1.16, 0.09], hd: -0.06 }),
      B1: mkA({ ...T_UP, ...FREE_B, shR: [-1.09, 1.13, -1.46], elR: [-0.28, 0.23], wrR: [-1.3, 0.1], ff: -0.04, hd: -0.1 }),
      B2: mkA({ ...T_UP, ...FREE_B, shR: [-1.07, 0.92, -1.55], elR: [-0.59, 0.19], wrR: [-1.23, 0.04], ff: -0.05, hd: -0.08 }),
      K: mkA({ ...yieldT(T_UP, -0.14), ...FREE, shR: [-0.94, 0.59, -1.53], elR: [-1.24, 0.17], wrR: [-1.0, 0.12] }),
    },
    baixo: {
      G: mkA({ ...T_LO, ...FREE, shR: [-0.13, -0.19, -0.37], elR: [-1.67, -0.35], wrR: [0.87, -0.46], hd: 0.02 }),
      B1: mkA({ ...T_LO, ...FREE_B, shR: [-0.28, -0.25, -0.54], elR: [-1.26, -0.35], wrR: [0.75, -0.51], ff: -0.04, hd: 0.0 }),
      B2: mkA({ ...T_LO, ...FREE_B, shR: [-0.19, -0.4, -0.44], elR: [-1.39, -0.35], wrR: [0.74, -0.62], ff: -0.05, hd: 0.0 }),
      K: mkA({ ...yieldT(T_LO, -0.12), ...FREE, shR: [0.17, -0.22, -0.29], elR: [-1.86, -0.35], wrR: [0.72, -0.5] }),
    },
  };
  // desequilíbrio (foi aparado): braço da espada jogado para trás e para cima, tronco arqueado
  const A_STAG1 = mkA({
    p: [-0.12, -0.1, 0], dy: -0.02, st: 0.4, s: [-0.15, -0.2, 0], c: [-0.15, -0.3, 0],
    shR: [-1.38, -0.46, -0.53], elR: [-1.75, -0.01], wrR: [0.17, -0.11],
    shL: [0.45, 0, 1.0], elL: -0.3, ff: -0.08, hd: -0.22,
  });
  const A_STAG2 = mkA({
    p: [-0.2, -0.15, 0.04], dy: -0.08, dz: -0.06, st: 0.6, s: [-0.2, -0.25, 0], c: [-0.18, -0.35, 0.04],
    shR: [-1.6, -0.4, -0.65], elR: [-1.3, 0], wrR: [0.3, -0.15],
    shL: [0.6, 0, 1.15], elL: -0.2, ff: -0.12, fzL: -0.12, lfL: 0.03, hd: -0.18,
  });
  // reação a golpe (de frente): recua com os braços abertos, depois curva para frente
  const A_HIT1 = mkA({
    p: [-0.18, 0, 0], dy: -0.06, st: 0.5, s: [-0.22, 0, 0], c: [-0.2, 0, 0],
    shR: [-0.3, 0, -0.95], elR: [-0.6, 0], wrR: [0.3, 0],
    shL: [0.25, 0, 0.95], elL: -0.4, ff: -0.06, hd: -0.28,
  });
  const A_HIT2 = mkA({
    p: [0.12, 0, 0], dy: -0.11, dz: -0.04, st: 0.7, s: [0.22, 0, 0], c: [0.18, 0, 0],
    shR: [-0.45, 0, -0.45], elR: [-1.1, 0], wrR: [-0.2, 0],
    shL: [-0.2, 0, 0.45], elL: -0.8, ff: -0.1, hd: 0.12,
  });
  // queda: joelhos cedem e o corpo cai sentado para trás
  const A_DOWN2 = mkA({
    p: [-0.25, 0, 0], dy: -0.42, dz: -0.08, st: 0.7, s: [-0.2, 0, 0], c: [-0.15, 0, 0],
    shR: [-0.2, 0, -0.9], elR: [-0.5, 0], wrR: [0.4, 0],
    shL: [-0.1, 0, 0.9], elL: -0.4, ff: 0.15, hd: -0.25,
  });
  const A_DOWN3 = mkA({
    p: [-0.9, 0, 0], dy: -0.6, dz: -0.3, st: 0.9, s: [-0.3, 0, 0], c: [-0.25, 0, 0],
    shR: [-0.15, 0, -1.25], elR: [-0.3, 0], wrR: [0.5, 0],
    shL: [-0.15, 0, 1.25], elL: -0.25, ff: 0.38, fzL: 0.28, hd: 0.35,
  });
  // v8: lâminas presas (choque de espadas): braço à frente, lâmina em pé cruzando a do outro, corpo empurrando
  const A_BIND = mkA({
    p: [0.08, 0.15, 0], dy: -0.1, dz: 0.05, st: 0.9, s: [0.12, 0.1, 0], c: [0.12, 0.15, 0],
    shR: [-0.93, 0.32, -0.1], elR: [-2.11, 0.01], wrR: [-0.01, -0.1],
    shL: [-0.55, 0, 0.45], elL: -1.2, ff: 0.18, hd: -0.05,
  });
  // v8: quedas novas. Ajoelha: pé de trás recua com a bacia baixa (o joelho de trás desce), depois o
  // tronco tomba para a frente e a espada pende.
  const A_KNEEL1 = mkA({
    p: [0.15, 0, 0], dy: -0.38, dz: -0.02, st: 0.6, s: [0.1, 0, 0], c: [0.12, 0, 0],
    shR: [-0.09, 0.06, -0.19], elR: [-1.45, 0.01], wrR: [0.1, -0.19],
    shL: [0.1, 0, 0.5], elL: -0.6, ff: 0.22, fzL: -0.3, hd: 0.15,
  });
  const A_KNEEL2 = mkA({
    p: [0.25, 0, 0], dy: -0.55, dz: -0.04, st: 0.6, s: [0.35, 0, 0], c: [0.55, 0, 0],
    shR: [-0.82, -0.01, -0.1], elR: [-1.82, -0.02], wrR: [0.34, -0.08], //  espada apoiada no chão à frente
    shL: [0.15, 0, 0.18], elL: -0.25, ff: 0.25, fzL: -0.36, hd: 0.5,
  });
  // gira e cai de lado: torce a bacia, braços abertos, desaba torcido
  const A_TWIST1 = mkA({
    p: [-0.15, 0.85, 0.15], dy: -0.16, st: 0.6, s: [-0.1, 0.35, 0.05], c: [-0.12, 0.35, 0.05],
    shR: [-0.5, 0, -1.25], elR: [-0.4, 0], wrR: [0.4, 0],
    shL: [-0.4, 0, 1.15], elL: -0.3, ff: 0.1, fxR: -0.1, hd: -0.2,
  });
  const A_TWIST2 = mkA({
    p: [-0.45, 1.3, 0.4], dy: -0.56, dz: -0.12, st: 0.8, s: [-0.2, 0.3, 0.15], c: [-0.2, 0.3, 0.2],
    shR: [-0.2, 0, -1.4], elR: [-0.2, 0], wrR: [0.5, 0],
    shL: [-0.1, 0, 1.3], elL: -0.2, ff: 0.3, fzL: 0.2, hd: 0.3,
  });
  // braço da espada recolhido (esquiva)
  // (lâmina para trás e para baixo, rente ao corpo: não aponta para a câmera nem raspa o chão)
  const A_TUCK = { shR: [0.15, 0, -0.12], elR: [-0.5, 0], wrR: [1.6, 0], shL: [-0.3, 0, 0.25], elL: -0.9 };

  // ações: chaves [tempo de chegada (s, desde o início), pose, curva]; hold = segura a última
  // chave enquanto a condição valer; out = tempo (s) para o peso cair a 0 no fim; ms = fator
  // de andar (moveScale) durante a ação
  const KEYMAX = 5;
  const keyT = new Float64Array(KEYMAX), keyE = new Int8Array(KEYMAX); // curva: 0 io, 1 out, 2 in
  const keyP = Array.from({ length: KEYMAX }, () => new Float64Array(NA));
  const keyLeg = new Array(KEYMAX).fill(null); // v10: pose da v9 dessa chave (sombra de tempo); null = a mesma
  let nKeys = 0, actK = null, aT = 0, aOut = 0, aW = 0, aMs = 1, aOutT = 0.2, aHold = 0, aMinT = 0;
  // aHold: 0 não segura; 1 guarda (segura enquanto guardHeld); 2 para sempre (queda); 3 windup (até trigger)
  // 4 lâminas presas (segura enquanto bindHeld)
  let mvK = 0, mvX = 0, mvZ = 0, mvA = 0, mvT = 0; // perfil de deslocamento: 0 nada, 1 seno (esquiva), 2 exponencial (recuo)
  let dashOn = false, dashX = 0, dashZ = 0, dashPeak = 0, dashSpan = 0.2;
  let capShown = false, haveShown = false, capAct = false;
  const qShown = JOINTS.map(() => new THREE.Quaternion());
  const pelShown = new THREE.Vector3();
  const qCapA = JOINTS.map(() => new THREE.Quaternion());
  const pelCapA = new THREE.Vector3();
  const qA = JOINTS.map(() => new THREE.Quaternion());
  const pelA = new THREE.Vector3();
  const chA = new Float64Array(NA);
  // 'out' é quadrática (sai com 2x a velocidade média): rápida, mas sem tranco no 1º quadro
  const easeOut2 = (u) => 1 - (1 - u) * (1 - u);
  const ease = (k, u) => (k === 1 ? easeOut2(u) : k === 2 ? u * u : smoother(u));

  function key(i, tEnd, pose, curve, leg) {
    // v10: A_STANCE como chave (fim de esquiva/reação/cambaleio) vira A_READY (braço livre de antes, sem virada
    // de quaternion por cima da mão atrás das costas); a sombra de tempo usa a postura da v9
    if (pose === A_STANCE) { pose = A_READY; leg = A_STANCE_OLD; }
    keyT[i] = tEnd; keyE[i] = curve || 0;
    keyP[i].set(pose);
    keyLeg[i] = leg && leg !== pose ? leg : null;
    nKeys = Math.max(nKeys, i + 1);
    return keyP[i];
  }
  function cancelStrike() {
    S.active = false; S.weight = 0; wVel = 0; haveOut = false; queued = 0; lastIdx = -1; lastStep = -1;
    S.trail = false; S.lunge = 0; dashOn = false; dashMode = false; S.counterActive = false;
    S.strikeIndex = -1; S.spinAngle = 0; S.spinning = false; S.dashing = false;
  }
  function begin(kind, ms, outT, hold, minT) {
    cancelStrike();
    actK = kind; aT = 0; aOut = 0; aW = 1; aMs = ms; aOutT = outT; aHold = hold || 0; aMinT = minT || 0;
    nKeys = 0; capAct = true; mvK = 0;
    S.action = kind; S.actionT = 0;
  }
  function move(kind, x, z, amp, T) { mvK = kind; mvX = x; mvZ = z; mvA = amp; mvT = T; }
  // mundo -> local do corpo (face = yaw do root)
  let lx = 0, lz = 0;
  function toLocal(wx, wz, face) {
    const c = Math.cos(face || 0), s = Math.sin(face || 0);
    lx = wx * c - wz * s; lz = wx * s + wz * c;
    const n = Math.hypot(lx, lz) || 1;
    lx /= n; lz /= n;
  }

  // ---- API ----
  // Defender: levanta a guarda. Fica enquanto S.guardHeld (mínimo 0.5 s: um toque cedo ainda bloqueia).
  // v10: a pose vem da linha (S.parryLine); sem linha conhecida fica a última usada, senão a guarda alta genérica.
  let guardLine = null, lineFromT = 1;
  const lineFrom = new Float64Array(NA);
  const lineSet = () => LINES[S.parryLine] || LINES[guardLine] || null;
  function pickLine() { if (LINES[S.parryLine]) guardLine = S.parryLine; return lineSet(); }
  S.parry = function () {
    if (actK === 'guard' || actK === 'block' || actK === 'deflect') { aMinT = Math.max(aMinT, aT + 0.3); return; }
    begin('guard', 0.35, 0.18, 1, 0.5);
    const L = pickLine();
    key(0, 0.1, L ? L.G : A_GUARD, 1, A_GUARD);
    lineFromT = 1;
  };
  // Choque de lâminas na guarda. strong = aparada no tempo (desvio curto e firme); senão bloqueio
  // (a guarda cede e o corpo escorrega um pouco). (fx,fz) opcional = direção no mundo DE ONDE veio o golpe.
  S.deflect = function (strong, fx, fz) {
    const has = fx != null && (fx !== 0 || fz !== 0);
    const L = pickLine(); // v10: batida/bloqueio na linha do golpe (mesmos tempos de antes)
    if (strong) {
      begin('deflect', 0.2, 0.2, 1, 0.42);
      key(0, 0.065, L ? L.B1 : A_DEFLECT, 1, A_DEFLECT);
      key(1, 0.17, L ? L.B2 : A_DEFLECT2, 0, A_DEFLECT2);
      key(2, 0.42, L ? L.G : A_GUARD, 0, A_GUARD);
      if (has) move(2, -fx, -fz, 0.9, 0.08);
    } else {
      begin('block', 0.25, 0.18, 1, 0.28);
      key(0, 0.06, L ? L.K : A_BLOCK, 1, A_BLOCK);
      key(1, 0.28, L ? L.G : A_GUARD, 0, A_GUARD);
      if (has) move(2, -fx, -fz, 2.2, 0.1);
    }
  };
  // Esquiva: (dx,dz) direção no MUNDO, face = yaw atual do corpo. ~0.34 s, ~2 m.
  S.dodge = function (dx, dz, face, dist) {
    const n = Math.hypot(dx, dz) || 1;
    dx /= n; dz /= n;
    toLocal(dx, dz, face);
    begin('dodge', 0, 0.16, 0, 0);
    const D = dist == null ? 2.0 : dist, T = 0.3;
    move(1, dx, dz, (D * Math.PI) / (2 * T), T); // integral de A·sin(πt/T) em [0,T] = 2AT/π = D
    // agacha e empurra (inclina para o lado da esquiva)
    key(0, 0.075, mkA({ p: [0.22 * lz + 0.08, 0, -0.28 * lx], dy: -0.17, st: 0.8, s: [0.16, 0, 0], c: [0.1, 0, 0], ...A_TUCK, hd: 0.05 }), 1);
    // no ar: encolhe, pés sobem e ficam para trás da direção
    key(1, 0.17, mkA({ p: [0.28 * lz + 0.1, -0.15 * lx, -0.36 * lx], dy: -0.07, st: 0.6, s: [0.3, 0, -0.08 * lx], c: [0.16, 0, 0], ...A_TUCK,
      lfR: 0.2, lfL: 0.26, fxR: -0.1 * lx, fxL: -0.1 * lx, ff: -0.12 * lz, fzL: -0.12 * lz, hd: 0.1 }), 0);
    key(2, 0.29, mkA({ p: [0.12 * lz + 0.08, 0, -0.12 * lx], dy: -0.2, st: 1, s: [0.18, 0, 0], c: [0.1, 0, 0], ...A_TUCK, hd: 0.04 }), 0);
    key(3, 0.46, A_STANCE, 0);
  };
  // Golpe com deslocamento próprio: (dx,dz) direção no mundo, dist = metros até o contato (o corpo chega
  // no alvo no quadro do contato). Usado pelas respostas (contra-ataques) e pelo afundo/corte recuando.
  function dashStrike(k, dx, dz, dist, stp) {
    const n = Math.hypot(dx, dz) || 1;
    if (S.active) { S.active = false; haveOut = false; capShown = true; S.weight = 1; wVel = 0; }
    queued = 0;
    start(k, stp);
    const st = STRIKES[k];
    dashX = dx / n; dashZ = dz / n;
    dashSpan = st.tHit;
    dashPeak = (2 * Math.max(0, Math.min(dist || 0, 3.4))) / dashSpan; // integral de A·sin²(πt/T) em [0,T] = AT/2
    dashOn = true; dashMode = true;
    S.counterActive = !!st.counter;
    S.dashing = true;
  }
  // Contra-ataque (resposta): golpe forte e rápido; k = 3 (diagonal, padrão), 7 (estocada) ou 8 (corte alto).
  S.counter = function (dx, dz, dist, k) {
    dashStrike(k === 7 || k === 8 || k === 13 ? k : 3, dx, dz, dist, 3); // v16: 13 = resposta de mão
  };
  // v8: golpe do combo com deslocamento (afundo = estocada que cobre a distância; corte recuando = dist com
  // direção para trás). Conta como o passo stp do combo (o próximo aperto continua dali).
  S.dashAttack = function (k, dx, dz, dist, stp) {
    dashStrike(k >= 0 && k < STRIKES.length && !STRIKES[k].counter ? k : 4, dx, dz, dist, stp || 0);
    prevPicked = idx;
    // o combo continua do passo seguinte
  };
  // Levou golpe: (fx,fz) = direção no mundo DE ONDE veio o golpe (do corpo para o atacante).
  // v10: kind = o golpe que acertou (índice em STRIKES, ou o ataque do inimigo: 'alto' | 'estocada' | 'duplo' | 'finta').
  // Com kind, a reação é do tipo do golpe e entra sem mistura (pula direto na pose do impacto).
  S.hitReact = function (fx, fz, face, power, kind) {
    toLocal(fx, fz, face);
    const k = power == null ? 1 : power;
    begin('hit', 0.2, 0.2, 0, 0);
    // lado do golpe: torce e inclina para longe dele; de trás inverte o arco
    const tw = -lx * 0.35 * k, back = lz >= -0.3 ? 1 : -1;
    const type = HIT_TYPE[kind] || null;
    const h1 = key(0, type ? 0.03 : 0.075, A_HIT1, 1);
    h1[0] *= back * k; h1[6] *= back * k; h1[9] *= back * k;
    h1[7] += tw; h1[10] += tw; h1[2] += 0.2 * lx * k; h1[11] += 0.15 * lx * k;
    if (type === 'fura') {
      // estocada: dobra na cintura em volta da ponta, cabeça vem para frente
      h1[0] += 0.22 * back * k; h1[6] += 0.42 * back * k; h1[9] += 0.3 * back * k; h1[29] += 0.3; h1[3] -= 0.05 * k;
    } else if (type === 'alto') {
      // corte alto: cabeça e peito jogados para trás
      h1[6] -= 0.16 * back * k; h1[9] -= 0.22 * back * k; h1[29] -= 0.28 * k;
    } else if (type === 'lado') {
      // corte de lado: o tronco gira e tomba para longe do corte
      h1[7] += 1.3 * tw; h1[10] += 1.3 * tw; h1[8] += 0.16 * lx * k; h1[11] += 0.2 * lx * k;
    } else if (type === 'sobe') {
      // corte subindo: o corpo sobe na ponta dos pés e a cabeça vai para trás
      h1[3] += 0.05 * k; h1[9] -= 0.16 * back * k; h1[29] -= 0.22 * k;
    }
    const h2 = key(1, 0.24, A_HIT2, 0);
    h2[7] += 0.5 * tw; h2[10] += 0.5 * tw;
    key(2, 0.5, A_STANCE, 0);
    move(2, -fx, -fz, 2.4 * k, 0.12);
  };
  // tipo da reação por golpe do herói (STRIKES) e por ataque do inimigo
  const HIT_TYPE = { 0: 'alto', 1: 'lado', 2: 'sobe', 3: 'alto', 4: 'fura', 5: 'lado', 6: 'alto', 7: 'fura', 8: 'alto',
    alto: 'alto', estocada: 'fura', duplo: 'lado', finta: 'alto' };
  // v13: chute de frente (desequilibra o inimigo): recolhe o joelho, estica a perna com o corpo para trás e
  // volta ao en garde; a espada fica na guarda. ~0,5 s, contato aos 0,17 s.
  const A_KICK1 = mkA({ ...EG, st: 0.5, p: [-0.1, 0, 0], s: [-0.06, 0, 0], ff: 0.2, lfR: 0.4, hd: -0.03 });
  const A_KICK2 = mkA({ ...EG, st: 0.5, p: [-0.24, 0, 0], s: [-0.12, 0, 0], c: [-0.06, 0, 0], ff: 0.7, lfR: 0.36, hd: -0.08 });
  const A_KICK3 = mkA({ ...EG, st: 0.5, p: [-0.08, 0, 0], ff: 0.22, lfR: 0.16 });
  S.kick = function () {
    begin('kick', 0.3, 0.18, 0, 0);
    key(0, 0.1, A_KICK1, 1);
    key(1, 0.17, A_KICK2, 1);
    key(2, 0.3, A_KICK3, 0);
    key(3, 0.5, A_STANCE, 0);
  };
  // Desequilíbrio depois de ser aparado (inimigo): (fx,fz) = de onde veio a força.
  S.stagger = function (fx, fz, face, dur) {
    toLocal(fx, fz, face);
    const T = dur == null ? 0.95 : dur;
    begin('stagger', 0, 0.25, 0, 0);
    key(0, 0.1, A_STAG1, 1);
    key(1, 0.45, A_STAG2, 0);
    key(2, Math.max(0.6, T), A_STANCE, 0);
    move(2, -fx, -fz, 1.6, 0.2);
  };
  // Queda (fica no chão até reset()/outra ação). v8: variant 0 senta para trás (v5), 1 ajoelha e tomba,
  // 2 gira e cai de lado.
  S.down = function (fx, fz, face, variant) {
    toLocal(fx, fz, face);
    begin('down', 0, 0.3, 2, 0);
    if (variant === 1) {
      key(0, 0.1, A_HIT2, 1);
      key(1, 0.42, A_KNEEL1, 0);
      key(2, 0.85, A_KNEEL2, 2);
      move(2, -fx, -fz, 1.4, 0.15);
    } else if (variant === 2) {
      const a = key(0, 0.1, A_HIT1, 1);
      a[7] += 0.3; a[10] += 0.3;
      key(1, 0.38, A_TWIST1, 0);
      const b = key(2, 0.8, A_TWIST2, 2);
      b[2] += 0.2 * lx;
      move(2, -fx, -fz, 2.2, 0.2);
    } else {
      key(0, 0.09, A_HIT1, 1);
      key(1, 0.42, A_DOWN2, 0);
      const d3 = key(2, 0.78, A_DOWN3, 2);
      d3[1] += 0.25 * lx; d3[2] += 0.15 * lx;
      move(2, -fx, -fz, 2.6, 0.22);
    }
  };
  // v8: lâminas presas. Segura enquanto S.bindHeld; S.bindPush (-1..1) inclina o corpo (quem empurra mais
  // vai para a frente) e as lâminas tremem um pouco (o tremor é por tempo, igual em qualquer FPS).
  S.bind = function () {
    if (actK === 'bind') return;
    begin('bind', 0.1, 0.22, 4, 0);
    key(0, 0.12, A_BIND, 1);
  };
  // v8: guarda quebrada (postura acabou ou levou batida na lâmina): braço da espada jogado para fora e
  // para trás, recua. (fx,fz) = de onde veio a força. Dura ~0.55 s; quem chama decide o que pode nesse tempo.
  S.guardBreak = function (fx, fz, face) {
    toLocal(fx || 0, fz || 1, face);
    begin('broken', 0.2, 0.2, 0, 0);
    key(0, 0.08, A_STAG1, 1);
    key(1, 0.3, A_STAG2, 0);
    key(2, 0.55, A_GUARD, 0);
    if (fx != null && (fx !== 0 || fz !== 0)) move(2, -fx, -fz, 2.4, 0.14);
  };
  // Inimigo prepara o golpe k (0..2) e segura a preparação até trigger(k). Começa da pose da tela.
  S.windup = function (k, dur) {
    begin('windup', 0.25, 0.15, 3, 0);
    const w = key(0, dur == null ? 0.22 : dur, STRIKES[k].wind, 1);
    windTweak(w, k);
  };
  // espada mais alta que a preparação do golpe (a ameaça lê de longe); o trigger(k) depois
  // gira só ~0.25 rad até a preparação de verdade, então a antecipação não estica.
  // Estocada: em vez de subir, a ponta recua mais (o braço puxa para trás).
  function windTweak(w, k) {
    if (STRIKES[k].thrust) { w[13] += 0.15; w[10] -= 0.1; w[29] = 0.02; return; }
    w[12] -= 0.22; w[15] -= 0.12; w[3] -= 0.02; w[29] = -0.04;
  }
  // v8 (inimigo): FINTA. Da preparação, faz meio golpe com uma batida do pé da frente e volta para a
  // preparação (segura até trigger(k)). Lê como "vai!" mas a lâmina não chega.
  S.feint = function (k) {
    begin('windup', 0.25, 0.15, 3, 0);
    const st = STRIKES[k];
    const a = key(0, 0.09, st.wind, 1);
    for (let i = 0; i < NCH; i++) a[i] += 0.4 * (st.cont[i] - st.wind[i]);
    a[23] += 0.14; a[3] -= 0.04;
    const b = key(1, 0.3, st.wind, 0);
    windTweak(b, k);
  };
  // Para qualquer ação/golpe já (volta à locomoção sem mistura). Para reset.
  S.clear = function () {
    cancelStrike(); actK = null; aW = 0; mvK = 0; S.action = null; haveShown = false; stW = 0; stWt = 0; guardLine = null; lineFromT = 1;
    S.bindHeld = false; S.bindPush = 0; S.spinAngle = 0; S.spinning = false; S.dashing = false; S.strikeIndex = -1;
    S.moveVel.x = 0; S.moveVel.z = 0;
  };

  // ---- postura de luta (inimigos) ----
  // S.setStance(peso alvo 0..1, vx, vz local m/s): pés dão passinhos de lado/frente/trás no ritmo
  // da distância andada (sem patinar), o corpo fica de frente para o oponente.
  let stW = 0, stWt = 0, svx = 0, svz = 0, svxT = 0, svzT = 0, sPh = 0, sAmp = 0, sClock = 0;
  const STRIDE = 0.56;
  S.setStance = function (w, vx, vz) { stWt = w; svxT = vx || 0; svzT = vz || 0; };
  S.stanceWeight = 0;
  // v10: fração da postura aplicada em bacia/pernas (1 = inimigos). O herói usa a postura só como en garde
  // por cima do andar: andando, as pernas são da locomoção; parado, a base do en garde (peso no pé de trás).
  S.stanceLegs = 1;
  S.stanceTiming = true; // v10: false = esta postura não existia na v9 (en garde do herói): fora da sombra de tempo
  S.parryLine = null; // v10: linha do golpe que vem ('dentro' | 'fora' | 'cima' | 'baixo') ou null

  S.update = function (dt) {
    if (!(dt > 0)) dt = 0;
    strikeUpdate(dt);
    // dash do contra-ataque (no mundo)
    let vx = 0, vz = 0;
    if (dashOn) {
      if (S.active && dashMode && tau < dashSpan) {
        const sn = Math.sin((Math.PI * tau) / dashSpan);
        vx += dashX * dashPeak * sn * sn; vz += dashZ * dashPeak * sn * sn;
      } else dashOn = false;
    }
    if (!S.active) dashMode = false;
    S.counterActive = S.active && !!STRIKES[idx].counter;
    S.dashing = S.active && dashOn;
    // giro: uma volta inteira entre o fim da preparação e o fim do follow-through (o combate põe na face)
    const stS = STRIKES[idx];
    if (S.active && stS.spin) {
      const u = clamp01((tau - stS.T[1]) / (stS.T[3] - stS.T[1]));
      S.spinAngle = -2 * Math.PI * smooth(u);
      S.spinning = tau < stS.T[3] + 0.02;
    } else { S.spinAngle = 0; S.spinning = false; }
    if (actK !== null) {
      aT += dt;
      S.actionT = aT;
      // v10: guarda segurada e a linha do golpe mudou (ex.: o ataque começou depois de levantar a guarda, ou o
      // 2º golpe do duplo vem pelo outro lado): a chave da guarda passa para a pose da nova linha em ~0.14 s.
      // Só muda a pose; tempos, nome e duração da ação continuam os mesmos.
      if (actK === 'guard') {
        const nl = LINES[S.parryLine] ? S.parryLine : null;
        if (nl && nl !== guardLine) { lineFrom.set(keyP[0]); guardLine = nl; lineFromT = 0; }
        if (lineFromT < 1) {
          lineFromT = Math.min(1, lineFromT + dt / 0.14);
          const G = LINES[guardLine].G, u = smoother(lineFromT), kp = keyP[0];
          for (let i = 0; i < NA; i++) kp[i] = lineFrom[i] + (G[i] - lineFrom[i]) * u;
        }
      }
      if (actK === 'bind') {
        // tremor das lâminas presas e inclinação de quem empurra (escreve na chave, sem alocar)
        const kp = keyP[0], bp = S.bindPush;
        kp.set(A_BIND);
        kp[9] += 0.12 * bp; kp[6] += 0.06 * bp; kp[3] -= 0.03 * Math.abs(bp); kp[23] += 0.08 * bp;
        kp[12] += 0.045 * Math.sin(aT * 41); kp[13] += 0.03 * Math.sin(aT * 29 + 1); kp[17] += 0.04 * Math.sin(aT * 53 + 2);
      }
      const tEnd = keyT[nKeys - 1];
      const holding = aT < aMinT || aHold === 2 || aHold === 3 || (aHold === 1 && S.guardHeld) || (aHold === 4 && S.bindHeld);
      if (aT >= tEnd && !holding) {
        // tempo exato desde a soltura (não "um quadro inteiro"): igual em 30 ou 120 fps
        aOut = aOut === 0 ? Math.min(dt, aT - Math.max(tEnd, aMinT)) : aOut + dt;
        aW = 1 - smoother(clamp01(aOut / aOutT));
        if (aOut >= aOutT) { actK = null; aW = 0; S.action = null; }
      } else { aOut = 0; aW = 1; }
      // deslocamento da ação
      if (mvK === 1 && aT < mvT) {
        const v = mvA * Math.sin((Math.PI * aT) / mvT);
        vx += mvX * v; vz += mvZ * v;
      } else if (mvK === 2) {
        const v = mvA * Math.exp(-aT / mvT);
        if (v > 0.02) { vx += mvX * v; vz += mvZ * v; }
      }
      S.moveScale = Math.min(S.moveScale, 1 - (1 - aMs) * aW);
    }
    S.moveVel.x = vx; S.moveVel.z = vz;
    // postura: peso e velocidade com aproximação exponencial (igual em qualquer FPS)
    const ks = 1 - Math.exp(-7 * dt), kv = 1 - Math.exp(-9 * dt);
    stW += (stWt - stW) * ks;
    if (stW < 0.002 && stWt === 0) stW = 0;
    svx += (svxT - svx) * kv; svz += (svzT - svz) * kv;
    const sp = Math.hypot(svx, svz);
    sPh = (sPh + (sp * dt) / STRIDE) % 1;
    sAmp += (Math.min(1, sp / 0.35) - sAmp) * (1 - Math.exp(-10 * dt));
    sClock += dt;
    S.stanceWeight = stW;
  };

  // canais -> quaternions das juntas (mesma tradução do golpe) + pernas por IK
  function poseQuats(c, rig, outQ, outPel) {
    const E = euls;
    E[0][0] = c[0]; E[0][1] = c[1]; E[0][2] = c[2];
    E[1][0] = c[6]; E[1][1] = c[7]; E[1][2] = c[8];
    E[2][0] = c[9]; E[2][1] = c[10]; E[2][2] = c[11];
    E[3][0] = -0.55 * (c[0] + c[6] + c[9]) + 0.06 + c[29];
    E[3][1] = -0.6 * (c[1] + c[7] + c[10]);
    E[3][2] = -0.5 * (c[2] + c[8] + c[11]);
    E[4][0] = c[12]; E[4][1] = c[13]; E[4][2] = c[14];
    E[5][0] = Math.min(0, c[15]); E[5][1] = c[16]; E[5][2] = 0;
    E[6][0] = c[17]; E[6][1] = 0; E[6][2] = c[18];
    E[7][0] = c[19]; E[7][1] = c[20]; E[7][2] = c[21];
    E[8][0] = Math.min(0, c[22]); E[8][1] = 0; E[8][2] = 0;
    outPel.set(0, rig.rest.pelvisY + c[3], c[4]);
    mPel.compose(outPel, qTmp.setFromEuler(eul.set(c[0], c[1], c[2])), one);
    mInv.copy(mPel).invert();
    const s = c[5];
    footR.set(BASE.xR - 0.03 * s + c[26], 0.05 + c[24], BASE.zR - 0.04 * s + c[23]);
    footL.set(BASE.xL + 0.03 * s + c[27], 0.05 + c[25], BASE.zL - 0.13 * s + c[28]);
    legIK(-1, footR, legR);
    legIK(1, footL, legL);
    const pp = c[0];
    E[9][0] = legR[0]; E[9][1] = 0; E[9][2] = legR[1];
    E[10][0] = legR[2]; E[10][1] = 0; E[10][2] = 0;
    E[11][0] = -(pp + legR[0] + legR[2]); E[11][1] = BASE.yawR; E[11][2] = -legR[1];
    E[12][0] = legL[0]; E[12][1] = 0; E[12][2] = legL[1];
    E[13][0] = legL[2]; E[13][1] = 0; E[13][2] = 0;
    E[14][0] = -(pp + legL[0] + legL[2]); E[14][1] = BASE.yawL * (1 - 0.4 * s); E[14][2] = -legL[1];
    for (let j = 0; j < NJ; j++) outQ[j].setFromEuler(eul.set(E[j][0], E[j][1], E[j][2]));
  }

  // pé da postura: apoio (anda para trás no ritmo do corpo) e balanço (volta pela frente, sobe)
  let fo = 0, fl = 0;
  function shuffleFoot(p) {
    const A = STRIDE / 4;
    if (p < 0.5) { fo = A * (1 - 4 * p); fl = 0; }
    else { const u = (p - 0.5) / 0.5; fo = -A + 2 * A * smooth(u); fl = 0.06 * Math.sin(Math.PI * u); }
  }

  function stanceLayer(rig) {
    if (stW <= 0) return;
    chA.set(A_STANCE);
    const sp = Math.hypot(svx, svz);
    const dx = sp > 1e-4 ? svx / sp : 0, dz = sp > 1e-4 ? svz / sp : 0;
    shuffleFoot(sPh);
    chA[26] += dx * fo * sAmp; chA[23] += dz * fo * sAmp; chA[24] += fl * sAmp;
    shuffleFoot((sPh + 0.5) % 1);
    chA[27] += dx * fo * sAmp; chA[28] += dz * fo * sAmp; chA[25] += fl * sAmp;
    // respiração e inclinação na direção do passo
    chA[9] += 0.018 * Math.sin(sClock * 2.3);
    chA[3] += -0.012 * sAmp * Math.abs(Math.sin(Math.PI * 2 * sPh));
    chA[2] += -0.05 * dx * sAmp; chA[0] += 0.05 * dz * sAmp;
    poseQuats(chA, rig, qA, pelA);
    if (S.stanceTiming) {
      // sombra de tempo: a postura da v9 (com a mesma respiração)
      for (let i = 9; i < 22; i++) chT[i] = A_STANCE_OLD[i];
      chT[9] += 0.018 * Math.sin(sClock * 2.3);
      for (let k = 0; k < NT; k++) qT[k].slerp(tq(chT, k, qTSt[k]), stW);
    }
    const wLo = stW * S.stanceLegs;
    for (let j = 0; j < NJ; j++) {
      if (j === J_SHL) {
        // ombro livre em 2 etapas: andar -> braço solto (pendurado) -> levantado. Cada etapa gira < 2 rad, então a
        // mistura nunca passa pelo meio caminho de 180° (onde o slerp troca de lado e o braço pula).
        const q = rig.shoulderL.quaternion;
        q.slerp(qHang, Math.min(1, 2 * stW));
        if (stW > 0.5) q.slerp(qA[j], 2 * stW - 1);
        continue;
      }
      rig[JOINTS[j][0]].quaternion.slerp(qA[j], JOINTS[j][1] === 'up' ? stW : wLo);
    }
    rig.pelvis.position.lerp(pelA, wLo);
    // mão livre solta (sai da mão atrás das costas do andar)
    if (rig.wristL) rig.wristL.quaternion.slerp(qFreeHand, stW);
  }
  const qFreeHand = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.35, 0, 0.15, 'XYZ'));
  const qHang = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0, 0.12, 'XYZ'));
  const J_SHL = JOINTS.findIndex((j) => j[0] === 'shoulderL');

  function actionLayer(rig) {
    if (actK === null && aW <= 0) return;
    if (capAct) {
      for (let k = 0; k < NT; k++) qTCapA[k].copy(haveShown ? qTShown[k] : qT[k]);
      for (let j = 0; j < NJ; j++) qCapA[j].copy(haveShown ? qShown[j] : rig[JOINTS[j][0]].quaternion);
      pelCapA.copy(haveShown ? pelShown : rig.pelvis.position);
      capAct = false;
    }
    // em que chave estamos
    let k = 0;
    while (k < nKeys - 1 && aT >= keyT[k]) k++;
    const t0 = k === 0 ? 0 : keyT[k - 1], t1 = keyT[k];
    const u = ease(keyE[k], clamp01((aT - t0) / Math.max(1e-4, t1 - t0)));
    if (k === 0) {
      poseQuats(keyP[0], rig, qA, pelA);
      for (let j = 0; j < NJ; j++) qA[j].copy(qTmp.copy(qCapA[j]).slerp(qA[j], u));
      pelA.copy(vTmp.copy(pelCapA).lerp(pelA, u));
    } else {
      const a = keyP[k - 1], b = keyP[k];
      for (let i = 0; i < NA; i++) chA[i] = a[i] + (b[i] - a[i]) * u;
      poseQuats(chA, rig, qA, pelA);
    }
    for (let j = 0; j < NJ; j++) rig[JOINTS[j][0]].quaternion.slerp(qA[j], aW);
    rig.pelvis.position.lerp(pelA, aW);
    // sombra de tempo: as mesmas chaves com as poses da v9
    if (k === 0) {
      const a0 = keyLeg[0] || keyP[0];
      for (let t = 0; t < NT; t++) { tq(a0, t, qTA[t]); qTA[t].copy(qTmp.copy(qTCapA[t]).slerp(qTA[t], u)); }
    } else {
      const a = keyLeg[k - 1] || keyP[k - 1], b = keyLeg[k] || keyP[k];
      for (let i = 9; i < 22; i++) chT[i] = a[i] + (b[i] - a[i]) * u;
      for (let t = 0; t < NT; t++) tq(chT, t, qTA[t]);
    }
    for (let t = 0; t < NT; t++) qT[t].slerp(qTA[t], aW);
  }

  // escreve a pose. Roda DEPOIS de L.pose (que já escreveu a pose de andar).
  S.pose = function (rig /* , dt */) {
    for (let t = 0; t < NT; t++) qT[t].copy(rig[JOINTS[TJ[t]][0]].quaternion);
    stanceLayer(rig);
    strikePose(rig);
    actionLayer(rig);
    // grava o que ficou na tela (ponto de partida exato da próxima ação/golpe)
    for (let j = 0; j < NJ; j++) qShown[j].copy(rig[JOINTS[j][0]].quaternion);
    pelShown.copy(rig.pelvis.position);
    for (let t = 0; t < NT; t++) qTShown[t].copy(qT[t]);
    haveShown = true;
  };
  return S;
}
