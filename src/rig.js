// Esqueleto do mascarado: juntas (THREE.Group) com as peças presas a elas.
// Convenções no CONTRATO.md. mat(o) cria o material de letras do game.js.

export function createRig(THREE, mat, C) {
  const G = () => new THREE.Group();
  const add = (parent, geo, m, x, y, z) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x || 0, y || 0, z || 0);
    parent.add(me);
    return me;
  };
  const skinM = mat({ cell: C * 0.7, base: 1.3, fill: 0.07 });
  const maskM = mat({ cell: C * 0.6, base: 0.12, fill: 0.03 });
  const clothM = mat({ cell: C, base: 1.2, fill: 0.06 });
  const darkM = mat({ cell: C, base: 0.6, fill: 0.05 });
  const hatM = mat({ cell: C, base: 1.4, fill: 0.08 });
  const bladeM = mat({ cell: 0.085, baseCol: [0.9, 0.95, 1.1], emi: [0.4, 0.43, 0.5], fill: 0.35 });
  const eyeM = mat({ cell: 0.03, base: 0.0, emi: [1.2, 1.2, 1.25], fill: 0.9, glow: 0.8 });

  const rig = { rest: { pelvisY: 0.95, hatX: -0.08 } };
  rig.bladeMat = bladeM; // game.js acende a lâmina no corte (uGlow)
  const root = (rig.root = G());

  const pelvis = (rig.pelvis = G());
  pelvis.position.set(0, 0.95, 0);
  root.add(pelvis);
  add(pelvis, new THREE.CylinderGeometry(0.17, 0.15, 0.24, 14), darkM, 0, 0.02, 0);

  const spine = (rig.spine = G());
  spine.position.set(0, 0.12, 0);
  pelvis.add(spine);
  add(spine, new THREE.CylinderGeometry(0.18, 0.165, 0.3, 14), clothM, 0, 0.13, 0);
  const sash = add(spine, new THREE.TorusGeometry(0.17, 0.035, 6, 18), darkM, 0, 0.02, 0);
  sash.rotation.x = Math.PI / 2;

  const chest = (rig.chest = G());
  chest.position.set(0, 0.3, 0);
  spine.add(chest);
  add(chest, new THREE.CylinderGeometry(0.23, 0.185, 0.26, 14), clothM, 0, 0.08, 0);

  const neck = (rig.neck = G());
  neck.position.set(0, 0.22, 0);
  chest.add(neck);
  add(neck, new THREE.CylinderGeometry(0.06, 0.07, 0.12, 10), clothM, 0, 0.04, 0);

  const head = (rig.head = G());
  head.position.set(0, 0.12, 0);
  neck.add(head);
  add(head, new THREE.SphereGeometry(0.135, 16, 12), skinM, 0, 0.02, 0);
  add(head, new THREE.CylinderGeometry(0.142, 0.142, 0.07, 18, 1, true), maskM, 0, 0.04, 0);
  [-1, 1].forEach((s) => add(head, new THREE.SphereGeometry(0.02, 6, 6), eyeM, s * 0.05, 0.042, 0.135));

  const hat = (rig.hat = G());
  hat.position.set(0, 0.1, 0);
  hat.rotation.x = -0.08;
  head.add(hat);
  add(hat, new THREE.CylinderGeometry(0.5, 0.52, 0.04, 28), hatM, 0, 0.02, 0);
  add(hat, new THREE.CylinderGeometry(0.15, 0.175, 0.2, 18), hatM, 0, 0.135, 0);
  add(hat, new THREE.CylinderGeometry(0.152, 0.152, 0.05, 18, 1, true), darkM, 0, 0.06, 0);

  function arm(side, key) {
    const sh = G();
    sh.position.set(side * 0.27, 0.2, 0);
    chest.add(sh);
    add(sh, new THREE.SphereGeometry(0.075, 10, 8), clothM, 0, 0, 0);
    add(sh, new THREE.CylinderGeometry(0.068, 0.058, 0.34, 8), clothM, 0, -0.17, 0);
    const el = G();
    el.position.set(0, -0.34, 0);
    sh.add(el);
    add(el, new THREE.CylinderGeometry(0.058, 0.048, 0.32, 8), clothM, 0, -0.16, 0);
    const wr = G();
    wr.position.set(0, -0.32, 0);
    el.add(wr);
    add(wr, new THREE.SphereGeometry(0.055, 8, 6), skinM, 0, -0.03, 0);
    rig['shoulder' + key] = sh;
    rig['elbow' + key] = el;
    rig['wrist' + key] = wr;
  }
  arm(-1, 'R');
  arm(1, 'L');

  // espada no pulso direito: lâmina ao longo de -y
  const sword = (rig.sword = G());
  rig.wristR.add(sword);
  add(sword, new THREE.BoxGeometry(0.06, 0.16, 0.06), darkM, 0, -0.04, 0);
  add(sword, new THREE.BoxGeometry(0.26, 0.05, 0.05), bladeM, 0, -0.13, 0);
  add(sword, new THREE.BoxGeometry(0.085, 0.95, 0.085), bladeM, 0, -0.62, 0);
  rig.tipLocal = new THREE.Vector3(0, -1.08, 0);

  function leg(side, key) {
    const hip = G();
    hip.position.set(side * 0.12, -0.02, 0);
    pelvis.add(hip);
    add(hip, new THREE.CylinderGeometry(0.09, 0.078, 0.44, 10), darkM, 0, -0.22, 0);
    const kn = G();
    kn.position.set(0, -0.44, 0);
    hip.add(kn);
    add(kn, new THREE.CylinderGeometry(0.08, 0.07, 0.44, 10), clothM, 0, -0.22, 0); // bota
    const an = G();
    an.position.set(0, -0.44, 0);
    kn.add(an);
    add(an, new THREE.BoxGeometry(0.15, 0.08, 0.26), clothM, 0, -0.02, 0.06);
    rig['hip' + key] = hip;
    rig['knee' + key] = kn;
    rig['ankle' + key] = an;
  }
  leg(-1, 'R');
  leg(1, 'L');

  // pontos de colisão da capa (em coordenadas do root)
  rig.capeAnchorParent = chest;
  return rig;
}
