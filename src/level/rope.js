// v13: corda de contrapeso na fachada da casa 2. Uma roldana presa na platibanda; de um lado a corda desce até
// uma estaca no chão (onde o herói pega), do outro segura um saco pesado lá em cima, encostado na parede.
// O herói corta a amarra da estaca, segura a ponta e o saco despenca: ele sobe de uma vez até a roldana e
// passa por cima da platibanda para o terraço. A corda fica cortada (um uso por vida; reset() amarra de novo).
//
// API: createRope(THREE, ctx) -> R
//   R.near(x, y, z) -> pronto para usar daqui?      R.start(face) -> começa (true) ou não
//   R.update(dt) -> null ou { x, y, z, face, k, phase }  onde o herói fica neste quadro (enquanto R.active)
//   R.active, R.ready, R.stake {x, z}, R.reset()
// ctx: { scene, mat, envLayer, occLayer, emit, GL, spot: { wallX, z, roofY, roofX } }

export function createRope(THREE, ctx) {
  const S = ctx.spot;
  const scene = ctx.scene;
  const emit = ctx.emit || (() => {});
  const GL = ctx.GL || {};
  const wallX = S.wallX, zc = S.z, roofY = S.roofY;
  const pulY = roofY + 0.55; //            roldana um pouco acima da platibanda
  const xR = wallX + 0.7, xL = wallX + 0.32; // corda do herói (fora) e do saco (junto da parede)
  const stake = { x: xR + 0.02, z: zc };
  const sackTop = roofY - 0.25, sackLow = 0.32;

  // braço da roldana e estaca: cenário (viram letras da grade)
  const woodM = new THREE.MeshLambertMaterial({ color: '#5a4632' });
  const ironM = new THREE.MeshLambertMaterial({ color: '#3a3d48' });
  const env = (geo, m, x, y, z) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.layers.set(ctx.envLayer);
    if (ctx.occLayer != null) me.layers.enable(ctx.occLayer);
    scene.add(me);
    return me;
  };
  env(new THREE.BoxGeometry(xR - wallX + 0.25, 0.1, 0.1), woodM, (wallX + xR) / 2 + 0.05, pulY + 0.12, zc);
  const wheel = env(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 12), ironM, (xL + xR) / 2, pulY, zc);
  wheel.rotation.x = Math.PI / 2;
  env(new THREE.BoxGeometry(0.08, 0.5, 0.08), woodM, stake.x + 0.12, 0.25, zc + 0.12);

  // corda e saco: letras presas ao corpo (como o herói), para a corda fina não sumir na grade do cenário
  const ropeM = ctx.mat({ cell: 0.035, baseCol: [0.85, 0.74, 0.54], emi: [0.42, 0.36, 0.25], fill: 0.5 });
  const sackM = ctx.mat({ cell: 0.06, baseCol: [0.55, 0.48, 0.36], emi: [0.12, 0.1, 0.07], fill: 0.2, noise: 0.3 });
  const segGeo = new THREE.CylinderGeometry(0.028, 0.028, 1, 5, 1, true);
  segGeo.translate(0, -0.5, 0); // pendura do topo: escala em y = comprimento
  const segR = new THREE.Mesh(segGeo, ropeM), segL = new THREE.Mesh(segGeo, ropeM);
  segR.position.set(xR, pulY, zc);
  segL.position.set(xL, pulY, zc);
  const sack = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.5, 8), sackM);
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), ropeM);
  for (const m of [segR, segL, sack, knot]) scene.add(m);

  const R = { active: false, ready: true, stake, k: 0 };
  let t = 0, endY = 0.55, sackY = sackTop, face = 0;
  const hp = { x: 0, y: 0, z: 0, face: 0, k: 0, phase: 'cut' };
  const T_CUT = 0.26, T_RISE = 0.8, T_OVER = 0.5;
  const HAND = 2.0; // altura das mãos acima dos pés com os braços para cima
  // de onde o herói pega: fora da parede, de frente para ela
  const grabX = xR + 0.36;

  function draw() {
    segR.scale.y = Math.max(0.05, pulY - endY);
    segL.scale.y = Math.max(0.05, pulY - (sackY + 0.25));
    sack.position.set(xL, sackY, zc);
    knot.position.set(xR, endY, zc);
  }
  draw();

  R.near = (x, y, z) => R.ready && !R.active && y < 0.4 && Math.hypot(x - grabX, z - zc) < 1.15;
  R.start = function (f) {
    if (!R.ready || R.active) return false;
    R.ready = false; R.active = true; t = 0; face = f == null ? -Math.PI / 2 : f;
    return true;
  };
  R.HAND = 2.0;
  R.update = function (dt) {
    if (!R.active) return null;
    t += dt;
    hp.face = -Math.PI / 2; // de frente para a parede (-x)
    if (t < T_CUT) {
      // corta a amarra da estaca
      hp.phase = 'cut'; hp.k = t / T_CUT;
      hp.x = grabX; hp.y = 0; hp.z = zc;
      if (t - dt < T_CUT * 0.6 && t >= T_CUT * 0.6) {
        for (let k = 0; k < 8; k++) {
          const a = Math.random() * Math.PI * 2;
          emit({ x: stake.x, y: 0.5, z: zc, vx: Math.cos(a) * 1.2, vy: 1 + Math.random(), vz: Math.sin(a) * 1.2, max: 0.4, size: 0.16, r: 0.8, gr: 0.7, b: 0.5, glyph: k & 1 ? GL.tick : GL.dash, grav: 1 });
        }
      }
    } else if (t < T_CUT + T_RISE) {
      // o saco despenca e puxa: sobe rápido no começo e freia perto da roldana
      const u = (t - T_CUT) / T_RISE, e = 1 - Math.pow(1 - u, 2.2);
      hp.phase = 'rise'; hp.k = u;
      hp.x = grabX; hp.y = (pulY - HAND) * e; hp.z = zc; // mãos na corda (a ponta sobe com elas)
      endY = hp.y + HAND;
      sackY = sackTop + (sackLow - sackTop) * e;
      if (u > 0.97 && sackY < sackLow + 0.05) {
        for (let k = 0; k < 6; k++) {
          const a = Math.random() * Math.PI * 2;
          emit({ x: xL, y: 0.1, z: zc, vx: Math.cos(a) * 1.5, vy: 0.4, vz: Math.sin(a) * 1.5, max: 0.5, size: 0.15, r: 0.55, gr: 0.5, b: 0.45, glyph: GL.dot, grav: 1 });
        }
      }
    } else if (t < T_CUT + T_RISE + T_OVER) {
      // o puxão joga o corpo para cima da platibanda (primeiro sobe, depois entra no terraço) e ele solta a corda
      const u = (t - T_CUT - T_RISE) / T_OVER;
      const sm = (q) => { q = Math.min(1, Math.max(0, q)); return q * q * (3 - 2 * q); };
      hp.phase = 'over'; hp.k = u;
      const y0 = pulY - HAND;
      hp.x = grabX + (S.roofX - grabX) * sm((u - 0.3) / 0.7);
      hp.y = y0 + (roofY - y0) * sm(u / 0.55) + Math.sin(Math.PI * u) * 0.5;
      hp.z = zc;
      endY = pulY - 0.4;
    } else {
      R.active = false;
      hp.phase = 'done'; hp.k = 1;
      hp.x = S.roofX; hp.y = roofY; hp.z = zc;
      endY = pulY - 0.5;
    }
    draw();
    return hp;
  };
  R.reset = function () {
    R.ready = true; R.active = false; t = 0;
    endY = 0.55; sackY = sackTop;
    draw();
  };
  return R;
}
