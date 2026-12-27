// v9: cortes. A espada tira pedaços dos bonecos (guardas e boneco de treino).
//
// Três coisas, todas feitas de letras como o resto da cena:
//  1) FERIDA: um buraco no corpo onde a lâmina passou. As letras daquele pedaço
//     somem (a célula inteira sai, com borda rasgada). Cada malha guarda até
//     4 buracos no espaço local dela; o shader de letras (game.js) recebe os
//     buracos da malha que está desenhando (onBeforeRender).
//  2) PEDAÇO: uma parte inteira se solta (chapéu, antebraço, espada, cabeça do
//     boneco). A parte é clonada com as mesmas malhas e materiais (continua de
//     letras), ganha velocidade e giro, cai, quica, rola e fica no chão um
//     tempo; depois desmancha em letras soltas.
//  3) LASCAS: letras soltas que voam do corte, giram no ar (| / - \) e caem,
//     quicam e ficam no chão como letras do corpo, apagando devagar.
//
// Tudo com teto fixo (pedaços, lascas, buracos por malha), sem alocar por quadro.
//
// ctx: { scene, groundY(x,z,maxY), points: material dos pontos (o mesmo das faíscas),
//        GL: letras nomeadas do atlas, glyphs: índices de letras densas }
export function createCuts(THREE, ctx) {
  const V3 = THREE.Vector3;
  const scene = ctx.scene;
  const groundY = ctx.groundY || (() => 0);
  const GL = ctx.GL || {};
  const BODY = ctx.glyphs && ctx.glyphs.length ? ctx.glyphs : [0];
  const ROT = [GL.bar, GL.slash, GL.dash, GL.back].map((g) => (g == null ? 0 : g));
  const rnd = ctx.random || Math.random;
  const MAXH = 4;

  const P = {
    maxPieces: 7, //       pedaços soltos ao mesmo tempo
    pieceLife: 8, //       segundos no chão antes de desmanchar
    maxChips: 280, //      letras soltas
    chipRest: [4, 7], //   segundos parada no chão
    bounce: 0.28,
    gravity: 9.8,
    ...(ctx.params || {}), // v11: a segunda instância (destroços do cenário) usa tetos próprios
  };

  // ---------- 1) feridas ----------
  const wl = new V3(), wc = new V3();
  // material de base de cada malha (fora do userData: o clone copia o userData por JSON)
  const BASE = new WeakMap();
  // material de letras: copia os buracos da malha antes de desenhar
  function beforeRender(renderer, sc, cam, geo, material) {
    const u = material.uniforms;
    if (!u || !u.uHole) return;
    const hs = this.userData.holes;
    const n = hs ? hs.length / 4 : 0;
    if (n === 0 && u.uNH.value === 0) return;
    for (let i = 0; i < n; i++) u.uHole.value[i].set(hs[i * 4], hs[i * 4 + 1], hs[i * 4 + 2], hs[i * 4 + 3]);
    u.uNH.value = n;
    material.uniformsNeedUpdate = true;
  }
  function prepareMesh(me) {
    if (!me.isMesh) return;
    if (!me.userData.holes) me.userData.holes = [];
    if (!BASE.has(me)) BASE.set(me, me.material);
    if (!me.geometry.boundingSphere) me.geometry.computeBoundingSphere();
    me.onBeforeRender = beforeRender;
  }
  // prepara malhas (lista) ou um objeto inteiro (percorre)
  function prepare(list) {
    if (Array.isArray(list)) list.forEach((o) => o.traverse(prepareMesh));
    else if (list) list.traverse(prepareMesh);
  }

  // abre um buraco de raio r em volta do ponto (mundo) em toda malha da lista que ele alcança
  function wound(meshes, point, r) {
    let n = 0;
    for (let i = 0; i < meshes.length; i++) {
      const me = meshes[i];
      if (!me.visible || !me.userData.holes || !visibleUp(me)) continue;
      const bs = me.geometry.boundingSphere;
      wl.copy(point);
      me.worldToLocal(wl);
      const d = wl.distanceTo(bs.center);
      if (d > bs.radius + r) continue;
      addHole(me.userData.holes, wl.x, wl.y, wl.z, r);
      n++;
    }
    return n;
  }
  function addHole(hs, x, y, z, r) {
    // perto de um buraco que já existe: aumenta o dele
    for (let i = 0; i < hs.length; i += 4) {
      const dx = hs[i] - x, dy = hs[i + 1] - y, dz = hs[i + 2] - z;
      if (dx * dx + dy * dy + dz * dz < (hs[i + 3] * 0.7) * (hs[i + 3] * 0.7)) {
        hs[i + 3] = Math.min(Math.max(hs[i + 3], r) + r * 0.35, 0.22);
        return;
      }
    }
    if (hs.length >= MAXH * 4) {
      // cheio: o menor some e dá lugar
      let k = 0;
      for (let i = 4; i < hs.length; i += 4) if (hs[i + 3] < hs[k + 3]) k = i;
      hs.splice(k, 4);
    }
    hs.push(x, y, z, r);
  }
  function visibleUp(o) {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }
  // buracos fecham devagar (só o boneco de treino usa)
  function heal(meshes, dt, rate) {
    for (const me of meshes) {
      const hs = me.userData.holes;
      if (!hs || !hs.length) continue;
      for (let i = hs.length - 4; i >= 0; i -= 4) {
        hs[i + 3] -= rate * dt;
        if (hs[i + 3] < 0.02) hs.splice(i, 4);
      }
    }
  }
  function clearHoles(meshes) {
    for (const me of meshes) if (me.userData.holes) me.userData.holes.length = 0;
  }

  // cor das lascas: a cor apagada da peça (o mundo é desaturado; laranja é só do herói)
  function partColor(material, out) {
    const u = material && material.uniforms;
    if (!u || !u.uBase) return out.set(0.7, 0.72, 0.78);
    const b = u.uBase.value, e = u.uEmi.value;
    const sat = u.uSat ? Math.min(u.uSat.value, 1) : 0.35;
    let r = b.x * 0.55 + e.x, g = b.y * 0.55 + e.y, bl = b.z * 0.55 + e.z;
    const gr = r * 0.3 + g * 0.55 + bl * 0.15;
    const s = Math.max(sat, 0.45);
    r = gr + (r - gr) * s; g = gr + (g - gr) * s; bl = gr + (bl - gr) * s;
    const m = Math.max(r, g, bl, 0.001);
    const k = Math.min(1.0, 0.55 + gr) / m;
    return out.set(r * k, g * k, bl * k);
  }

  // ---------- 3) lascas (letras soltas com física) ----------
  const MAXC = P.maxChips;
  const cPos = new Float32Array(MAXC * 3), cCol = new Float32Array(MAXC * 3), cSize = new Float32Array(MAXC), cGlyph = new Float32Array(MAXC);
  const chips = Array.from({ length: MAXC }, () => ({
    on: false, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, size: 0.2, glyph: 0, body: 0,
    rest: false, t: 0, life: 0, spin: 0, ph: 0, gy: 0,
  }));
  const cGeo = new THREE.BufferGeometry();
  cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
  cGeo.setAttribute('aCol', new THREE.BufferAttribute(cCol, 3));
  cGeo.setAttribute('aSize', new THREE.BufferAttribute(cSize, 1));
  cGeo.setAttribute('aGlyph', new THREE.BufferAttribute(cGlyph, 1));
  let chipPoints = null;
  if (ctx.points) {
    chipPoints = new THREE.Points(cGeo, ctx.points);
    chipPoints.frustumCulled = false;
    scene.add(chipPoints);
  }
  for (let i = 0; i < MAXC; i++) cPos[i * 3 + 1] = -50;
  let cNext = 0, chipCount = 0, chipDirty = false;
  const tmpCol = new THREE.Color();
  // n lascas saindo de (x,y,z) na direção (dx,dz) (para onde a lâmina empurra), cor da peça
  // glyphs (v11, opcional): letras que ficam no chão (ex.: farpas | / \ ou pó . , :)
  function chip(x, y, z, n, dx, dz, power, col, size, glyphs) {
    const BG = glyphs && glyphs.length ? glyphs : BODY;
    chipDirty = true;
    for (let k = 0; k < n; k++) {
      const c = chips[cNext];
      cNext = (cNext + 1) % MAXC;
      if (!c.on) chipCount++;
      const a = (rnd() - 0.5) * 2.2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const s = (1.0 + rnd() * 2.6) * power;
      c.on = true; c.rest = false; c.t = 0;
      c.x = x + (rnd() - 0.5) * 0.12; c.y = y + (rnd() - 0.5) * 0.12; c.z = z + (rnd() - 0.5) * 0.12;
      c.vx = (dx * ca - dz * sa) * s; c.vz = (dz * ca + dx * sa) * s;
      c.vy = 0.8 + rnd() * 2.8 * power;
      const v = 0.85 + rnd() * 0.3;
      c.r = col.r * v; c.g = col.g * v; c.b = col.b * v;
      c.size = (size || 0.2) * (0.75 + rnd() * 0.5);
      c.body = BG[(rnd() * BG.length) | 0];
      c.glyph = c.body;
      c.spin = (rnd() < 0.5 ? -1 : 1) * (10 + rnd() * 16); // voltas de letra por segundo no ar
      c.ph = rnd() * 4;
      c.life = P.chipRest[0] + rnd() * (P.chipRest[1] - P.chipRest[0]);
      c.gy = groundY(c.x, c.z, c.y + 0.2);
    }
  }
  // lascas a partir de uma peça (mundo): espalhadas pela peça, saindo para fora
  function chipsFromMesh(me, n, power, push) {
    me.getWorldPosition(wc);
    const bs = me.geometry.boundingSphere;
    // v11: peças do cenário guardam a cor das lascas em userData.chipCol ([r, g, b])
    const cc = me.userData.chipCol;
    if (cc) tmpCol.setRGB(cc[0], cc[1], cc[2]);
    else partColor(BASE.get(me) || me.material, tmpCol);
    const rr = bs ? bs.radius * 0.6 : 0.1;
    for (let k = 0; k < n; k++) {
      const a = rnd() * Math.PI * 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      chip(wc.x + dx * rr, wc.y + (rnd() - 0.3) * rr, wc.z + dz * rr, 1, dx + (push ? push.x : 0), dz + (push ? push.z : 0), power, tmpCol, 0.15);
    }
  }
  function updateChips(dt) {
    // v11: nada no ar nem no chão: não mexe nos buffers (e os pontos nem desenham)
    if (chipCount === 0 && !chipDirty) return;
    chipDirty = chipCount > 0;
    if (chipPoints) chipPoints.visible = chipCount > 0;
    const g = P.gravity;
    for (let i = 0; i < MAXC; i++) {
      const c = chips[i];
      if (!c.on) continue;
      c.t += dt;
      if (!c.rest) {
        c.vy -= g * dt;
        const dr = 1 - 0.5 * dt;
        c.vx *= dr; c.vz *= dr;
        c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
        // letra girando no ar: | / - \  (a do corpo volta quando para)
        c.ph += c.spin * dt;
        c.glyph = ROT[((Math.floor(c.ph) % 4) + 4) % 4];
        if (c.y < c.gy + 0.04) {
          // o chão pode ter mudado (passou da beira do telhado)
          const gy = groundY(c.x, c.z, c.y + 0.25);
          if (gy < c.gy - 0.05) c.gy = gy;
          else {
            c.y = c.gy + 0.04;
            if (c.vy < -1.1) {
              c.vy = -c.vy * P.bounce;
              c.vx *= 0.5; c.vz *= 0.5;
              c.spin *= 0.6;
            } else {
              c.vy = 0; c.vx *= 0.3; c.vz *= 0.3;
              if (Math.abs(c.vx) + Math.abs(c.vz) < 0.25) { c.rest = true; c.t = 0; c.glyph = c.body; }
            }
          }
        }
        if (c.y < -5) { c.on = false; chipCount--; }
      } else if (c.t > c.life) {
        c.on = false; chipCount--;
      }
    }
    for (let i = 0; i < MAXC; i++) {
      const c = chips[i];
      if (!c.on) { cPos[i * 3 + 1] = -50; cSize[i] = 0; continue; }
      // parada no chão: apaga um pouco e some no último segundo
      let f = 1;
      if (c.rest) f = 0.72 * Math.min(1, Math.max(0, c.life - c.t));
      cPos[i * 3] = c.x; cPos[i * 3 + 1] = c.y; cPos[i * 3 + 2] = c.z;
      cCol[i * 3] = c.r * f; cCol[i * 3 + 1] = c.g * f; cCol[i * 3 + 2] = c.b * f;
      cSize[i] = c.size * (c.rest ? 0.85 + 0.15 * f : 1);
      cGlyph[i] = c.glyph;
    }
    cGeo.attributes.position.needsUpdate = true;
    cGeo.attributes.aCol.needsUpdate = true;
    cGeo.attributes.aSize.needsUpdate = true;
    cGeo.attributes.aGlyph.needsUpdate = true;
  }

  // ---------- 2) pedaços (partes inteiras com corpo rígido) ----------
  const pieces = [];
  const box = new THREE.Box3(), cb = new THREE.Box3();
  const m4 = new THREE.Matrix4(), inv = new THREE.Matrix4();
  const tv = new V3(), r = new V3(), vp = new V3(), rxn = new V3(), jt = new V3(), dq = new THREE.Quaternion(), ax = new V3();
  // solta a parte (Group ou Mesh). imp: velocidade inicial (mundo), spin: rad/s. Devolve o pedaço.
  function sever(part, imp, spin, owner) {
    if (!part || !visibleUp(part)) return null;
    part.updateMatrixWorld(true);
    const obj = part.clone(true);
    // materiais de base (a parte pode estar piscando no golpe) e buracos copiados
    const srcMeshes = [];
    part.traverse((o) => { if (o.isMesh) srcMeshes.push(o); });
    let si = 0;
    obj.traverse((o) => {
      if (!o.isMesh) return;
      const src = srcMeshes[si++];
      const bm = src && BASE.get(src);
      if (bm) { o.material = bm; BASE.set(o, bm); }
      o.userData.holes = (o.userData.holes || []).slice();
      o.visible = true;
      o.onBeforeRender = beforeRender;
    });
    part.matrixWorld.decompose(obj.position, obj.quaternion, obj.scale);
    obj.visible = true;
    scene.add(obj);
    part.visible = false;
    if (owner) (owner.hidden || (owner.hidden = [])).push(part);
    // caixa no espaço do próprio pedaço (para achar o canto mais baixo)
    obj.updateMatrixWorld(true);
    inv.copy(obj.matrixWorld).invert();
    box.makeEmpty();
    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      m4.multiplyMatrices(inv, o.matrixWorld);
      cb.copy(o.geometry.boundingBox).applyMatrix4(m4);
      box.union(cb);
    });
    const corners = [];
    for (let i = 0; i < 8; i++) corners.push(new V3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    // o centro de massa fica no meio da caixa: desloca os filhos para girar em volta dele
    box.getCenter(tv);
    obj.children.forEach((ch) => ch.position.sub(tv));
    if (obj.isMesh) {
      // malha solta: embrulha num grupo
      const g = new THREE.Group();
      scene.add(g);
      g.position.copy(obj.position); g.quaternion.copy(obj.quaternion); g.scale.copy(obj.scale);
      scene.remove(obj);
      obj.position.set(-tv.x, -tv.y, -tv.z); obj.quaternion.identity(); obj.scale.set(1, 1, 1);
      g.add(obj);
      return addPiece(g, corners, tv, imp, spin);
    }
    return addPiece(obj, corners, tv, imp, spin);
  }
  const ctr0 = new V3();
  function addPiece(obj, corners, ctr, imp, spin) {
    ctr0.copy(ctr);
    // centro passa a ser a origem do objeto
    tv.copy(ctr0).multiply(obj.scale).applyQuaternion(obj.quaternion);
    obj.position.add(tv);
    for (const c of corners) c.sub(ctr0).multiply(obj.scale);
    const R = Math.max(0.05, corners.reduce((m, c) => Math.max(m, c.length()), 0));
    const p = {
      obj, corners, R, I: 0.4 * R * R + 0.004,
      v: new V3(imp ? imp.x : 0, imp ? imp.y : 0, imp ? imp.z : 0),
      w: new V3((rnd() - 0.5), (rnd() - 0.5), (rnd() - 0.5)).normalize().multiplyScalar(spin == null ? 6 : spin),
      t: 0, sleep: 0, gt: 0, ground: false, done: false,
    };
    pieces.push(p);
    // teto: o mais velho desmancha já
    let alive = 0;
    for (let i = pieces.length - 1; i >= 0; i--) if (!pieces[i].done) { alive++; if (alive > P.maxPieces) breakPiece(pieces[i]); }
    return p;
  }
  function breakPiece(p) {
    if (p.done) return;
    p.done = true;
    p.obj.updateMatrixWorld(true);
    p.obj.traverse((o) => { if (o.isMesh && o.visible) chipsFromMesh(o, 4, 0.45, null); });
    scene.remove(p.obj);
  }
  const wpt = new V3();
  function updatePieces(dt) {
    const g = P.gravity;
    for (let i = pieces.length - 1; i >= 0; i--) {
      const p = pieces[i];
      if (p.done) { pieces.splice(i, 1); continue; }
      p.t += dt;
      if (p.t > P.pieceLife) { breakPiece(p); pieces.splice(i, 1); continue; }
      const o = p.obj;
      if (p.sleep < 0.4) {
        p.v.y -= g * dt;
        o.position.addScaledVector(p.v, dt);
        const wl2 = p.w.length();
        if (wl2 > 1e-5) {
          ax.copy(p.w).divideScalar(wl2);
          dq.setFromAxisAngle(ax, wl2 * dt);
          o.quaternion.premultiply(dq).normalize();
        }
        // canto mais baixo
        let low = Infinity, li = 0;
        for (let k = 0; k < 8; k++) {
          wpt.copy(p.corners[k]).applyQuaternion(o.quaternion);
          if (wpt.y < low) { low = wpt.y; li = k; }
        }
        const gy = groundY(o.position.x, o.position.z, o.position.y + 0.3);
        const lowY = o.position.y + low;
        p.ground = false;
        if (lowY < gy) {
          p.ground = true;
          o.position.y += gy - lowY;
          r.copy(p.corners[li]).applyQuaternion(o.quaternion);
          // velocidade do ponto de contato
          vp.crossVectors(p.w, r).add(p.v);
          if (vp.y < 0) {
            rxn.set(-r.z, 0, r.x); // r × (0,1,0)
            const denom = 1 + rxn.lengthSq() / p.I;
            const e = vp.y < -1.5 ? P.bounce : 0;
            const j = (-(1 + e) * vp.y) / denom;
            p.v.y += j;
            p.w.addScaledVector(rxn, j / p.I);
            // atrito no ponto de contato
            jt.set(-vp.x, 0, -vp.z).multiplyScalar(0.55 / (1 + r.lengthSq() / p.I));
            p.v.add(jt);
            rxn.crossVectors(r, jt);
            p.w.addScaledVector(rxn, 1 / p.I);
          }
          // rolagem e escorregão perdem força no chão (cada vez mais: não fica balançando)
          p.gt += dt;
          const k = Math.exp(-dt * (3.5 + 4 * p.gt));
          p.v.x *= k; p.v.z *= k;
          p.w.multiplyScalar(Math.exp(-dt * (2.2 + 5 * p.gt)));
        }
        if (p.w.lengthSq() > 900) p.w.setLength(30);
        // parado: deita de vez (a gravidade sozinha não conta como movimento)
        const calm = p.gt > 1.2 ? 4 : 1; // depois de um tempo no chão aceita parar com um resto de balanço
        if (p.ground && p.v.x * p.v.x + p.v.z * p.v.z < 0.02 * calm * calm && Math.abs(p.v.y) < 0.6 * calm && p.w.lengthSq() < 0.3 * calm * calm) p.sleep += dt;
        else p.sleep = 0;
        if (p.sleep >= 0.4) { p.v.set(0, 0, 0); p.w.set(0, 0, 0); }
        if (o.position.y < -6) { breakPiece(p); pieces.splice(i, 1); }
      }
    }
  }

  // devolve as partes escondidas do dono e fecha os buracos (renascer)
  function restore(owner, meshes) {
    if (owner && owner.hidden) {
      for (const g of owner.hidden) g.visible = true;
      owner.hidden.length = 0;
    }
    if (meshes) clearHoles(meshes);
  }

  function update(dt) {
    if (dt <= 0) return;
    updatePieces(dt);
    updateChips(dt);
  }

  // v11: tira todos os pedaços e lascas (reset do cenário)
  function clear() {
    for (const p of pieces) { p.done = true; scene.remove(p.obj); }
    pieces.length = 0;
    for (let i = 0; i < MAXC; i++) { chips[i].on = false; cPos[i * 3 + 1] = -50; cSize[i] = 0; }
    chipCount = 0; chipDirty = true;
    updateChips(0);
  }

  return {
    params: P,
    prepare, wound, heal, clearHoles, sever, chip, chipsFromMesh, partColor, restore, update, clear,
    get pieces() { return pieces.length; },
    get chips() { return chipCount; },
    _debug: { pieces, chips },
  };
}
