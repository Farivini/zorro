// Renderização em camadas, pensada para celular:
//
// 1. CENÁRIO (layer 1): desenhado com luz e cor normais numa textura pequena
//    (umas 2 amostras por letra). Barato: poucos pixels.
// 2. LETRAS: um quadrado na tela inteira transforma cada célula da grade em uma
//    letra, escolhida pela luz da célula (e por bordas), pintada com a cor dela.
//    A grade acompanha o mundo (anda com a câmera) e cresce com o zoom.
//    O "brilho" (halo das janelas, lampiões) sai de uma cópia ainda menor da
//    mesma textura, sem pós-processamento caro.
// 3. FRENTE (layer 0): herói, boneco, capa, faíscas, com letras presas ao
//    próprio corpo, desenhados por cima com teste de profundidade contra o cenário.

export const LAYER_ENV = 1;
export const LAYER_FRONT = 0;
export const LAYER_OCC = 2; // cenário com altura: entra na profundidade (esconde o herói atrás de paredes)
export const LAYER_OUT = 3; // v14: personagens ganham um contorno escuro (casca um pouco maior, atrás das letras)

const QUAD_VERT = `
  varying vec2 vUv;
  void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const HALO_FRAG = `
  uniform sampler2D uSrc; uniform vec2 uScale; uniform vec2 uTexel;
  varying vec2 vUv;
  void main(){
    vec2 u = vUv * uScale;
    vec3 c = texture2D(uSrc, u + uTexel * vec2(-1.0, -1.0)).rgb
           + texture2D(uSrc, u + uTexel * vec2( 1.0, -1.0)).rgb
           + texture2D(uSrc, u + uTexel * vec2(-1.0,  1.0)).rgb
           + texture2D(uSrc, u + uTexel * vec2( 1.0,  1.0)).rgb;
    c *= 0.25;
    // só o que é bem claro vira halo (janelas, lampiões, fogo)
    vec3 s = pow(max(c, vec3(0.0)), vec3(0.4545));
    float l = dot(s, vec3(0.3, 0.55, 0.15));
    gl_FragColor = vec4(s * smoothstep(0.55, 0.95, l), 1.0);
  }`;

const ASCII_FRAG = `
  uniform sampler2D uLow; uniform sampler2D uHalo; uniform sampler2D uAtlas;
  uniform vec2 uRes; uniform vec2 uLowScale; uniform vec2 uHaloScale; uniform vec2 uLowTexel;
  uniform float uCell; uniform vec2 uOff; uniform vec2 uShift;
  uniform float uN; uniform float uC; uniform float uV;
  uniform vec4 uEdgeSlots; // barra, traço, barra, contrabarra
  uniform vec3 uBg; uniform float uGlow; uniform float uEdge; uniform float uGain; uniform float uFill;
  uniform float uVignette;
  uniform float uSat; uniform float uSatHi; uniform vec3 uDens; // v6: cor apagada do mundo e densidade pela luz
  uniform vec2 uWater; // v7: letras de água (onda, igual)
  uniform float uAlign; uniform vec2 uId0; uniform vec2 uLowN; uniform vec2 uX0;
  uniform vec4 uBlast; // v11: clarão local da explosão (centro na tela em px, raio em px, força)
  uniform float uOut; //  v13: 0..1 as letras somem uma a uma (derrota na fase)
  uniform float uGround; // v14: 1 = chão mais calmo, 0 = como antes
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // prende a amostra dentro da área desenhada (fora dela a textura tem sobra preta, que virava uma coluna de | na borda)
  vec3 lowAt(vec2 uv){ uv = clamp(uv, uLowTexel, 1.0 - uLowTexel); return pow(max(texture2D(uLow, uv * uLowScale).rgb, vec3(0.0)), vec3(0.4545)); }
  float lum(vec3 c){ return dot(c, vec3(0.3, 0.55, 0.15)); }
  void main(){
    vec2 p = gl_FragCoord.xy;
    vec2 g = (p - uOff) / uCell;
    vec2 id = floor(g);
    vec2 cu = fract(g);
    vec2 c = (id + 0.5) * uCell + uOff;
    vec2 uv = c / uRes;
    vec2 du = vec2(uCell / uRes.x, 0.0), dv = vec2(0.0, uCell / uRes.y);
    // alinhado: cada letra lê exatamente o seu par de amostras (não desliza com a câmera)
    if (uAlign > 0.5) { uv = (id - uId0 + 0.5) / uLowN; du = vec2(1.0 / uLowN.x, 0.0); dv = vec2(0.0, 1.0 / uLowN.y); }
    vec3 col = lowAt(uv);
    // bordas pela diferença de luz entre células vizinhas
    float lx = lum(lowAt(uv + du)) - lum(lowAt(uv - du));
    float ly = lum(lowAt(uv + dv)) - lum(lowAt(uv - dv));
    // v11: perto da explosão a grade enche de letras claras (branco amarelado) por uns quadros
    float fb = 0.0;
    if (uBlast.w > 0.0) {
      float dd = length(c - uBlast.xy) / max(uBlast.z, 1.0);
      fb = uBlast.w * (1.0 - smoothstep(0.3, 1.0, dd));
      col = mix(col, vec3(1.0, 0.95, 0.76) * max(lum(col) * 1.5, 0.9), fb * 0.85);
    }
    float l = lum(col);
    float b = clamp(pow(l * uGain, 0.8), 0.0, 1.0);
    float cls = min(floor(b * uC), uC - 1.0);
    float h = hash(id - uShift);
    float slot = cls * uV + floor(h * uV);
    float e = length(vec2(lx, ly));
    // v7: poça marca a textura com alfa 0,5: vira letras de onda, mais cheia e com a cor do reflexo
    // v14: alfa 0,8 marca o chão (grama, pátio, rua): menos letras no escuro, mais apagadas e sem bordas
    float aLow = texture2D(uLow, clamp(uv, uLowTexel, 1.0 - uLowTexel) * uLowScale).a;
    float wet = 1.0 - smoothstep(0.55, 0.7, aLow);
    float gnd = (1.0 - smoothstep(0.86, 0.96, aLow)) * (1.0 - wet) * uGround;
    bool edge = e > uEdge * (1.0 + 1.6 * gnd) && cls > 1.0 && wet < 0.5;
    // v6: a luz decide a densidade. No escuro sobram poucas letras (espalhadas, sempre as mesmas
    // no mundo, então não piscam ao andar); na luz a grade fica cheia. Bordas resistem mais.
    float keep = mix(mix(uDens.x, 1.0, fb), 1.0, smoothstep(uDens.y, uDens.z, b)) + (edge ? 0.35 : 0.0) + wet * 0.3;
    // chão: no escuro sobra uma letra em cada três (o que é luz de lampião continua cheio)
    keep *= mix(1.0, mix(0.3, 1.0, smoothstep(0.6, 0.95, b)), gnd);
    bool show = hash(id - uShift + vec2(31.7, 11.3)) < keep && hash(id - uShift + vec2(7.3, 51.1)) >= uOut;
    if (wet > 0.5 && cls > 0.0) slot = hash(id - uShift + 3.3) > 0.72 ? uWater.y : uWater.x;
    else if (edge) {
      float a = atan(ly, lx); // direção do gradiente; a letra segue a borda (perpendicular)
      float k = mod(floor((a + 3.14159265) / 0.7853982 + 0.5), 4.0);
      slot = k < 0.5 ? uEdgeSlots.x : k < 1.5 ? uEdgeSlots.z : k < 2.5 ? uEdgeSlots.y : uEdgeSlots.w;
    }
    // letra ocupa ~90% da célula
    vec2 q = (cu - 0.5) * 1.08 + 0.5;
    float m = 0.0;
    if (show && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) m = texture2D(uAtlas, vec2((slot + q.x) / uN, q.y)).r;
    float mx = max(max(col.r, col.g), max(col.b, 1e-4));
    vec3 gc = (col / mx) * mix(0.32, 1.25, b) * (1.0 - 0.3 * gnd * (1.0 - smoothstep(0.6, 0.95, b)));
    // mundo apagado: tira a cor (o que é muito claro, como lampião e janela, guarda um pouco do calor)
    float sat = mix(mix(uSat, uSatHi, smoothstep(0.65, 1.0, b)), 0.95, wet);
    gc = mix(vec3(lum(gc)), gc, sat);
    vec3 fill = uBg + mix(vec3(lum(col)), col, sat) * uFill;
    vec3 o = mix(fill, gc, m);
    vec2 hu = p / uRes;
    if (uAlign > 0.5) hu = (p - uX0) / (uLowN * uCell);
    vec3 halo = texture2D(uHalo, hu * uHaloScale).rgb;
    o += halo * uGlow;
    o += vec3(1.0, 0.92, 0.7) * (fb * fb * 0.16); // v11: o fundo da célula acende junto no clarão
    vec2 v = p / uRes - 0.5;
    o *= mix(1.0, 1.0 - uVignette, smoothstep(0.35, 0.85, length(v * vec2(1.0, 0.8)) * 1.25));
    o *= 1.0 - uOut * 0.8;
    gl_FragColor = vec4(o, 1.0);
  }`;

export function createAsciiPipeline(THREE, renderer, atlas, opts = {}) {
  const P = {
    cellWorld: 0.075, // tamanho da letra do cenário em metros
    minCell: 5, maxCell: 44, // em pixels do aparelho
    sub: 2, // amostras por letra (cada eixo) na textura pequena
    align: true, // textura pequena presa às células (sem isso as letras "fervem" quando a câmera anda)
    glow: 0.7, edge: 0.16, gain: 1.45, fill: 0.2, vignette: 0.2,
    // v6: saturação do mundo (escuro e médio / muito claro) e densidade das letras pela luz
    sat: 0.32, satHi: 0.55, densMin: 0.1, dens0: 0.18, dens1: 0.8,
    // v14: legibilidade no celular. minCellCss = menor letra do cenário em px CSS (antes caía para 3 a 4 px);
    // ground = chão calmo; outline = largura do contorno escuro dos personagens (m), 0 desliga
    minCellCss: 7, ground: 1, outline: 0, // v15: contorno escuro desligado (piorou a leitura no celular)
    ...opts,
  };
  const bg = new THREE.Color(0, 0, 0);

  const rtOpts = { depthBuffer: true, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
  let low = null, halo = null, maxLow = [1, 1], maxHalo = [1, 1];
  let W = 1, H = 1;

  const quadGeo = new THREE.BufferGeometry();
  quadGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  quadGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const haloMat = new THREE.ShaderMaterial({
    uniforms: { uSrc: { value: null }, uScale: { value: new THREE.Vector2(1, 1) }, uTexel: { value: new THREE.Vector2() } },
    vertexShader: QUAD_VERT, fragmentShader: HALO_FRAG, depthTest: false, depthWrite: false,
  });
  const asciiMat = new THREE.ShaderMaterial({
    uniforms: {
      uLow: { value: null }, uHalo: { value: null }, uAtlas: { value: atlas.texture },
      uRes: { value: new THREE.Vector2(1, 1) }, uLowScale: { value: new THREE.Vector2(1, 1) }, uLowTexel: { value: new THREE.Vector2(0.01, 0.01) }, uHaloScale: { value: new THREE.Vector2(1, 1) },
      uCell: { value: 10 }, uOff: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() },
      uN: { value: atlas.N }, uC: { value: atlas.classes }, uV: { value: atlas.variants },
      uEdgeSlots: { value: new THREE.Vector4(atlas.named.bar, atlas.named.dash, atlas.named.slash, atlas.named.back) },
      uBg: { value: new THREE.Vector3() }, uGlow: { value: P.glow }, uEdge: { value: P.edge }, uGain: { value: P.gain },
      uFill: { value: P.fill }, uVignette: { value: P.vignette },
      uWater: { value: new THREE.Vector2(atlas.named.tilde, atlas.named.eq) },
      uSat: { value: P.sat }, uSatHi: { value: P.satHi }, uDens: { value: new THREE.Vector3(P.densMin, P.dens0, P.dens1) },
      uBlast: { value: new THREE.Vector4(0, 0, 1, 0) }, uOut: { value: 0 }, uGround: { value: P.ground },
      uAlign: { value: P.align ? 1 : 0 }, uId0: { value: new THREE.Vector2() }, uLowN: { value: new THREE.Vector2(1, 1) }, uX0: { value: new THREE.Vector2() },
    },
    vertexShader: QUAD_VERT, fragmentShader: ASCII_FRAG, depthTest: false, depthWrite: false,
  });
  const haloQuad = new THREE.Mesh(quadGeo, haloMat);
  haloQuad.frustumCulled = false;
  const asciiQuad = new THREE.Mesh(quadGeo, asciiMat);
  asciiQuad.frustumCulled = false;
  const haloScene = new THREE.Scene(); haloScene.add(haloQuad);
  const asciiScene = new THREE.Scene(); asciiScene.add(asciiQuad);

  // v14: contorno escuro dos personagens: a casca de cada malha de letras (um pouco maior, só as faces de trás)
  // é desenhada antes das letras, com a cor do fundo bem escura. Recorta o personagem do chão cheio de letras.
  const outlineMat = new THREE.ShaderMaterial({
    uniforms: { uW: { value: P.outline }, uCol: { value: new THREE.Vector3() } },
    vertexShader: `
      uniform float uW;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vec2 d = n.xy; float l = length(d);
        if (l > 1e-4) mv.xy += d / l * uW;
        mv.z -= uW * 0.5;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uCol; void main(){ gl_FragColor = vec4(uCol, 1.0); }`,
    side: THREE.BackSide,
  });
  let tagN = 0;
  function tagOutlines(scene) {
    // marca de tempos em tempos (pedaços cortados e guardas novos entram sozinhos): malhas da frente com shader de letras
    scene.traverse((o) => {
      if (!o.isMesh || o.userData.noOutline || !o.layers.isEnabled(LAYER_FRONT)) return;
      const m = o.material;
      if (m && m.uniforms && m.uniforms.uCell) o.layers.enable(LAYER_OUT);
    });
  }
  const lowCam = new THREE.OrthographicCamera();
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });
  const tmpV = new THREE.Vector3();
  const size = new THREE.Vector2();

  function ensure() {
    renderer.getDrawingBufferSize(size);
    if (low && size.x === W && size.y === H) return;
    W = size.x; H = size.y;
    // aloca uma vez pelo menor tamanho de letra: zoom só muda a área usada (sem realocar)
    maxLow = [Math.ceil((W / P.minCell) + 8) * P.sub, Math.ceil((H / P.minCell) + 8) * P.sub];
    maxHalo = [Math.ceil(maxLow[0] / 4) + 1, Math.ceil(maxLow[1] / 4) + 1];
    if (low) { low.dispose(); halo.dispose(); }
    low = new THREE.WebGLRenderTarget(maxLow[0], maxLow[1], rtOpts);
    halo = new THREE.WebGLRenderTarget(maxHalo[0], maxHalo[1], { ...rtOpts, depthBuffer: false });
  }

  // worldPerPx: metros por pixel do aparelho (câmera ortográfica)
  function render(scene, camera, frame) {
    ensure();
    const cellPx = Math.min(P.maxCell, Math.max(P.minCell, P.minCellCss * (frame.dpr || 1), P.cellWorld / frame.worldPerPx));
    let lw = Math.min(maxLow[0], Math.max(2, Math.round((W / cellPx) * P.sub)));
    let lh = Math.min(maxLow[1], Math.max(2, Math.round((H / cellPx) * P.sub)));

    // grade presa ao mundo: posição na tela da origem do mundo
    tmpV.set(0, 0, 0).project(camera);
    const ox = (tmpV.x * 0.5 + 0.5) * W, oy = (tmpV.y * 0.5 + 0.5) * H;
    const u = asciiMat.uniforms;
    u.uCell.value = cellPx;
    const offX = ox - Math.floor(ox / cellPx) * cellPx, offY = oy - Math.floor(oy / cellPx) * cellPx;
    const shX = Math.floor(ox / cellPx), shY = Math.floor(oy / cellPx);
    u.uOff.value.set(offX, offY);
    u.uShift.value.set(shX, shY);
    let renderCam = camera;
    if (P.align) {
      // textura pequena presa às células: começa numa linha da grade (múltipla do período do halo, no mundo)
      const hp = Math.max(1, Math.round(4 / P.sub));
      const md = (a, b) => ((a % b) + b) % b;
      const ix0 = -1 - md(-1 - shX, hp), iy0 = -1 - md(-1 - shY, hp);
      const x0 = offX + ix0 * cellPx, y0 = offY + iy0 * cellPx;
      let nx = Math.ceil((W - x0) / cellPx) + 1, ny = Math.ceil((H - y0) / cellPx) + 1;
      nx = Math.ceil(nx / hp) * hp; ny = Math.ceil(ny / hp) * hp;
      lw = nx * P.sub; lh = ny * P.sub;
      u.uId0.value.set(ix0, iy0); u.uLowN.value.set(nx, ny); u.uX0.value.set(x0, y0);
      lowCam.copy(camera);
      const sx = (camera.right - camera.left) / W, sy = (camera.top - camera.bottom) / H;
      lowCam.left = camera.left + x0 * sx; lowCam.right = lowCam.left + nx * cellPx * sx;
      lowCam.bottom = camera.bottom + y0 * sy; lowCam.top = lowCam.bottom + ny * cellPx * sy;
      lowCam.updateProjectionMatrix();
      renderCam = lowCam;
    }
    const hw = Math.max(1, Math.ceil(lw / 4)), hh = Math.max(1, Math.ceil(lh / 4));
    u.uRes.value.set(W, H);
    u.uLowScale.value.set(lw / maxLow[0], lh / maxLow[1]);
    u.uLowTexel.value.set(0.6 / lw, 0.6 / lh);
    u.uHaloScale.value.set(hw / maxHalo[0], hh / maxHalo[1]);
    u.uBg.value.set(frame.bg.r, frame.bg.g, frame.bg.b);
    // v7: no relâmpago a grade enche de letras e tudo clareia por um instante
    const fl = frame.flash || 0;
    u.uDens.value.x = P.densMin + (1 - P.densMin) * fl;
    u.uGain.value = P.gain * (1 + 0.35 * fl);
    // v11: clarão local (frame.blast = { x, y, z, r em metros, s 0..1 }), na tela
    const bl = frame.blast;
    if (bl && bl.s > 0.002) {
      tmpV.set(bl.x, bl.y, bl.z).project(camera);
      u.uBlast.value.set((tmpV.x * 0.5 + 0.5) * W, (tmpV.y * 0.5 + 0.5) * H, bl.r / Math.max(frame.worldPerPx, 1e-5), bl.s);
    } else u.uBlast.value.w = 0;
    u.uOut.value = frame.fade || 0;

    const prevAuto = renderer.autoClear;
    const prevBg = scene.background;
    const prevLayers = camera.layers.mask;
    renderer.autoClear = false;
    scene.background = null;

    // 1) cenário em baixa resolução
    low.viewport.set(0, 0, lw, lh);
    low.scissor.set(0, 0, lw, lh);
    low.scissorTest = true;
    renderer.setRenderTarget(low);
    bg.setRGB(frame.bgLinear.r, frame.bgLinear.g, frame.bgLinear.b);
    renderer.setClearColor(bg, 1);
    renderer.clear(true, true, false);
    camera.layers.set(LAYER_ENV);
    renderCam.layers.set(LAYER_ENV);
    renderer.render(scene, renderCam);

    // 2) halo (cópia 4x menor)
    halo.viewport.set(0, 0, hw, hh);
    halo.scissor.set(0, 0, hw, hh);
    halo.scissorTest = true;
    renderer.setRenderTarget(halo);
    haloMat.uniforms.uSrc.value = low.texture;
    haloMat.uniforms.uScale.value.set(lw / maxLow[0], lh / maxLow[1]);
    haloMat.uniforms.uTexel.value.set(1.5 / maxLow[0], 1.5 / maxLow[1]);
    renderer.render(haloScene, quadCam);

    // 3) tela: profundidade do cenário, letras, frente
    renderer.setRenderTarget(null);
    renderer.setClearColor(bg.setRGB(frame.bg.r, frame.bg.g, frame.bg.b), 1);
    renderer.clear(true, true, false);
    scene.overrideMaterial = depthMat;
    camera.layers.set(LAYER_OCC);
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    u.uLow.value = low.texture;
    u.uHalo.value = halo.texture;
    renderer.render(asciiScene, quadCam);
    if (P.outline > 0 && !frame.envOnly) {
      if ((tagN++ % 30) === 0) tagOutlines(scene);
      outlineMat.uniforms.uW.value = P.outline * (frame.outlineK || 1);
      outlineMat.uniforms.uCol.value.set(frame.bg.r * 0.5, frame.bg.g * 0.5, frame.bg.b * 0.5);
      camera.layers.set(LAYER_OUT);
      scene.overrideMaterial = outlineMat;
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
    }
    camera.layers.set(LAYER_FRONT);
    if (!frame.envOnly) renderer.render(scene, camera);

    camera.layers.mask = prevLayers;
    scene.background = prevBg;
    renderer.autoClear = prevAuto;
    return cellPx;
  }

  return { render, params: P, uniforms: asciiMat.uniforms };
}
