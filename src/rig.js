// Esqueleto do mascarado: juntas (THREE.Group) com as peças presas a elas.
// Convenções no CONTRATO.md. mat(o) cria o material de letras do game.js.
//
// v4 (figurino próprio, capa-e-espada da Califórnia colonial, claro com um
// único destaque laranja): jaqueta curta (bolero) aberta na frente sobre a
// camisa clara, faixa laranja na cintura com pontas soltas, calça justa
// escura, bota de cano alto com anel claro na boca, luvas com punho, chapéu
// de aba plana com anel claro, máscara com pontas soltas atrás da cabeça,
// espada com guarda em concha. Os nomes e posições das juntas não mudaram.
//
// Peças com mola (pontas da faixa e da máscara): ficam em pivôs expostos em
// rig.sashPivot e rig.maskPivot; quem balança é a locomoção (L.pose), com dt.
// Cada pivô leva { len, restX, restZ, minX, maxX, minZ, maxZ } em userData.
//
// Truque das letras: o shader divide cada malha em células de `cell` metros
// no espaço LOCAL da geometria, começando em 0. Peças finas (lâmina, anéis,
// pontas) são deslocadas na geometria e compensadas na posição da malha para
// que uma fileira (ou coluna) de letras caia inteira dentro delas.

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
  // anel deitado (letras em pé na lateral) com altura h, alinhado a UMA fileira de
  // células de tamanho cell: a geometria vai para y ∈ [(cell-h)/2, (cell+h)/2].
  // Devolve a malha já compensada para o anel ficar centrado em y.
  const ring = (parent, r, h, m, cell, y) => {
    const g = new THREE.TorusGeometry(r, h / 2, 6, Math.max(20, Math.round(r * 110)));
    g.rotateX(Math.PI / 2);
    g.translate(0, cell / 2, 0);
    return add(parent, g, m, 0, y - cell / 2, 0);
  };
  // tira fina pendurada para -y a partir do pivô, com largura = 1 coluna de células
  const strip = (parent, len, cell, m, x, z, rz) => {
    const w = cell * 0.9;
    const g = new THREE.BoxGeometry(w, len, 0.018);
    g.translate(cell / 2, -len / 2, 0); // x ∈ [0.05c, 0.95c]: coluna inteira
    const me = add(parent, g, m, x - cell / 2, 0, z);
    me.rotation.z = rz || 0;
    return me;
  };

  // ---------- materiais (poucos e reusados) ----------
  // letra do corpo menor que a do cenário: figura densa. C (padrão 0.095) é a
  // referência do game.js; a jaqueta usa ~0.58·C (≈ 0.055 m).
  const cJ = C * 0.58;
  // jaqueta (bolero) e mangas: claro (branco azulado). emi dá um piso de brilho
  // para o lado na sombra ainda virar letra; noise mistura S/s/Z.
  const coatM = mat({ cell: cJ, baseCol: [0.5, 0.47, 0.42], emi: [0.33, 0.33, 0.35], fill: 0.06, noise: 0.55, double: true });
  // camisa: mais clara e de letra mais miúda que a jaqueta (não funde com ela)
  const shirtM = mat({ cell: 0.045, baseCol: [0.85, 0.84, 0.82], emi: [0.5, 0.5, 0.52], fill: 0.08, noise: 0.25 });
  // calça justa e luvas: escuras, ainda legíveis
  const bootM = mat({ cell: cJ * 0.9, baseCol: [0.44, 0.45, 0.52], emi: [0.25, 0.25, 0.3], fill: 0.08, noise: 0.3 });
  // rosto
  const skinM = mat({ cell: cJ * 0.8, baseCol: [0.85, 0.8, 0.78], emi: [0.15, 0.14, 0.14], fill: 0.1 });
  // máscara (e fita do chapéu): faixa escura. Célula 0.06 = a faixa de 0.055 cabe numa fileira só
  const CM = 0.06;
  const maskM = mat({ cell: CM, base: 0.15, emi: [0.03, 0.03, 0.05], fill: 0.03, double: true });
  const eyeM = mat({ cell: 0.03, base: 0.0, emi: [1.2, 1.2, 1.25], fill: 0.9, glow: 0.8 });
  // chapéu e botas: couro/feltro médio-escuro (miolo da aba mais apagado, como no vídeo)
  const hatM = mat({ cell: cJ, baseCol: [0.38, 0.39, 0.45], emi: [0.15, 0.15, 0.18], fill: 0.04, noise: 0.5, double: true });
  // anéis claros (borda da aba, boca das botas): letras claras e nítidas
  const CR = 0.04;
  const rimM = mat({ cell: CR, baseCol: [0.8, 0.76, 0.7], emi: [0.82, 0.82, 0.84], fill: 0.3 });
  // o ÚNICO toque quente: faixa na cintura, fivela, pontas da faixa, guarda da espada
  const CW = cJ * 0.8;
  const warmM = mat({ cell: CW, baseCol: [1.0, 0.62, 0.22], emi: [0.42, 0.22, 0.05], fill: 0.12, noise: 0.3, double: true });
  // lâmina (game.js acende no corte via uGlow)
  const bladeM = mat({ cell: 0.05, baseCol: [0.9, 0.95, 1.1], emi: [0.5, 0.53, 0.6], fill: 0.4 });

  const rig = { rest: { pelvisY: 0.95, hatX: -0.08 } };
  rig.bladeMat = bladeM;
  const root = (rig.root = G());

  // ---------- quadril / tronco ----------
  const pelvis = (rig.pelvis = G());
  pelvis.position.set(0, 0.95, 0);
  root.add(pelvis);
  // assento da calça (no pelvis): liga as coxas à cintura
  const seat = add(pelvis, lathe([[0.15, -0.13], [0.18, -0.06], [0.185, 0.02], [0.18, 0.1]], 14), bootM);
  seat.scale.z = 0.8;

  const spine = (rig.spine = G());
  spine.position.set(0, 0.12, 0);
  pelvis.add(spine);
  // camisa (no spine): da faixa até o peito, por dentro da jaqueta
  const shirt = add(spine, lathe([[0.175, -0.08], [0.18, 0.08], [0.192, 0.24], [0.2, 0.36]], 14), shirtM);
  shirt.scale.z = 0.74;
  // faixa quente na cintura (0.13 m de altura) + fivela
  const sash = add(spine, lathe([[0.195, -0.105], [0.205, -0.04], [0.198, 0.025]], 16), warmM);
  sash.scale.z = 0.8;
  add(spine, new THREE.BoxGeometry(0.06, 0.07, 0.03), warmM, 0, -0.04, 0.16);
  // pontas da faixa: pivô no lado esquerdo do quadril, mola na locomoção
  const sashPiv = (rig.sashPivot = G());
  sashPiv.position.set(0.17, -0.09, 0.05);
  sashPiv.userData = { len: 0.4, restX: 0.0, restZ: 0.14, minX: -0.9, maxX: 0.9, minZ: 0.06, maxZ: 1.0 };
  spine.add(sashPiv);
  strip(sashPiv, 0.4, CW, warmM, 0.0, 0.0, 0);
  strip(sashPiv, 0.33, CW, warmM, 0.03, -0.02, -0.1);

  const chest = (rig.chest = G());
  chest.position.set(0, 0.3, 0);
  spine.add(chest);
  // jaqueta curta (bolero): termina na cintura alta (y −0.08 do peito) e é
  // ABERTA na frente (~0.10 m), mostrando a camisa. phi = 0 aponta +z (frente).
  const gap = 0.5; // rad de abertura (≈ 0.10 m no raio do peito)
  const jacket = add(
    chest,
    lathe([[0.212, -0.08], [0.228, 0.06], [0.255, 0.17], [0.235, 0.235], [0.15, 0.27], [0.105, 0.28]], 18, gap / 2, Math.PI * 2 - gap),
    coatM
  );
  jacket.scale.z = 0.7;
  // gola baixa em pé
  add(chest, lathe([[0.105, 0.2], [0.11, 0.27], [0.125, 0.31]], 14), coatM);

  const neck = (rig.neck = G());
  neck.position.set(0, 0.22, 0);
  chest.add(neck);
  add(neck, new THREE.CylinderGeometry(0.06, 0.07, 0.14, 8), skinM, 0, 0.04, 0);

  const head = (rig.head = G());
  head.position.set(0, 0.12, 0);
  neck.add(head);
  const skull = add(head, new THREE.SphereGeometry(0.115, 14, 10), skinM, 0, 0.02, 0);
  skull.scale.set(0.95, 1.08, 1.0);
  // máscara: faixa de 0.055 m nos olhos, numa fileira só de letras
  {
    const g = new THREE.CylinderGeometry(0.123, 0.123, 0.055, 18, 1, true);
    g.translate(0, CM / 2, 0);
    add(head, g, maskM, 0, 0.045 - CM / 2, 0);
  }
  [-1, 1].forEach((s) => add(head, new THREE.SphereGeometry(0.018, 6, 5), eyeM, s * 0.045, 0.047, 0.115));
  // pontas da máscara: soltas atrás da cabeça, pivô com mola
  const maskPiv = (rig.maskPivot = G());
  maskPiv.position.set(0, 0.045, -0.118);
  maskPiv.userData = { len: 0.16, restX: 0.3, restZ: 0.0, minX: 0.12, maxX: 1.4, minZ: -0.7, maxZ: 0.7 };
  head.add(maskPiv);
  strip(maskPiv, 0.16, CM, maskM, -0.02, 0, 0.12);
  strip(maskPiv, 0.14, CM, maskM, 0.025, -0.004, -0.14);

  // ---------- chapéu ----------
  const hat = (rig.hat = G());
  hat.position.set(0, 0.1, 0);
  hat.rotation.x = -0.08;
  head.add(hat);
  // aba plana, raio 0.30, sem caimento
  add(hat, lathe([[0.3, 0.0], [0.2, 0.004], [0.11, 0.006]], 30), hatM);
  // anel claro da borda, raio 0.30, numa fileira de letras
  ring(hat, 0.3, 0.026, rimM, CR, 0.0);
  // copa reta e baixa, topo plano + fita escura
  add(hat, new THREE.CylinderGeometry(0.112, 0.115, 0.1, 18), hatM, 0, 0.05, 0);
  {
    const g = new THREE.CylinderGeometry(0.118, 0.118, 0.03, 18, 1, true);
    g.translate(0, CM / 2, 0);
    add(hat, g, maskM, 0, 0.022 - CM / 2, 0);
  }

  // ---------- braços (mangas da jaqueta + luvas com punho) ----------
  function arm(side, key) {
    const sh = G();
    sh.position.set(side * 0.27, 0.2, 0);
    chest.add(sh);
    add(sh, new THREE.SphereGeometry(0.085, 10, 8), coatM, 0, -0.01, 0);
    add(sh, new THREE.CylinderGeometry(0.078, 0.066, 0.36, 10, 1, true), coatM, 0, -0.17, 0);
    const el = G();
    el.position.set(0, -0.34, 0);
    sh.add(el);
    add(el, new THREE.SphereGeometry(0.066, 8, 6), coatM, 0, 0, 0);
    add(el, new THREE.CylinderGeometry(0.066, 0.052, 0.3, 10, 1, true), coatM, 0, -0.15, 0);
    const wr = G();
    wr.position.set(0, -0.32, 0);
    el.add(wr);
    // punho da luva: cone de 0.08 m (raio 0.06 → 0.045), cobre o fim da manga
    add(wr, new THREE.CylinderGeometry(0.06, 0.045, 0.08, 10, 1, true), bootM, 0, 0.03, 0);
    // mão enluvada
    add(wr, new THREE.SphereGeometry(0.05, 8, 6), bootM, 0, -0.035, 0);
    rig['shoulder' + key] = sh;
    rig['elbow' + key] = el;
    rig['wrist' + key] = wr;
  }
  arm(-1, 'R');
  arm(1, 'L');

  // ---------- espada no pulso direito: lâmina ao longo de -y ----------
  const sword = (rig.sword = G());
  rig.wristR.add(sword);
  add(sword, new THREE.BoxGeometry(0.045, 0.15, 0.045), bootM, 0, -0.04, 0);
  // guarda em concha: meia esfera com a cúpula virada para a lâmina
  {
    const g = new THREE.SphereGeometry(0.06, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
    g.rotateX(Math.PI);
    add(sword, g, warmM, 0, -0.1, 0);
  }
  // lâmina com exatamente uma coluna de letras (largura = célula 0.05)
  const bladeGeo = new THREE.BoxGeometry(0.05, 0.95, 0.022);
  bladeGeo.translate(0.025, 0, 0);
  add(sword, bladeGeo, bladeM, -0.025, -0.62, 0);
  rig.tipLocal = new THREE.Vector3(0, -1.08, 0);

  // ---------- pernas: calça justa + bota de cano alto ----------
  function leg(side, key) {
    const hip = G();
    hip.position.set(side * 0.12, -0.02, 0);
    pelvis.add(hip);
    add(hip, new THREE.CylinderGeometry(0.068, 0.054, 0.44, 10), bootM, 0, -0.22, 0);
    const kn = G();
    kn.position.set(0, -0.44, 0);
    hip.add(kn);
    // cano de 0.40 m, boca aberta (raio 0.09) com anel claro de 0.03 m
    add(kn, new THREE.CylinderGeometry(0.09, 0.06, 0.4, 12, 1, true), hatM, 0, -0.24, 0);
    ring(kn, 0.088, 0.03, rimM, CR, -0.045);
    const an = G();
    an.position.set(0, -0.44, 0);
    kn.add(an);
    add(an, new THREE.BoxGeometry(0.11, 0.075, 0.25), hatM, 0, -0.015, 0.055);
    rig['hip' + key] = hip;
    rig['knee' + key] = kn;
    rig['ankle' + key] = an;
  }
  leg(-1, 'R');
  leg(1, 'L');

  // a capa de pano (game.js) prende no peito
  rig.capeAnchorParent = chest;
  return rig;
}
