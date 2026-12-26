// Poses de travessia do mascarado: pulo (subida/queda), pouso, pendurado, subindo na beirada,
// montado e subindo/descendo do cavalo. Contrato em ../../docs/CONTRATO-v5.md (seção 2).
// ES module puro, sem imports: THREE chega por parâmetro.
//
// Como funciona
// - P.pose(rig, dt, ctx) roda DEPOIS de L.pose (locomoção) e de S.pose (golpe). Ela NÃO escreve uma pose do
//   zero: monta a pose de travessia num esqueleto "fantasma" (só quaternions) e mistura por cima do que já está
//   nas juntas (slerp) com um peso próprio W, que é uma mola: 1 nos estados de travessia, 0 no chão.
//   Quando W = 0 (e não há pouso nem chapéu balançando) ela sai sem tocar em nada.
// - A pose alvo é um vetor de canais (posição/rotação do quadril, tronco, alvos das mãos e dos pés no espaço
//   do root, polos de cotovelo/joelho, inclinação dos pés, direção da lâmina...). Cada estado escreve os alvos;
//   os canais seguem os alvos por molas criticamente amortecidas (integradas em subpassos ≤ 1/120 s), então
//   subida→queda→pendurado→subindo não tem salto, e o resultado é o mesmo a 30, 60 ou 120 fps.
// - Mãos e pés usam IK de duas juntas com polo (direção do cotovelo/joelho). A lâmina (presa no pulso direito)
//   é apontada por uma direção no espaço do root, com o giro do pulso contínuo com o do antebraço.
// - Pouso é uma camada ADITIVA (agacha e recupera) que mantém os pés exatamente onde a locomoção os pôs
//   (IK de novo nas pernas), então dá para pousar correndo sem patinar.
// - Subindo: a pose segue climbK por quadros-chave relativos à beirada (Hermite com tangentes suaves). No fim
//   (climbK → 1) ela vira a pose da locomoção deslocada até o alto da beirada, então quando o integrador
//   põe o root em cima e volta para 'ground' não há salto.
// Sem alocação por quadro: tudo pré-alocado.
//
// Convenções (docs/CONTRATO.md): +z frente, -x direita do herói, +y cima, metros. Root no pé do herói.

export function createTraversePose(THREE, opts) {
  const P = Object.assign(
    {
      wRise: 18, // mola do peso W ao entrar num estado de travessia (≈0,15 s)
      wFall: 16, // mola do peso W ao voltar para o chão
      chW: 15, // mola padrão dos canais (pose segue o alvo)
      chWAir: 13, // no ar (um pouco mais solto: o corpo "flutua" entre subida e queda)
      chWClimb: 30, // subindo: segue climbK de perto
      chWRide: 16,
      // pendurado: posição da beirada no espaço do root quando ctx.ledgeY/ledgeZ não vêm
      hangLedgeY: 2.08, // m acima do root (pés ~0,25 m acima do chão de baixo... depende do integrador)
      hangWallZ: 0.3, // m à frente do root até a face da parede
      climbIn: 0.35, // m para dentro do teto, a partir da face da parede, onde o root termina a subida
      // montado: altura da pelvis acima do root (root = matriz do H.saddle = ponto do quadril na sela)
      rideSeatY: 0.0,
      rideBobAbsorb: 0.5, // fração do balanço da sela (horseBob, m) que o quadril do cavaleiro absorve
      mountTime: 0.5, // s de 'mounting' / 'dismount'
      // pouso
      landKick: 25, // empurrão inicial da mola do agachamento ao pousar (≈0,8 de pico com vy = -10 m/s)
      landDepth: 0.3, // m que o quadril desce com o agachamento inteiro
      // chapéu (aditivo, por cima da mola da locomoção): reage à aceleração vertical do root
      hatVert: 0.35,
    },
    opts || {}
  );

  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // mola de 2ª ordem semi-implícita (mesma da locomoção)
  const S = (x) => ({ x: x || 0, v: 0 });
  function spr(s, target, w, z, h, f) {
    const a = w * w * (target - s.x) - 2 * z * w * s.v + (f || 0);
    s.v += a * h;
    s.x += s.v * h;
  }

  // ---------------------------------------------------------------------------------------------
  // Canais da pose
  // ---------------------------------------------------------------------------------------------
  const PP = 0, // pelvis posição x,y,z (root)
    PR = 3, // pelvis rotação Euler XYZ
    SR = 6, // spine rotação
    CR = 9, // chest rotação
    LOOK = 12, // cabeça: + olha para baixo, - para cima (rad)
    HR = 13, // alvo do pulso direito (root)
    HL = 16, // alvo do pulso esquerdo
    ER = 19, // polo do cotovelo direito (direção, root)
    EL = 22,
    FR = 25, // alvo do tornozelo direito (root)
    FL = 28,
    KR = 31, // polo do joelho direito (direção, root)
    KL = 34,
    FPR = 37, // pé direito: pitch (+ = ponta para baixo), yaw
    FPL = 39,
    BL = 41, // pulso direito (espada): Euler local x, y, z (x + = lâmina para trás do antebraço, z - = para fora)
    WL = 44, // pulso esquerdo x, z
    NC = 46;
  const TG = new Float64Array(NC); // alvo do quadro
  const CH = new Float64Array(NC); // canais (seguem TG por mola)
  const CV = new Float64Array(NC); // velocidades das molas dos canais
  const KA = new Float64Array(NC); // quadros-chave (subida / montar)
  const KB = new Float64Array(NC);
  const KC = new Float64Array(NC);
  const KD = new Float64Array(NC);
  const KE = new Float64Array(NC);
  const KF = new Float64Array(NC);

  const set3 = (a, i, x, y, z) => {
    a[i] = x;
    a[i + 1] = y;
    a[i + 2] = z;
  };
  const set2 = (a, i, x, y) => {
    a[i] = x;
    a[i + 1] = y;
  };

  // ---------------------------------------------------------------------------------------------
  // Poses (escrevem no array dado). Todas no espaço do root.
  // ---------------------------------------------------------------------------------------------
  // base comum: neutro em pé, pés na base parada, polos para a frente
  function base(a) {
    set3(a, PP, 0, 0.95, 0);
    set3(a, PR, 0, 0, 0);
    set3(a, SR, 0, 0, 0);
    set3(a, CR, -0.04, 0, 0);
    a[LOOK] = 0;
    set3(a, HR, -0.36, 0.7, 0.18);
    set3(a, HL, 0.36, 0.72, 0.02);
    set3(a, ER, -0.4, -0.2, -1);
    set3(a, EL, 0.4, -0.2, -1);
    set3(a, FR, -0.12, 0.05, 0.08);
    set3(a, FL, 0.13, 0.05, -0.05);
    set3(a, KR, -0.1, 0, 1);
    set3(a, KL, 0.1, 0, 1);
    set2(a, FPR, 0, -0.08);
    set2(a, FPL, 0, 0.35);
    set3(a, BL, 0.3, 0, -0.3);
    set2(a, WL, -0.1, 0.05);
  }

  // no ar: rise (0 subindo .. 1 caindo), leap (0 pulo parado .. 1 pulo correndo)
  function poseAir(a, fall, leap) {
    base(a);
    // --- subindo, pulo parado: pernas dobradas, perna direita na frente com o joelho alto, braços abrindo
    // --- subindo, pulo correndo: passada aberta no ar (perna da frente esticando, a de trás dobrada atrás)
    // --- caindo: pernas descem e esticam para o pouso, braços altos e abertos para equilibrar
    const rx = lerp(lerp(0.1, 0.2, leap), lerp(0.02, 0.12, leap), fall);
    set3(a, PP, 0, 0.95, lerp(0, 0.03, leap));
    set3(a, PR, rx * 0.6, lerp(0.05, 0.12, leap) * (1 - fall), 0);
    set3(a, SR, rx * 0.5, lerp(-0.04, -0.1, leap) * (1 - fall), 0);
    set3(a, CR, lerp(0.0, -0.05, fall), lerp(-0.04, -0.12, leap) * (1 - fall), 0);
    a[LOOK] = lerp(-0.08, 0.16, fall);
    // pés
    const frZ = lerp(lerp(0.2, 0.5, leap), lerp(0.16, 0.36, leap), fall);
    const frY = lerp(lerp(0.44, 0.36, leap), lerp(0.12, 0.2, leap), fall);
    const flZ = lerp(lerp(-0.3, -0.55, leap), lerp(-0.08, 0.0, leap), fall);
    const flY = lerp(lerp(0.32, 0.5, leap), lerp(0.2, 0.26, leap), fall);
    set3(a, FR, -0.12, frY, frZ);
    set3(a, FL, 0.13, flY, flZ);
    set3(a, KR, -0.15, 0.2, 1);
    set3(a, KL, 0.15, 0.1, 1);
    set2(a, FPR, lerp(0.35, 0.25, fall), -0.05);
    set2(a, FPL, lerp(0.8, 0.35, fall), 0.15);
    // mãos: abrindo na subida, altas e abertas na queda; correndo, braço esquerdo à frente e o da espada atrás
    set3(a, HL, lerp(lerp(0.62, 0.32, leap), 0.72, fall), lerp(lerp(1.5, 1.32, leap), 1.6, fall), lerp(lerp(0.14, 0.45, leap), 0.02, fall));
    set3(a, HR, lerp(lerp(-0.6, -0.46, leap), -0.72, fall), lerp(lerp(1.42, 1.06, leap), 1.55, fall), lerp(lerp(0.2, -0.28, leap), 0.06, fall));
    set3(a, EL, 0.4, -0.6, -0.8);
    // correndo, a mão da espada vai para trás e para baixo: o cotovelo aponta para fora (polo longe do alvo)
    set3(a, ER, lerp(-0.4, -0.6, leap), lerp(-0.6, 0.3, leap), -0.8);
    // lâmina: para trás e para fora (longe das pernas)
    set3(a, BL, lerp(lerp(1.25, 0.9, leap), lerp(1.15, 1.25, leap), fall), 0, lerp(lerp(-0.4, 0.3, leap), lerp(-0.6, 0.3, leap), fall));
    set2(a, WL, lerp(-0.2, 0.1, fall), 0.2);
  }

  // pendurado na beirada (ly, lz no espaço do root); sem o balanço (ele entra por cima)
  function poseHang(a, ly, lz) {
    base(a);
    // corpo afastado da parede (a aba do chapéu não entra nela), braços em V para fora da aba
    set3(a, PP, 0, ly - 1.25, lz - 0.42);
    set3(a, PR, 0.1, 0, 0);
    set3(a, SR, 0.04, 0, 0);
    set3(a, CR, 0.0, 0, 0);
    a[LOOK] = -0.15; // olha para a beirada
    set3(a, HR, -0.36, ly - 0.03, lz - 0.06);
    set3(a, HL, 0.36, ly - 0.03, lz - 0.06);
    set3(a, ER, -0.7, 0, -0.7);
    set3(a, EL, 0.7, 0, -0.7);
    // pés encostados na parede (ponta para baixo, apoiando na ponta), um mais alto que o outro
    set3(a, FR, -0.13, ly - 1.88, lz - 0.17);
    set3(a, FL, 0.14, ly - 2.02, lz - 0.16);
    set3(a, KR, -0.15, 0.3, 1);
    set3(a, KL, 0.15, 0.3, 1);
    set2(a, FPR, 0.55, -0.1);
    set2(a, FPL, 0.65, 0.1);
    // espada na mão direita, lâmina para baixo e para trás (longe da parede), um pouco para fora
    set3(a, BL, 2.5, 0, -0.6); // empunhadura invertida: lâmina para baixo e para trás, por fora do braço
    set2(a, WL, 0.1, 0.0);
  }

  // subindo: quadros-chave (relativos à beirada). O ombro SOBE antes de passar por cima da parede
  // (o vetor ombro→mão gira pela frente, nunca passa pelo ombro: IK sem virada).
  function climbKeys(ly, lz) {
    poseHang(KA, ly, lz);
    // K1 (0.25): puxa com os braços, cotovelos para trás e para fora, pé direito sobe na parede
    base(KB);
    set3(KB, PP, 0, ly - 0.85, lz - 0.34);
    set3(KB, PR, 0.15, 0, 0);
    set3(KB, SR, 0.1, 0, 0);
    set3(KB, CR, 0.05, 0, 0);
    KB[LOOK] = -0.1;
    set3(KB, HR, -0.36, ly - 0.03, lz - 0.05);
    set3(KB, HL, 0.36, ly - 0.03, lz - 0.05);
    set3(KB, ER, -1, -0.3, -0.8);
    set3(KB, EL, 1, -0.3, -0.8);
    set3(KB, FR, -0.13, ly - 1.25, lz - 0.16);
    set3(KB, FL, 0.14, ly - 1.6, lz - 0.16);
    set3(KB, KR, -0.15, 0.3, 1);
    set3(KB, KL, 0.15, 0.2, 1);
    set2(KB, FPR, 0.55, -0.1);
    set2(KB, FPL, 0.6, 0.1);
    set3(KB, BL, 2.2, 0, -0.8);
    set2(KB, WL, 0.1, 0);
    // K2 (0.45): ombros acima das mãos, mãos espalmadas em cima da beirada (empurra)
    base(KC);
    set3(KC, PP, 0, ly - 0.4, lz - 0.28);
    set3(KC, PR, 0.16, 0, 0);
    set3(KC, SR, 0.1, 0, 0);
    set3(KC, CR, 0.04, 0, 0);
    KC[LOOK] = 0.1;
    set3(KC, HR, -0.34, ly + 0.05, lz + 0.1);
    set3(KC, HL, 0.34, ly + 0.05, lz + 0.1);
    set3(KC, ER, -0.8, 0, -1);
    set3(KC, EL, 0.8, 0, -1);
    set3(KC, FR, -0.13, ly - 0.75, lz - 0.16);
    set3(KC, FL, 0.14, ly - 1.15, lz - 0.16);
    set3(KC, KR, -0.15, 0.2, 1);
    set3(KC, KL, 0.15, 0.2, 1);
    set2(KC, FPR, 0.55, -0.1);
    set2(KC, FPL, 0.6, 0.1);
    set3(KC, BL, 0.2, 0, -1.3);
    set2(KC, WL, 0.2, 0);
    // K3 (0.65): tronco passa por cima, joelho direito sobe para o teto, mãos empurram atrás
    base(KD);
    set3(KD, PP, 0, ly + 0.28, lz - 0.02);
    set3(KD, PR, 0.6, 0, 0);
    set3(KD, SR, 0.18, 0, 0);
    set3(KD, CR, 0.08, 0, 0);
    KD[LOOK] = 0.15;
    set3(KD, HR, -0.32, ly + 0.06, lz + 0.3);
    set3(KD, HL, 0.32, ly + 0.06, lz + 0.3);
    set3(KD, ER, -0.6, 0.3, -1);
    set3(KD, EL, 0.6, 0.3, -1);
    set3(KD, FR, -0.13, ly + 0.12, lz - 0.18);
    set3(KD, FL, 0.14, ly - 0.5, lz - 0.16);
    set3(KD, KR, -0.1, -0.5, 1);
    set3(KD, KL, 0.15, 0.2, 1);
    set2(KD, FPR, 0.9, 0);
    set2(KD, FPL, 0.6, 0.1);
    set3(KD, BL, 0.1, 0, -1.3); // lâmina deitada no teto, para o lado
    set2(KD, WL, 0.2, 0);
    // K4 (0.85): pé direito plantado em cima, levanta; pé esquerdo vem subindo
    base(KE);
    set3(KE, PP, 0, ly + 0.74, lz + 0.26);
    set3(KE, PR, 0.4, 0, 0);
    set3(KE, SR, 0.12, 0, 0);
    set3(KE, CR, 0.02, 0, 0);
    KE[LOOK] = 0.05;
    set3(KE, HR, -0.36, ly + 0.66, lz + 0.5);
    set3(KE, HL, 0.34, ly + 0.68, lz + 0.42);
    set3(KE, ER, -0.6, -0.3, -1);
    set3(KE, EL, 0.6, -0.3, -1);
    set3(KE, FR, -0.12, ly + 0.05, lz + 0.42);
    set3(KE, FL, 0.14, ly + 0.2, lz + 0.06);
    set3(KE, KR, -0.1, 0, 1);
    set3(KE, KL, 0.15, 0, 1);
    set2(KE, FPR, 0, -0.08);
    set2(KE, FPL, 0.5, 0.2);
    set3(KE, BL, 0.3, 0, -0.5);
    set2(KE, WL, -0.1, 0.05);
    // K5 (1): em pé em cima (aproxima o parado da locomoção; no fim troca pela própria locomoção deslocada)
    base(KF);
    const ci = P.climbIn;
    set3(KF, PP, 0, ly + 0.92, lz + ci - 0.02);
    set3(KF, FR, -0.12, ly + 0.05, lz + ci + 0.1);
    set3(KF, FL, 0.14, ly + 0.05, lz + ci - 0.05);
    set3(KF, HR, -0.36, ly + 0.7, lz + ci + 0.18);
    set3(KF, HL, 0.36, ly + 0.72, lz + ci + 0.02);
    set2(KF, FPL, 0, 0.5);
  }
  // Hermite por canal com tangentes de diferenças finitas (Catmull-Rom não uniforme), pontas paradas
  const KTIME = [0, 0.25, 0.45, 0.65, 0.85, 1];
  const KARR = [KA, KB, KC, KD, KE, KF];
  function sampleKeys(out, keys, times, k) {
    const nk = keys.length;
    let i = 0;
    while (i < nk - 2 && k > times[i + 1]) i++;
    const t0 = times[i],
      t1 = times[i + 1],
      d = t1 - t0;
    const u = clamp((k - t0) / d, 0, 1);
    const u2 = u * u,
      u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1,
      h10 = u3 - 2 * u2 + u,
      h01 = -2 * u3 + 3 * u2,
      h11 = u3 - u2;
    const A = keys[i],
      B = keys[i + 1];
    const Am = i > 0 ? keys[i - 1] : null,
      Bp = i + 2 < nk ? keys[i + 2] : null;
    for (let c = 0; c < NC; c++) {
      const m0 = Am ? ((B[c] - Am[c]) / (t1 - times[i - 1])) * d : 0;
      const m1 = Bp ? ((Bp[c] - A[c]) / (times[i + 2] - t0)) * d : 0;
      out[c] = h00 * A[c] + h10 * m0 + h01 * B[c] + h11 * m1;
    }
  }

  // montado: cavaleiro sentado, pernas abertas em volta do cavalo, pés nos estribos, rédeas na mão esquerda,
  // espada em descanso com a mão na coxa direita (lâmina para baixo e para trás, por fora do cavalo)
  function poseRide(a, gait, phase, bob) {
    base(a);
    const g = clamp(gait, 0, 3);
    const gk = g / 3;
    const ph = TAU * phase;
    const sn = Math.sin(ph),
      cs = Math.cos(ph);
    // balanço: passo = aceno pequeno; trote = quique curto (2x por ciclo); galope = balanço longo
    const walkK = clamp(1 - Math.abs(g - 1), 0, 1),
      trotK = clamp(1 - Math.abs(g - 2), 0, 1),
      galK = clamp(g - 2, 0, 1);
    const rock = 0.04 * walkK * sn + 0.03 * trotK * Math.sin(2 * ph) + 0.12 * galK * sn;
    const seat = P.rideSeatY - P.rideBobAbsorb * (bob || 0) - 0.02 * trotK * Math.abs(Math.sin(ph)) - 0.035 * galK * (0.5 + 0.5 * cs);
    set3(a, PP, 0, seat, -0.03 + 0.02 * galK * cs);
    set3(a, PR, -0.06 + rock, 0, 0);
    set3(a, SR, 0.06 + 0.1 * gk - rock * 0.7, 0.03, 0);
    set3(a, CR, 0.02 + 0.06 * gk - rock * 0.45 + 0.04 * galK * Math.sin(ph - 0.6), 0.05, 0);
    a[LOOK] = 0.02;
    // pernas em volta do cavalo
    const sy = P.rideSeatY;
    set3(a, FR, -0.33, sy - 0.6, 0.12 + 0.03 * galK * sn);
    set3(a, FL, 0.33, sy - 0.6, 0.12 + 0.03 * galK * sn);
    set3(a, KR, -0.8, 0.05, 0.6);
    set3(a, KL, 0.8, 0.05, 0.6);
    set2(a, FPR, -0.22, -0.3);
    set2(a, FPL, -0.22, 0.3);
    // rédeas na frente (mão esquerda); mão da espada apoiada na coxa direita, lâmina para baixo e para trás
    set3(a, HL, 0.1, sy + 0.42 + 0.03 * galK * sn, 0.4 + 0.04 * galK * cs);
    set3(a, EL, 1, -0.6, -0.4);
    set3(a, HR, -0.33, sy + 0.16, 0.24);
    set3(a, ER, -0.6, 0.2, -1);
    set3(a, BL, 2.1, 0, -0.45);
    set2(a, WL, 0.35, -0.1);
  }

  // montar: 0 em pé ao lado (agacha) .. 1 montado. A perna direita passa por cima.
  // (o integrador leva o root do chão até a sela durante mountTime)
  function mountKeys(gait, phase, bob) {
    // K0: impulso (agachado, mão esquerda na sela)
    base(KA);
    set3(KA, PP, 0, 0.8, 0);
    set3(KA, PR, 0.2, 0.15, 0);
    set3(KA, SR, 0.15, 0, 0);
    set3(KA, FR, -0.12, 0.05, 0.02);
    set3(KA, FL, 0.13, 0.05, -0.02);
    set3(KA, HL, 0.12, 1.15, 0.4);
    set3(KA, HR, -0.36, 0.85, 0.2);
    set3(KA, BL, 0.1, 0, -0.36);
    // K1 (0.4): no ar, perna direita sobe aberta para o lado e para trás
    base(KB);
    set3(KB, PP, 0, 0.62, 0);
    set3(KB, PR, 0.3, 0.25, -0.12);
    set3(KB, SR, 0.25, -0.1, 0.05);
    set3(KB, CR, 0.05, -0.05, 0);
    set3(KB, FR, -0.55, 0.62, -0.45);
    set3(KB, FL, 0.14, 0.0, 0.05);
    set3(KB, KR, -0.6, 0.6, -0.3);
    set2(KB, FPR, 0.7, -0.4);
    set3(KB, HL, 0.12, 0.95, 0.38);
    set3(KB, HR, -0.34, 0.95, 0.2);
    set3(KB, BL, 0.6, 0, -0.9);
    // K2 (0.7): perna passou por cima, descendo na sela
    base(KC);
    set3(KC, PP, 0, 0.28, 0);
    set3(KC, PR, 0.12, 0.08, -0.06);
    set3(KC, SR, 0.12, 0, 0);
    set3(KC, FR, -0.48, -0.15, 0.05);
    set3(KC, FL, 0.3, -0.45, 0.1);
    set3(KC, KR, -0.8, 0.2, 0.5);
    set3(KC, KL, 0.8, 0.05, 0.6);
    set2(KC, FPR, 0.2, -0.3);
    set2(KC, FPL, -0.1, 0.3);
    set3(KC, HL, 0.1, 0.65, 0.4);
    set3(KC, HR, -0.25, 0.6, 0.27);
    set3(KC, BL, 0.9, 0, -0.7);
    poseRide(KD, gait, phase, bob);
  }
  const MTIME = [0, 0.4, 0.7, 1];
  const MARR = [KA, KB, KC, KD];

  // ---------------------------------------------------------------------------------------------
  // IK de duas juntas com polo
  // ---------------------------------------------------------------------------------------------
  const vJ = new THREE.Vector3(),
    vT = new THREE.Vector3(),
    vU = new THREE.Vector3(),
    vPo = new THREE.Vector3(),
    vX = new THREE.Vector3(),
    vY = new THREE.Vector3(),
    vZ = new THREE.Vector3(),
    vTmp = new THREE.Vector3();
  const mB = new THREE.Matrix4();
  const qInv = new THREE.Quaternion(),
    qHinge = new THREE.Quaternion(),
    qT1 = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0);
  // polo do quadro anterior por membro (ver ik2)
  const MEMO = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3());
  // parentQ/parentPos: orientação/posição (root) do pai da junta de cima; off: posição local da junta
  // de cima no pai; a, b: comprimentos; T: alvo (root); pole: direção do polo (root); sg: +1 joelho
  // (dobra para trás, polo = joelho), -1 cotovelo (dobra para frente, polo = cotovelo).
  // Saídas: outUp (local da junta de cima), devolve o ângulo da dobra; outLowRoot = orientação (root) do segmento de baixo.
  function ik2(parentQ, parentPos, off, a, b, T, pole, sg, outUp, outLowRoot, memo) {
    vJ.copy(off).applyQuaternion(parentQ).add(parentPos);
    vT.copy(T).sub(vJ);
    let D = vT.length();
    if (D < 1e-5) {
      vT.set(0, -1, 0);
      D = 1e-5;
    } else vT.divideScalar(D);
    D = clamp(D, Math.abs(a - b) + 0.02, (a + b) * 0.9995);
    const cosk = clamp((a * a + b * b - D * D) / (2 * a * b), -1, 1);
    const k = Math.PI - Math.acos(cosk); // dobra a partir do reto
    const phi = Math.atan2(b * Math.sin(k), a + b * Math.cos(k));
    // polo perpendicular à direção do alvo. Se o polo fica quase paralelo ao alvo (o membro aponta para
    // onde o cotovelo/joelho deveria apontar), mistura, de forma contínua, o polo usado no quadro anterior
    // (memo): a torção do membro fica onde estava em vez de virar de repente.
    vPo.copy(pole).normalize();
    const pd = vPo.dot(vT);
    vPo.addScaledVector(vT, -pd);
    const pl = vPo.length();
    if (pl < 0.5 && memo.lengthSq() > 0.5) {
      vTmp.copy(memo).addScaledVector(vT, -memo.dot(vT));
      const al = vTmp.length();
      if (al > 1e-6) {
        const k2 = (0.5 - pl) / 0.5;
        vPo.multiplyScalar(1 - k2).addScaledVector(vTmp, k2 / al);
      }
    }
    if (vPo.lengthSq() < 1e-10) vPo.set(1, 0, 0).addScaledVector(vT, -vT.x);
    vPo.normalize();
    memo.copy(vPo);
    // direção do osso de cima
    vU.copy(vT).multiplyScalar(Math.cos(phi)).addScaledVector(vPo, Math.sin(phi));
    vY.copy(vU).negate();
    vZ.copy(vPo).addScaledVector(vU, -vPo.dot(vU)).normalize().multiplyScalar(sg);
    vX.crossVectors(vY, vZ).normalize();
    vZ.crossVectors(vX, vY);
    mB.makeBasis(vX, vY, vZ);
    qT1.setFromRotationMatrix(mB); // orientação (root) do osso de cima
    qHinge.setFromAxisAngle(AX, sg * k);
    outLowRoot.copy(qT1).multiply(qHinge);
    qInv.copy(parentQ).invert();
    outUp.copy(qInv).multiply(qT1);
    return sg * k;
  }

  // ---------------------------------------------------------------------------------------------
  // Esqueleto fantasma (pose da travessia) — quaternions locais e auxiliares no espaço do root
  // ---------------------------------------------------------------------------------------------
  const JN = ['pelvis', 'spine', 'chest', 'neck', 'head', 'shoulderR', 'elbowR', 'wristR', 'shoulderL', 'elbowL', 'wristL', 'hipR', 'kneeR', 'ankleR', 'hipL', 'kneeL', 'ankleL'];
  const J = {};
  for (const n of JN) J[n] = new THREE.Quaternion();
  const pelPos = new THREE.Vector3();
  const qPr = new THREE.Quaternion(),
    qSr = new THREE.Quaternion(),
    qCr = new THREE.Quaternion(),
    qLowR = new THREE.Quaternion(),
    qLowL = new THREE.Quaternion(),
    qW = new THREE.Quaternion(),
    qF = new THREE.Quaternion();
  const pSp = new THREE.Vector3(),
    pCh = new THREE.Vector3();
  const tgt = new THREE.Vector3(),
    pol = new THREE.Vector3();
  const eu = new THREE.Euler(0, 0, 0, 'XYZ'),
    euF = new THREE.Euler(0, 0, 0, 'YXZ');
    const lens = { arm1: 0.34, arm2: 0.32, leg1: 0.44, leg2: 0.44, ok: false };

  function readLens(rig) {
    if (lens.ok) return;
    lens.arm1 = rig.elbowR.position.length() || 0.34;
    lens.arm2 = rig.wristR.position.length() || 0.32;
    lens.leg1 = rig.kneeR.position.length() || 0.44;
    lens.leg2 = rig.ankleR.position.length() || 0.44;
    lens.ok = true;
  }

  // FK do tronco de um vetor de canais: pelPos, qPr, qSr, qCr, pCh (+ J.pelvis/spine/chest)
  function torsoFK(rig, A) {
    pelPos.set(A[PP], A[PP + 1], A[PP + 2]);
    eu.set(A[PR], A[PR + 1], A[PR + 2], 'XYZ');
    J.pelvis.setFromEuler(eu);
    qPr.copy(J.pelvis);
    eu.set(A[SR], A[SR + 1], A[SR + 2], 'XYZ');
    J.spine.setFromEuler(eu);
    qSr.copy(qPr).multiply(J.spine);
    pSp.copy(rig.spine.position).applyQuaternion(qPr).add(pelPos);
    eu.set(A[CR], A[CR + 1], A[CR + 2], 'XYZ');
    J.chest.setFromEuler(eu);
    qCr.copy(qSr).multiply(J.chest);
    pCh.copy(rig.chest.position).applyQuaternion(qSr).add(pSp);
  }
  // Mãos: a mola não anda em linha reta no espaço do root (passaria pelo ombro e o braço viraria);
  // anda em coordenadas esféricas em volta do ombro, no espaço do peito: [azimute, elevação, distância].
  // Assim a mão "dá a volta" (o braço varre pelo lado) entre poses distantes.
  const TGS = new Float64Array(6),
    CHS = new Float64Array(6),
    CVS = new Float64Array(6);
  const qCi = new THREE.Quaternion();
  function handsToSph(rig, A, out) {
    torsoFK(rig, A);
    qCi.copy(qCr).invert();
    for (let s = 0; s < 2; s++) {
      const hi = s === 0 ? HR : HL;
      vJ.copy(s === 0 ? rig.shoulderR.position : rig.shoulderL.position).applyQuaternion(qCr).add(pCh);
      vTmp.set(A[hi], A[hi + 1], A[hi + 2]).sub(vJ).applyQuaternion(qCi);
      const d = Math.max(vTmp.length(), 1e-4);
      out[s * 3] = Math.atan2(vTmp.x, vTmp.z);
      out[s * 3 + 1] = Math.asin(clamp(vTmp.y / d, -1, 1));
      out[s * 3 + 2] = d;
    }
  }
  function sphToHand(rig, s, out) {
    const az = CHS[s * 3],
      el = CHS[s * 3 + 1],
      d = CHS[s * 3 + 2];
    const ce = Math.cos(el);
    out.set(Math.sin(az) * ce * d, Math.sin(el) * d, Math.cos(az) * ce * d).applyQuaternion(qCr);
    vJ.copy(s === 0 ? rig.shoulderR.position : rig.shoulderL.position).applyQuaternion(qCr).add(pCh);
    out.add(vJ);
  }

  // monta J a partir de CH
  function buildGhost(rig) {
    torsoFK(rig, CH);
    // cabeça estabilizada: compensa a inclinação do tronco e olha para LOOK
    const totP = CH[PR] + CH[SR] + CH[CR];
    const totR = CH[PR + 2] + CH[SR + 2] + CH[CR + 2];
    const totY = CH[PR + 1] + CH[SR + 1] + CH[CR + 1];
    eu.set(-0.5 * totP + 0.45 * CH[LOOK], -0.5 * totY, -0.5 * totR, 'XYZ');
    J.neck.setFromEuler(eu);
    eu.set(-0.42 * totP + 0.55 * CH[LOOK] - 0.04, -0.4 * totY, -0.42 * totR, 'XYZ');
    J.head.setFromEuler(eu);
    // braços (IK no espaço do peito); alvo das mãos vem das coordenadas esféricas (CHS)
    sphToHand(rig, 0, tgt);
    pol.set(CH[ER], CH[ER + 1], CH[ER + 2]);
    const kR = ik2(qCr, pCh, rig.shoulderR.position, lens.arm1, lens.arm2, tgt, pol, -1, J.shoulderR, qLowR, MEMO[0]);
    eu.set(kR, 0, 0, 'XYZ');
    J.elbowR.setFromEuler(eu);
    sphToHand(rig, 1, tgt);
    pol.set(CH[EL], CH[EL + 1], CH[EL + 2]);
    const kL = ik2(qCr, pCh, rig.shoulderL.position, lens.arm1, lens.arm2, tgt, pol, -1, J.shoulderL, qLowL, MEMO[1]);
    eu.set(kL, 0, 0, 'XYZ');
    J.elbowL.setFromEuler(eu);
    // pulso direito (espada): Euler local direto (FK). Por direção absoluta o pulso virava quando a lâmina
    // pedida ficava atrás do antebraço; em ângulos locais limitados ele é sempre contínuo.
    eu.set(CH[BL], CH[BL + 1], CH[BL + 2], 'XYZ');
    J.wristR.setFromEuler(eu);
    eu.set(CH[WL], 0, CH[WL + 1], 'XYZ');
    J.wristL.setFromEuler(eu);
    // pernas (IK no espaço do quadril)
    legGhost(rig.hipR.position, FR, KR, FPR, J.hipR, J.kneeR, J.ankleR, qLowR, MEMO[2]);
    legGhost(rig.hipL.position, FL, KL, FPL, J.hipL, J.kneeL, J.ankleL, qLowL, MEMO[3]);
  }
  function legGhost(off, fi, ki, pi, qHip, qKnee, qAnk, qTmp, memo) {
    tgt.set(CH[fi], CH[fi + 1], CH[fi + 2]);
    pol.set(CH[ki], CH[ki + 1], CH[ki + 2]);
    const k = ik2(qPr, pelPos, off, lens.leg1, lens.leg2, tgt, pol, 1, qHip, qTmp, memo);
    eu.set(k, 0, 0, 'XYZ');
    qKnee.setFromEuler(eu);
    euF.set(CH[pi], CH[pi + 1], 0, 'YXZ');
    qF.setFromEuler(euF);
    qAnk.copy(qTmp).invert().multiply(qF);
  }

  // ---------------------------------------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------------------------------------
  const T = { params: P, weight: 0, crouch: 0 };
  const sW = S(0); // peso da travessia
  const sCr = S(0); // agachamento do pouso (aditivo)
  const sHat = S(0); // chapéu (aditivo)
  let prevState = 'ground';
  let lastVy = 0,
    lastSpeed = 0,
    lastClimbK = 0,
    endFade = 0;
  let rootY = 0,
    rootVy = 0,
    rootAy = 0,
    rootInit = false;
  let snapped = false; // canais começam no alvo quando W sai do zero
  const locoPel = new THREE.Vector3();
  const offEnd = new THREE.Vector3();

  const TRAV = { air: 1, hang: 1, climb: 1, ride: 1, mounting: 1, dismount: 1 };

  // ---------------------------------------------------------------------------------------------
  // pouso: agacha mantendo os pés (IK nas pernas para os tornozelos atuais)
  // ---------------------------------------------------------------------------------------------
  const ankR = new THREE.Vector3(),
    ankL = new THREE.Vector3(),
    kneR = new THREE.Vector3(),
    kneL = new THREE.Vector3(),
    hipW = new THREE.Vector3();
  const qAnkR = new THREE.Quaternion(),
    qAnkL = new THREE.Quaternion(),
    qD = new THREE.Quaternion(),
    qH = new THREE.Quaternion(),
    qK = new THREE.Quaternion();
  // posição (root) do tornozelo e do joelho de uma perna, e orientação (root) do pé, com a pose atual
  function legNow(rig, hip, knee, ankle, outAnk, outKnee, outQ) {
    qH.copy(rig.pelvis.quaternion).multiply(hip.quaternion);
    hipW.copy(hip.position).applyQuaternion(rig.pelvis.quaternion).add(rig.pelvis.position);
    outKnee.copy(knee.position).applyQuaternion(qH).add(hipW);
    qK.copy(qH).multiply(knee.quaternion);
    outAnk.copy(ankle.position).applyQuaternion(qK).add(outKnee);
    outQ.copy(qK).multiply(ankle.quaternion);
  }
  function legTo(rig, hip, knee, ankle, ank, kneeP, qAnk, memo) {
    // polo = onde o joelho estava (direção a partir do quadril), então a perna não gira
    hipW.copy(hip.position).applyQuaternion(rig.pelvis.quaternion).add(rig.pelvis.position);
    pol.copy(kneeP).sub(hipW);
    const k = ik2(rig.pelvis.quaternion, rig.pelvis.position, hip.position, lens.leg1, lens.leg2, ank, pol, 1, hip.quaternion, qK, memo);
    knee.quaternion.setFromAxisAngle(AX, k);
    ankle.quaternion.copy(qK).invert().multiply(qAnk);
  }
  function addRot(j, x, y, z) {
    eu.set(x, y, z, 'XYZ');
    qD.setFromEuler(eu);
    j.quaternion.multiply(qD);
  }
  function applyCrouch(rig, c) {
    legNow(rig, rig.hipR, rig.kneeR, rig.ankleR, ankR, kneR, qAnkR);
    legNow(rig, rig.hipL, rig.kneeL, rig.ankleL, ankL, kneL, qAnkL);
    rig.pelvis.position.y -= P.landDepth * c;
    rig.pelvis.position.z -= 0.04 * c;
    addRot(rig.pelvis, 0.32 * c, 0, 0);
    addRot(rig.spine, 0.22 * c, 0, 0);
    addRot(rig.chest, 0.08 * c, 0, 0);
    addRot(rig.neck, -0.3 * c, 0, 0);
    addRot(rig.head, -0.25 * c, 0, 0);
    // braços vão para a frente e para fora (equilíbrio), cotovelos dobram
    addRot(rig.shoulderL, -0.55 * c, 0, 0.35 * c);
    addRot(rig.elbowL, -0.35 * c, 0, 0);
    addRot(rig.shoulderR, -0.3 * c, 0, -0.25 * c);
    addRot(rig.elbowR, -0.2 * c, 0, 0);
    addRot(rig.wristR, -0.55 * c, 0, 0); // lâmina sobe junto (a ponta não entra no chão)
    legTo(rig, rig.hipR, rig.kneeR, rig.ankleR, ankR, kneR, qAnkR, MEMO[4]);
    legTo(rig, rig.hipL, rig.kneeL, rig.ankleL, ankL, kneL, qAnkL, MEMO[5]);
  }

  // ---------------------------------------------------------------------------------------------
  // P.pose
  // ---------------------------------------------------------------------------------------------
  // ctx = { state, vy, speed, t, landing, climbK, horseGait, horsePhase, horseBob,
  //         ledgeY?, ledgeZ?, hangSide?, slashWeight? }
  T.pose = function (rig, dt, ctx) {
    dt = clamp(dt || 0, 0, 0.1);
    if (dt <= 0 || !rig) return;
    ctx = ctx || {};
    readLens(rig);
    const state = ctx.state || 'ground';
    const vy = ctx.vy || 0;
    const speed = ctx.speed || 0;
    const tS = ctx.t || 0;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    const trav = TRAV[state] === 1;

    // ---- aceleração vertical do root (para o chapéu e o cavaleiro); teleporte zera
    const ry = rig.root.position.y;
    if (!rootInit || Math.abs(ry - rootY) > 0.6) {
      rootInit = true;
      rootY = ry;
      rootVy = 0;
      rootAy = 0;
    }
    const vyNow = (ry - rootY) / dt;
    const ayRaw = clamp((vyNow - rootVy) / dt, -60, 60);
    rootVy = vyNow;
    rootY = ry;
    rootAy += (ayRaw - rootAy) * (1 - Math.exp(-14 * dt));

    // ---- transições
    if (prevState === 'air' && state === 'ground') {
      // pouso: empurra a mola do agachamento (mais forte quanto mais rápido caiu; correndo absorve menos)
      const imp = clamp(-lastVy / 10, 0.2, 1.2) * (1 - 0.5 * sstep(2, 6, Math.max(speed, lastSpeed)));
      sCr.v += P.landKick * imp;
    }
    // fim da subida: a pose final já é a da locomoção deslocada; o integrador põe o root em cima e volta ao chão
    if (prevState === 'climb' && state !== 'climb' && lastClimbK > 0.9) {
      sW.x = 0;
      sW.v = 0;
    }
    if (state !== 'climb') endFade = 0;
    prevState = state;
    lastVy = vy;
    lastSpeed = speed;

    // ---- pesos
    const wT = trav ? 1 : 0;
    for (let i = 0; i < n; i++) {
      spr(sW, wT, wT > sW.x ? P.wRise : P.wFall, 1.0, h);
      spr(sCr, clamp(ctx.landing || 0, 0, 1), 14, 0.75, h);
      spr(sHat, 0, 14, 0.35, h, -P.hatVert * rootAy);
    }
    if (sW.x < 0) (sW.x = 0), (sW.v = Math.max(0, sW.v));
    if (sW.x > 1) (sW.x = 1), (sW.v = Math.min(0, sW.v));
    const W = sW.x;
    const crouch = clamp(sCr.x, 0, 1);
    T.weight = W;
    T.crouch = crouch;
    const hatAdd = clamp(sHat.x, -0.18, 0.18);

    if (W < 1e-4 && crouch < 1e-4 && Math.abs(hatAdd) < 1e-4) {
      snapped = false;
      return; // peso zero: não mexe em nada
    }

    // ---- alvos do estado
    let chw = P.chW;
    if (trav || W > 1e-4) {
      const ly = ctx.ledgeY != null ? ctx.ledgeY : P.hangLedgeY;
      const lz = ctx.ledgeZ != null ? ctx.ledgeZ : P.hangWallZ;
      if (state === 'air') {
        const fall = sstep(1.5, -2.5, vy);
        const leap = sstep(2.5, 6, speed);
        poseAir(TG, fall, leap);
        chw = P.chWAir;
      } else if (state === 'hang') {
        poseHang(TG, ly, lz);
        // balanço: mais forte logo que agarra, depois um respiro pequeno
        const amp = 0.035 + 0.09 * Math.exp(-2.2 * tS);
        const sn = Math.sin(2.7 * tS);
        const side = clamp(ctx.hangSide || 0, -1, 1);
        TG[PP + 2] -= amp * (0.5 + 0.5 * sn);
        TG[PP] += 0.025 * Math.sin(1.35 * tS + 0.7) + 0.08 * side;
        TG[PR] += amp * 0.9 * sn;
        TG[PR + 2] += 0.04 * Math.sin(1.35 * tS + 0.7) - 0.1 * side;
        TG[FR + 2] -= amp * 0.3 * (0.5 + 0.5 * sn);
        TG[FL + 2] -= amp * 0.3 * (0.5 + 0.5 * sn);
        TG[FR] += 0.06 * side;
        TG[FL] += 0.06 * side;
      } else if (state === 'climb') {
        const k = clamp(ctx.climbK || 0, 0, 1);
        climbKeys(ly, lz);
        sampleKeys(TG, KARR, KTIME, k);
        lastClimbK = k;
        endFade = sstep(0.72, 1.0, k);
        offEnd.set(0, ly, lz + P.climbIn);
        chw = P.chWClimb;
      } else if (state === 'ride') {
        poseRide(TG, ctx.horseGait || 0, ctx.horsePhase || 0, ctx.horseBob || 0);
        chw = P.chWRide;
      } else if (state === 'mounting' || state === 'dismount') {
        let k = clamp(tS / Math.max(P.mountTime, 0.05), 0, 1);
        if (state === 'dismount') k = 1 - k;
        mountKeys(ctx.horseGait || 0, ctx.horsePhase || 0, ctx.horseBob || 0);
        sampleKeys(TG, MARR, MTIME, k);
        chw = 22;
      }
      // saindo para o chão: os alvos ficam onde estavam (só W cai)
      if (state === 'air' || state === 'hang' || state === 'climb' || state === 'ride' || state === 'mounting' || state === 'dismount') {
        handsToSph(rig, TG, TGS);
        if (!snapped) {
          for (let i = 0; i < NC; i++) (CH[i] = TG[i]), (CV[i] = 0);
          for (let i = 0; i < 6; i++) (CHS[i] = TGS[i]), (CVS[i] = 0);
          snapped = true;
        }
        // azimute: caminho mais curto a partir do atual
        for (let s = 0; s < 2; s++) {
          const i = s * 3;
          while (TGS[i] - CHS[i] > Math.PI) TGS[i] -= TAU;
          while (TGS[i] - CHS[i] < -Math.PI) TGS[i] += TAU;
        }
        const w2 = chw * chw,
          z2 = 2 * chw;
        for (let s = 0; s < n; s++) {
          for (let i = 0; i < NC; i++) {
            const a = w2 * (TG[i] - CH[i]) - z2 * CV[i];
            CV[i] += a * h;
            CH[i] += CV[i] * h;
          }
          for (let i = 0; i < 6; i++) {
            const a = w2 * (TGS[i] - CHS[i]) - z2 * CVS[i];
            CVS[i] += a * h;
            CHS[i] += CVS[i] * h;
          }
        }
      }
    }

    // ---- mistura da pose da travessia por cima
    if (W > 1e-4 && snapped) {
      buildGhost(rig);
      const sl = clamp(ctx.slashWeight || 0, 0, 1);
      const e = endFade;
      const wB = W * (1 - e); // corpo
      const wT2 = wB * (1 - 0.5 * sl); // tronco (golpe no ar ainda aparece)
      const wA = wB * (1 - 0.9 * sl); // braços
      locoPel.copy(rig.pelvis.position);
      if (e > 0) locoPel.addScaledVector(offEnd, e);
      rig.pelvis.position.lerpVectors(locoPel, pelPos, wB);
      rig.pelvis.quaternion.slerp(J.pelvis, wB);
      rig.spine.quaternion.slerp(J.spine, wT2);
      rig.chest.quaternion.slerp(J.chest, wT2);
      rig.neck.quaternion.slerp(J.neck, wT2);
      rig.head.quaternion.slerp(J.head, wT2);
      rig.shoulderR.quaternion.slerp(J.shoulderR, wA);
      rig.elbowR.quaternion.slerp(J.elbowR, wA);
      rig.wristR.quaternion.slerp(J.wristR, wA);
      rig.shoulderL.quaternion.slerp(J.shoulderL, wA);
      rig.elbowL.quaternion.slerp(J.elbowL, wA);
      rig.wristL.quaternion.slerp(J.wristL, wA);
      rig.hipR.quaternion.slerp(J.hipR, wB);
      rig.kneeR.quaternion.slerp(J.kneeR, wB);
      rig.ankleR.quaternion.slerp(J.ankleR, wB);
      rig.hipL.quaternion.slerp(J.hipL, wB);
      rig.kneeL.quaternion.slerp(J.kneeL, wB);
      rig.ankleL.quaternion.slerp(J.ankleL, wB);
    }

    // ---- pouso (aditivo, mantém os pés)
    if (crouch > 1e-4) applyCrouch(rig, crouch);

    // ---- chapéu: atraso pela aceleração vertical (aditivo; a mola da locomoção continua por baixo)
    if (Math.abs(hatAdd) > 1e-5) {
      eu.set(hatAdd, 0, 0, 'XYZ');
      qD.setFromEuler(eu);
      rig.hat.quaternion.multiply(qD);
    }
  };
  return T;
}
