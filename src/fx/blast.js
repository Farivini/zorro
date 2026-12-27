// v11: estragos no cenário e explosões. Tudo continua virando letras.
//
// O que faz:
//  1) MARCAS: crateras (buraco escuro de borda rasgada, tijolo à mostra no adobe) e
//     queimados (área escura: no ASCII o escuro fica com poucas letras, lê como fuligem)
//     presos ao mundo. Vão no shader de TODOS os materiais do cenário (onBeforeCompile
//     nos MeshLambertMaterial da layer do cenário), com máscara pela normal: a marca na
//     parede não escurece o chão e vice-versa. Teto fixo (P.maxDecals); a mais velha sai.
//  2) PÓ E FUMAÇA: a fumaça são bolhas cinza macias desenhadas no próprio cenário (a
//     textura pequena), então viram letras da grade como o resto: cinza claro enche de
//     letras, rala vira . : e some; mistura normal, esconde um pouco o que está atrás.
//     O pó fino são letras soltas (. : ' ` ,) que caem e assentam. Teto fixo (P.maxSmoke
//     somando os dois).
//  3) PEÇAS QUEBRÁVEIS (world.breakables): cerca por vão, caixotes, barril, platibandas
//     da frente das casas baixas e o guarda-corpo da sacada. Cada uma tem vida (hp) e
//     material. Quebrar tira a peça da malha (índice refeito na hora), tira a colisão
//     (círculos, paredes e topos) e solta pedaços de verdade (instância própria do
//     cuts.js: corpo rígido, quica, rola) e lascas de letra:
//       madeira: 2 a 4 pedaços compridos + farpas | / \ -; o poste tomba pela base
//       barril:  aduelas + o aro voando
//       adobe:   blocos + nuvem de pó
//     O caixote de cima da pilha cai inteiro quando o de baixo quebra.
//
// API (o game expõe em game.blast e game._debug.blast):
//
//   B.impact(point, normal, kind, prop?) -> { broken, prop } | null
//       Bala de mosquete batendo. point/normal: Vector3 (ou {x,y,z}); kind: 'adobe' | 'wood'
//       | 'stone' | 'ground' | 'barrel'. Também aceita o resultado do shotRay: impact(hit).
//       Faz a cratera certa, pó/farpas/faíscas e tira P.shotDamage da peça, se houver.
//
//   B.explode(point, radius = 3, power = 1, opts?) -> info | null
//       Clarão branco-amarelado local (enche a grade de letras 2 a 3 quadros), luz,
//       empurrão da câmera + pausa curta, fumaça, pó, brasas, queimado no chão e nas
//       paredes perto, crateras, estrago nas peças (cai com a distância).
//       opts.delay (s): explode depois (reação em cadeia); opts.source: quem explodiu
//       (não recebe o próprio estouro). Devolve o objeto info (reaproveitado):
//       { x, y, z, radius, power, broken, hero: { d, k, dx, dz } | null }
//       hero.k = força nele (0..1), dx,dz = para onde empurra.
//
//   B.onBlast = function (info) {}     chamada uma vez por explosão (guardas e herói).
//       O game já liga os guardas (combat.blast); a parte 2 pode trocar/estender.
//   B.onBreak = function (prop) {}     peça quebrou.
//   B.addTarget({ x, y, z, r?, onBlast(k, info) }) / B.removeTarget(t)
//       Alvos extras (barris de pólvora): recebem k = força (0..1) quando uma explosão
//       os alcança. Para cadeia, o alvo chama B.explode(..., { delay, source: alvo }).
//
//   B.shotRay(origin, dir, maxDist) -> hit | null
//       Primeiro obstáculo do raio (dir normalizado): paredes (world.walls), casarão e
//       torre (world.shotBoxes), peças inteiras e o chão (y = 0). hit é reaproveitado:
//       { point: Vector3, normal: Vector3, dist, kind, prop (peça ou null) }.
//
//   B.addDecal(point, normal, r, type)   marca solta (1 cratera, 2 queimado, 3 cratera com tijolo)
//   B.damageProp(prop, amount, dx, dz, power) -> quebrou?   B.breakProp(prop, dx, dz, power)
//   B.reset()      volta tudo (peças, colisão, marcas, fumaça, pedaços).
//   B.update(dt, adt)   (o game chama; adt = tempo da animação, com hit-stop)
//   B.enabled      false (?explosoes=0): impact/explode não fazem nada.
//   B.frame        { x, y, z, r, s } para o pipeline (clarão local); B.light para a luz.
//
// ctx: { scene, world, cuts (instância dos destroços), emit (faíscas do game), GL, atlas,
//        uPx (uniform de tamanho dos pontos), groundY(x,z,maxY), envLayer,
//        kick(dx, dz, shake, stop, slow), hero() -> {x,y,z}, wind {x,z} (m/s, opcional), enabled }

export function createBlast(THREE, ctx) {
  const V3 = THREE.Vector3;
  const scene = ctx.scene;
  const world = ctx.world;
  const GL = ctx.GL;
  const atlas = ctx.atlas;
  const groundY = ctx.groundY || (() => 0);
  const debris = ctx.cuts || null;
  const emit = ctx.emit || (() => {});
  const rnd = Math.random; // só visual

  const P = {
    maxDecals: 20,
    maxSmoke: 220,
    shotDamage: 0.45, //   vida que uma bala tira (cerca 1, caixote 1,2, adobe 1,6)
    blastDamage: 2.4, //   vida que a explosão tira no centro (com power 1)
    blastPieces: 8, //     pedaços soltos por explosão (o resto vira lascas)
    flashT: 0.05, fadeT: 0.18, // clarão cheio e apagando (s)
    lightT: 0.45,
    ...(ctx.params || {}),
  };

  const B = {
    params: P,
    enabled: ctx.enabled !== false,
    onBlast: null,
    onBreak: null,
    frame: { x: 0, y: 0, z: 0, r: 1, s: 0 },
    light: { x: 0, y: 0, z: 0, k: 0, r: 8 },
    props: (world.breakables && world.breakables.list) || [],
  };

  // ================= 1) marcas no cenário =================
  const MAXD = P.maxDecals;
  const U = {
    uDec: { value: Array.from({ length: MAXD }, () => new THREE.Vector4(0, -99, 0, 0.01)) },
    uDecN: { value: Array.from({ length: MAXD }, () => new THREE.Vector4(0, 1, 0, 1)) },
    uNDec: { value: 0 },
  };
  let decNext = 0, decN = 0;
  // type: 1 cratera, 2 queimado, 3 cratera com tijolo (adobe)
  function addDecal(x, y, z, nx, ny, nz, r, type) {
    const i = decNext;
    decNext = (decNext + 1) % MAXD;
    if (decN < MAXD) decN++;
    U.uDec.value[i].set(x, y, z, r);
    U.uDecN.value[i].set(nx, ny, nz, type + Math.min(0.99, rnd()));
    U.uNDec.value = decN;
  }
  const DEC_VERT_HEAD = `
    varying vec3 vBW; varying vec3 vBN;`;
  const DEC_VERT = `
    {
      vec4 bw = vec4(transformed, 1.0);
      vec3 bn = objectNormal;
      #ifdef USE_INSTANCING
        bw = instanceMatrix * bw; bn = mat3(instanceMatrix) * bn;
      #endif
      vBW = (modelMatrix * bw).xyz;
      vBN = normalize(mat3(modelMatrix) * bn);
    }`;
  const DEC_FRAG_HEAD = `
    uniform vec4 uDec[${MAXD}]; uniform vec4 uDecN[${MAXD}]; uniform float uNDec;
    varying vec3 vBW; varying vec3 vBN;
    float bh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`;
  // depois da luz: escurece (queimado), apaga (buraco) e clareia a beirada (a borda das letras contorna)
  const DEC_FRAG = `
    if (uNDec > 0.5) {
      vec3 nB = normalize(vBN);
      float burn = 0.0, hole = 0.0, rim = 0.0, brick = 0.0;
      for (int i = 0; i < ${MAXD}; i++) {
        if (float(i) >= uNDec) break;
        vec4 D = uDec[i]; vec4 Nn = uDecN[i];
        if (dot(nB, Nn.xyz) < 0.5) continue;
        float ty = floor(Nn.w), sd = fract(Nn.w);
        vec3 d = vBW - D.xyz;
        float pd = dot(d, Nn.xyz);
        float tol = ty > 1.5 && ty < 2.5 ? max(0.2, D.w * 0.3) : max(0.08, D.w * 0.4);
        if (Nn.y > 0.9) tol = max(tol, 0.6); // no chão a grama queima junto
        if (abs(pd) > tol) continue;
        vec3 dp = d - Nn.xyz * pd;
        vec3 tu = abs(Nn.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), Nn.xyz));
        vec3 tv = cross(Nn.xyz, tu);
        vec2 q = vec2(dot(dp, tu), dot(dp, tv));
        float rr = length(q) / D.w;
        if (rr > 2.0) continue;
        float ang = atan(q.y, q.x);
        float jag = bh(vec2(floor(ang * 1.6 + sd * 9.0), sd * 13.0));
        float jag2 = bh(vec2(floor(ang * 3.3 + sd * 5.0), sd * 7.0 + 1.0));
        if (ty > 1.5 && ty < 2.5) {
          float nz = bh(floor(q * 5.0) + sd * 17.0);
          burn = max(burn, 0.9 * (1.0 - smoothstep(0.3 + 0.35 * jag, 1.0, rr + (nz - 0.5) * 0.35)));
        } else {
          float edge = 0.72 + 0.22 * jag + 0.12 * jag2;
          if (rr < edge) {
            hole = 1.0;
            if (ty > 2.5) {
              // adobe: fiadas de tijolo à mostra dentro do buraco (o miolo fica escuro)
              vec2 bq = q / vec2(0.2, 0.09);
              float row = floor(bq.y);
              float bx = fract(bq.x + 0.5 * mod(row, 2.0)), by = fract(bq.y);
              if (bx > 0.1 && by > 0.2 && rr > 0.22) brick = 1.0;
            } else if (bh(floor(q * 14.0) + sd * 3.0) > 0.8 && rr > 0.3) brick = 0.6; // torrões soltos
          } else {
            // beirada em cacos: uns pedaços claros, outros não
            float bit = step(0.3, bh(floor(q * 10.0) + sd * 11.0));
            rim = max(rim, (1.0 - smoothstep(edge + 0.05, edge + 0.4, rr)) * mix(0.35, 1.0, bit));
          }
          burn = max(burn, 0.55 * (1.0 - smoothstep(edge, 1.8, rr)));
        }
      }
      outgoingLight *= 1.0 - 0.88 * burn;
      // beirada clara (reboco quebrado / terra revirada): é ela que desenha o contorno do buraco
      outgoingLight = mix(outgoingLight, outgoingLight * 1.6 + vec3(0.17, 0.165, 0.15), rim * (1.0 - hole));
      if (hole > 0.5) outgoingLight = mix(vec3(0.003), vec3(0.075, 0.055, 0.042), brick);
    }`;
  function patchMat(m) {
    if (m.userData.blast11) return;
    m.userData.blast11 = true;
    const prevFn = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey();
    m.onBeforeCompile = function (sh, r) {
      prevFn.call(this, sh, r);
      sh.uniforms.uDec = U.uDec; sh.uniforms.uDecN = U.uDecN; sh.uniforms.uNDec = U.uNDec;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>' + DEC_VERT_HEAD)
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>' + DEC_VERT);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + DEC_FRAG_HEAD)
        .replace('#include <opaque_fragment>', DEC_FRAG + '\n#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => prevKey + '|blast11';
  }
  scene.traverse((o) => {
    if (!o.isMesh || !o.layers.isEnabled(ctx.envLayer)) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) if (m && m.isMeshLambertMaterial) patchMat(m);
  });

  // ================= 2) pó e fumaça =================
  // Fumaça e nuvem de pó: bolhas cinza macias desenhadas NO CENÁRIO (layer do cenário, textura
  // pequena): o pipeline transforma em letras da grade como o resto (cinza claro = letras
  // cheias, ralo = . :), e por ser mistura normal esconde um pouco o que está atrás.
  // Pó fino: letras soltas (. : ' ` ,) na frente, mistura normal, assentam no chão.
  const NSM = Math.max(8, Math.round(P.maxSmoke * 0.36)), NDU = P.maxSmoke - NSM;
  function makePool(n, mat, layer) {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 4), size = new Float32Array(n), gly = new Float32Array(n);
    for (let i = 0; i < n; i++) pos[i * 3 + 1] = -50;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aCol', new THREE.BufferAttribute(col, 4));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aGlyph', new THREE.BufferAttribute(gly, 1));
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    pts.layers.set(layer);
    scene.add(pts);
    const list = Array.from({ length: n }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, max: 1, s0: 0.2, s1: 0.4, kind: 0, r: 0.5, g: 0.5, b: 0.5, a: 1, seed: 0, gy: 0, rise: 0 }));
    return { n, pos, col, size, gly, geo, pts, list, next: 0, alive: 0, dirty: false };
  }
  // pó: letra do atlas, sem fundo
  const dustMat = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uN: { value: atlas.N }, uPx: ctx.uPx || { value: 40 } },
    vertexShader: `
      attribute vec4 aCol; attribute float aSize; attribute float aGlyph;
      uniform float uPx; varying vec4 vCol; varying float vGlyph;
      void main(){ vCol = aCol; vGlyph = aGlyph;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPx; }`,
    fragmentShader: `
      uniform sampler2D uAtlas; uniform float uN;
      varying vec4 vCol; varying float vGlyph;
      void main(){
        vec2 c = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
        float m = texture2D(uAtlas, vec2((vGlyph + c.x) / uN, c.y)).r;
        float a = m * vCol.a;
        if (a < 0.05) discard;
        gl_FragColor = vec4(vCol.rgb, a);
      }`,
    transparent: true,
    depthWrite: false,
  });
  // fumaça: bolha macia e encaroçada (o tamanho em pixels da textura pequena vem de onBeforeRender)
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uPxW: { value: 10 } },
    vertexShader: `
      attribute vec4 aCol; attribute float aSize; attribute float aGlyph;
      uniform float uPxW; varying vec4 vCol; varying float vSeed;
      void main(){ vCol = aCol; vSeed = aGlyph;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPxW; }`,
    fragmentShader: `
      varying vec4 vCol; varying float vSeed;
      void main(){
        vec2 q = gl_PointCoord - 0.5;
        float ang = atan(q.y, q.x);
        float lump = 0.42 + 0.06 * sin(ang * 3.0 + vSeed * 6.3) + 0.04 * sin(ang * 5.0 - vSeed * 4.1);
        float a = (1.0 - smoothstep(lump * 0.6, lump * 1.1, length(q))) * vCol.a;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vCol.rgb, a);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const DU = makePool(NDU, dustMat, 0);
  const SM = makePool(NSM, smokeMat, ctx.envLayer);
  const vpS = new THREE.Vector4();
  SM.pts.onBeforeRender = function (renderer, sc, cam) {
    renderer.getCurrentViewport(vpS);
    const hgt = (cam.top - cam.bottom) / (cam.zoom || 1);
    smokeMat.uniforms.uPxW.value = hgt > 0 ? vpS.w / hgt : 10;
    smokeMat.uniformsNeedUpdate = true;
  };
  const WX = ctx.wind ? ctx.wind.x : -0.28, WZ = ctx.wind ? ctx.wind.z : 0.28;
  const V = atlas.variants;
  const DUST_G = [GL.dot, GL.colon, GL.tick, 1 * V + 1, 1 * V + 3, GL.dot]; // . : ' ` ,
  // kind: 0 pó (letras; cai e assenta), 1 fumaça (sobe e cresce), 2 nuvem de pó (adobe: sobe pouco)
  // gray: tom (linear para fumaça, de tela para o pó)
  function puff(kind, x, y, z, vx, vy, vz, max, s0, s1, gray, a) {
    const L = kind === 0 ? DU : SM;
    const p = L.list[L.next];
    L.next = (L.next + 1) % L.n;
    if (!p.on) L.alive++;
    p.on = true; p.kind = kind; p.t = 0; p.max = max;
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.s0 = s0; p.s1 = s1; p.a = a;
    p.r = gray; p.g = gray; p.b = gray * (kind === 1 ? 1.04 : 0.93);
    p.seed = rnd();
    p.rise = kind === 1 ? 0.55 + rnd() * 0.5 : kind === 2 ? 0.18 : 0;
    p.gy = kind === 0 ? groundY(x, z, y + 0.3) : 0;
    L.dirty = true;
    return p;
  }
  function updatePool(L, dt) {
    if (L.alive === 0 && !L.dirty) return;
    L.dirty = L.alive > 0;
    L.pts.visible = L.alive > 0;
    const pos = L.pos, col = L.col, size = L.size, gly = L.gly;
    for (let i = 0; i < L.n; i++) {
      const p = L.list[i];
      if (!p.on) { if (size[i] !== 0) { pos[i * 3 + 1] = -50; size[i] = 0; } continue; }
      p.t += dt;
      const f = p.t / p.max;
      if (f >= 1) { p.on = false; L.alive--; pos[i * 3 + 1] = -50; size[i] = 0; continue; }
      if (p.kind === 0) {
        p.vy -= 3.2 * dt;
        const dr = Math.exp(-2.4 * dt);
        p.vx *= dr; p.vz *= dr;
        if (p.y < p.gy + 0.04 && p.vy < 0) { p.y = p.gy + 0.04; p.vy = 0; p.vx *= 0.5; p.vz *= 0.5; }
      } else {
        // freia, sobe e o vento leva devagar (para a esquerda da tela, como a chuva)
        const dr = Math.exp(-1.8 * dt), k = 1 - dr;
        p.vx = p.vx * dr + WX * k; p.vz = p.vz * dr + WZ * k;
        p.vy += (p.rise - p.vy) * Math.min(1, dt * 1.4);
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const fin = Math.min(1, p.t / 0.07), fout = Math.pow(1 - f, p.kind === 0 ? 0.8 : 1.4);
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      col[i * 4] = p.r; col[i * 4 + 1] = p.g; col[i * 4 + 2] = p.b; col[i * 4 + 3] = p.a * fin * fout;
      const e = 1 - (1 - f) * (1 - f);
      size[i] = p.s0 + (p.s1 - p.s0) * e;
      gly[i] = p.kind === 0 ? DUST_G[(p.seed * DUST_G.length) | 0] : p.seed;
    }
    const at = L.geo.attributes;
    at.position.needsUpdate = true; at.aCol.needsUpdate = true; at.aSize.needsUpdate = true; at.aGlyph.needsUpdate = true;
  }
  function clearPool(L) { for (const p of L.list) p.on = false; L.alive = 0; L.dirty = true; updatePool(L, 0); }

  // ================= 3) peças quebráveis =================
  const props = B.props;
  const pMesh = world.breakables ? world.breakables.mesh : null;
  const pMatl = world.breakables ? world.breakables.material : null;
  let idxDirty = false;
  function flushIndex() {
    if (!idxDirty || !pMesh) return;
    idxDirty = false;
    const g = pMesh.geometry, ia = g.index.array, full = g.userData.fullIndex;
    let n = 0;
    for (const p of props) {
      if (p.broken) continue;
      for (let i = p.i0; i < p.i1; i++) ia[n++] = full[i];
    }
    g.setDrawRange(0, n);
    g.index.needsUpdate = true;
  }
  // colisão da peça: círculos vão para longe; paredes e topos ficam vazios (sem mexer na ordem dos arrays)
  function collOff(p) {
    for (const c of p.circles) {
      if (!c._o) c._o = [c[0], c[1]];
      c[0] = 1e6; c[1] = 1e6;
    }
    for (const b of p.boxes) {
      if (!b._o) b._o = { h: b.wall.h, y: b.plat.y };
      b.wall.h = -1; b.plat.y = -1e3;
      for (const c of b.circles) { if (!c._o) c._o = [c[0], c[1]]; c[0] = 1e6; c[1] = 1e6; }
    }
  }
  function collOn(p) {
    for (const c of p.circles) if (c._o) { c[0] = c._o[0]; c[1] = c._o[1]; }
    for (const b of p.boxes) {
      if (b._o) { b.wall.h = b._o.h; b.plat.y = b._o.y; }
      for (const c of b.circles) if (c._o) { c[0] = c._o[0]; c[1] = c._o[1]; }
    }
  }

  // ---- pedaços: geometria cortada da própria peça (feita na primeira quebra e guardada) ----
  // corta a parte em n fatias ao longo do maior eixo deitado (no giro da peça); devolve geometrias no mundo
  function slice(geo, rot, n) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const a = geo.attributes.position.array, cnt = geo.attributes.position.count;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < cnt; i++) {
      const lx = c * a[i * 3] - s * a[i * 3 + 2], lz = s * a[i * 3] + c * a[i * 3 + 2];
      if (lx < x0) x0 = lx; if (lx > x1) x1 = lx; if (lz < z0) z0 = lz; if (lz > z1) z1 = lz;
    }
    const alongX = x1 - x0 >= z1 - z0;
    const lo = alongX ? x0 : z0, L = alongX ? x1 - x0 : z1 - z0, mid = lo + L / 2;
    const out = [];
    for (let k = 0; k < n; k++) {
      const g = geo.clone();
      const b = g.attributes.position.array;
      const sc = lo + (k + 0.5) * L / n;
      for (let i = 0; i < cnt; i++) {
        let lx = c * b[i * 3] - s * b[i * 3 + 2], lz = s * b[i * 3] + c * b[i * 3 + 2];
        // um pouco de folga entre as fatias (encolhe 8%): os pedaços não nascem grudados
        if (alongX) lx = (lx - mid) / n * 0.92 + sc; else lz = (lz - mid) / n * 0.92 + sc;
        b[i * 3] = c * lx + s * lz; b[i * 3 + 2] = -s * lx + c * lz;
      }
      out.push(g);
    }
    return out;
  }
  function mergeGeos(list) {
    if (list.length === 1) return list[0].clone();
    let nv = 0, ni = 0;
    for (const g of list) { nv += g.attributes.position.count; ni += g.index.count; }
    const out = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color', 'aEmi']) {
      const arr = new Float32Array(nv * 3);
      let o = 0;
      for (const g of list) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
      out.setAttribute(k, new THREE.BufferAttribute(arr, 3));
    }
    const idx = new Uint16Array(ni);
    let io = 0, vo = 0;
    for (const g of list) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo; vo += g.attributes.position.count; }
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }
  // geometria centrada + malha (layer do cenário, sem profundidade: pedaço voando não esconde o herói)
  function makeChunk(p, geo, tip) {
    geo.computeBoundingBox();
    const bb = geo.boundingBox, cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2, cz = (bb.min.z + bb.max.z) / 2;
    geo.translate(-cx, -cy, -cz);
    geo.computeBoundingBox(); geo.computeBoundingSphere();
    const me = new THREE.Mesh(geo, pMatl);
    me.layers.set(ctx.envLayer);
    me.userData.chipCol = p.col;
    return { me, x: cx, y: cy, z: cz, h: bb.max.y - bb.min.y, tip: !!tip };
  }
  function chunksOf(p) {
    if (p.chunks) return p.chunks;
    const byRole = (r) => p.parts.filter((q) => q.role === r).map((q) => q.geo);
    const C = [];
    if (p.type === 'fence') {
      // postes tombam pela base (com o capitel junto); corrimão de cima em 2, o de baixo inteiro
      const posts = byRole('post'), caps = byRole('cap');
      posts.forEach((g, i) => C.push(makeChunk(p, mergeGeos(caps[i] ? [g, caps[i]] : [g]), true)));
      for (const g of byRole('rail')) for (const q of slice(g, p.rot, 2)) C.push(makeChunk(p, q));
      for (const g of byRole('rail2')) C.push(makeChunk(p, g.clone()));
    } else if (p.type === 'crate') {
      for (const g of byRole('box')) for (const q of slice(g, p.rot, 3)) C.push(makeChunk(p, q));
    } else if (p.type === 'barrel') {
      for (const g of byRole('hoop')) C.push(makeChunk(p, g.clone()));
      for (const g of byRole('body')) for (const q of slice(g, p.rot, 3)) C.push(makeChunk(p, q));
    } else if (p.type === 'parapet') {
      for (const g of byRole('body')) {
        g.computeBoundingBox();
        const bb = g.boundingBox, L = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
        for (const q of slice(g, p.rot, L > 1.3 ? 3 : 2)) C.push(makeChunk(p, q));
      }
      for (const g of byRole('knob')) C.push(makeChunk(p, g.clone()));
    } else if (p.type === 'rail') {
      for (const g of byRole('rail')) for (const q of slice(g, p.rot, 2)) C.push(makeChunk(p, q));
    } else if (p.type === 'hay') {
      // v12: fardo de feno abre em dois (as cordas vão junto com a metade delas)
      for (const g of byRole('box')) for (const q of slice(g, p.rot, 2)) C.push(makeChunk(p, q));
    } else if (p.type === 'awning' || p.type === 'shed') {
      // v12: a palha cai em 3 placas, os caibros e a beira caem soltos, os postes tombam
      for (const g of byRole('thatch')) for (const q of slice(g, p.rot, 3)) C.push(makeChunk(p, q));
      const beams = byRole('beam');
      if (beams.length) C.push(makeChunk(p, mergeGeos(beams.map((g) => g.clone()))));
      for (const g of byRole('post')) C.push(makeChunk(p, g.clone(), true));
    }
    p.chunks = C;
    return C;
  }
  // peça inteira como um pedaço só (o caixote de cima quando o de baixo quebra)
  function wholeOf(p) {
    if (!p.whole) p.whole = makeChunk(p, mergeGeos(p.parts.map((q) => q.geo)), false);
    return p.whole;
  }
  const imp = { x: 0, y: 0, z: 0 };
  function launch(ch, vx, vy, vz, spin) {
    if (!debris) return null;
    const me = ch.me;
    me.position.set(ch.x, ch.y, ch.z);
    me.quaternion.identity();
    me.visible = true;
    scene.add(me);
    me.updateMatrixWorld(true);
    imp.x = vx; imp.y = vy; imp.z = vz;
    const pc = debris.sever(me, imp, spin, null);
    scene.remove(me);
    me.visible = true;
    return pc;
  }

  // ---- lascas e pó por material ----
  const SPL = [GL.bar, GL.slash, GL.back, GL.dash]; // farpas
  const GRIT = [GL.dot, GL.colon, 1 * V + 3, GL.tick]; // pó de adobe
  const tmpC = new THREE.Color();
  function colOf(p, k) { return tmpC.setRGB(p.col[0] * k, p.col[1] * k, p.col[2] * k); }

  const budget0 = { left: 0 };
  function breakProp(p, dx, dz, power, budget) {
    if (!p || p.broken) return false;
    const pw = power == null ? 1 : power;
    const bud = budget || (budget0.left = 4, budget0);
    p.broken = true; p.hp = 0;
    idxDirty = true;
    collOff(p);
    const o = p.obb;
    let n = Math.hypot(dx, dz);
    if (n < 1e-4) { dx = 1; dz = 0; n = 1; }
    dx /= n; dz /= n;
    // pedaços
    const C = chunksOf(p);
    for (let i = 0; i < C.length && bud.left > 0; i++) {
      const ch = C[i];
      bud.left--;
      if (ch.tip) {
        // tomba pela base: giro em volta do eixo deitado perpendicular ao empurrão; o pé fica parado
        const w = 2.4 + 2.2 * Math.min(1, pw) + rnd();
        const pc = launch(ch, 0, 0, 0, 0);
        if (pc) {
          pc.w.set(dz, 0, -dx).multiplyScalar(w);
          pc.v.set(dx * w * ch.h * 0.5, 0.4 + 0.6 * pw, dz * w * ch.h * 0.5);
        }
      } else {
        const sp = (1.5 + rnd() * 3) * (0.5 + 0.7 * pw);
        const ox = ch.x - o.x, oz = ch.z - o.z, on = Math.hypot(ox, oz) || 1;
        launch(ch, dx * sp + (ox / on) * 0.8 + (rnd() - 0.5), 1.5 + rnd() * 2.5 * pw, dz * sp + (oz / on) * 0.8 + (rnd() - 0.5), 6 + rnd() * 8);
      }
    }
    // lascas e pó
    if (debris) {
      if (p.mat === 'adobe') {
        debris.chip(o.x, o.y, o.z, 14, dx, dz, 0.9 * pw + 0.3, colOf(p, 1), 0.14, GRIT);
      } else {
        const nS = p.type === 'fence' ? 16 : p.type === 'rail' ? 10 : 14;
        debris.chip(o.x, o.y, o.z, nS, dx, dz, 0.8 * pw + 0.4, colOf(p, 0.95), 0.26, SPL);
        debris.chip(o.x, o.y, o.z, 6, dx, dz, 0.6 * pw + 0.3, colOf(p, 0.8), 0.15);
      }
    }
    const dustN = p.mat === 'adobe' ? 12 : 5;
    for (let i = 0; i < dustN; i++) {
      const a = rnd() * Math.PI * 2, s = 0.4 + rnd() * 1.2;
      puff(p.mat === 'adobe' ? 2 : 0, o.x + (rnd() - 0.5) * o.hx, o.y, o.z + (rnd() - 0.5) * o.hz,
        Math.cos(a) * s + dx * 0.6, 0.2 + rnd() * 0.6, Math.sin(a) * s + dz * 0.6,
        p.mat === 'adobe' ? 1.6 + rnd() : 0.9 + rnd() * 0.6, p.mat === 'adobe' ? 0.3 : 0.16, p.mat === 'adobe' ? 0.75 : 0.24, p.mat === 'adobe' ? 0.11 + rnd() * 0.04 : 0.55 + rnd() * 0.1, 0.8);
    }
    // o que estava em cima cai inteiro
    for (const id of p.deps) {
      const q = props[id];
      if (!q || q.broken) continue;
      q.broken = true; q.hp = 0;
      collOff(q);
      launch(wholeOf(q), dx * 1.2, 0.8, dz * 1.2, 2.5);
    }
    if (B.onBreak) B.onBreak(p);
    return true;
  }
  function damageProp(p, amount, dx, dz, power, budget) {
    if (!p || p.broken || !B.enabled) return false;
    p.hp -= amount;
    if (p.hp <= 0) return breakProp(p, dx, dz, power, budget);
    return false;
  }

  // ================= raio do tiro =================
  const HIT = { point: new V3(), normal: new V3(), dist: 0, kind: 'ground', prop: null };
  let bt = 0, bnx = 0, bny = 0, bnz = 0;
  // raio contra caixa alinhada [x0..x1]x[y0..y1]x[z0..z1]; guarda t e a normal da face de entrada
  function rayBox(ox, oy, oz, dx, dy, dz, x0, x1, y0, y1, z0, z1) {
    sTn = -Infinity; sTf = Infinity; sAx = -1; sSg = 0;
    if (!slab(0, ox, dx, x0, x1) || !slab(1, oy, dy, y0, y1) || !slab(2, oz, dz, z0, z1)) return false;
    if (sTn < 0 || sAx < 0) return false; // começa dentro: ignora
    bt = sTn; bnx = sAx === 0 ? sSg : 0; bny = sAx === 1 ? sSg : 0; bnz = sAx === 2 ? sSg : 0;
    return true;
  }
  let sTn = 0, sTf = 0, sAx = -1, sSg = 0;
  function slab(k, o, d, lo, hi) {
    if (Math.abs(d) < 1e-9) return o >= lo && o <= hi;
    let t1 = (lo - o) / d, t2 = (hi - o) / d, sg = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
    if (t1 > sTn) { sTn = t1; sAx = k; sSg = sg; }
    if (t2 < sTf) sTf = t2;
    return sTn <= sTf;
  }
  // caixa girada (obb: centro x,y,z, meias medidas hx,hy,hz, c/s do giro)
  function rayObb(ox, oy, oz, dx, dy, dz, b) {
    const rx = ox - b.x, rz = oz - b.z;
    const lx = b.c * rx - b.s * rz, lz = b.s * rx + b.c * rz;
    const ldx = b.c * dx - b.s * dz, ldz = b.s * dx + b.c * dz;
    if (!rayBox(lx, oy - b.y, lz, ldx, dy, ldz, -b.hx, b.hx, -b.hy, b.hy, -b.hz, b.hz)) return false;
    const nx = bnx, nz = bnz;
    bnx = b.c * nx + b.s * nz; bnz = -b.s * nx + b.c * nz;
    return true;
  }
  B.shotRay = function (origin, dir, maxDist) {
    const ox = origin.x, oy = origin.y, oz = origin.z, dx = dir.x, dy = dir.y, dz = dir.z;
    let best = maxDist == null ? 60 : maxDist, kind = null, prop = null, nx = 0, ny = 1, nz = 0;
    if (dy < -1e-6) {
      const t = -oy / dy;
      if (t >= 0 && t < best) { best = t; kind = 'ground'; nx = 0; ny = 1; nz = 0; }
    }
    const W = world.walls || [];
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      if (!(w.h > 0)) continue;
      if (rayBox(ox, oy, oz, dx, dy, dz, w.minx, w.maxx, 0, w.h, w.minz, w.maxz) && bt < best) {
        best = bt; kind = w.kind || 'adobe'; prop = null; nx = bnx; ny = bny; nz = bnz;
      }
    }
    const S = world.shotBoxes || [];
    for (let i = 0; i < S.length; i++) {
      if (rayObb(ox, oy, oz, dx, dy, dz, S[i]) && bt < best) { best = bt; kind = S[i].kind; prop = null; nx = bnx; ny = bny; nz = bnz; }
    }
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (p.broken) continue;
      // empate com a parede de colisão da própria peça (mesma face): vale a peça
      if (rayObb(ox, oy, oz, dx, dy, dz, p.obb) && bt <= best + 1e-4) { best = Math.min(bt, best); kind = p.mat === 'barrel' ? 'wood' : p.mat; prop = p; nx = bnx; ny = bny; nz = bnz; }
    }
    if (!kind) return null;
    HIT.dist = best; HIT.kind = kind; HIT.prop = prop;
    HIT.point.set(ox + dx * best, oy + dy * best, oz + dz * best);
    HIT.normal.set(nx, ny, nz);
    return HIT;
  };

  // ================= bala batendo =================
  const IMPR = { broken: false, prop: null };
  const EM = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, max: 0.3, size: 0.2, r: 1, gr: 1, b: 1, glyph: 0, grav: 1 };
  function spark(x, y, z, vx, vy, vz, max, size, r, g, b, glyph, grav) {
    EM.x = x; EM.y = y; EM.z = z; EM.vx = vx; EM.vy = vy; EM.vz = vz; EM.max = max; EM.size = size;
    EM.r = r; EM.gr = g; EM.b = b; EM.glyph = glyph; EM.grav = grav;
    emit(EM);
  }
  const ADOBE_C = new THREE.Color(0.62, 0.62, 0.66), DIRT_C = new THREE.Color(0.5, 0.48, 0.42), WOOD_C = new THREE.Color(0.58, 0.52, 0.44);
  B.impact = function (point, normal, kind, prop) {
    if (!B.enabled) return null;
    if (point && point.point) { normal = point.normal; kind = point.kind; prop = point.prop; point = point.point; }
    const x = point.x, y = point.y, z = point.z;
    const nx = normal ? normal.x : 0, ny = normal ? normal.y : 1, nz = normal ? normal.z : 0;
    kind = kind || 'adobe';
    IMPR.broken = false; IMPR.prop = prop || null;
    const k2 = Math.hypot(nx, nz) > 1e-3 ? 1 / Math.hypot(nx, nz) : 0;
    const hx = nx * k2, hz = nz * k2; // para fora da parede, deitado
    if (kind === 'adobe') {
      addDecal(x, y, z, nx, ny, nz, 0.13 + rnd() * 0.05, 3);
      for (let i = 0; i < 7; i++) puff(0, x + nx * 0.05, y, z + nz * 0.05, nx * (1 + rnd() * 2) + (rnd() - 0.5), 0.4 + rnd() * 1.2, nz * (1 + rnd() * 2) + (rnd() - 0.5), 0.7 + rnd() * 0.5, 0.16, 0.22, 0.62, 0.9);
      puff(2, x + nx * 0.15, y, z + nz * 0.15, nx * 0.5, 0.15, nz * 0.5, 1.4, 0.25, 0.55, 0.12, 0.7);
      if (debris) debris.chip(x + nx * 0.05, y, z + nz * 0.05, 5, hx, hz, 0.6, ADOBE_C, 0.12, GRIT);
    } else if (kind === 'wood' || kind === 'barrel') {
      addDecal(x, y, z, nx, ny, nz, 0.055, 1);
      if (debris) debris.chip(x + nx * 0.05, y, z + nz * 0.05, 6, hx, hz, 0.7, prop ? colOf(prop, 0.95) : WOOD_C, 0.22, SPL);
      for (let i = 0; i < 3; i++) puff(0, x, y, z, nx * 1.2 + (rnd() - 0.5), 0.5 + rnd(), nz * 1.2 + (rnd() - 0.5), 0.6, 0.14, 0.18, 0.55, 0.8);
    } else if (kind === 'stone') {
      addDecal(x, y, z, nx, ny, nz, 0.07, 1);
      for (let i = 0; i < 6; i++) spark(x, y, z, nx * 2 + (rnd() - 0.5) * 3, 1 + rnd() * 2, nz * 2 + (rnd() - 0.5) * 3, 0.2 + rnd() * 0.2, 0.14, 1.0, 0.95, 0.78, i & 1 ? GL.tick : GL.dot, 1);
      for (let i = 0; i < 4; i++) puff(0, x, y, z, nx + (rnd() - 0.5), 0.6 + rnd(), nz + (rnd() - 0.5), 0.6, 0.14, 0.18, 0.6, 0.85);
    } else {
      // chão: risco de terra subindo
      addDecal(x, groundY(x, z, y + 0.3), z, 0, 1, 0, 0.12, 1);
      for (let i = 0; i < 10; i++) puff(0, x, y + 0.04, z, (rnd() - 0.5) * 1.4, 1.5 + rnd() * 2.2, (rnd() - 0.5) * 1.4, 0.6 + rnd() * 0.5, 0.15, 0.2, 0.55, 0.9);
      if (debris) debris.chip(x, y + 0.05, z, 3, rnd() - 0.5, rnd() - 0.5, 0.5, DIRT_C, 0.12, GRIT);
    }
    if (prop) IMPR.broken = damageProp(prop, P.shotDamage, -nx, -nz, 0.6);
    flushIndex();
    return IMPR;
  };

  // ================= explosão =================
  const INFO = { x: 0, y: 0, z: 0, radius: 3, power: 1, broken: 0, hero: null };
  const HERO = { d: 0, k: 0, dx: 0, dz: 0 };
  const targets = [];
  B.addTarget = (t) => { if (targets.indexOf(t) < 0) targets.push(t); return t; };
  B.removeTarget = (t) => { const i = targets.indexOf(t); if (i >= 0) targets.splice(i, 1); };
  // fila de explosões atrasadas (cadeia), sem alocar
  const QN = 12;
  const queue = Array.from({ length: QN }, () => ({ on: false, t: 0, x: 0, y: 0, z: 0, r: 3, p: 1, src: null }));
  function enqueue(x, y, z, r, p, t, src) {
    let q = null;
    for (const e of queue) if (!e.on) { q = e; break; }
    if (!q) return false;
    q.on = true; q.t = t; q.x = x; q.y = y; q.z = z; q.r = r; q.p = p; q.src = src || null;
    return true;
  }
  let fT = 9, lT = 9, fR = 3, fP = 1, lK = 0;
  let inBlast = false;
  const budget = { left: 0 };
  const WALL_DECALS = 3;
  const wd = Array.from({ length: WALL_DECALS }, () => ({ d: 1e9, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: 'adobe' }));
  let wdN = 0;
  function wallCand(d, x, y, z, nx, ny, nz, kind) {
    // guarda as 3 mais perto
    let k = -1;
    if (wdN < WALL_DECALS) k = wdN++;
    else { let far = 0; for (let i = 1; i < WALL_DECALS; i++) if (wd[i].d > wd[far].d) far = i; if (d < wd[far].d) k = far; }
    if (k < 0) return;
    const w = wd[k]; w.d = d; w.x = x; w.y = y; w.z = z; w.nx = nx; w.ny = ny; w.nz = nz; w.kind = kind;
  }
  // ponto da caixa (local) mais perto de (px,py,pz); escreve em cp*, devolve a distância
  let cpx = 0, cpy = 0, cpz = 0, cnx = 0, cny = 0, cnz = 0;
  function closestBox(px, py, pz, x0, x1, y0, y1, z0, z1) {
    cpx = px < x0 ? x0 : px > x1 ? x1 : px;
    cpy = py < y0 ? y0 : py > y1 ? y1 : py;
    cpz = pz < z0 ? z0 : pz > z1 ? z1 : pz;
    const ex = px - cpx, ey = py - cpy, ez = pz - cpz;
    const ax = Math.abs(ex), ay = Math.abs(ey), az = Math.abs(ez);
    cnx = 0; cny = 0; cnz = 0;
    if (ax >= ay && ax >= az) cnx = Math.sign(ex); else if (ay >= az) cny = Math.sign(ey); else cnz = Math.sign(ez);
    return Math.sqrt(ex * ex + ey * ey + ez * ez);
  }
  function obbDist(b, px, py, pz) {
    const rx = px - b.x, rz = pz - b.z;
    const lx = b.c * rx - b.s * rz, lz = b.s * rx + b.c * rz;
    const d = closestBox(lx, py - b.y, lz, -b.hx, b.hx, -b.hy, b.hy, -b.hz, b.hz);
    const x = cpx, z = cpz, nx = cnx, nz = cnz;
    cpx = b.c * x + b.s * z + b.x; cpz = -b.s * x + b.c * z + b.z; cpy += b.y;
    cnx = b.c * nx + b.s * nz; cnz = -b.s * nx + b.c * nz;
    return d;
  }

  B.explode = function (point, radius, power, opts) {
    if (!B.enabled) return null;
    const R = radius == null ? 3 : radius, pw = power == null ? 1 : power;
    const x = point.x, y = point.y, z = point.z;
    const delay = opts && opts.delay > 0 ? opts.delay : 0;
    if (delay > 0 || inBlast) { enqueue(x, y, z, R, pw, Math.max(delay, 1e-3), opts ? opts.source : null); return null; }
    inBlast = true;
    const src = opts ? opts.source : null;
    // clarão local e luz
    fT = 0; lT = 0; fR = R; fP = Math.min(1, 0.55 + 0.45 * pw); lK = 1.4 + 0.8 * pw;
    B.frame.x = x; B.frame.y = y + 0.5; B.frame.z = z;
    B.light.x = x; B.light.y = y + 0.8; B.light.z = z; B.light.r = R * 3.2;
    // câmera: empurrão para longe da explosão (pelo lado do herói), pausa curta e lenta
    const h = ctx.hero ? ctx.hero() : null;
    INFO.x = x; INFO.y = y; INFO.z = z; INFO.radius = R; INFO.power = pw; INFO.broken = 0; INFO.hero = null;
    if (h) {
      const hx = h.x - x, hz = h.z - z, d = Math.hypot(hx, hz);
      const near = Math.max(0.25, Math.min(1, 1 - d / (R * 4)));
      if (ctx.kick) ctx.kick(d > 1e-3 ? hx / d : 1, d > 1e-3 ? hz / d : 0, (0.1 + 0.2 * pw) * near, 0.05 + 0.04 * pw * near, pw >= 0.7 ? 0.28 * near : 0);
      if (d < R) {
        HERO.d = d; HERO.k = pw * (1 - d / R); HERO.dx = d > 1e-3 ? hx / d : 1; HERO.dz = d > 1e-3 ? hz / d : 0;
        INFO.hero = HERO;
      }
    }
    // faíscas claras (curtas), brasas âmbar apagadas (lentas), fumaça e pó
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2, s = (4 + rnd() * 6) * (0.6 + 0.4 * pw);
      spark(x, y + 0.4 + rnd() * 0.5, z, Math.cos(a) * s, 1 + rnd() * 4, Math.sin(a) * s, 0.14 + rnd() * 0.16, 0.2 + rnd() * 0.14, 1.0, 0.95, 0.74, [GL.star, GL.plus, GL.tick, GL.dot][i & 3], 0.5);
    }
    for (let i = 0; i < 18; i++) {
      const a = rnd() * Math.PI * 2, s = (1 + rnd() * 3.5) * pw;
      spark(x, y + 0.3 + rnd() * 0.8, z, Math.cos(a) * s, 2 + rnd() * 4.5, Math.sin(a) * s, 1.2 + rnd() * 1.4, 0.13 + rnd() * 0.06, 0.58, 0.42, 0.22, i & 1 ? GL.dot : GL.tick, 0.32);
    }
    const nSm = Math.round(18 + 8 * pw);
    for (let i = 0; i < nSm; i++) {
      const a = rnd() * Math.PI * 2, rr = (0.15 + 0.85 * rnd()) * R * 0.45, s = 0.8 + rnd() * 2.8 * pw;
      puff(1, x + Math.cos(a) * rr, y + 0.15 + rnd() * 1.3, z + Math.sin(a) * rr, Math.cos(a) * s, 0.3 + rnd() * 1.4, Math.sin(a) * s,
        2.6 + rnd() * 2.2, 0.55 + rnd() * 0.35, (1.2 + rnd() * 0.8) * Math.min(1.4, R / 3), 0.21 + rnd() * 0.09, 0.85);
    }
    const nDu = Math.round(24 + 10 * pw);
    for (let i = 0; i < nDu; i++) {
      const a = rnd() * Math.PI * 2, s = (2.5 + rnd() * 4) * (0.6 + 0.4 * pw);
      puff(0, x + Math.cos(a) * 0.3, y + 0.08, z + Math.sin(a) * 0.3, Math.cos(a) * s, 0.4 + rnd() * 2.2, Math.sin(a) * s, 0.9 + rnd() * 0.9, 0.15, 0.22, 0.58, 0.95);
    }
    // marcas: cratera e queimado no chão; queimado nas paredes perto (as 3 mais perto)
    const gy = groundY(x, z, y + 0.5);
    addDecal(x, gy, z, 0, 1, 0, R * 0.85, 2);
    addDecal(x, gy, z, 0, 1, 0, Math.min(1.0, 0.22 * R + 0.1), 1);
    wdN = 0;
    const W = world.walls || [];
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      if (!(w.h > 0.5)) continue;
      const d = closestBox(x, y + 0.4, z, w.minx, w.maxx, 0, w.h, w.minz, w.maxz);
      if (d < R * 0.9 && d > 1e-3 && cny === 0) wallCand(d, cpx, cpy, cpz, cnx, cny, cnz, w.kind || 'adobe');
    }
    const S = world.shotBoxes || [];
    for (let i = 0; i < S.length; i++) {
      const d = obbDist(S[i], x, y + 0.4, z);
      if (d < R * 0.9 && d > 1e-3 && cny === 0) wallCand(d, cpx, cpy, cpz, cnx, cny, cnz, S[i].kind || 'adobe');
    }
    for (let i = 0; i < wdN; i++) {
      const w = wd[i];
      addDecal(w.x, w.y, w.z, w.nx, w.ny, w.nz, (R - w.d) * 0.75 + 0.35, 2);
      if (w.d < R * 0.3 && w.kind === 'adobe') addDecal(w.x, w.y, w.z, w.nx, w.ny, w.nz, 0.3 + 0.08 * pw, 3);
    }
    // peças: estrago cai com a distância até a caixa da peça
    budget.left = P.blastPieces;
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (p.broken) continue;
      const d = obbDist(p.obb, x, y, z);
      if (d >= R) continue;
      const k = pw * Math.pow(1 - d / R, 0.7);
      if (damageProp(p, P.blastDamage * k, p.obb.x - x, p.obb.z - z, 0.5 + k, budget)) INFO.broken++;
      else if (k > 0.15 && debris) debris.chip(cpx, cpy, cpz, 3, p.obb.x - x, p.obb.z - z, 0.5, colOf(p, 0.9), 0.2, p.mat === 'adobe' ? GRIT : SPL);
    }
    flushIndex();
    // guardas/herói (o game liga) e alvos extras (barris: cadeia)
    if (B.onBlast) B.onBlast(INFO);
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (t === src) continue;
      const d = Math.hypot(t.x - x, (t.y || 0) - y, t.z - z) - (t.r || 0);
      if (d < R && t.onBlast) t.onBlast(pw * (1 - Math.max(0, d) / R), INFO);
    }
    inBlast = false;
    return INFO;
  };

  // v11 (parte 2): tiro de escopeta. Fumaça grossa que sai da boca para a frente e fica parada 2 a 3 s
  // (sobe bem devagar); fumacinha da caçoleta; clarão pequeno e claro (mesmo slot do clarão da explosão).
  B.shotSmoke = function (o, d) {
    const n = Math.hypot(d.x, d.z) || 1, ux = d.x / n, uz = d.z / n;
    for (let i = 0; i < 9; i++) {
      const f = i / 8, s = 0.6 + 2.6 * (1 - f) + rnd() * 0.8;
      const p = puff(1, o.x + ux * (0.15 + f * 0.9), o.y + (rnd() - 0.5) * 0.12, o.z + uz * (0.15 + f * 0.9),
        ux * s + (rnd() - 0.5) * 0.5, (rnd() - 0.3) * 0.3, uz * s + (rnd() - 0.5) * 0.5,
        2.2 + rnd() * 1.0, 0.28 + 0.1 * f, 0.85 + 0.45 * f + rnd() * 0.25, 0.24 + rnd() * 0.05, 0.9);
      p.rise = 0.08 + rnd() * 0.12;
    }
  };
  B.panPuff = function (o, misfire) {
    const n = misfire ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const p = puff(1, o.x, o.y + 0.05, o.z, (rnd() - 0.5) * 0.4, 0.3 + rnd() * 0.3, (rnd() - 0.5) * 0.4,
        misfire ? 1.6 + rnd() * 0.6 : 0.9 + rnd() * 0.4, 0.12, misfire ? 0.5 + rnd() * 0.15 : 0.32, 0.26, 0.85);
      p.rise = 0.25;
    }
  };
  B.flashAt = function (x, y, z, r, s, k) {
    if (fT < P.flashT + P.fadeT && B.frame.s > s) return; // não apaga uma explosão acontecendo
    fT = 0; lT = 0; fR = r; fP = s; lK = k;
    B.frame.x = x; B.frame.y = y; B.frame.z = z;
    B.light.x = x; B.light.y = y; B.light.z = z; B.light.r = r * 4;
  };

  // marca solta (type 1 cratera, 2 queimado, 3 cratera com tijolo)
  // v12: fumaça e pó para o fogo (mesmas bolhas e o mesmo teto; kind 1 fumaça, 2 nuvem, 0 pó)
  B.puff = puff;
  B.addDecal = (pt, n, r, type) => addDecal(pt.x, pt.y, pt.z, n.x, n.y, n.z, r, type || 1);
  B.damageProp = (p, amount, dx, dz, power) => { const r = damageProp(p, amount, dx || 0, dz || 0, power); flushIndex(); return r; };
  B.breakProp = (p, dx, dz, power) => { const r = breakProp(p, dx || 0, dz || 0, power); flushIndex(); return r; };

  B.update = function (dt, adt) {
    const a = adt == null ? dt : adt;
    // fila (tempo real: a cadeia não espera o hit-stop)
    for (const q of queue) {
      if (!q.on) continue;
      q.t -= dt;
      if (q.t <= 0) { q.on = false; pt.set(q.x, q.y, q.z); B.explode(pt, q.r, q.p, q.src ? { source: q.src } : null); }
    }
    // clarão local: cheio uns quadros, apaga rápido; o raio cresce
    fT += dt; lT += dt;
    const F = B.frame;
    if (fT < P.flashT + P.fadeT) {
      F.s = fP * (fT < P.flashT ? 1 : 1 - (fT - P.flashT) / P.fadeT);
      F.r = fR * (1.0 + 0.9 * Math.min(1, fT / (P.flashT + P.fadeT)));
    } else F.s = 0;
    B.light.k = lT < P.lightT ? lK * Math.pow(1 - lT / P.lightT, 1.6) : 0;
    updatePool(DU, a);
    updatePool(SM, a);
    flushIndex();
  };
  const pt = new V3();

  B.reset = function () {
    for (const p of props) {
      p.hp = p.hp0;
      if (p.broken) { p.broken = false; collOn(p); }
    }
    idxDirty = true;
    flushIndex();
    decN = 0; decNext = 0; U.uNDec.value = 0;
    clearPool(DU); clearPool(SM);
    for (const q of queue) q.on = false;
    if (debris) debris.clear();
    fT = lT = 9; B.frame.s = 0; B.light.k = 0;
  };

  Object.defineProperty(B, 'stats', {
    get() {
      let broken = 0;
      for (const p of props) if (p.broken) broken++;
      return { decals: decN, smoke: DU.alive + SM.alive, puffs: SM.alive, dust: DU.alive, broken, props: props.length, pieces: debris ? debris.pieces : 0, chips: debris ? debris.chips : 0, queued: queue.filter((q) => q.on).length };
    },
  });
  B._debug = { smoke: SM.list.concat(DU.list), U, targets, queue };
  return B;
}
