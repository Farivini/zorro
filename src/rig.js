// Esqueleto do mascarado: juntas (THREE.Group) com as peças presas a elas.
// Convenções no CONTRATO.md. mat(o) cria o material de letras do game.js.
//
// v3 (silhueta do vídeo de referência): sobretudo longo em sino até quase o
// chão, gola alta, chapéu de aba larga com anel claro na borda, figura clara
// e densa (letras pequenas). Os nomes e posições das juntas não mudaram.
//
// Truque das letras: o shader divide cada malha em células de `cell` metros
// no espaço LOCAL da geometria, começando em 0. Peças finas (lâmina, anel)
// são deslocadas na geometria e compensadas na posição da malha para que
// uma fileira de letras caia inteira dentro delas.

export function createRig(THREE, mat, C) {
  const G = () => new THREE.Group();
  const add = (parent, geo, m, x, y, z) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    parent.add(me);
    return me;
  };
  // perfil de torno: lista [raio, y] de baixo para cima
  const lathe = (prof, seg, phiStart, phiLen) =>
    new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg, phiStart || 0, phiLen == null ? Math.PI * 2 : phiLen);

  // ---------- materiais (poucos e reusados) ----------
  // letra do corpo menor que a do cenário: figura densa. C (padrão 0.095) é a
  // referência do game.js; o corpo usa ~0.58·C (≈ 0.055 m).
  const cB = C * 0.62;
  // sobretudo: claro (branco azulado). emi dá um piso de brilho para o lado
  // na sombra ainda virar letra (s, z, +) em vez de sumir; noise mistura S/s/Z.
  const coatM = mat({ cell: cB, baseCol: [0.5, 0.47, 0.42], emi: [0.43, 0.43, 0.44], fill: 0.06, noise: 0.55, double: true });
  // calça e botas: um pouco mais escuras que o casaco, ainda legíveis
  const bootM = mat({ cell: cB, baseCol: [0.5, 0.52, 0.6], emi: [0.12, 0.12, 0.15], fill: 0.1, noise: 0.3 });
  // rosto e mãos
  const skinM = mat({ cell: cB * 0.8, baseCol: [0.85, 0.8, 0.78], emi: [0.15, 0.14, 0.14], fill: 0.1 });
  // máscara: faixa escura sobre os olhos
  const maskM = mat({ cell: cB * 0.7, base: 0.15, emi: [0.03, 0.03, 0.05], fill: 0.03 });
  const eyeM = mat({ cell: 0.03, base: 0.0, emi: [1.2, 1.2, 1.25], fill: 0.9, glow: 0.8 });
  // chapéu: copa e aba média (miolo da aba mais apagado, como no vídeo)
  const hatM = mat({ cell: cB, baseCol: [0.38, 0.39, 0.45], emi: [0.13, 0.13, 0.16], fill: 0.04, noise: 0.5, double: true });
  // anel da borda da aba: letras claras e nítidas
  const rimM = mat({ cell: 0.04, baseCol: [0.8, 0.76, 0.7], emi: [0.82, 0.82, 0.84], fill: 0.3 });
  // toque quente: faixa na cintura, fivela, pontas da faixa, guarda da espada
  const warmM = mat({ cell: cB * 0.8, baseCol: [1.0, 0.62, 0.22], emi: [0.42, 0.22, 0.05], fill: 0.12, noise: 0.3 });
  // lâmina (game.js acende no corte via uGlow)
  const bladeM = mat({ cell: 0.05, baseCol: [0.9, 0.95, 1.1], emi: [0.5, 0.53, 0.6], fill: 0.4 });

  const rig = { rest: { pelvisY: 0.95, hatX: -0.08 } };
  rig.bladeMat = bladeM;
  const root = (rig.root = G());

  // ---------- quadril / tronco ----------
  const pelvis = (rig.pelvis = G());
  pelvis.position.set(0, 0.95, 0);
  root.add(pelvis);

  const spine = (rig.spine = G());
  spine.position.set(0, 0.12, 0);
  pelvis.add(spine);
  // cintura do casaco (no spine): de pelvis+0.02 até pelvis+0.46
  const waist = add(spine, lathe([[0.2, -0.1], [0.185, 0.04], [0.19, 0.2], [0.215, 0.34]], 16), coatM);
  waist.scale.z = 0.78;
  // faixa quente na cintura + fivela + pontas penduradas do lado esquerdo
  const sashGeo = lathe([[0.205, -0.045], [0.212, 0.0], [0.205, 0.045]], 16);
  const sash = add(spine, sashGeo, warmM, 0, 0.0, 0);
  sash.scale.z = 0.8;
  add(spine, new THREE.BoxGeometry(0.07, 0.07, 0.03), warmM, 0, 0.0, 0.17);
  const tails = G();
  tails.position.set(0.16, -0.02, 0.06);
  tails.rotation.z = 0.12;
  spine.add(tails);
  add(tails, new THREE.BoxGeometry(0.05, 0.3, 0.02), warmM, 0, -0.15, 0);
  add(tails, new THREE.BoxGeometry(0.045, 0.24, 0.02), warmM, 0.045, -0.13, -0.02).rotation.z = -0.15;

  const chest = (rig.chest = G());
  chest.position.set(0, 0.3, 0);
  spine.add(chest);
  // peito e ombros do casaco (no chest): sobe de 0.215 até ombros 0.27 e fecha no pescoço
  const torso = add(chest, lathe([[0.2, -0.08], [0.225, 0.06], [0.255, 0.17], [0.235, 0.235], [0.15, 0.27], [0.1, 0.28]], 16), coatM);
  torso.scale.z = 0.7;
  // gola alta: cone aberto que alarga para cima, em volta do pescoço e queixo
  add(chest, lathe([[0.105, 0.2], [0.115, 0.3], [0.14, 0.4], [0.16, 0.45]], 14), coatM);

  const neck = (rig.neck = G());
  neck.position.set(0, 0.22, 0);
  chest.add(neck);
  add(neck, new THREE.CylinderGeometry(0.06, 0.07, 0.14, 8), skinM, 0, 0.04, 0);

  const head = (rig.head = G());
  head.position.set(0, 0.12, 0);
  neck.add(head);
  const skull = add(head, new THREE.SphereGeometry(0.115, 14, 10), skinM, 0, 0.02, 0);
  skull.scale.set(0.95, 1.08, 1.0);
  // máscara: faixa larga na altura dos olhos
  add(head, new THREE.CylinderGeometry(0.122, 0.122, 0.065, 16, 1, true), maskM, 0, 0.045, 0);
  [-1, 1].forEach((s) => add(head, new THREE.SphereGeometry(0.018, 6, 5), eyeM, s * 0.045, 0.047, 0.115));

  // ---------- chapéu ----------
  const hat = (rig.hat = G());
  hat.position.set(0, 0.1, 0);
  hat.rotation.x = -0.08;
  head.add(hat);
  // aba larga e redonda, levemente caída na borda (raio 0.39 ≈ largura do corpo com os braços)
  add(hat, lathe([[0.39, -0.03], [0.3, 0.0], [0.17, 0.028], [0.14, 0.035]], 28), hatM);
  // anel claro da borda (geometria já deitada: letras em pé na lateral)
  const ringGeo = new THREE.TorusGeometry(0.39, 0.024, 6, 36);
  ringGeo.rotateX(Math.PI / 2);
  // células de 0.04 a partir de 0: desloca para o anel cair numa fileira só
  ringGeo.translate(0, 0.02, 0);
  add(hat, ringGeo, rimM, 0, -0.05, 0);
  // copa baixa e arredondada + fita
  add(hat, lathe([[0.15, 0.02], [0.155, 0.12], [0.13, 0.19], [0.06, 0.215], [0.0, 0.22]], 16), hatM);
  add(hat, new THREE.CylinderGeometry(0.158, 0.158, 0.045, 16, 1, true), maskM, 0, 0.05, 0);

  // ---------- braços (mangas do casaco) ----------
  function arm(side, key) {
    const sh = G();
    sh.position.set(side * 0.27, 0.2, 0);
    chest.add(sh);
    add(sh, new THREE.SphereGeometry(0.088, 10, 8), coatM, 0, -0.01, 0);
    add(sh, new THREE.CylinderGeometry(0.082, 0.07, 0.36, 10, 1, true), coatM, 0, -0.17, 0);
    const el = G();
    el.position.set(0, -0.34, 0);
    sh.add(el);
    add(el, new THREE.SphereGeometry(0.07, 8, 6), coatM, 0, 0, 0);
    // antebraço com punho largo (manga alarga no fim)
    add(el, new THREE.CylinderGeometry(0.075, 0.062, 0.3, 10, 1, true), coatM, 0, -0.15, 0);
    const wr = G();
    wr.position.set(0, -0.32, 0);
    el.add(wr);
    add(wr, new THREE.SphereGeometry(0.05, 8, 6), skinM, 0, -0.03, 0);
    rig['shoulder' + key] = sh;
    rig['elbow' + key] = el;
    rig['wrist' + key] = wr;
  }
  arm(-1, 'R');
  arm(1, 'L');

  // ---------- espada no pulso direito: lâmina ao longo de -y ----------
  const sword = (rig.sword = G());
  rig.wristR.add(sword);
  add(sword, new THREE.BoxGeometry(0.05, 0.16, 0.05), bootM, 0, -0.04, 0);
  add(sword, new THREE.BoxGeometry(0.24, 0.045, 0.05), warmM, 0, -0.13, 0);
  // lâmina com exatamente uma coluna de letras (largura = célula 0.05)
  const bladeGeo = new THREE.BoxGeometry(0.05, 0.95, 0.022);
  bladeGeo.translate(0.025, 0, 0);
  add(sword, bladeGeo, bladeM, -0.025, -0.62, 0);
  rig.tipLocal = new THREE.Vector3(0, -1.08, 0);

  // ---------- pernas ----------
  function leg(side, key) {
    const hip = G();
    hip.position.set(side * 0.12, -0.02, 0);
    pelvis.add(hip);
    add(hip, new THREE.CylinderGeometry(0.085, 0.072, 0.44, 8), bootM, 0, -0.22, 0);
    const kn = G();
    kn.position.set(0, -0.44, 0);
    hip.add(kn);
    // bota de cano alto, boca larga
    add(kn, new THREE.CylinderGeometry(0.085, 0.068, 0.42, 10), bootM, 0, -0.22, 0);
    const an = G();
    an.position.set(0, -0.44, 0);
    kn.add(an);
    add(an, new THREE.BoxGeometry(0.13, 0.08, 0.26), bootM, 0, -0.02, 0.06);
    rig['hip' + key] = hip;
    rig['knee' + key] = kn;
    rig['ankle' + key] = an;
  }
  leg(-1, 'R');
  leg(1, 'L');

  // ---------- saia do sobretudo (sino até quase o chão) ----------
  // Duas metades (direita/esquerda) presas no pelvis por um pivô no eixo do
  // quadril. O pivô copia uma FRAÇÃO da rotação da coxa do mesmo lado (sem
  // mexer nas juntas): o pano acompanha o passo sem virar placa dura, e a
  // frente abre mostrando as botas quando as pernas se afastam.
  const SK = { top: 0.14, bot: -0.9, r0: 0.205, r1: 0.33, gapF: 0.24, gapB: 0.04, follow: 0.7, followZ: 0.6 };
  const skirtProf = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6; // 0 = barra, 1 = topo
    const y = SK.bot + (SK.top - SK.bot) * t;
    const r = SK.r0 + (SK.r1 - SK.r0) * Math.pow(1 - t, 1.5);
    skirtProf.push([r, y + 0.02]); // +0.02: eixo do quadril fica em y=-0.02
  }
  // phi = 0 aponta +z (frente); x = sin(phi) → esquerda (+x) em (0, π)
  const halfLen = Math.PI - SK.gapF / 2 - SK.gapB / 2;
  function skirtHalf(side, hipJ) {
    const piv = G();
    piv.position.set(0, -0.02, 0);
    pelvis.add(piv);
    const start = side > 0 ? SK.gapF / 2 : Math.PI + SK.gapB / 2;
    const m = add(piv, lathe(skirtProf, 10, start, halfLen), coatM);
    m.scale.z = 0.86;
    // pivô dirigido: lê a coxa na hora de montar as matrizes (antes do render)
    piv.updateMatrix = function () {
      this.rotation.x = hipJ.rotation.x * SK.follow;
      this.rotation.z = hipJ.rotation.z * SK.followZ;
      THREE.Object3D.prototype.updateMatrix.call(this);
    };
    return piv;
  }
  skirtHalf(-1, rig.hipR);
  skirtHalf(1, rig.hipL);

  // a capa de pano (game.js) prende no peito
  rig.capeAnchorParent = chest;
  return rig;
}
