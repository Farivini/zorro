// Cavalo do mascarado (desenho nosso): tordilho claro manchado, crina e cauda
// escuras com mola, manta da sela em laranja-queimado (o único toque quente),
// sela, cabeçada e rédeas escuras, estribos.
// Contrato em docs/CONTRATO-v5.md (seção 3). ES module puro: THREE e mat chegam por parâmetro.
//
// Convenções iguais às do herói: o cavalo olha para +z local, ESQUERDA = +x, cima = +y, metros.
// face 0 = olhando +z do mundo; frente no mundo = (sin face, cos face).
//
// Como anda sem patinar
// - O relógio do ciclo (phase) avança com a DISTÂNCIA percorrida (mais um pouco pelo giro).
// - Cada pata tem um estado: APOIO (o casco fica preso a um ponto do MUNDO; a cada quadro ele é
//   convertido para o espaço do cavalo) ou BALANÇO (curva Hermite, no espaço do cavalo, do ponto
//   onde levantou até o próximo ponto de pouso, que é recalculado a cada quadro).
// - A pata levanta quando a sua fase entra na parte de balanço do ciclo (ou se esticou demais) e
//   pousa quando o balanço termina. Cada andadura tem fases por pata, fração de apoio, passada e
//   altura; tudo é misturado pela velocidade (sem trocar de andadura de uma vez).
// - IK por pata (plano sagital + abertura lateral): ombro/quadril (pivô alto, a escápula e o fêmur
//   giram junto), joelho/jarrete, canela, quartela e casco. A quartela funciona como amortecedor:
//   o ângulo dela é resolvido para a perna ficar quase esticada; o casco no apoio fica nivelado.
// - A altura do tronco é a do ritmo da andadura, mas nunca maior do que as patas no chão alcançam
//   (assim nenhuma pata de apoio "descola" do chão quando o casco está lá na frente ou atrás).
// Tudo por molas com subpassos (≤ 1/120 s): igual a 30, 60 ou 120 fps. Nada é alocado por quadro.

export function createHorse(THREE, mat, opts) {
  opts = opts || {};
  const V3 = THREE.Vector3;
  const PI = Math.PI;
  const TAU = PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const frac = (x) => x - Math.floor(x);
  // mínimo suave (sempre <= min(a, b))
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  // mola de 2ª ordem com subpassos (independente de FPS). w = rad/s, z = amortecimento, f = força externa
  const S = (x) => ({ x: x || 0, v: 0, a: 0 });
  function spr(s, target, w, z, dt, f) {
    const n = Math.max(1, Math.ceil(dt * 120 - 1e-6));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = w * w * (target - s.x) - 2 * z * w * s.v + (f || 0);
      s.a = a;
      s.v += a * h;
      s.x += s.v * h;
    }
  }
  // aleatório determinístico (idle)
  let seed = (opts.seed || 20261226) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  // ---------------------------------------------------------------------------------------------
  // Parâmetros (ajustáveis em H.params)
  // ---------------------------------------------------------------------------------------------
  const P = Object.assign(
    {
      walk: 1.7, // m/s passo (meio joystick)
      trot: 3.8, // m/s trote (joystick todo)
      gallop: 9.0, // m/s galope (com run)
      deadZone: 0.12,
      accel: 1.9, // m/s² máx. ao acelerar (bem mais pesado que o herói)
      accelGallop: 3.2, // m/s² já embalado
      brake: 4.6, // m/s² máx. ao frear
      jerk: 4.5, // quão rápido a aceleração chega no alvo (sem tranco)
      speedGain: 1.5,
      turnStand: 1.4, // rad/s máx. girando parado
      turnWalk: 1.9, // rad/s no passo
      turnGallop: 1.05, // rad/s no galope
      turnGain: 2.6, // erro de ângulo -> velocidade angular
      turnResp: 4.5, // inércia do giro (herói usa 25)
      turnSlow: 0.75, // em giro grande a velocidade alvo cai até (1 - turnSlow)
      maxSwingT: 0.55, // s: um balanço nunca demora mais que isso
      maxBack: 0.72, // m: pata de apoio esticada demais para trás -> levanta
      maxFwd: 0.75,
      maxSide: 0.3,
      bodyY: 1.15, // altura do centro do tronco (cernelha ~1.59 m)
    },
    opts.params || {}
  );

  // ---------------------------------------------------------------------------------------------
  // Materiais (5 shaders, reusados em todas as peças)
  // ---------------------------------------------------------------------------------------------
  // pelagem tordilha: letras claras; noise alto faz células mais escuras espalhadas (as pintas)
  const coatM = mat({ cell: 0.085, baseCol: [0.84, 0.84, 0.88], emi: [0.24, 0.24, 0.27], fill: 0.24, noise: 1.0 });
  // canelas e quartelas: cinza mais escuro (pernas escurecem no tordilho)
  const legM = mat({ cell: 0.07, baseCol: [0.6, 0.6, 0.66], emi: [0.14, 0.14, 0.17], fill: 0.14, noise: 0.5 });
  // crina, cauda, cascos, olhos: escuro
  const hairM = mat({ cell: 0.06, baseCol: [0.3, 0.3, 0.37], emi: [0.05, 0.05, 0.08], fill: 0.04, noise: 0.5, double: true });
  // couro da sela, cabeçada, rédeas, loros e estribos: escuro neutro
  const tackM = mat({ cell: 0.055, baseCol: [0.42, 0.37, 0.35], emi: [0.07, 0.06, 0.06], fill: 0.06, noise: 0.2, double: true });
  // manta da sela: laranja-queimado (o destaque quente, com parcimônia)
  const warmM = mat({ cell: 0.07, baseCol: [0.92, 0.42, 0.14], emi: [0.26, 0.1, 0.03], fill: 0.1, noise: 0.3, double: true });

  // ---------------------------------------------------------------------------------------------
  // Geometria: peças simples juntadas numa malha só quando são rígidas e do mesmo material
  // ---------------------------------------------------------------------------------------------
  const G = () => new THREE.Group();
  const add = (parent, geo, m, x, y, z) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    parent.add(me);
    return me;
  };
  // perfil de torno [raio, y] de baixo para cima, em torno de y
  const lathe = (prof, seg) => new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg || 16);
  // torno deitado ao longo de +z (perfil [raio, z] de trás para frente), com escala lateral sx
  const latheZ = (prof, seg, sx, sy) => {
    const g = lathe(prof, seg);
    g.rotateX(PI / 2); // y do perfil -> z
    g.scale(sx || 1, sy || 1, 1);
    return g;
  };
  // geometria já posicionada (cópia transformada)
  const T = (g, x, y, z, rx, ry, rz, sx, sy, sz) => {
    if (sx) g.scale(sx, sy, sz);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x || 0, y || 0, z || 0);
    return g;
  };
  // junta várias geometrias indexadas numa só (posição, normal, uv)
  function merge(list) {
    let nv = 0, ni = 0;
    for (const g of list) {
      nv += g.attributes.position.count;
      ni += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let ov = 0, oi = 0;
    for (const g of list) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array, ov * 3);
      nor.set(g.attributes.normal.array, ov * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, ov * 2);
      if (g.index) for (let i = 0; i < g.index.count; i++) idx[oi + i] = g.index.array[i] + ov;
      else for (let i = 0; i < c; i++) idx[oi + i] = i + ov;
      oi += g.index ? g.index.count : c;
      ov += c;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }

  const root = G(); // posição/yaw no mundo (H.update)
  const body = G(); // tronco: sobe/desce (bob), arfa, inclina (pitch) e deita na curva (roll)
  root.add(body);
  body.position.y = P.bodyY;

  // ---------- tronco: barril + peito + garupa + cernelha (uma malha) ----------
  const trunk = add(
    body,
    merge([
      latheZ(
        [[0.04, -0.8], [0.17, -0.76], [0.26, -0.66], [0.3, -0.5], [0.315, -0.25], [0.32, 0.05], [0.325, 0.3], [0.31, 0.5], [0.26, 0.66], [0.14, 0.76], [0.03, 0.8]],
        18, 0.82, 1
      ),
      // garupa (topo ~1.50 m, um pouco abaixo da cernelha)
      T(new THREE.SphereGeometry(0.3, 16, 10), 0, 0.07, -0.5, 0, 0, 0, 0.92, 0.95, 1.05),
      // peito e espáduas
      T(new THREE.SphereGeometry(0.3, 16, 10), 0, 0.04, 0.5, 0, 0, 0, 0.86, 1.05, 0.95),
      // cernelha (~1.59 m)
      T(new THREE.SphereGeometry(0.14, 10, 6), 0, 0.3, 0.36, 0, 0, 0, 0.8, 1, 1.7),
    ]),
    coatM
  );

  // ---------- pescoço, cabeça, crina ----------
  const neckBase = G(); // yaw do pescoço (olhar / curva)
  neckBase.position.set(0, 0.18, 0.62);
  body.add(neckBase);
  const neck = G(); // rotation.x: 0 = pescoço em pé; ~0.72 = repouso (para frente e para cima)
  neck.rotation.x = 0.72;
  neckBase.add(neck);
  {
    const g = lathe([[0.25, -0.14], [0.235, 0.02], [0.19, 0.28], [0.15, 0.52], [0.13, 0.7], [0.1, 0.78]], 14);
    g.scale(0.62, 1, 1); // pescoço estreito de lado e fundo de frente
    add(neck, g, coatM);
  }
  // crina: duas "barbatanas" na crista (lado -z do pescoço), dobradas para a direita do cavalo, com mola
  const manePiv = [];
  {
    const spec = [[0.1, -0.19, 0.34, 0.14], [0.43, -0.15, 0.33, 0.12]];
    for (const [y, z, len, hgt] of spec) {
      const pv = G();
      pv.position.set(0, y, z);
      neck.add(pv);
      const g = new THREE.BoxGeometry(0.035, len, hgt);
      g.translate(0, len / 2, -hgt / 2 + 0.02);
      add(pv, g, hairM);
      manePiv.push(pv);
    }
  }
  const head = G(); // nuca; +z da cabeça = focinho
  head.position.set(0, 0.72, 0);
  head.rotation.x = 0.22;
  neck.add(head);
  {
    const ear = (s) => T(new THREE.ConeGeometry(0.035, 0.15, 6), s * 0.055, 0.15, -0.03, -0.8, 0, -s * 0.2);
    add(
      head,
      merge([
        latheZ([[0.04, -0.1], [0.11, -0.05], [0.125, 0.05], [0.115, 0.18], [0.096, 0.34], [0.086, 0.48], [0.075, 0.56], [0.03, 0.61]], 14, 0.72, 1),
        T(new THREE.SphereGeometry(0.12, 12, 8), 0, -0.05, 0.06, 0, 0, 0, 0.68, 1, 1), // ganacha
        ear(1),
        ear(-1),
      ]),
      coatM
    );
    // olhos (escuros) + topete curto
    add(
      head,
      merge([
        new THREE.SphereGeometry(0.03, 6, 5).translate(0.09, 0.05, 0.12),
        new THREE.SphereGeometry(0.03, 6, 5).translate(-0.09, 0.05, 0.12),
        new THREE.BoxGeometry(0.03, 0.06, 0.16).translate(0, 0.12, 0.08),
      ]),
      hairM
    );
    // cabeçada: focinheira + testeira
    add(
      head,
      merge([
        T(new THREE.TorusGeometry(0.094, 0.018, 5, 18), 0, 0, 0.42, 0, 0, 0, 0.74, 1, 1),
        T(new THREE.TorusGeometry(0.128, 0.016, 5, 18), 0, 0, 0.02, 0.35, 0, 0, 0.74, 1, 1),
      ]),
      tackM
    );
  }

  // ---------- cauda: sabugo + crina da cauda, duas molas ----------
  const tail1 = G();
  tail1.position.set(0, 0.24, -0.79);
  body.add(tail1);
  add(tail1, new THREE.CylinderGeometry(0.065, 0.05, 0.26, 8).translate(0, -0.13, 0), hairM);
  const tail2 = G();
  tail2.position.set(0, -0.24, 0);
  tail1.add(tail2);
  {
    const g = lathe([[0.01, -0.8], [0.05, -0.76], [0.11, -0.6], [0.125, -0.4], [0.095, -0.15], [0.05, 0]], 10);
    g.scale(1, 1, 0.6);
    add(tail2, g, hairM);
  }

  // ---------- sela, manta, estribos, rédeas ----------
  // manta (laranja-queimado) abraçando o barril; cilindro aberto deitado em z
  {
    const g = new THREE.CylinderGeometry(0.345, 0.345, 0.62, 20, 1, true, PI - 1.25, 2.5);
    g.rotateX(PI / 2);
    g.scale(0.82, 1, 1);
    add(body, g, warmM, 0, 0, 0.05);
  }
  {
    const seat = new THREE.CylinderGeometry(0.372, 0.372, 0.44, 16, 1, true, PI - 0.85, 1.7);
    seat.rotateX(PI / 2);
    seat.scale(0.82, 1, 1);
    seat.translate(0, 0, 0.02);
    add(
      body,
      merge([
        seat,
        new THREE.BoxGeometry(0.28, 0.09, 0.05).translate(0, 0.395, -0.2), // patilha (trás)
        new THREE.BoxGeometry(0.26, 0.07, 0.06).translate(0, 0.39, 0.23), // arção (frente)
        new THREE.CylinderGeometry(0.032, 0.042, 0.12, 8).translate(0, 0.46, 0.25), // cabeça da sela
        new THREE.CylinderGeometry(0.06, 0.06, 0.025, 10).translate(0, 0.53, 0.25),
      ]),
      tackM
    );
  }
  // onde o quadril do cavaleiro fica (rig.pelvis do herói)
  const saddle = new THREE.Object3D();
  saddle.position.set(0, 0.49, 0.0);
  body.add(saddle);
  // estribos: loro + estribo numa malha, pendurados de um pivô com mola
  const stirPiv = [], stirPt = [];
  for (const s of [1, -1]) {
    const pv = G();
    pv.position.set(s * 0.29, 0.3, 0.05);
    pv.rotation.z = s * 0.06;
    body.add(pv);
    add(
      pv,
      merge([
        new THREE.BoxGeometry(0.02, 0.48, 0.045).translate(0, -0.24, 0),
        new THREE.BoxGeometry(0.05, 0.04, 0.13).translate(0, -0.5, 0.0), // piso
        new THREE.BoxGeometry(0.04, 0.12, 0.02).translate(0, -0.45, 0.06), // arco da frente
        new THREE.BoxGeometry(0.04, 0.12, 0.02).translate(0, -0.45, -0.06),
      ]),
      tackM
    );
    const pt = new THREE.Object3D();
    pt.position.set(0, -0.5, 0);
    pv.add(pt);
    stirPiv.push(pv);
    stirPt.push(pt);
  }
  // rédeas: caixa de 1 m ao longo de +z, posta na boca e apontada para as mãos a cada quadro
  const reins = [];
  for (let i = 0; i < 2; i++) {
    const g = new THREE.BoxGeometry(0.016, 0.03, 1);
    g.translate(0, 0, 0.5);
    reins.push(add(body, g, tackM));
  }

  // ---------- patas ----------
  const PAST = 0.2; // quartela: do boleto até o topo do casco
  const HOOF = 0.07; // altura do casco
  const legs = [];
  function makeLeg(side, front) {
    const d = front
      ? { L1: 0.88, L2: 0.29, px: side * 0.16, py: 0.22, pz: 0.48, bend: 1, ratio: 0.998, xr: side * 0.15, zr: 0.61, zc: 0.52 }
      : { L1: 0.67, L2: 0.4, px: side * 0.17, py: 0.1, pz: -0.52, bend: -1, ratio: 0.99, xr: side * 0.15, zr: -0.55, zc: -0.42 };
    const top = G();
    top.rotation.order = 'ZXY'; // z = abertura lateral, x = vai e vem
    top.position.set(d.px, d.py, d.pz);
    body.add(top);
    const knee = G();
    knee.position.set(0, -d.L1, 0);
    top.add(knee);
    const fet = G();
    fet.position.set(0, -d.L2, 0);
    knee.add(fet);
    const hoof = G();
    hoof.position.set(0, -PAST, 0);
    fet.add(hoof);
    if (front) {
      // o osso de cima vai da escápula ao joelho; só o antebraço (metade de baixo) aparece
      add(
        top,
        merge([
          new THREE.CylinderGeometry(0.095, 0.058, 0.43, 10, 1, true).translate(0, -0.665, 0),
          T(new THREE.SphereGeometry(0.105, 10, 7), 0, -0.45, -0.025, 0, 0, 0, 0.85, 1, 1), // cotovelo
        ]),
        coatM
      );
      add(
        knee,
        merge([
          new THREE.CylinderGeometry(0.052, 0.046, 0.29, 8, 1, true).translate(0, -0.145, 0),
          T(new THREE.SphereGeometry(0.066, 8, 6), 0, 0, 0.005, 0, 0, 0, 1, 1, 0.9), // joelho
        ]),
        legM
      );
    } else {
      // coxa (quase toda dentro da garupa) + gaskin até o jarrete
      add(
        top,
        merge([
          T(new THREE.SphereGeometry(0.17, 12, 8), 0, -0.13, 0.03, 0, 0, 0, 0.78, 1.25, 1),
          new THREE.CylinderGeometry(0.11, 0.06, 0.42, 10, 1, true).translate(0, -0.44, 0),
        ]),
        coatM
      );
      add(
        knee,
        merge([
          new THREE.CylinderGeometry(0.055, 0.048, 0.4, 8, 1, true).translate(0, -0.2, 0),
          T(new THREE.SphereGeometry(0.068, 8, 6), 0, 0, -0.02, 0, 0, 0, 0.9, 1, 1.1), // jarrete
        ]),
        legM
      );
    }
    add(
      fet,
      merge([
        new THREE.CylinderGeometry(0.048, 0.044, PAST, 8, 1, true).translate(0, -PAST / 2, 0),
        new THREE.SphereGeometry(0.06, 8, 6), // boleto
      ]),
      legM
    );
    add(hoof, new THREE.CylinderGeometry(0.06, 0.076, HOOF, 10).translate(0, -HOOF / 2, 0.012), hairM);
    const leg = Object.assign(d, {
      side, front, top, knee, fet, hoof,
      planted: true, wx: 0, wz: 0, // âncora no mundo (apoio)
      lx: d.xr, ly: 0, lz: d.zr, // alvo do casco no espaço do root (y = altura acima do chão)
      u: 0, rem: 1, sx: 0, sz: 0, kind: 0, tSt: 1, cycled: true, liftH: 0, swT: 0.4, sw: 0,
      a: 0.7, // ângulo da quartela
      aS: S(0.7),
      aLift: 0.7,
    });
    legs.push(leg);
    return leg;
  }
  // ordem: 0 anterior esquerda, 1 anterior direita, 2 posterior esquerda, 3 posterior direita
  makeLeg(1, true);
  makeLeg(-1, true);
  makeLeg(1, false);
  makeLeg(-1, false);

  // fases de pouso por pata (0..1 do ciclo) em cada andadura. Escolhidas para a mistura entre
  // vizinhas andar no máximo ~0.3 de ciclo por pata.
  //            AE    AD    PE    PD
  const OFF_W = [0.25, 0.75, 0.0, 0.5]; // passo em 4 tempos (PE, AE, PD, AD)
  const OFF_T = [0.5, 1.0, 0.0, 0.5]; // trote: diagonais juntas (AE+PD, AD+PE)
  const OFF_G = [0.59, 0.71, 0.29, 0.41]; // galope de mão direita: PE, PD, AE, AD e suspensão

  // ---------------------------------------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------------------------------------
  const H = {
    root, body, saddle, head, neck,
    stirrupL: stirPt[0], stirrupR: stirPt[1],
    gait: 0, phase: 0, bob: 0, speed: 0, face: 0, idle: 1,
    pitch: 0, roll: 0, vx: 0, vz: 0, omega: 0,
    radius: 0.7,
    collisionCircles: [[0, 0, 0.45], [0, 0, 0.45], [0, 0, 0.45]],
    reinHands: null, // Vector3 no mundo (mãos do cavaleiro); null = pousa na cernelha/cabeça da sela
    params: P,
    legs,
    materials: [coatM, legM, hairM, tackM, warmM],
  };
  let px = opts.x || 0, pz = opts.z || 0, face = opts.face || 0;
  let omega = 0, speedCmd = 0, acc = 0, vLin = 0, vEff = 0, phase = 0, time = 0;
  let cf = 1, sf = 0; // cos/sin da face (cache do quadro)
  let wT = 0, wG = 0, mW = 0;
  let exert = 0, breath = 0;
  const bobS = S(0), pitchS = S(0), rollS = S(0);
  const neckS = S(0.72), headS = S(0.22), yawS = S(0);
  const maneS = [S(-0.45), S(-0.45)], maneX = [S(0), S(0)];
  const t1x = S(0.45), t1z = S(0), t2x = S(-0.35), t2z = S(0);
  const stirS = [S(0), S(0)];
  const reinY = S(0.36), reinZ = S(0.5);
  let hFinal = P.bodyY;
  // idle
  let lookT = 2, lookYaw = 0, lookPitch = 0, swishT = 3, stompT = 7, adjCool = 0, stompLeft = 0;

  const tmpA = new V3(), tmpB = new V3(), tmpC = new V3();
  const inv = new THREE.Matrix4();
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qC = new THREE.Quaternion();
  const AX = new V3(1, 0, 0), AZ = new V3(0, 0, 1);
  const OFFZ = [0.85, 0, -0.75]; // amostras de colisão ao longo do corpo

  // root <-> mundo (xz)
  function toLocal(wx, wz, out) {
    const dx = wx - px, dz = wz - pz;
    out.x = dx * cf - dz * sf;
    out.z = dx * sf + dz * cf;
  }
  const _lo = { x: 0, z: 0 };
  // ângulo x preso na janela [wc - hw, wc + hw] (em volta do círculo)
  function inWin(x, wc, hw) {
    const dl = wrapA(x - wc);
    return dl > hw ? wc + hw : dl < -hw ? wc - hw : x;
  }

  function plantAt(leg, lx, lz) {
    leg.planted = true;
    leg.tSt = 0;
    leg.cycled = false;
    leg.u = 0;
    leg.lx = lx;
    leg.lz = lz;
    leg.ly = 0;
    leg.wx = px + lx * cf + lz * sf;
    leg.wz = pz - lx * sf + lz * cf;
  }
  function lift(leg, kind, rem, swT, liftH) {
    leg.planted = false;
    leg.kind = kind; // 0 = passo do ciclo, 1 = passinho de ajuste parado, 2 = bater a pata
    leg.u = 0;
    leg.rem = Math.max(rem, 0.1);
    leg.swT = swT || 0.4;
    leg.liftH = liftH || 0;
    leg.sx = leg.lx;
    leg.sz = leg.lz;
  }

  H.setPos = function (x, z, f) {
    px = x;
    pz = z;
    face = f || 0;
    cf = Math.cos(face);
    sf = Math.sin(face);
    omega = 0; speedCmd = 0; acc = 0; vLin = 0; vEff = 0;
    for (const l of legs) plantAt(l, l.xr, l.zr), (l.tSt = 1), (l.cycled = true);
    root.position.set(px, root.position.y, pz);
    root.rotation.y = face;
    H.face = face;
    H.speed = 0;
  };

  // ponto de montar: lado esquerdo do cavalo (+x local), ao lado da sela; faceIn = olhando para o cavalo
  const _mp = { x: 0, z: 0, face: 0, faceIn: 0 };
  H.mountPoint = function (dist) {
    const lx = dist || 0.85, lz = 0.05;
    _mp.x = px + lx * cf + lz * sf;
    _mp.z = pz - lx * sf + lz * cf;
    _mp.face = face;
    _mp.faceIn = wrapA(face - PI / 2);
    return _mp;
  };
  // empurrão vertical no tronco (ex.: cavaleiro caindo na sela): k em m/s, negativo = afunda
  H.impulse = function (k) {
    bobS.v += k;
  };

  // ---------------------------------------------------------------------------------------------
  // update
  // ---------------------------------------------------------------------------------------------
  H.update = function (dtRaw, input, ctx) {
    if (!(dtRaw > 0)) return;
    const dt = Math.min(dtRaw, 0.05);
    time += dt;
    ctx = ctx || {};
    input = input || {};

    // ---------- controle (só montado) ----------
    let tgtSpeed = 0, tgtOmega = 0;
    if (ctx.ridden && ctx.screenRight && ctx.screenUp) {
      const mx = input.mx || 0, my = input.my || 0;
      const mag = Math.min(1, Math.hypot(mx, my));
      if (mag > P.deadZone) {
        const k = clamp((mag - P.deadZone) / (0.95 - P.deadZone), 0, 1);
        const sr = ctx.screenRight, su = ctx.screenUp;
        const dx = sr.x * mx + su.x * my, dz = sr.z * mx + su.z * my;
        const err = wrapA(Math.atan2(dx, dz) - face);
        if (input.run) tgtSpeed = lerp(P.trot, P.gallop, sstep(0.3, 0.9, k));
        else tgtSpeed = k < 0.55 ? lerp(0.6, P.walk, k / 0.55) : lerp(P.walk, P.trot, sstep(0.62, 0.95, k));
        tgtSpeed *= 1 - P.turnSlow * sstep(0.6, 2.2, Math.abs(err));
        const v = speedCmd;
        const trMax = v < 2 ? lerp(P.turnStand, P.turnWalk, v / 2) : lerp(P.turnWalk, P.turnGallop, sstep(2, 9, v));
        tgtOmega = clamp(err * P.turnGain, -trMax, trMax);
      }
    }
    omega += (tgtOmega - omega) * (1 - Math.exp(-P.turnResp * dt));
    face = wrapA(face + omega * dt);
    cf = Math.cos(face);
    sf = Math.sin(face);
    {
      const aMax = lerp(P.accel, P.accelGallop, sstep(3.5, 7, speedCmd));
      const want = clamp((tgtSpeed - speedCmd) * P.speedGain, -P.brake, aMax);
      acc += (want - acc) * (1 - Math.exp(-P.jerk * dt));
      speedCmd += acc * dt;
      if (speedCmd <= 0) {
        speedCmd = 0;
        if (acc < 0) acc = 0;
      }
    }

    // ---------- integra + colisão ----------
    const ox = px, oz = pz;
    px += sf * speedCmd * dt;
    pz += cf * speedCmd * dt;
    const circles = ctx.circles, bounds = ctx.bounds;
    for (let it = 0; it < 2; it++) {
      for (let k = 0; k < 3; k++) {
        const r = k === 1 ? 0.5 : 0.42;
        let sx = px + sf * OFFZ[k], sz = pz + cf * OFFZ[k];
        if (circles) {
          for (let i = 0; i < circles.length; i++) {
            const c = circles[i];
            const dx = sx - c[0], dz = sz - c[1];
            const d = Math.hypot(dx, dz), m = c[2] + r;
            if (d < m && d > 1e-5) {
              const push = m - d;
              px += (dx / d) * push;
              pz += (dz / d) * push;
              sx += (dx / d) * push;
              sz += (dz / d) * push;
            }
          }
        }
        if (bounds) {
          if (sx < bounds.minx + r) px += bounds.minx + r - sx;
          if (sx > bounds.maxx - r) px += bounds.maxx - r - sx;
          if (sz < bounds.minz + r) pz += bounds.minz + r - sz;
          if (sz > bounds.maxz - r) pz += bounds.maxz - r - sz;
        }
      }
    }
    // velocidade de verdade (depois da colisão): é ela que move o relógio das patas
    H.vx = (px - ox) / dt;
    H.vz = (pz - oz) / dt;
    vLin = Math.max(0, H.vx * sf + H.vz * cf);
    if (vLin < speedCmd - 0.4) speedCmd += (vLin + 0.2 - speedCmd) * (1 - Math.exp(-6 * dt)); // bateu: perde embalo
    const gy = ctx.groundY ? ctx.groundY(px, pz) : 0;
    root.position.set(px, gy, pz);
    root.rotation.y = face;

    // ---------- andadura ----------
    const vRot = Math.abs(omega) * 0.62;
    vEff = vLin + vRot;
    const kLin = vLin / Math.max(vEff, 1e-4);
    const g = vEff <= P.walk ? vEff / P.walk : vEff <= P.trot ? 1 + (vEff - P.walk) / (P.trot - P.walk) : Math.min(3, 2 + (vEff - P.trot) / (P.gallop - P.trot));
    wT = sstep(1.25, 1.6, g);
    wG = sstep(2.3, 2.65, g);
    mW += (sstep(0.03, 0.5, vEff) - mW) * (1 - Math.exp(-6 * dt));
    const wWalk = (1 - wT) * (1 - wG), wTrot = wT * (1 - wG);
    const D = lerp(lerp(0.58, 0.36, wT), 0.2, wG);
    const Slin = lerp(lerp(0.8 + 0.48 * vEff, 1.2 + 0.33 * vEff, wT), 1.6 + 0.33 * vEff, wG);
    const Sc = lerp(0.7, Slin, kLin); // girando parado: passos curtos
    const dPh = (vEff * dt) / Sc;
    phase = frac(phase + dPh);
    const liftF = lerp(lerp(0.12, 0.22, wT), 0.3, wG) * clamp(vEff / 0.9, 0.45, 1);
    const liftH = lerp(lerp(0.1, 0.18, wT), 0.26, wG) * clamp(vEff / 0.9, 0.45, 1);
    const flex = lerp(lerp(1.0, 1.5, wT), 1.8, wG);
    const tSt = (D * Sc) / Math.max(vEff, 0.2); // tempo de apoio
    const lead = (omega * tSt) / 2; // giro: pouso adiantado para o apoio ficar centrado

    // ---------- patas: apoio / balanço ----------
    const moving = vEff > 0.05;
    let swinging = 0;
    for (let i = 0; i < 4; i++) {
      const l = legs[i];
      const off = lerp(lerp(OFF_W[i], OFF_T[i], wT), OFF_G[i], wG);
      const p = frac(phase - off);
      if (l.planted) {
        l.tSt += dt;
        toLocal(l.wx, l.wz, _lo);
        l.lx = _lo.x;
        l.lz = _lo.z;
        l.ly = 0;
        if (p < D) l.cycled = true;
        const zc = lerp(l.zr, l.zc, mW);
        const over = l.lz < zc - P.maxBack || l.lz > zc + P.maxFwd || Math.abs(l.lx - l.xr) > P.maxSide;
        if (moving && ((p >= D && l.cycled && l.tSt > 0.1) || (over && l.tSt > 0.08))) {
          lift(l, 0, 1 - p, 0, l.front ? liftF : liftH);
        }
      }
      if (!l.planted) {
        swinging++;
        let tx, tz, mz = 0;
        if (l.kind === 0) {
          // o balanço segue o relógio (pousa quando a fase da pata volta a 0); parando, termina sozinho
          l.u = Math.min(1, l.u + Math.max(dPh / l.rem, dt / (vEff < 0.6 ? P.maxSwingT : 1.5)));
          const zc = lerp(l.zr, l.zc, mW) + (l.front ? 0.0 : 0.08) * wG; // centro do apoio andando: sob o pivô
          const x0 = l.xr, z0 = zc + ((D * Slin) / 2) * kLin;
          const ca = Math.cos(lead), sa = Math.sin(lead);
          tx = x0 * ca + z0 * sa;
          tz = -x0 * sa + z0 * ca;
          mz = clamp(-kLin * l.rem * Sc, -1.6, 0);
          l.liftH = lerp(l.liftH, l.front ? liftF : liftH, 1 - Math.exp(-8 * dt));
        } else {
          l.u = Math.min(1, l.u + dt / l.swT);
          tx = l.xr;
          tz = l.zr;
        }
        const u = l.u, u2 = u * u, u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        l.lx = h00 * l.sx + h01 * tx;
        l.lz = h00 * l.sz + h10 * mz + h01 * tz + h11 * mz;
        if (l.kind === 2) l.lz += 0.13 * Math.sin(PI * u) * (1 - u); // pata cavando: vai à frente e raspa para trás
        // altura: sobe cedo (anterior mais cedo ainda) e começa/termina sem tranco
        const su = Math.sin(PI * Math.pow(u, l.front ? 0.75 : 0.9));
        l.ly = l.liftH * su * su * (1.5 - 0.5 * su);
        // dobra da quartela no balanço: abre rápido, fecha antes do pouso
        l.sw = sstep(0, 0.38, u) * (1 - sstep(0.62, 1, u));
        if (u >= 1) {
          plantAt(l, tx, tz);
          l.sw = 0;
          swinging--;
        }
      } else l.sw = 0;
    }

    // ---------- parado: passinhos de ajuste, bater a pata ----------
    const idleNow = vEff < 0.05 && Math.abs(speedCmd) < 0.05;
    H.idle += ((idleNow ? 1 : 0) - H.idle) * (1 - Math.exp(-2 * dt));
    if (idleNow && swinging === 0) {
      adjCool -= dt;
      if (adjCool <= 0) {
        let best = null, bd = 0.08;
        for (const l of legs) {
          const d = Math.hypot(l.lx - l.xr, l.lz - l.zr);
          if (d > bd) (bd = d), (best = l);
        }
        if (best) {
          lift(best, 1, 1, 0.42, 0.07);
          adjCool = 0.2;
        } else {
          stompT -= dt;
          if (stompT <= 0) {
            const l = legs[rnd() < 0.5 ? 0 : 1];
            lift(l, 2, 1, 0.62, 0.15);
            if (stompLeft > 0) (stompLeft--, (stompT = 0.75));
            else {
              stompLeft = rnd() < 0.4 ? 1 : 0;
              stompT = stompLeft ? 0.75 : 6 + rnd() * 8;
            }
          }
        }
      }
    } else adjCool = 0.35;

    // ---------- tronco: ritmo, arfar, inclinações ----------
    const ph = phase;
    let bobT = 0, pitchT = 0, nod = 0;
    bobT += wWalk * 0.008 * Math.cos(4 * PI * (ph - 0.33));
    bobT += wTrot * -0.032 * Math.cos(4 * PI * (ph - 0.18));
    bobT += wG * (-0.025 * Math.cos(TAU * (ph - 0.61)) + 0.015);
    pitchT += wG * -0.065 * Math.cos(TAU * (ph - 0.42));
    nod += wWalk * 0.065 * Math.cos(4 * PI * (ph - 0.33));
    nod += wTrot * 0.02 * Math.cos(4 * PI * (ph - 0.18));
    nod += wG * 0.12 * Math.cos(TAU * (ph - 0.8));
    bobT *= mW;
    pitchT *= mW;
    nod *= mW;
    pitchT += -acc * 0.012; // acelerando: anca afunda, frente sobe
    spr(bobS, bobT, 26, 0.75, dt);
    spr(pitchS, pitchT, 14, 0.8, dt);
    const rollT = -Math.atan((vLin * omega) / 9.8) * 0.55;
    spr(rollS, rollT, 6, 0.9, dt);
    // fôlego: o galope cansa e a respiração fica mais rápida e funda
    exert = clamp(exert + dt * (wG * mW / 7 - (1 - wG) / 14), 0, 1);
    breath += dt * TAU * lerp(0.28, 1.05, exert);
    const brA = lerp(1, 2.6, exert) * (0.4 + 0.6 * H.idle + 0.4 * exert);
    const br = Math.sin(breath) * brA;
    trunk.scale.set(1 + 0.018 * br, 1 + 0.012 * br, 1);

    const rho = pitchS.x, rr = rollS.x;
    const cr = Math.cos(rho), sr = Math.sin(rho), cR = Math.cos(rr), sR = Math.sin(rr);
    // altura máxima que as patas no chão deixam o tronco ter (sem descolar o casco)
    let feas = 9;
    for (const l of legs) {
      let w = 1;
      if (!l.planted) {
        if (l.kind !== 0) continue;
        w = sstep(0.55, 0.95, l.u);
        if (w <= 0) continue;
      }
      // pivô (no body) -> root, sem a altura: Rz (roll) depois Rx (pitch)
      const x1 = l.px * cR - l.py * sR, y1 = l.px * sR + l.py * cR, z1 = l.pz;
      const yb = y1 * cr - z1 * sr, zb = y1 * sr + z1 * cr;
      const Rm = (l.L1 + l.L2) * 0.998 + PAST * 0.985;
      const dx = l.lx - x1, dz = l.lz - zb;
      const q = Rm * Rm - dx * dx - dz * dz;
      const hm = HOOF + l.ly + Math.sqrt(Math.max(q, 0)) - yb;
      feas = Math.min(feas, hm + (1 - w) * 0.6);
    }
    const hWant = P.bodyY + bobS.x;
    hFinal = smin(hWant, feas - 0.004, 0.05);
    H.bob = hFinal - P.bodyY;
    body.position.set(0, hFinal, 0);
    body.rotation.set(rho, 0, rr);
    H.pitch = rho;
    H.roll = rr;

    // ---------- pescoço, cabeça (olhar no idle), crina ----------
    lookT -= dt;
    if (lookT <= 0) {
      lookT = 2.5 + rnd() * 3.5;
      lookYaw = (rnd() - 0.5) * 0.8;
      lookPitch = -0.1 + rnd() * 0.4;
      if (rnd() < 0.18) yawS.v += (rnd() < 0.5 ? -1 : 1) * 2.4; // sacode a cabeça
    }
    const iw = H.idle;
    const neckT = 0.72 + nod + 0.15 * wG * mW + 0.05 * wTrot * mW + lookPitch * iw * 0.6 + 0.02 * br;
    spr(neckS, neckT, 8, 0.6, dt);
    spr(headS, 0.22 - 0.5 * nod + lookPitch * iw * 0.5 - 0.08 * wG * mW, 10, 0.7, dt);
    spr(yawS, clamp(omega * 0.3, -0.45, 0.45) + lookYaw * iw, 4, 0.75, dt);
    neck.rotation.x = neckS.x;
    head.rotation.x = headS.x;
    neckBase.rotation.y = yawS.x;
    const wind = clamp(vLin / P.gallop, 0, 1);
    for (let i = 0; i < 2; i++) {
      const lag = i ? 0.8 : 1;
      spr(maneS[i], -0.45 + 0.25 * wind, 8 * lag, 0.22, dt, bobS.a * 6 - yawS.v * 4 * lag + neckS.v * 3);
      spr(maneX[i], -0.55 * wind, 7 * lag, 0.4, dt, -neckS.a * 0.3);
      manePiv[i].rotation.set(maneX[i].x, maneS[i].x, 0);
    }

    // ---------- cauda ----------
    swishT -= dt;
    if (swishT <= 0) {
      swishT = 2.5 + rnd() * 4.5;
      if (iw > 0.5 || rnd() < 0.4) t1z.v += (rnd() < 0.5 ? -1 : 1) * (2 + rnd() * 2);
    }
    spr(t1x, 0.45 + 0.1 * wTrot * mW + 0.6 * wG * mW, 6, 0.45, dt, -bobS.a * 4 - acc * 0.5);
    spr(t1z, rr * 0.5, 5, 0.3, dt, -omega * vLin * 0.4);
    spr(t2x, -0.35 + 0.35 * wind, 5, 0.35, dt, -t1x.a * 0.5);
    spr(t2z, 0, 4.5, 0.3, dt, -t1z.a * 0.55);
    tail1.rotation.set(t1x.x, 0, t1z.x);
    tail2.rotation.set(t2x.x, 0, t2z.x);

    // ---------- estribos ----------
    for (let i = 0; i < 2; i++) {
      spr(stirS[i], 0, 7, 0.35, dt, acc * 1.2 + bobS.a * 0.5 + (i ? -1 : 1) * rollS.v * 2);
      stirPiv[i].rotation.x = stirS[i].x;
    }

    // ---------- patas: IK ----------
    body.updateMatrix();
    inv.copy(body.matrix).invert();
    for (const l of legs) {
      // ponto do topo do casco (fim da quartela), no root -> body
      tmpA.set(l.lx, HOOF + l.ly, l.lz).applyMatrix4(inv);
      const dx = tmpA.x - l.px, dy = tmpA.y - l.py, dz = tmpA.z - l.pz;
      const gam = Math.atan2(dx, -dy);
      const ey = -Math.sqrt(dx * dx + dy * dy), ez = dz; // no plano da perna, relativo ao pivô
      // quartela: ângulo que deixa a perna em ratio·(L1+L2) (amortecedor)
      const Rr = l.ratio * (l.L1 + l.L2);
      const E2 = ey * ey + ez * ez, A = Math.sqrt(E2);
      const K = (Rr * Rr - E2 - PAST * PAST) / (2 * PAST);
      const beta = Math.atan2(ez, ey);
      const ac = Math.acos(clamp(K / Math.max(A, 1e-5), -1, 1));
      const a1 = wrapA(ac - beta), a2 = wrapA(-ac - beta);
      let aSt = Math.abs(a1 - 0.7) < Math.abs(a2 - 0.7) ? a1 : a2;
      aSt = clamp(aSt, -0.5, 1.2);
      // no apoio: ângulo resolvido; no balanço: parte do ângulo da saída, dobra e volta ao do pouso
      if (l.planted) l.aLift = aSt;
      const fl = l.kind === 0 ? flex : l.kind === 2 ? 1.1 : 0.8;
      const aBase = l.planted ? aSt : lerp(l.aLift, aSt, sstep(0.55, 1, l.u));
      // mola na quartela (tira os estalos perto da perna esticada) ...
      // ... mas, no apoio, sempre dentro da faixa em que o boleto ainda é alcançável (o casco não
      // sai do lugar). Perto do pouso o alvo já é puxado para dentro dessa faixa.
      let aT = lerp(aBase, -fl, l.sw);
      let wc = -1, hw = 9;
      {
        const Rf = (l.L1 + l.L2) * 0.999;
        const K2 = (Rf * Rf - E2 - PAST * PAST) / (2 * PAST * Math.max(A, 1e-5));
        if (K2 < 1) (wc = wrapA(PI - beta)), (hw = K2 <= -1 ? 0 : PI - Math.acos(K2));
      }
      if (hw < 9 && (l.planted || l.u > 0.7)) aT = lerp(aT, inWin(aT, wc, hw), l.planted ? 1 : sstep(0.7, 0.95, l.u));
      spr(l.aS, aT, 38, 0.95, dt);
      if (hw < 9 && l.planted) {
        const c = inWin(l.aS.x, wc, hw);
        if (c !== l.aS.x) (l.aS.x = c), (l.aS.v = 0);
      }
      const a = l.aS.x;
      l.a = a;
      // boleto
      let fy = ey + PAST * Math.cos(a), fz = ez - PAST * Math.sin(a);
      const L1 = l.L1, L2 = l.L2;
      let d = Math.hypot(fy, fz);
      const sum = L1 + L2, dmax = sum * 0.9995, dmin = Math.abs(L1 - L2) + 0.03;
      // no balanço o alcance é "macio" (perto de esticar a perna desacelera): tira o estalo do
      // joelho ao sair do ponto morto. No apoio (sw = 0) o alcance é o exato.
      const s0 = 0.93 * sum;
      let dd = Math.min(d, dmax);
      const ws = l.planted ? 0 : sstep(0, 0.14, l.u) * (1 - sstep(0.8, 1, l.u));
      if (ws > 0 && d > s0) dd = lerp(dd, s0 + (dmax - s0) * (1 - Math.exp(-(d - s0) / (dmax - s0))), ws);
      if (dd !== d) (fy *= dd / d), (fz *= dd / d), (d = dd);
      if (d < dmin) (fy *= dmin / Math.max(d, 1e-5)), (fz *= dmin / Math.max(d, 1e-5)), (d = dmin);
      const base = Math.atan2(fz, -fy);
      const cA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
      const phi1 = base + l.bend * Math.acos(cA);
      const ky = -L1 * Math.cos(phi1), kz = L1 * Math.sin(phi1);
      const phi2 = Math.atan2(fz - kz, -(fy - ky));
      l.top.rotation.set(-phi1, 0, gam);
      l.knee.rotation.x = -(phi2 - phi1);
      l.fet.rotation.x = -(a - phi2);
      // casco nivelado no chão (vertical do root = ângulo rho no body); no balanço segue a quartela
      // (desfaz também a abertura lateral gam, senão o casco inclina de lado e a sola escorrega)
      const hoofAbs = lerp(rho, a, l.sw);
      qA.setFromAxisAngle(AX, a);
      qB.setFromAxisAngle(AZ, -gam * (1 - l.sw));
      qC.setFromAxisAngle(AX, -hoofAbs);
      l.hoof.quaternion.copy(qA).multiply(qB).multiply(qC);
    }

    // ---------- rédeas ----------
    root.updateMatrixWorld(true);
    const ridden = !!ctx.ridden;
    spr(reinY, ridden ? 0.62 : 0.36, 6, 0.9, dt);
    spr(reinZ, ridden ? 0.28 : 0.52, 6, 0.9, dt);
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1;
      head.localToWorld(tmpA.set(s * 0.07, -0.035, 0.46)); // canto da boca
      if (H.reinHands) tmpB.copy(H.reinHands);
      else body.localToWorld(tmpB.set(s * 0.1, reinY.x, reinZ.x));
      tmpC.copy(tmpA);
      body.worldToLocal(tmpC);
      const r = reins[i];
      r.position.copy(tmpC);
      r.scale.set(1, 1, 1);
      r.lookAt(tmpB);
      r.scale.z = Math.max(0.05, tmpA.distanceTo(tmpB));
      r.updateMatrixWorld(true);
    }

    // ---------- saídas ----------
    H.face = face;
    H.speed = vLin;
    H.omega = omega;
    H.phase = phase;
    H.gait = g;
    for (let k = 0; k < 3; k++) {
      const c = H.collisionCircles[k];
      c[0] = px + sf * OFFZ[k];
      c[1] = pz + cf * OFFZ[k];
      c[2] = k === 1 ? 0.5 : 0.42;
    }
  };

  // posição inicial
  H.setPos(px, pz, face);
  H.update(1 / 60, {}, {});
  return H;
}
