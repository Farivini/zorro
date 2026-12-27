// Locomoção do mascarado: andar / correr / parado, corpo inteiro e fluido.
// Contrato em ../CONTRATO.md. ES module puro, sem imports: THREE chega por parâmetro.
//
// Ideia geral
// - update(): física simples do personagem (velocidade com mola criticamente amortecida, giro com velocidade
//   angular limitada) + PLANEJADOR DE PASSOS. Cada pé é um alvo no espaço do root: no apoio ele fica preso
//   ao chão (anda para trás exatamente na velocidade do corpo e gira junto com o mundo quando o corpo vira),
//   no balanço ele voa por uma curva Hermite até o próximo ponto de apoio. O relógio do ciclo avança com a
//   DISTÂNCIA percorrida, então os pés não patinam.
// - pose(): IK de duas juntas (quadril/joelho) coloca o tornozelo exatamente no alvo do pé; tornozelo deixa
//   o pé plano (ou com calcanhar levantado no fim do apoio). Todo o resto é por molas amortecidas:
//   inclinação, assentamento na parada, contra-rotação, braços com atraso, espada com inércia,
//   chapéu com mola, cabeça estabilizada que olha para onde vai virar, idle respirando.
// Tudo é integrado em subpassos de no máximo 1/120 s, então o resultado é igual a 30, 60 ou 120 fps.
//
// v5: terceiro nível, SPRINT (~6,5 m/s): input.run com o joystick cheio (|m| > ~0,85) ou input.sprint.
// O peso do sprint (sW) sai da VELOCIDADE real (não do botão), então andar→correr→sprint é contínuo.
// Com sW = 0 todas as contas são exatamente as da v4 (andar e correr não mudam).
// No sprint: tronco inclinado para a frente (~0,36 rad somando quadril/coluna/peito), cabeça compensa
// para olhar à frente, passada longa e quadril mais baixo, calcanhar sobe atrás, braço livre bombeando
// com o cotovelo a ~90°, braço da espada leva a lâmina para trás rente ao corpo, curva mais aberta
// (velocidade de giro menor) e aceleração mais pesada.
// Também na v5: update() aceita ctx.air (no ar: mantém o impulso, não acelera nem dá passos) e
// ctx.lock (outro sistema controla o corpo: devolve velocidade 0 e não mexe nas pernas), L.setVel(),
// e expõe L.speed, L.gaitLevel (0 parado .. 1 andar .. 2 correr .. 3 sprint, contínuo) e L.lean.

// v8: contador de instâncias (semente automática de variação dos guardas)
let _instances = 0;

export function createLocomotion(THREE, opts) {
  // ---------------------------------------------------------------------------------------------
  // Parâmetros (todos ajustáveis em L.params depois de criar)
  // ---------------------------------------------------------------------------------------------
  const P = Object.assign(
    {
      walkSpeed: 2.6, // m/s com o joystick no máximo... vezes fullStick
      runSpeed: 5.0, // m/s com input.run
      fullStick: 1.1, // joystick todo (ou teclado) anda um pouco acima de walkSpeed ("quase correr")
      deadZone: 0.12, // zona morta do joystick
      slowStick: 0.22, // fração da velocidade logo depois da zona morta (andar devagar)
      accelW: 12, // rigidez da mola de velocidade ao acelerar andando (~0.3 s até o alvo; v4: 15→12, arranque mais calmo)
      accelRunW: 11, // ao acelerar para correr (mais pesado, ~0.35 s)
      brakeW: 18, // ao frear (um pouco mais rápido)
      turnMax: 10, // rad/s máx. andando/parado
      turnMaxRun: 7.5, // rad/s máx. correndo
      turnGain: 12, // quanto o erro de ângulo vira velocidade angular
      turnResp: 25, // quão rápido a velocidade angular chega no alvo (inércia do giro)
      turnSlow: 0.65, // em giro de 180° a velocidade alvo cai até (1 - turnSlow)
      spinSlide: 0.7, // giro rápido: fração do giro que o pé de apoio acompanha (pivô); 0 = sempre preso
      // passada
      strideBase: 0.7, // v4: 0.58→0.70, passo mais longo e calmo
      // comprimento do CICLO (2 passos) = strideBase + strideK * velocidade (+ strideRun correndo)
      strideK: 0.27,
      strideRun: 0.2,
      dutyWalk: 0.54, // fração do ciclo com o pé no chão andando
      dutyRun: 0.36, // correndo (tem fase de voo)
      maxSwing: 0.32, // s: um passo nunca demora mais que isso no ar
      liftWalk: 0.06, // altura do pé no balanço (v4: 0.085→0.06, pé rente ao chão)
      liftRun: 0.17,
      footWidth: 0.09, // meia distância lateral dos pés andando (v4: 0.115→0.09, quase numa linha)
      footWidthRun: 0.075,
      idleWidth: 0.15, // (legado; o parado usa idleXR/idleXL)
      toeOut: 0.18, // rad, abertura dos pés andando
      // parado (v4): pé direito à frente, pé esquerdo atrás virado para fora, peso atrás
      idleXR: -0.12,
      idleXL: 0.14,
      idleZR: 0.1, // pé direito ~0.15 m à frente do esquerdo
      idleZL: -0.05,
      idleYawR: -0.08,
      idleYawL: 0.5, // rad, pé de trás virado para fora
      idleBackZ: -0.025, // quadril recua (peso no pé de trás)
      idleBackX: 0.022, // e vai um pouco para cima do pé esquerdo
      ankleH: 0.05, // altura do tornozelo com o pé plano
      reach: 0.995, // fração da perna esticada permitida (limita a altura do quadril)
      // corpo
      crouchWalk: 0.01, // v4: 0.02→0.01
      // quanto o quadril abaixa andando
      crouchRun: 0.05,
      runBob: 0.045, // compressão no apoio correndo
      swayWalk: 0.02, // balanço lateral do quadril (v4: 0.032→0.02)
      twistK: 0.22, // giro do quadril por diferença de pés (v4: 0.16→0.22)
      leanSpeed: 0.015, // rad por m/s de inclinação para frente (v4: 0.03→0.015, tronco ereto)
      leanRun: 0.08, // extra correndo (v4: 0.12→0.08)
      chestOpen: -0.06, // peito aberto: inclinação fixa do chest para trás (pescoço compensa)
      chinUp: -0.04, // queixo levemente erguido
      leanAccel: 0.014, // rad por m/s² (acelerando)
      leanBrake: 0.008, // rad por m/s² (freando, para trás)
      inertiaK: 0.6, // empurrão do tronco de cima pela desaceleração (assentamento com overshoot)
      curveLean: 0.045, // rad por (m/s * rad/s) para dentro da curva
      armWalk: 0.4, // balanço do braço esquerdo por metro de diferença entre pés
      armRun: 0.75,
      swordArm: 0.08, // balanço do braço da espada (v4: 0.14→0.08)
      bladeWalk: -0.62, // v4: −0.95→−0.62 (com −0.55 a ponta descia a 5 cm do chão no passo; −0.62 fica ≥ 10 cm)
      // inclinação total da lâmina (neg = ponta para frente); a lâmina é longa (1.08 m), a ponta precisa ficar acima do chão
      bladeRun: -0.6, // correndo
      hatW: 13, // mola do chapéu
      hatZeta: 0.28,
      hatAccel: 1.1, // quanto a aceleração para frente/trás joga o chapéu
      hatLat: 1.4, // quanto a curva/balanço lateral joga o chapéu
      hatTwist: 0.06, // atraso do chapéu no giro
      breathPeriod: 3.6,
      // mão esquerda atrás das costas (v4): Euler do ombro [x, y, z], cotovelo x, pulso [x, z]
      // (ângulos achados por busca numérica: mão no meio da lombar, cotovelo para fora e para trás)
      backArm: [0.38, -1.75, 0.05, -1.3, 0.1, 0.35],
      backHand: 1, // 0 desliga
      // pontas soltas (faixa, máscara): pêndulo com mola
      swingAccel: 0.6, // quanto a aceleração do pivô empurra a ponta
      swingDrag: 1.1, // arrasto do ar (m/s² por m/s): pontas vão para trás com a velocidade
      swingZeta: 0.4, // amortecimento (baixo = balança mais)
      backHandOff0: 2.15, // m/s: começa a soltar a mão (acima do andar com o joystick todo)
      backHandOff1: 3.1, // m/s: braço já balança normal
      // ---- sprint (v5) ----
      sprintSpeed: 6.5, // m/s no sprint
      sprintStick0: 0.8, // magnitude do joystick (com run) onde o sprint começa a entrar...
      sprintStick1: 0.92, // ...e onde já é sprint inteiro (o alvo de velocidade sobe contínuo entre os dois)
      accelSprintW: 5,
      brakeSprintW: 9, // mola de freada quando a velocidade está acima da corrida // mola de velocidade mais mole ao acelerar para o sprint (pico ~10 m/s², ~1 s de 0 a 6,5)
      turnMaxSprint: 3.2, // rad/s máx. no sprint (raio de curva ~2 m a 6,5 m/s: curva aberta)
      strideSprint: 0.75, // m a mais no ciclo (passada longa)
      dutySprint: 0.3, // fração do ciclo no chão (voo maior)
      maxSwingSprint: 0.4, // s máx. no ar por passo no sprint
      liftSprint: 0.3, // calcanhar sobe atrás no balanço
      swingTanSprint: 0.45, // fração da tangente Hermite no balanço (menos chute para trás e para a frente)
      footWidthSprint: 0.06,
      crouchSprint: 0.1, // quadril mais baixo
      runBobSprint: 0.035,
      leanSprint: 0.2, // rad a mais de inclinação (o chestOpen some no sprint): total ~0,36
      leanMax: 0.55, // teto da inclinação para a frente (com aceleração)
      headSprint: 0.25, // quanto a cabeça compensa a mais no sprint (olha à frente)
      armSprint: 1.05, // bombeio do braço livre
      armSprintMax: 1.15, // amplitude máx. (rad) do ombro livre
      elbowSprint: -0.35, // cotovelo livre dobra mais (→ ~-1,75 rad no total)
      swordShSprint: 0.12, // ombro da espada: um pouco para trás do vertical
      swordElSprint: -1.35, // cotovelo da espada dobrado: mão na frente do quadril
      bladeSprint: 1.62, // lâmina quase horizontal apontando para TRÁS, rente ao lado do corpo
      bladeFlick: 0.85, // na transição a lâmina abre para fora (z do pulso) para a ponta não raspar o chão
      // ---- molejo (v8): movimento secundário, sobreposição de ação, peso ----
      // Tudo aqui SOMA por cima da pose da v7 através de molas (dt, subpassos ≤ 1/120 s). mol = 0 volta à v7
      // (exceto twistK/swayWalk/curveLean, que foram retocados direto).
      mol: 1,
      // impacto do pé: ao pousar, o quadril leva um "empurrão" para baixo (Δv) e a mola devolve
      impactK: 0.24, // Δv (m/s) por m/s de velocidade do corpo
      impactRun: 0.4, // fração do impacto correndo (a corrida já tem o runBob)
      impactW: 15,
      impactZ: 0.72,
      spineFlex: 3.0, // rad por m de compressão: a coluna dobra um pouco junto com o quadril
      chestFlex: 3.0, // o peito segue a compressão com ATRASO (mola própria) => onda subindo pelo corpo
      chestLagW: 10,
      chestLagZ: 0.36,
      // cabeça: compensa o tronco com uma mola (pequeno atraso: ela "é carregada" e depois se acerta)
      headLagW: 14,
      headLagZ: 0.62,
      headComp: 0.86, // fração do giro do tronco que pescoço+cabeça desfazem (v7: 0,8 instantâneo)
      // contra-rotação dos ombros (mundo) contra o quadril, com atraso
      counterK: 0.55, // andando: ombros giram 0,55 × o quadril, ao contrário
      counterRun: 0.95, // correndo
      counterW: 9,
      counterZ: 0.5,
      omegaLead: 0.05, // rad por rad/s: o peito entra na curva antes do quadril
      leadChest: 0.24, // quanto o peito acompanha o olhar (para onde vai virar) antes do corpo
      // báscula do quadril (cai do lado do pé no ar), com mola
      rollK: 0.068,
      rollW: 13,
      rollZ: 0.6,
      // antebraço com inércia: o cotovelo abre/fecha atrasado quando o ombro acelera
      foreLag: 0.15,
      foreW: 13,
      foreZ: 0.33,
      // assentamento ao parar: o quadril cede e volta, respiro (inspira abrindo o peito, solta)
      settleK: 0.14, // Δv (m/s) por m/s da velocidade antes de parar
      settleW: 7,
      settleZ: 0.45,
      sighTime: 2.1, // s do respiro depois de parar
      sighChest: 0.045, // rad: peito abre na inspiração (e cede metade disso ao soltar)
      settleDelay: 0.3, // s depois de parar até o passinho de ajuste (v7: 0,15)
      // antecipação ao arrancar: quadril carrega (afunda um pouco) antes de ir
      antK: 0.3, // Δv (m/s)
      antW: 13,
      antZ: 0.7,
      pivotCrouch: 0.022, // m que o quadril baixa girando no lugar (joelhos soltos para pivotar)
      // variação por instância (guardas): 0 = nenhuma. Sem opts.vary, rigs com rig.look (guardas) ganham 1.
      vary: null,
      seed: null,
    },
    opts || {}
  );
  // v8: retoques diretos (mais quadril, mais peso): eram 0.22 / 0.02 / 0.045
  if (!opts || opts.twistK == null) P.twistK = 0.3;
  if (!opts || opts.swayWalk == null) P.swayWalk = 0.026;
  if (!opts || opts.curveLean == null) P.curveLean = 0.052;

  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // mínimo suave (sempre <= min(a,b))
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  // mola de 2ª ordem (semi-implícita). w = frequência (rad/s), z = amortecimento, f = força externa
  const S = (x) => ({ x: x || 0, v: 0, a: 0 });
  function spr(s, target, w, z, h, f) {
    const a = w * w * (target - s.x) - 2 * z * w * s.v + (f || 0);
    s.a = a;
    s.v += a * h;
    s.x += s.v * h;
  }
  // aleatório determinístico (olhares do idle)
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  // v8: variação por instância. VR = multiplicadores/offsets do jeito de andar de cada um.
  // Identidade para o herói (sem opts.seed/vary e sem rig.look): nada muda.
  const VR = { stride: 1, twist: 1, counter: 1, bounce: 1, arm: 1, posture: 0, tilt: 0, breath: 1, breathPh: 0, settle: 1, sway: 1 };
  const instanceNo = _instances++;
  let varied = false;
  function applyVariation(sd, amt) {
    varied = true;
    if (!(amt > 0)) return;
    // gerador próprio (mulberry32), só no momento da criação (sem alocação por quadro)
    let a = (sd * 2654435761) >>> 0;
    const r = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const u = () => (r() * 2 - 1) * amt; // -amt..amt
    VR.stride = 1 + 0.07 * u(); // passada mais curta/longa (cadência diferente)
    VR.twist = 1 + 0.3 * u(); // gingado do quadril
    VR.counter = 1 + 0.25 * u();
    VR.bounce = 1 + 0.35 * u(); // quanto "pisa pesado"
    VR.arm = 1 + 0.25 * u();
    VR.posture = 0.045 * u(); // + = mais curvado para a frente, - = peito estufado
    VR.tilt = 0.05 * u(); // cabeça um pouco de lado
    VR.breath = 1 + 0.18 * u();
    VR.breathPh = r() * 6.283;
    VR.settle = 1 + 0.4 * u();
    VR.sway = 1 + 0.3 * u();
    seed = (1234567 + sd * 7919) >>> 0; // olhares do idle em outros momentos
    glanceTimer = 0.6 + r() * 3;
  }

  // ---------------------------------------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------------------------------------
  const L = { face: 0, speed: 0, gaitLevel: 0, lean: 0, params: P };
  const sp = S(0); // velocidade sem o lunge (mola)
  let omega = 0; // velocidade angular atual (rad/s)
  let alpha = 0; // aceleração angular (para o chapéu)
  let aFwd = 0; // aceleração para frente (m/s²), suavizada
  let prevTotal = 0;
  let wantDiff = 0; // erro de ângulo para onde o joystick aponta (cabeça olha antes)
  let hasInput = false;
  let time = 0;

  let phase = 0; // relógio do ciclo de passos (sem limite, em ciclos)
  // v8: eventos para o movimento secundário (a pose consome uma vez => independente de FPS)
  let impactQ = 0; // Δv acumulado de pés que pousaram desde a última pose
  let startQ = 0; // arrancada a partir do parado (0..1)
  let wasInput = false;
  let idleCool = 0; // espera entre passinhos de ajuste parado

  // pés: lado R = -1 (x negativo), L = +1. offset de fase: R 0, L 0.5
  function mkFoot(side, off) {
    const f = {
      side,
      off,
      x: side < 0 ? P.idleXR : P.idleXL,
      z: side < 0 ? P.idleZR : P.idleZL,
      yaw: 0,
      pitch: 0,
      lift: 0,
      planted: true,
      u: 0, // progresso do balanço 0..1
      kind: 0, // 0 = passo do ciclo, 1 = passinho de ajuste parado, 2 = passo de emergência andando
      x0: 0,
      z0: 0,
      yaw0: 0,
      p0: 0,
      lastN: 0,
      y: 0, // altura final do tornozelo (calculada)
    };
    f.yaw = idleYaw(f);
    return f;
  }
  // base parada (v4): pé direito à frente quase reto, pé esquerdo atrás aberto para fora (+x)
  function idleYaw(f) {
    return f.side < 0 ? P.idleYawR : P.idleYawL;
  }
  function idleZ(f) {
    return f.side < 0 ? P.idleZR : P.idleZL;
  }
  function idleX(f) {
    return f.side < 0 ? P.idleXR : P.idleXL;
  }
  const feet = [mkFoot(-1, 0), mkFoot(1, 0.5)];
  const [footR, footL] = feet;

  // mistura parado/andar/correr (atualizada no update)
  let mW = 0; // 0 parado .. 1 andando
  let rW = 0; // 0 andando .. 1 correndo
  let sW = 0; // 0 correndo .. 1 sprint (v5; sai da velocidade real)

  const stride = (v) => (P.strideBase + P.strideK * v + P.strideRun * rW + P.strideSprint * sW) * VR.stride;
  const duty = () => lerp(lerp(P.dutyWalk, P.dutyRun, rW), P.dutySprint, sW);
  const frac = (x) => x - Math.floor(x);

  // alvo de pouso do pé (no espaço do root) — recalculado a cada quadro durante o balanço
  function landTarget(f, v, rateU, out) {
    const beta = duty();
    const Lc = stride(v);
    // fase em que o pé vai pousar, e quanto de apoio terá até levantar de novo
    const tRem = (1 - f.u) / Math.max(rateU, 1e-3);
    const pLand = frac(phase + f.off) + (tRem * v) / Lc;
    let dP = frac(beta - pLand);
    if (dP < 0.12) dP += 1;
    let zG = (Lc * dP) / 2; // centraliza o apoio sob o quadril
    zG = clamp(zG, -0.1, 0.62);
    // v8: passo de emergência (fora do ritmo) não estica a perna lá na frente: com o outro pé ainda atrás
    // o quadril afundava ~15 cm. Pousa perto e o ritmo normal segue.
    if (f.kind === 2) zG = Math.min(zG, 0.15 + 0.15 * v);
    const xG = f.side * lerp(lerp(P.footWidth, P.footWidthRun, rW), P.footWidthSprint, sW);
    const yawG = f.side * P.toeOut * 0.35 * (1 - rW) + clamp(omega * 0.04, -0.3, 0.3);
    const k = f.kind === 1 ? 0 : sstep(0.0, 0.9, v) * mW;
    out.x = lerp(idleX(f), xG, k);
    out.z = lerp(idleZ(f), zG, k);
    out.yaw = lerp(idleYaw(f), yawG, k);
    return out;
  }
  const tgt = { x: 0, z: 0, yaw: 0 };

  function startSwing(f, kind) {
    f.planted = false;
    f.u = 0;
    f.kind = kind;
    f.x0 = f.x;
    f.z0 = f.z;
    f.yaw0 = f.yaw;
    f.p0 = f.pitch;
  }

  // desconforto de um pé plantado (>1 = precisa dar um passinho)
  function discomfort(f, tight) {
    if (tight) {
      return Math.max(
        Math.abs(f.z - idleZ(f)) / 0.15,
        Math.abs(f.x - idleX(f)) / 0.09,
        Math.abs(wrapA(f.yaw - idleYaw(f))) / 0.38
      );
    }
    // andando: só casos extremos (giros bruscos, etc.)
    return Math.max(
      f.z < -0.72 ? 2 : f.z > 0.7 ? 2 : 0,
      Math.abs(f.x - f.side * P.footWidth) / 0.22,
      f.x * f.side < 0.02 ? 2 : 0,
      Math.abs(wrapA(f.yaw)) / 0.75
    );
  }

  // ---------------------------------------------------------------------------------------------
  // update: velocidade, giro e passos
  // ---------------------------------------------------------------------------------------------
  L.update = function (dt, input, ctx) {
    dt = clamp(dt || 0, 0, 0.1);
    if (dt <= 0) return { vx: 0, vz: 0 }; // quadro sem tempo: não integra (evita NaN)
    input = input || {};
    ctx = ctx || {};
    const right = ctx.screenRight || { x: 1, z: 0 };
    const up = ctx.screenUp || { x: 0, z: -1 };
    const moveScale = ctx.moveScale == null ? 1 : clamp(ctx.moveScale, 0, 1);
    const lunge = ctx.lunge || 0;
    const mx = input.mx || 0,
      my = input.my || 0;
    const mag = Math.min(1, Math.hypot(mx, my));

    // v5: outro sistema controla o corpo (pendurado, escalando, montado): parado, pernas quietas.
    // A velocidade zera (ao soltar, ele parte do zero) e os pés voltam à base parada, para a pose
    // de baixo (que a camada de travessia cobre) já estar arrumada quando o controle voltar.
    if (ctx.lock) {
      time += dt;
      sp.x = sp.v = sp.a = 0;
      omega = alpha = aFwd = prevTotal = 0;
      wantDiff = 0;
      hasInput = false;
      wasInput = false;
      impactQ = startQ = 0;
      mW = rW = sW = 0;
      for (const f of feet) {
        f.planted = true;
        f.lift = 0;
        f.u = 0;
        f.x = idleX(f);
        f.z = idleZ(f);
        f.yaw = idleYaw(f);
        f.pitch = 0;
      }
      L.speed = 0;
      L.gaitLevel = 0;
      return { vx: 0, vz: 0 };
    }
    // v5: no ar o chão não empurra: mantém a velocidade (impulso), sem girar e sem passos.
    // O controle aéreo leve é da travessia; ela recebe este {vx, vz} como base.
    if (ctx.air) {
      time += dt;
      omega += (0 - omega) * (1 - Math.exp(-8 * dt));
      alpha = 0;
      aFwd += (0 - aFwd) * (1 - Math.exp(-10 * dt));
      wantDiff = 0;
      const v = Math.max(0, sp.x);
      sp.v = 0;
      prevTotal = v;
      L.speed = v;
      return { vx: Math.sin(L.face) * v, vz: Math.cos(L.face) * v };
    }

    // alvo de velocidade e direção
    let vt = 0;
    let want = L.face;
    hasInput = mag > P.deadZone;
    // v8: arrancou do parado => antecipação (só pose; a velocidade não espera)
    if (hasInput && !wasInput && sp.x < 0.4) startQ = Math.max(startQ, 0.6 + 0.4 * (input.run ? 1 : mag));
    wasInput = hasInput;
    if (hasInput) {
      const dx = right.x * mx + up.x * my;
      const dz = right.z * mx + up.z * my;
      want = Math.atan2(dx, dz);
      const t = Math.pow((mag - P.deadZone) / (1 - P.deadZone), 1.1);
      let base = input.run ? P.runSpeed : P.walkSpeed * P.fullStick;
      // sprint (v5): run + joystick cheio (o alvo sobe contínuo com a magnitude) ou input.sprint
      const kS = input.sprint ? 1 : input.run ? sstep(P.sprintStick0, P.sprintStick1, mag) : 0;
      if (kS > 0) base = lerp(base, P.sprintSpeed, kS);
      vt = base * lerp(P.slowStick, 1, t);
    }
    const diff = wrapA(want - L.face);
    wantDiff = hasInput ? diff : 0;
    // virar muito: desacelera antes (o corpo gira mais devagar do que o joystick)
    vt *= 1 - P.turnSlow * sstep(0.7, 2.6, Math.abs(diff));
    vt *= moveScale;

    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    let dispX = 0,
      dispZ = 0; // deslocamento no mundo somado nos subpassos (o game recebe a média exata)
    for (let i = 0; i < n; i++) {
      time += h;
      // velocidade (mola criticamente amortecida: começa macio, chega sem tranco)
      const accelerating = vt > sp.x + 0.02;
      let w = accelerating ? lerp(P.accelW, P.accelRunW, sstep(P.walkSpeed, P.runSpeed, vt)) : P.brakeW;
      // v5: freada a partir do sprint é mais longa (sem isso pararia de 6,5 m/s em 0,25 s)
      if (!accelerating && sp.x > P.runSpeed) w = lerp(w, P.brakeSprintW, sstep(P.runSpeed, P.sprintSpeed, sp.x));
      // v5: acima da corrida a mola fica mais mole (o sprint ganha velocidade aos poucos)
      if (accelerating && vt > P.runSpeed) w = lerp(w, P.accelSprintW, sstep(P.runSpeed, P.sprintSpeed, vt));
      spr(sp, vt, w, 1.0, h);
      if (sp.x < 0) {
        sp.x = 0;
        if (sp.v < 0) sp.v = 0;
      }
      // giro com velocidade angular limitada e um pouco de inércia
      const rNow = sstep(P.walkSpeed * 1.1, P.runSpeed, sp.x);
      const sNow = sstep(P.runSpeed * 1.04, P.sprintSpeed, sp.x);
      const wMax = lerp(lerp(P.turnMax, P.turnMaxRun, rNow), P.turnMaxSprint, sNow);
      const dNow = hasInput ? wrapA(want - L.face) : 0;
      const omT = clamp(dNow * P.turnGain, -wMax, wMax);
      const om0 = omega;
      omega += (omT - omega) * (1 - Math.exp(-P.turnResp * h));
      alpha = (omega - om0) / h;
      const dTh = omega * h;
      L.face = wrapA(L.face + dTh);

      const total = Math.max(0, sp.x + lunge);
      // aceleração para frente (suavizada um pouco para não pular com o lunge)
      const aRaw = (total - prevTotal) / h;
      prevTotal = total;
      aFwd += (clamp(aRaw, -40, 40) - aFwd) * (1 - Math.exp(-30 * h));

      // pesos de mistura
      mW = sstep(0.04, 0.9, total);
      rW = sstep(P.walkSpeed * 1.1, P.runSpeed, total);
      sW = sstep(P.runSpeed * 1.04, P.sprintSpeed, sp.x); // só a velocidade própria (o avanço do golpe não vira sprint)

      stepFeet(h, total, dTh);
      dispX += Math.sin(L.face) * total * h;
      dispZ += Math.cos(L.face) * total * h;
    }
    L.speed = prevTotal;
    L.gaitLevel = mW + rW + sW;
    if (dt <= 0) return { vx: 0, vz: 0 };
    return { vx: dispX / dt, vz: dispZ / dt };
  };

  // move pés plantados com o mundo, dispara e conduz passos
  function stepFeet(h, v, dTh) {
    const beta = duty();
    const Lc = stride(v);
    const dPh = (v * h) / Lc;
    phase += dPh;
    // giro rápido (girar no lugar / 180°): o pé de apoio gira junto com o corpo em parte (pivô na ponta do pé),
    // senão as pernas cruzam. Em curvas normais o pé fica 100% preso ao chão.
    const aw = Math.abs(dTh) / Math.max(h, 1e-6);
    const lock = 1 - P.spinSlide * sstep(3, 9, aw);
    const c = Math.cos(-dTh * lock),
      s = Math.sin(-dTh * lock);

    for (const f of feet) {
      if (f.planted) {
        // preso ao chão: corpo anda para frente => pé vai para trás no espaço do root
        f.z -= v * h;
        // corpo girou dTh => ponto fixo no mundo gira -dTh no espaço do root
        const x = f.x * c + f.z * s,
          z = -f.x * s + f.z * c;
        f.x = x;
        f.z = z;
        f.yaw -= dTh;
        // pé gira na ponta (pivô) se torcer demais
        f.yaw = clamp(wrapA(f.yaw), -0.8, 0.8);
      }
    }

    const moving = mW > 0.08;
    if (!moving) {
      // parado: o relógio prepara o próximo passo para o pé que está mais atrás
      if (footR.planted && footL.planted) {
        const back = footR.z - idleZ(footR) <= footL.z - idleZ(footL) ? footR : footL;
        const other = back === footR ? footL : footR;
        phase = beta - 0.03 - back.off + Math.floor(phase);
        back.lastN = Math.floor(phase + back.off - beta);
        other.lastN = Math.floor(phase + other.off - beta);
      }
      // passinhos de ajuste (assentamento / girar parado)
      idleCool -= h;
      if (idleCool <= 0 && footR.planted && footL.planted) {
        const dR = discomfort(footR, true),
          dLf = discomfort(footL, true);
        const f = dR >= dLf ? footR : footL;
        if (Math.max(dR, dLf) > 1) {
          startSwing(f, 1);
          idleCool = 0.1;
        }
      }
    } else {
      for (const f of feet) {
        const nN = Math.floor(phase + f.off - beta);
        if (nN > f.lastN) {
          f.lastN = nN;
          if (f.planted) {
            // v8: o mesmo pé não dá dois passos seguidos com o outro plantado lá atrás (acontecia depois de
            // girar 180° saindo do parado: um pé ficava preso, arrastava até -0,9 m e o quadril afundava ~50 cm).
            // Nesse caso o relógio pula meio ciclo e quem anda é o pé de trás.
            const o = f === footR ? footL : footR;
            if (o.planted && o.z < f.z - 0.12) {
              phase += 0.5;
              for (const g of feet) g.lastN = Math.floor(phase + g.off - beta);
              startSwing(o, 0);
              break;
            }
            startSwing(f, 0);
          }
        }
      }
      // emergência (giro brusco andando etc.)
      for (const f of feet) {
        const o = f === footR ? footL : footR;
        if (f.planted && o.planted && discomfort(f, false) > 1) startSwing(f, 2);
      }
      idleCool = P.settleDelay * VR.settle; // v8: parou, o corpo assenta e só então o pé ajusta
    }

    // conduz os pés no ar
    for (const f of feet) {
      if (f.planted) continue;
      const minRate = 1 / (f.kind === 0 ? lerp(P.maxSwing, P.maxSwingSprint, sW) : 0.26);
      const rateU = Math.max(f.kind === 1 ? 0 : dPh / h / (1 - beta), minRate);
      f.u = Math.min(1, f.u + rateU * h);
      landTarget(f, v, rateU, tgt);
      const u = f.u;
      // Hermite em z: sai e chega com a velocidade do chão (-v no root) => sem tranco no contato
      const m = f.kind === 1 ? 0 : (-v / rateU) * lerp(1, P.swingTanSprint, sW);
      const u2 = u * u,
        u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1,
        h10 = u3 - 2 * u2 + u,
        h01 = -2 * u3 + 3 * u2,
        h11 = u3 - u2;
      f.z = h00 * f.z0 + h10 * m + h01 * tgt.z + h11 * m;
      const e = u2 * (3 - 2 * u);
      f.x = lerp(f.x0, tgt.x, e);
      f.yaw = f.yaw0 + wrapA(tgt.yaw - f.yaw0) * e;
      const hl = f.kind === 1 ? 0.045 : lerp(lerp(P.liftWalk, P.liftRun, rW), P.liftSprint, sW) * Math.min(1, 0.45 + mW);
      f.lift = hl * Math.sin(Math.PI * Math.pow(u, lerp(0.8, 0.6, sW))); // sprint: calcanhar sobe cedo, atrás
      if (f.u >= 1) {
        f.planted = true;
        f.lift = 0;
        // v8: o pé pousou: impacto proporcional à velocidade (passinho parado: toque leve)
        impactQ += f.kind === 1 ? 0.025 : P.impactK * Math.min(v, 7.5) * lerp(1, P.impactRun, rW);
        f.x = tgt.x;
        f.z = tgt.z;
        f.yaw = tgt.yaw;
      }
    }
  }

  L.setFace = function (a) {
    L.face = wrapA(a || 0);
    omega = 0;
    alpha = 0;
  };

  // v5: velocidade vinda de fora (ex.: ao pousar, a travessia devolve a velocidade do ar).
  // Só a componente na direção da face conta (a face não pula). turn = true também vira a face
  // para a direção da velocidade (use só quando um salto de yaw não aparece, ex.: teleporte).
  L.setVel = function (vx, vz, turn) {
    vx = vx || 0;
    vz = vz || 0;
    const v = Math.hypot(vx, vz);
    if (turn && v > 0.05) L.setFace(Math.atan2(vx, vz));
    const along = vx * Math.sin(L.face) + vz * Math.cos(L.face);
    sp.x = Math.max(0, Number.isFinite(along) ? along : 0);
    sp.v = 0;
    prevTotal = sp.x;
    L.speed = sp.x;
  };

  // ---------------------------------------------------------------------------------------------
  // pose
  // ---------------------------------------------------------------------------------------------
  // molas do corpo
  const sLean = S(0), // inclinação do corpo inteiro (frente/trás)
    sInert = S(0), // tronco de cima por inércia (assentamento)
    sSide = S(0), // inclinação para dentro da curva
    sPy = S(0.95),
    sPx = S(0),
    sPz = S(0),
    sTwist = S(0),
    sLook = S(0),
    sLookP = S(0),
    sHatX = S(0),
    sHatZ = S(0),
    sHatY = S(0),
    sShL = S(0),
    sElL = S(-0.15),
    sShR = S(-0.28),
    sElR = S(-0.5),
    sWrR = S(0),
    sBk = S(1), // peso da mão atrás das costas
    sSw = S(0); // v5: peso do sprint suavizado (só pose)
  // v8: molas do molejo (todas começam em repouso = pose da v7)
  const sImp = S(0), // compressão do quadril pelo impacto do pé (m, negativo = desce)
    sChL = S(0), // peito seguindo a compressão com atraso
    sCtr = S(0), // giro dos ombros no root (contra-rotação + entrada na curva), com atraso
    sRoll = S(0), // báscula do quadril
    sFoL = S(0), // antebraço esquerdo (inércia)
    sFoR = S(0), // antebraço direito (espada)
    sSet = S(0), // assentamento ao parar (m)
    sAnt = S(0), // antecipação ao arrancar (m)
    sHP = S(0), // inclinação do tronco que a cabeça compensa (frente/trás), com atraso
    sHR = S(0), // idem, lado
    sHY = S(0); // idem, giro
  let movingPrev = false,
    peakV = 0,
    sighT = 99; // s desde o início do respiro (99 = nenhum)
  let glanceT = 0,
    glanceYaw = 0,
    glancePitch = 0,
    glanceTimer = 2.5;
  let inited = false;
  let pyPrev = 0.95;

  const qA = new THREE.Quaternion(),
    qB = new THREE.Quaternion(),
    qC = new THREE.Quaternion(),
    qF = new THREE.Quaternion();
  const eTmp = new THREE.Euler(0, 0, 0, 'XYZ');
  const eFoot = new THREE.Euler(0, 0, 0, 'YXZ');
  const vT = new THREE.Vector3(),
    vH = new THREE.Vector3();
  const mInv = new THREE.Matrix4();
  const L1 = 0.44,
    L2 = 0.44;

  // altura do tornozelo para cada pé (plano, calcanhar levantado ou no ar)
  function footHeight(f) {
    const p = f.pitch;
    return P.ankleH + f.lift + (p > 0 ? 0.15 * Math.sin(p) : 0.05 * Math.sin(-p));
  }

  L.pose = function (rig, dt) {
    dt = clamp(dt || 0, 0, 0.1);
    if (dt <= 0) return; // mantém a pose do quadro anterior
    const rest = rig.rest || { pelvisY: 0.95, hatX: -0.08 };
    if (!inited) {
      sPy.x = rest.pelvisY - 0.005;
      inited = true;
      // v8: guardas (rig.look) variam sozinhos, cada instância com a sua semente
      if (!varied) applyVariation(P.seed != null ? P.seed : instanceNo + 1, P.vary != null ? P.vary : rig.look ? 1 : 0);
    }
    const mol = P.mol;
    const v = L.speed;
    const m = mW,
      r = rW,
      idle = 1 - m;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    // v5: peso do sprint na pose passa por uma mola (a freada do sprint é rápida; braço e lâmina não)
    for (let i = 0; i < n; i++) spr(sSw, sW, 7, 1.0, h);
    if (sSw.x < 1e-6 && sW === 0) sSw.x = sSw.v = 0;
    const sw = clamp(sSw.x, 0, 1);

    // olhares do idle
    glanceTimer -= dt;
    if (glanceTimer <= 0) {
      glanceTimer = 1.8 + rnd() * 2.6;
      const big = rnd() < 0.35;
      glanceYaw = (rnd() * 2 - 1) * (big ? 0.6 : 0.22);
      glancePitch = (rnd() * 2 - 1) * 0.08 + (big ? 0.03 : 0);
    }

    // pitch dos pés (calcanhar sobe no fim do apoio, ponta sobe antes de pousar)
    for (const f of feet) {
      let pt;
      if (f.planted) pt = clamp((-0.1 * m - f.z) * 1.8, 0, 0.75) * Math.min(1, m * 2);
      else {
        const e = sstep(0, 1, f.u);
        pt = lerp(f.p0, f.kind === 1 ? 0 : -0.22 * m, e) + 0.25 * r * Math.sin(Math.PI * f.u);
      }
      f.pitch += (pt - f.pitch) * (1 - Math.exp(-(f.planted ? 16 : 30) * dt));
      f.y = footHeight(f);
    }

    const beta = duty();
    // v8: respiro depois de parar: a respiração fica mais funda por ~2 s (só a amplitude muda: contínuo)
    sighT += dt;
    const sigh = sighT < P.sighTime ? Math.pow(Math.sin((Math.PI * sighT) / P.sighTime), 2) : 0;
    const breath = Math.sin((TAU * time) / (P.breathPeriod * VR.breath) + VR.breathPh) * (1 + 1.3 * sigh * mol);
    const shift = Math.sin((TAU * time) / 6.3) * 0.022 + Math.sin((TAU * time) / 2.9) * 0.006;

    // alvos das molas
    let leanT =
      P.leanSpeed * v + P.leanRun * r + P.leanAccel * Math.min(Math.max(aFwd, 0), 12) + Math.max(P.leanBrake * Math.min(aFwd, 0), -0.12);
    // v5: sprint inclina o corpo para a frente (o chestOpen some, ver abaixo); teto para a arrancada
    if (sw > 0) leanT = Math.min(leanT + P.leanSprint * sw, P.leanMax);
    const sideT = clamp(-P.curveLean * v * omega, -0.32, 0.32);
    const inertF = -P.inertiaK * (clamp(aFwd, -25, 0) + 0.2 * clamp(aFwd, 0, 25)); // freando empurra mais que acelerando
    // balanço lateral: quadril vai para o pé de apoio
    const phR = frac(phase); // fase do pé direito
    const swayT = -P.swayWalk * VR.sway * (1 - 0.6 * r) * m * Math.cos(TAU * (phR - beta / 2)) + (shift + P.idleBackX) * idle;
    // corrida: comprime no meio do apoio
    let comp = 0;
    for (const f of feet) {
      if (!f.planted) continue;
      const s = clamp(frac(phase + f.off) / beta, 0, 1);
      comp += Math.sin(Math.PI * s);
    }
    const pyT =
      rest.pelvisY -
      0.005 -
      P.crouchWalk * m -
      (P.crouchRun - P.crouchWalk) * r -
      lerp(P.runBob, P.runBobSprint, sw) * r * comp -
      P.crouchSprint * sw +
      0.004 * breath * idle -
      // v8: girando no lugar os joelhos soltam (pivô)
      P.pivotCrouch * mol * sstep(2, 8, Math.abs(omega)) * (1 - r);
    const twistT = -P.twistK * VR.twist * (footL.z - footR.z) * (0.4 + 0.6 * m);
    const lookT = clamp(wantDiff, -0.75, 0.75) * 0.75 + glanceYaw * idle * (hasInput ? 0 : 1);
    const lookPT = glancePitch * idle;

    // ---------------- v8: eventos do molejo ----------------
    // pés que pousaram (update) => empurrão para baixo; arrancada => carrega o quadril; parada => cede e respira
    if (impactQ > 0) {
      sImp.v -= impactQ * VR.bounce * mol;
      impactQ = 0;
    }
    if (startQ > 0) {
      sAnt.v -= P.antK * startQ * mol;
      startQ = 0;
    }
    const movingNow = m > 0.5;
    if (movingNow) peakV = Math.max(peakV, v);
    if (movingPrev && !movingNow && !hasInput && peakV > 0.6) {
      sSet.v -= P.settleK * Math.min(peakV, 6) * VR.settle * mol;
      sighT = 0;
      peakV = 0;
    }
    if (!movingNow && hasInput) peakV = 0;
    movingPrev = movingNow;
    // báscula: quadril cai do lado do pé que está no ar
    const rollT = P.rollK * m * ((footR.planted ? 0 : Math.sin(Math.PI * footR.u)) - (footL.planted ? 0 : Math.sin(Math.PI * footL.u)));
    for (let i = 0; i < n; i++) {
      spr(sImp, 0, P.impactW, P.impactZ, h);
      spr(sChL, sImp.x, P.chestLagW, P.chestLagZ, h);
      spr(sSet, 0, P.settleW, P.settleZ, h);
      spr(sAnt, 0, P.antW, P.antZ, h);
      spr(sRoll, rollT, P.rollW, P.rollZ, h);
    }
    for (let i = 0; i < n; i++) {
      spr(sLean, leanT, 10, 0.75, h);
      spr(sInert, 0, 7, 0.35, h, inertF);
      spr(sSide, sideT, 9, 0.7, h);
      spr(sPy, pyT, 18, 0.8, h);
      spr(sPx, swayT, 9, 0.85, h);
      spr(sPz, 0.025 * r + P.idleBackZ * idle, 8, 0.45, h, -0.03 * clamp(aFwd, -25, 25));
      spr(sTwist, twistT, 14, 0.8, h);
      spr(sLook, lookT, 7, 0.85, h);
      spr(sLookP, lookPT, 6, 0.9, h);
    }

    // ---------------- pelvis e tronco ----------------
    const lean = sLean.x,
      inert = clamp(sInert.x, -0.25, 0.3),
      side = sSide.x;
    // queda do quadril do lado do pé no ar (v8: com mola, um pouco maior; mol = 0 volta à v7)
    const roll = lerp((0.05 / P.rollK) * rollT, sRoll.x, mol);
    const pelvisX = lean * 0.3;
    const pelvisY = sTwist.x;
    const pelvisZ = side * 0.45 + roll + sPx.x * 1.2 * idle;
    rig.pelvis.rotation.set(pelvisX, pelvisY, pelvisZ);

    // altura: mola + limite de alcance das pernas (mínimo suave => pêndulo natural no andar)
    eTmp.set(pelvisX, pelvisY, pelvisZ, 'XYZ');
    qA.setFromEuler(eTmp);
    // v8: impacto, assentamento, antecipação e respiro mexem a altura por cima da mola (o limite de
    // alcance das pernas logo abaixo segura qualquer sobra para cima: a perna nunca estica demais)
    const sighS = sighT < P.sighTime ? Math.sin((TAU * sighT) / P.sighTime) * Math.sin((Math.PI * sighT) / P.sighTime) : 0;
    const pyOff = mol * (sImp.x + sSet.x + sAnt.x + 0.005 * Math.max(sighS, 0));
    let py = sPy.x,
      hard = sPy.x,
      limMin = 9;
    for (const f of feet) {
      vH.set(f.side * 0.12, -0.02, 0).applyQuaternion(qA);
      const hx = sPx.x + vH.x,
        hz = sPz.x + vH.z;
      const d2 = (hx - f.x) * (hx - f.x) + (hz - f.z) * (hz - f.z);
      const R = P.reach * (L1 + L2);
      let lim = f.y + Math.sqrt(Math.max(R * R - d2, 0.0025)) - vH.y;
      py = smin(py, lim, 0.04);
      hard = Math.min(hard, lim);
      limMin = Math.min(limMin, lim);
    }
    // o deslocamento entra DEPOIS do limite (senão o limite engolia a compressão justo no pouso);
    // para cima ele ainda respeita o alcance da perna
    py += pyOff;
    if (pyOff > 0) py = smin(py, limMin, 0.02);
    // o limite realimenta a mola: o quadril sobe de volta com a dinâmica da mola, nunca de supetão
    if (hard < sPy.x) {
      if (dt > 0) sPy.v = Math.min(sPy.v, (hard - pyPrev) / dt);
      sPy.x = hard;
    }
    pyPrev = hard;
    rig.pelvis.position.set(sPx.x, py, sPz.x);

    // v8: giro dos ombros no root por mola: contra-rotação ao quadril (ombro oposto ao pé que vai à frente),
    // e o peito entra na curva / olha para onde vai virar ANTES do quadril (sobreposição de ação).
    // A mola tira o tranco que a v7 tinha ao começar a virar (spine seguia omega direto).
    const ctrT = -lerp(P.counterK, P.counterRun, r) * VR.counter * pelvisY + clamp(omega * P.omegaLead, -0.27, 0.27) + sLook.x * P.leadChest;
    for (let i = 0; i < n; i++) spr(sCtr, ctrT, P.counterW, P.counterZ, h);
    const ctr7 = pelvisY * (1 - 0.55 - 0.75) + clamp(omega * 0.025, -0.15, 0.15) + clamp(omega * 0.02, -0.12, 0.12) + sLook.x * 0.12;
    const rel = lerp(ctr7, sCtr.x, mol) - pelvisY; // giro do peito em relação ao quadril
    const spineY = rel * 0.45;
    const chestY = rel * 0.55;
    // coluna absorve o impacto (dobra junto com o quadril) e o peito vem depois (sChL), com um balanço;
    // na arrancada o quadril carrega e o tronco vai junto; ao parar cede um pouco; respiro abre o peito
    const flexS = mol * (-sImp.x * P.spineFlex - sAnt.x * 1.4 - sSet.x * 1.6 + VR.posture * 0.5);
    const flexC = mol * (-sChL.x * P.chestFlex + VR.posture * 0.5 - P.sighChest * (sighS > 0 ? sighS : 0.5 * sighS));
    rig.spine.rotation.set(lean * 0.4 + inert * 0.55 + 0.01 * breath * idle + flexS, spineY, side * 0.3 - roll * 0.6 - sPx.x * 0.6 * idle);
    // peito aberto (chestOpen fixo); a respiração é pequena (≤ 1 cm no ombro)
    rig.chest.rotation.set(P.chestOpen * (1 - sw) + lean * 0.3 + inert * 0.45 - 0.018 * breath * (0.4 + 0.6 * idle) + flexC, chestY, side * 0.2 - roll * 0.4);

    // cabeça estabilizada (compensa parte do tronco) e olhando para onde vai
    const totP = pelvisX + rig.spine.rotation.x + rig.chest.rotation.x;
    const totR = pelvisZ + rig.spine.rotation.z + rig.chest.rotation.z;
    const totY = pelvisY + spineY + chestY;
    L.lean = totP; // v5: inclinação total do tronco (quadril + coluna + peito), rad, + = para a frente
    // v5: no sprint a cabeça compensa mais (olha à frente, não para o chão)
    const hc = P.headSprint * sw * 0.5;
    // v8: a cabeça compensa o tronco por mola (fica um instante "carregada" e se acerta: estabilizada com atraso)
    for (let i = 0; i < n; i++) {
      spr(sHP, totP, P.headLagW, P.headLagZ, h);
      spr(sHR, totR, P.headLagW, P.headLagZ, h);
      spr(sHY, totY, P.headLagW * 1.2, P.headLagZ, h);
    }
    const cK = lerp(1, P.headComp / 0.8, mol);
    const hP = lerp(totP, sHP.x, mol) * cK,
      hR = lerp(totR, sHR.x, mol) * cK,
      hY = lerp(totY, sHY.x, mol) * lerp(1, P.headComp / 0.9, mol);
    rig.neck.rotation.set(-(0.45 + hc) * hP + sLookP.x * 0.4, -0.5 * hY + sLook.x * 0.4, -0.45 * hR);
    rig.head.rotation.set(-(0.35 + hc) * hP + sLookP.x * 0.6 - 0.02 * m + P.chinUp, -0.4 * hY + sLook.x * 0.5, -0.4 * hR + VR.tilt);

    // ---------------- chapéu (mola secundária) ----------------
    const latA = v * omega + sPx.a; // aceleração lateral (curva + balanço)
    for (let i = 0; i < n; i++) {
      spr(sHatX, 0, P.hatW, P.hatZeta, h, -P.hatAccel * clamp(aFwd, -25, 25) - 12 * sInert.v);
      spr(sHatZ, 0, P.hatW, P.hatZeta, h, P.hatLat * clamp(latA, -30, 30));
      spr(sHatY, 0, P.hatW * 0.9, P.hatZeta, h, -P.hatTwist * clamp(alpha, -250, 250));
    }
    rig.hat.rotation.set(rest.hatX + clamp(sHatX.x, -0.28, 0.28), clamp(sHatY.x, -0.3, 0.3), clamp(sHatZ.x, -0.28, 0.28));

    // ---------------- braços ----------------
    const dzFeet = footR.z - footL.z; // >0: pé direito na frente
    const kA = lerp(lerp(P.armWalk, P.armRun, r), P.armSprint, sw) * (0.3 + 0.7 * m) * VR.arm;
    const hang = -totP * 0.75; // braços pendem pela gravidade quando o tronco inclina
    const armMax = lerp(0.8, P.armSprintMax, sw);
    const shLT = clamp(-kA * dzFeet, -armMax, armMax) + hang + 0.02 * breath * idle;
    const elLT = -0.15 - 0.2 * m - 1.05 * r + P.elbowSprint * sw - 0.3 * Math.max(0, -sShL.x);
    let shRT = -0.26 - 0.08 * r + clamp(P.swordArm * (1 + r) * dzFeet, -0.35, 0.35) + hang;
    let elRT = -0.5 - 0.4 * r;
    if (sw > 0) {
      // v5: braço da espada no sprint: braço rente ao corpo, cotovelo dobrado, mão na frente do quadril,
      // pequeno bombeio oposto ao braço livre
      shRT = lerp(shRT, P.swordShSprint + hang * 0.85 + clamp(0.25 * dzFeet, -0.2, 0.2), sw);
      elRT = lerp(elRT, P.swordElSprint, sw);
    }
    for (let i = 0; i < n; i++) {
      spr(sShL, shLT, 11, 0.55, h);
      spr(sElL, elLT, 12, 0.6, h);
      spr(sShR, shRT, 10, 0.6, h);
      spr(sElR, elRT, 12, 0.6, h);
      // v8: antebraço atrasa quando o braço acelera (o cotovelo abre no início do balanço e fecha no fim)
      spr(sFoL, 0, P.foreW, P.foreZ, h, -P.foreLag * mol * clamp(sShL.a, -300, 300));
      spr(sFoR, 0, P.foreW, P.foreZ, h, -P.foreLag * mol * clamp(sShR.a, -300, 300));
    }
    const elL = Math.min(sElL.x + sFoL.x, -0.02),
      elR = Math.min(sElR.x + sFoR.x, -0.02);
    // braço livre (v4): parado e andando a mão esquerda fica atrás das costas; ao correr ela solta
    // aos poucos para o balanço normal. Mistura por slerp (sem salto), peso com mola criticamente amortecida.
    const bT = (1 - sstep(P.backHandOff0, P.backHandOff1, v)) * P.backHand;
    for (let i = 0; i < n; i++) spr(sBk, bT, 5, 1.0, h);
    const bw = clamp(sBk.x, 0, 1);
    eTmp.set(sShL.x, 0, 0.09 + 0.06 * r + 0.015 * breath * idle, 'XYZ');
    qB.setFromEuler(eTmp);
    const bk = P.backArm;
    // atrás das costas o braço ainda acompanha um pouquinho o passo
    eTmp.set(bk[0] + hang * 0.4 + 0.12 * clamp(-kA * dzFeet, -0.5, 0.5), bk[1], bk[2] + 0.01 * breath * idle, 'XYZ');
    qC.setFromEuler(eTmp);
    rig.shoulderL.quaternion.copy(qB).slerp(qC, bw);
    rig.elbowL.rotation.set(lerp(elL, bk[3], bw), 0, 0);
    rig.wristL.rotation.set(lerp(-0.1, bk[4], bw), 0, lerp(0.05, bk[5], bw));
    rig.shoulderR.rotation.set(sShR.x, 0, -0.17 - 0.05 * r - 0.015 * breath * idle);
    rig.elbowR.rotation.set(elR, 0, 0);
    // pulso mantém a lâmina numa inclinação alvo, com inércia (espada balança como pêndulo)
    // v5: no sprint a lâmina aponta para TRÁS (quase horizontal, rente ao lado do corpo). Na passagem
    // ela passaria apontando para o chão; o pulso abre a lâmina para fora (flick) só durante a transição.
    const blade = lerp(lerp(P.bladeWalk, P.bladeRun, r), P.bladeSprint, sw);
    const wrT = blade - (totP + sShR.x + elR);
    const wz = lerp(0.35, 0.6, sw);
    for (let i = 0; i < n; i++) spr(sWrR, wrT, 9, wz, h);
    rig.wristR.rotation.set(clamp(sWrR.x, -1.2, 2.6), 0, -0.3 - P.bladeFlick * Math.sin(Math.PI * sw));

    // ---------------- pernas (IK) ----------------
    rig.pelvis.updateMatrix();
    mInv.copy(rig.pelvis.matrix).invert();
    qA.copy(rig.pelvis.quaternion);
    solveLeg(rig.hipR, rig.kneeR, rig.ankleR, footR);
    solveLeg(rig.hipL, rig.kneeL, rig.ankleL, footL);

    // ---------------- peças soltas com mola (pontas da faixa e da máscara) ----------------
    if (rig.sashPivot) swing(rig.sashPivot, swSash, dt);
    if (rig.maskPivot) swing(rig.maskPivot, swMask, dt);
  };

  // Pêndulo de uma peça pendurada num pivô (tira que cai para -y local).
  // Equilíbrio = direção da "gravidade efetiva" (g − aceleração do pivô no mundo) vista no espaço do pai;
  // os ângulos seguem esse alvo por mola pouco amortecida => a peça atrasa e balança no passo,
  // na arrancada, na freada e no giro. Independente de FPS (subpassos ≤ 1/120 s).
  const mkSwing = () => ({ init: false, p: new THREE.Vector3(), v: new THREE.Vector3(), a: new THREE.Vector3(), sx: S(0), sz: S(0) });
  const swSash = mkSwing(),
    swMask = mkSwing();
  const vP = new THREE.Vector3(),
    vV = new THREE.Vector3(),
    vG = new THREE.Vector3(),
    qP = new THREE.Quaternion();
  function swing(piv, st, dt) {
    const u = piv.userData || {};
    const len = u.len || 0.3;
    const par = piv.parent;
    par.updateWorldMatrix(true, false);
    vP.copy(piv.position).applyMatrix4(par.matrixWorld);
    qP.setFromRotationMatrix(par.matrixWorld).invert();
    if (!st.init || vP.distanceToSquared(st.p) > 0.36) {
      // primeiro quadro ou teleporte (restore): começa em repouso
      st.init = true;
      st.p.copy(vP);
      st.v.set(0, 0, 0);
      st.a.set(0, 0, 0);
    }
    // velocidade e aceleração do pivô no mundo, filtradas (o filtro também segura o tranco do hit-stop)
    const kf = 1 - Math.exp(-30 * dt);
    vV.copy(vP).sub(st.p).divideScalar(dt);
    st.p.copy(vP);
    vG.copy(vV).sub(st.v).divideScalar(dt); // aceleração bruta
    st.v.lerp(vV, kf);
    if (vG.lengthSq() > 900) vG.setLength(30);
    st.a.lerp(vG, kf * 0.5);
    // gravidade efetiva no espaço do pai: g − ganho·aceleração − arrasto·velocidade (o vento do movimento
    // deixa as pontas um pouco para trás ao andar e mais ao correr)
    const ga = P.swingAccel,
      gd = P.swingDrag;
    vG.set(-ga * st.a.x - gd * st.v.x, -9.8 - ga * st.a.y, -ga * st.a.z - gd * st.v.z).applyQuaternion(qP).normalize();
    // d = (sin z, −cos z cos x, −cos z sin x)  (Euler XYZ aplicado em (0,−1,0))
    const x0 = u.minX == null ? -1.2 : u.minX,
      x1 = u.maxX == null ? 1.2 : u.maxX,
      z0 = u.minZ == null ? -1.2 : u.minZ,
      z1 = u.maxZ == null ? 1.2 : u.maxZ;
    const tx = clamp(Math.atan2(-vG.z, -vG.y) + (u.restX || 0), x0, x1);
    const tz = clamp(Math.asin(clamp(vG.x, -1, 1)) + (u.restZ || 0), z0, z1);
    const w = Math.sqrt(9.8 / len) * 1.15;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      spr(st.sx, tx, w, P.swingZeta, h);
      spr(st.sz, tz, w, P.swingZeta, h);
      // batente: a peça encosta no corpo (perna, nuca) e para, sem atravessar
      stop(st.sx, x0, x1);
      stop(st.sz, z0, z1);
    }
    piv.rotation.set(st.sx.x, 0, st.sz.x);
  }
  function stop(s, a, b) {
    if (s.x < a) {
      s.x = a;
      if (s.v < 0) s.v *= -0.2;
    } else if (s.x > b) {
      s.x = b;
      if (s.v > 0) s.v *= -0.2;
    }
  }

  function solveLeg(hip, knee, ankle, f) {
    vT.set(f.x, f.y, f.z).applyMatrix4(mInv); // alvo no espaço da pelvis
    const Dx = vT.x - f.side * 0.12,
      Dy = vT.y + 0.02,
      Dz = vT.z;
    let len = Math.hypot(Dx, Dy, Dz);
    const maxL = 0.9995 * (L1 + L2);
    const s = len > maxL ? maxL / len : 1;
    len = Math.min(Math.max(len, 0.2), maxL);
    const cosK = clamp((len * len - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
    const k = Math.acos(cosK);
    const reachY = L1 + L2 * Math.cos(k);
    const c = Math.asin(clamp((Dx * s) / reachY, -0.9, 0.9));
    const p = -reachY * Math.cos(c),
      q = -L2 * Math.sin(k);
    const dy = Dy * s,
      dz = Dz * s;
    const a = Math.atan2(p * dz - q * dy, p * dy + q * dz);
    hip.rotation.set(a, 0, c);
    knee.rotation.set(k, 0, 0);
    // tornozelo: orientação do pé no root = Ry(yaw) * Rx(pitch)
    eFoot.set(f.pitch, f.yaw, 0, 'YXZ');
    qF.setFromEuler(eFoot);
    qB.copy(qA).multiply(hip.quaternion).multiply(knee.quaternion);
    qC.copy(qB).invert().multiply(qF);
    ankle.quaternion.copy(qC);
  }

  // v8: semente/variação explícitas valem desde já (senão: decide na 1ª pose, olhando rig.look)
  if (P.seed != null || P.vary != null) applyVariation(P.seed != null ? P.seed : instanceNo + 1, P.vary != null ? P.vary : 0);
  L.variation = VR; // só leitura (teste)

  // para depuração/teste
  L._debug = () => ({ phase, mW, rW, omega, aFwd, feet });
  return L;
}
