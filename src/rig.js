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

// v5: opts opcional. Sem opts (ou sem opts.look) sai o herói EXATAMENTE como
// antes. Com opts.look sai um guarda da vila (inimigo), com as mesmas juntas
// e convenções, menos malhas e materiais compartilhados via opts.matCache.
export function createRig(THREE, mat, C, opts) {
  if (opts && opts.look) return createLookRig(THREE, mat, C, opts);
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
  // v6: é a cor do herói contra um mundo apagado: saturada de propósito (sat > 1 reforça a cor)
  const warmM = mat({ cell: CW, baseCol: [1.0, 0.42, 0.08], emi: [0.55, 0.17, 0.02], fill: 0.14, noise: 0.3, double: true, sat: 1.5 });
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

// ============================================================================
// v5: guarda da vila (inimigo). Mesmo esqueleto do herói (mesmos nomes, mesmas
// posições das juntas, espada no wristR com a ponta em (0,-1.08,0)), então a
// locomoção e o golpe servem igual. Diferenças de propósito, para ler de longe
// que é OUTRA pessoa: casaco fechado escuro (cor do look) com abas até a coxa,
// correia clara cruzando o peito, cinto escuro (nada do laranja do herói), sem
// máscara, sem capa, sem pontas soltas, chapéu de outro formato (boné de copa
// alta com pala, ou capacete redondo com aba fina). Letras maiores (célula
// ~0.75·C) para o corpo inteiro ler como um bloco firme a distância.
//
// opts.look: {
//   name:  'guarda' | 'cabo'        (chave do cache de materiais)
//   coat:  [r,g,b]  cor do casaco   (padrão vinho escuro)
//   hat:   'bone' | 'capacete'
//   cellK: multiplicador da célula  (padrão 0.75)
// }
// opts.matCache: objeto qualquer; materiais iguais são criados uma vez só e
// reaproveitados entre todos os inimigos (cada mat() é um material a mais).
//
// Devolve o rig com, além do contrato: rig.bladeMesh (para trocar o material
// da lâmina no aviso de golpe), rig.coatMeshes (para o clarão de quem levou
// golpe), rig.meshes (todas as malhas, de baixo para cima, para o "desfazer").
// ============================================================================
function createLookRig(THREE, mat, C, opts) {
  const look = opts.look || {};
  const cache = opts.matCache || {};
  const nm = look.name || 'guarda';
  const G = () => new THREE.Group();
  const meshes = [];
  const add = (parent, geo, m, x, y, z) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    parent.add(me);
    meshes.push(me);
    return me;
  };
  // geometrias também ficam no cache (todos os inimigos usam as mesmas)
  const geo = (key, make) => cache['g:' + key] || (cache['g:' + key] = make());
  const M = (key, o) => cache['m:' + key] || (cache['m:' + key] = mat(o));
  const lathe = (prof, seg) => new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg);

  const cE = C * (look.cellK || 0.75); // ≈ 0.071 m: letra mais grossa que a do herói (0.055)
  const coat = look.coat || [0.62, 0.22, 0.22];
  // emi alto: mesmo no lado da sombra o casaco vira letra de densidade média (s, x, k) na cor dele,
  // então o guarda não some no chão escuro e não se confunde com o herói (claro)
  const coatM = M(nm + ':coat', { cell: cE, baseCol: coat, emi: [coat[0] * 0.7, coat[1] * 0.7, coat[2] * 0.7], fill: 0.12, noise: 0.45, double: true });
  // calça, botas, luvas, chapéu: escuro azulado, com piso de brilho para virar letra
  const darkM = M('dark', { cell: cE, baseCol: [0.34, 0.35, 0.4], emi: [0.2, 0.2, 0.24], fill: 0.1, noise: 0.35 });
  const skinM = M('skin', { cell: cE * 0.8, baseCol: [0.78, 0.68, 0.6], emi: [0.14, 0.12, 0.1], fill: 0.1 });
  // correia cruzada e borda do chapéu: claro frio (não é o laranja do herói)
  const strapM = M('strap', { cell: 0.06, baseCol: [0.72, 0.72, 0.68], emi: [0.5, 0.5, 0.5], fill: 0.25 });
  const bladeM = M('blade', { cell: 0.05, baseCol: [0.75, 0.78, 0.85], emi: [0.35, 0.36, 0.4], fill: 0.35 });

  const rig = { rest: { pelvisY: 0.95, hatX: -0.08 }, look: nm };
  rig.bladeMat = bladeM;
  const root = (rig.root = G());

  const pelvis = (rig.pelvis = G());
  pelvis.position.set(0, 0.95, 0);
  root.add(pelvis);
  // abas do casaco (até o meio da coxa): saia de torno aberta embaixo
  add(pelvis, geo('skirt', () => {
    const g = lathe([[0.26, -0.34], [0.215, -0.1], [0.19, 0.06]], 12);
    g.scale(1, 1, 0.78);
    return g;
  }), coatM);

  const spine = (rig.spine = G());
  spine.position.set(0, 0.12, 0);
  pelvis.add(spine);
  // tronco do casaco (fechado) do quadril ao peito
  add(spine, geo('belly', () => {
    const g = lathe([[0.19, -0.1], [0.195, 0.1], [0.21, 0.3]], 12);
    g.scale(1, 1, 0.76);
    return g;
  }), coatM);
  // cinto escuro numa fileira de letras
  add(spine, geo('belt', () => {
    const g = new THREE.CylinderGeometry(0.205, 0.2, 0.07, 14, 1, true);
    g.scale(1, 1, 0.8);
    return g;
  }), darkM, 0, -0.05, 0);

  const chest = (rig.chest = G());
  chest.position.set(0, 0.3, 0);
  spine.add(chest);
  add(chest, geo('chest', () => {
    const g = lathe([[0.215, -0.02], [0.245, 0.14], [0.225, 0.23], [0.13, 0.28], [0.09, 0.3]], 14);
    g.scale(1, 1, 0.72);
    return g;
  }), coatM);
  // correia clara cruzando o peito (ombro esquerdo -> quadril direito), uma coluna de letras
  {
    const s = add(chest, geo('strap', () => {
      const g = new THREE.BoxGeometry(0.06, 0.62, 0.36);
      g.translate(0.03, 0, 0);
      return g;
    }), strapM, -0.03, 0.02, 0.0);
    s.rotation.z = 0.62;
  }

  const neck = (rig.neck = G());
  neck.position.set(0, 0.22, 0);
  chest.add(neck);
  add(neck, geo('neck', () => new THREE.CylinderGeometry(0.065, 0.075, 0.14, 8)), skinM, 0, 0.04, 0);

  const head = (rig.head = G());
  head.position.set(0, 0.12, 0);
  neck.add(head);
  add(head, geo('skull', () => {
    const g = new THREE.SphereGeometry(0.115, 10, 8);
    g.scale(0.95, 1.08, 1.0);
    return g;
  }), skinM, 0, 0.02, 0);

  const hat = (rig.hat = G());
  hat.position.set(0, 0.1, 0);
  hat.rotation.x = -0.08;
  head.add(hat);
  // sem aba larga e sem anel claro (isso é do herói): a cabeça do guarda lê como um bloco alto/redondo
  if (look.hat === 'capacete') {
    // capacete redondo com crista clara e aba curta escura
    add(hat, geo('helm', () => new THREE.SphereGeometry(0.14, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)), darkM, 0, -0.03, 0);
    add(hat, geo('helmBrim', () => lathe([[0.175, -0.06], [0.135, -0.025]], 14)), darkM);
    add(hat, geo('crest', () => new THREE.BoxGeometry(0.05, 0.06, 0.26)), strapM, 0, 0.1, 0);
  } else {
    // barretina: copa alta e reta, mais larga em cima, faixa clara no meio, pala escura na frente
    add(hat, geo('cap', () => new THREE.CylinderGeometry(0.14, 0.118, 0.22, 12)), darkM, 0, 0.08, 0);
    add(hat, geo('capBand', () => {
      const g = new THREE.CylinderGeometry(0.133, 0.13, 0.05, 12, 1, true);
      g.translate(0, 0.03, 0);
      return g;
    }), strapM, 0, 0.1 - 0.03, 0);
    {
      const v = add(hat, geo('visor', () => new THREE.BoxGeometry(0.2, 0.02, 0.1)), darkM, 0, -0.015, 0.14);
      v.rotation.x = 0.25;
    }
  }

  const coatMeshes = [];
  for (const me of meshes) if (me.material === coatM) coatMeshes.push(me);

  function arm(side, key) {
    const sh = G();
    sh.position.set(side * 0.27, 0.2, 0);
    chest.add(sh);
    coatMeshes.push(add(sh, geo('shoulder', () => new THREE.SphereGeometry(0.088, 8, 6)), coatM, 0, -0.01, 0));
    coatMeshes.push(add(sh, geo('upper', () => new THREE.CylinderGeometry(0.08, 0.068, 0.36, 8, 1, true)), coatM, 0, -0.17, 0));
    const el = G();
    el.position.set(0, -0.34, 0);
    sh.add(el);
    coatMeshes.push(add(el, geo('fore', () => new THREE.CylinderGeometry(0.07, 0.056, 0.32, 8, 1, false)), coatM, 0, -0.15, 0));
    const wr = G();
    wr.position.set(0, -0.32, 0);
    el.add(wr);
    add(wr, geo('hand', () => new THREE.SphereGeometry(0.052, 6, 5)), darkM, 0, -0.03, 0);
    rig['shoulder' + key] = sh;
    rig['elbow' + key] = el;
    rig['wrist' + key] = wr;
  }
  arm(-1, 'R');
  arm(1, 'L');

  // espada do guarda: guarda reta em cruz (diferente da concha do herói)
  const sword = (rig.sword = G());
  rig.wristR.add(sword);
  add(sword, geo('grip', () => new THREE.BoxGeometry(0.045, 0.15, 0.045)), darkM, 0, -0.04, 0);
  add(sword, geo('cross', () => new THREE.BoxGeometry(0.05, 0.035, 0.2)), strapM, 0, -0.11, 0);
  rig.bladeMesh = add(sword, geo('blade', () => {
    const g = new THREE.BoxGeometry(0.05, 0.95, 0.022);
    g.translate(0.025, 0, 0);
    return g;
  }), bladeM, -0.025, -0.62, 0);
  rig.tipLocal = new THREE.Vector3(0, -1.08, 0);

  function leg(side, key) {
    const hip = G();
    hip.position.set(side * 0.12, -0.02, 0);
    pelvis.add(hip);
    add(hip, geo('thigh', () => new THREE.CylinderGeometry(0.075, 0.06, 0.44, 8)), darkM, 0, -0.22, 0);
    const kn = G();
    kn.position.set(0, -0.44, 0);
    hip.add(kn);
    add(kn, geo('boot', () => new THREE.CylinderGeometry(0.075, 0.062, 0.42, 8)), darkM, 0, -0.23, 0);
    const an = G();
    an.position.set(0, -0.44, 0);
    kn.add(an);
    add(an, geo('foot', () => new THREE.BoxGeometry(0.11, 0.075, 0.25)), darkM, 0, -0.015, 0.055);
    rig['hip' + key] = hip;
    rig['knee' + key] = kn;
    rig['ankle' + key] = an;
  }
  leg(-1, 'R');
  leg(1, 'L');

  rig.capeAnchorParent = chest;
  rig.coatMeshes = coatMeshes;
  rig.coatMat = coatM;
  // de baixo para cima (o "desfazer" some com as peças nessa ordem)
  const wp = new THREE.Vector3();
  root.updateMatrixWorld(true);
  rig.meshes = meshes
    .map((m) => [m, m.getWorldPosition(wp).y])
    .sort((a, b) => a[1] - b[1])
    .map((a) => a[0]);
  return rig;
}
