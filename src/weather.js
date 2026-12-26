// Clima (v7): chuva em traços de letras, relâmpago que acende a cena e poças d'água.
//
// - Chuva: um único THREE.Points (mesmo material das faíscas, letras do atlas) com algumas
//   centenas de gotas numa caixa em volta da câmera. Cada gota cai na diagonal (o vento empurra
//   para a esquerda da tela, então o traço sai '/'), e ao bater no chão ou num telhado vira um
//   respingo '.' por um instante e renasce no alto. Nada é alocado por quadro.
// - Relâmpago: de tempos em tempos, dois clarões rápidos. O game.js usa W.flash (0..1) para
//   subir a luz da lua e do ambiente, e o pipeline enche a grade de letras (densidade cheia).
// - Poças: elipses rasas no chão (layer do cenário) com um shader próprio, barato: água escura,
//   reflexo das luzes quentes (raio refletido pela câmera ortográfica passando perto da luz),
//   reflexo invertido do herói (silhueta: botas, capa laranja, chapéu) e anéis de chuva caindo.
//   O pipeline de letras transforma tudo isso em ASCII. W.puddleAt(x, z) diz se um ponto está
//   numa poça (o game.js solta o anel de pontos quando ele pisa).
//
// ctx: { THREE, scene, envLayer, G (uniforms do herói: uL, uLC, uTime), pMat (material das
//        faíscas), GL (letras nomeadas), groundY(x,z,maxY), screenRight, camDir, NL, rain, lightning }

export function createWeather(THREE, ctx) {
  const V3 = THREE.Vector3;
  const P = {
    drops: 560, // gotas
    box: 13, // meia largura da caixa em volta da câmera (m)
    top: 10, // altura de onde as gotas nascem (m)
    fall: 11.5, // m/s
    wind: 2.6, // m/s para a esquerda da tela
    size: 0.26,
    splashT: 0.11,
    strikeMin: 9, strikeMax: 20, // s entre relâmpagos
    ...(ctx.params || {}),
  };
  const rainOn = ctx.rain !== false;
  const boltOn = ctx.lightning !== false && rainOn;

  // aleatório com semente: a chuva é sempre igual ao abrir (não importa para o jogo)
  let seed = 4242;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ---------- chuva ----------
  const N = rainOn ? P.drops : 0;
  const pos = new Float32Array(Math.max(1, N) * 3);
  const col = new Float32Array(Math.max(1, N) * 3);
  const siz = new Float32Array(Math.max(1, N));
  const gly = new Float32Array(Math.max(1, N));
  const drop = new Float32Array(Math.max(1, N) * 4); // x, y, z, splash (s restantes; 0 = caindo)
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aGlyph', new THREE.BufferAttribute(gly, 1));
  const rain = new THREE.Points(geo, ctx.pMat);
  rain.frustumCulled = false;
  rain.visible = rainOn;
  ctx.scene.add(rain);
  const sr = ctx.screenRight;
  const wx = -sr.x * P.wind, wz = -sr.z * P.wind;
  let cx = 0, cz = 0, inited = false;
  function respawn(i, anyHeight) {
    drop[i * 4] = cx + (rnd() * 2 - 1) * P.box;
    drop[i * 4 + 2] = cz + (rnd() * 2 - 1) * P.box;
    drop[i * 4 + 1] = anyHeight ? rnd() * P.top : P.top * (0.8 + rnd() * 0.4);
    drop[i * 4 + 3] = 0;
  }

  // ---------- relâmpago ----------
  const W = { flash: 0, params: P, rain, enabled: rainOn };
  let nextStrike = boltOn ? 5 + rnd() * 5 : Infinity, strikeT = -1;
  function boltEnvelope(t) {
    // dois clarões: forte, quase apaga, outro forte, e some devagar
    if (t < 0) return 0;
    if (t < 0.07) return 1;
    if (t < 0.16) return 0.22;
    if (t < 0.24) return 0.85;
    return 0.85 * Math.exp(-(t - 0.24) * 5.5);
  }

  W.strike = () => { if (boltOn) strikeT = 0; }; // força um relâmpago (testes)

  // ---------- poças ----------
  const puddles = (ctx.puddles || []).map((p) => ({ x: p[0], z: p[1], a: p[2], b: p[3], rot: p[4] || 0 }));
  const uHeroP = { value: new V3(0, -10, 0) };
  const uCam = { value: (ctx.camDir || new V3(1, 1.05, 1)).clone().normalize() };
  const NL = ctx.NL;
  const pudMat = new THREE.ShaderMaterial({
    uniforms: { uL: ctx.G.uL, uLC: ctx.G.uLC, uTime: ctx.G.uTime, uHeroP, uCam, uFlash: { value: 0 } },
    vertexShader: `
      varying vec3 vW; varying vec2 vLoc;
      void main(){ vLoc = position.xy; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform vec4 uL[${NL}]; uniform vec3 uLC[${NL}]; uniform float uTime; uniform vec3 uHeroP; uniform vec3 uCam; uniform float uFlash;
      varying vec3 vW; varying vec2 vLoc;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        float edge = length(vLoc); // 0 no centro, 1 na borda (círculo unitário escalado)
        if (edge > 1.0) discard;
        // ondinhas: o reflexo treme de leve
        vec3 P = vW;
        P.x += sin(P.z * 7.0 + uTime * 2.3) * 0.025;
        P.z += sin(P.x * 6.0 - uTime * 1.9) * 0.025;
        // raio da câmera (ortográfica) refletido na água: vai para trás e para cima
        vec3 r = normalize(vec3(-uCam.x, uCam.y, -uCam.z));
        vec3 c = vec3(0.012, 0.016, 0.03) + vec3(0.07, 0.12, 0.24) * (1.0 + 1.5 * uFlash);
        // luzes quentes refletidas
        for (int i = 0; i < ${NL}; i++) {
          vec3 L = uL[i].xyz - P;
          float t = dot(L, r);
          if (t > 0.0) {
            vec3 d = L - r * t;
            c += uLC[i] * exp(-dot(d, d) / 0.12) * 0.55;
          }
        }
        // herói refletido (de cabeça para baixo na água): silhueta simples por altura
        if (uHeroP.y < 0.3) {
          vec2 rh = r.xz;
          vec2 hp = uHeroP.xz - P.xz;
          float th = dot(hp, rh) / dot(rh, rh);
          if (th > 0.0) {
            float y = P.y + r.y * th;
            float dh = length(P.xz + rh * th - uHeroP.xz);
            float w = y > 1.62 ? 0.34 : (y > 1.45 ? 0.13 : (y > 0.55 ? 0.27 : 0.15));
            if (y > 0.0 && y < 1.86 && dh < w) {
              vec3 hc = y > 1.62 ? vec3(0.06, 0.06, 0.08) : (y > 1.45 ? vec3(0.03) : (y > 0.55 ? vec3(0.55, 0.17, 0.04) : vec3(0.04, 0.04, 0.05)));
              if (y > 1.62 && y < 1.68) hc = vec3(0.35, 0.35, 0.38); // anel claro do chapéu
              c = mix(c, hc, 0.85);
            }
          }
        }
        // anéis de chuva: cada célula de 0,45 m tem uma gota com fase própria
        vec2 g = vW.xz / 0.45;
        vec2 id = floor(g);
        float ph = fract(uTime * 0.9 + hash(id) * 7.0);
        vec2 ctr = id + 0.2 + 0.6 * vec2(hash(id + 3.1), hash(id + 5.7));
        float rr = length(g - ctr) - ph * 0.45;
        c += vec3(0.2, 0.24, 0.3) * (1.0 - smoothstep(0.0, 0.06, abs(rr))) * (1.0 - ph);
        // borda da poça um pouco mais clara (contorno legível em letras)
        c += vec3(0.05, 0.06, 0.08) * smoothstep(0.82, 1.0, edge);
        // alfa 0.5 marca "água" para o pipeline (letras de onda e cor preservada no reflexo)
        gl_FragColor = vec4(c, 0.5);
      }`,
  });
  const pudGeo = new THREE.CircleGeometry(1, 28);
  for (const p of puddles) {
    const m = new THREE.Mesh(pudGeo, pudMat);
    m.rotation.order = 'YXZ';
    m.rotation.set(-Math.PI / 2, p.rot, 0);
    m.scale.set(p.a, p.b, 1);
    m.position.set(p.x, 0.035, p.z);
    m.layers.set(ctx.envLayer);
    ctx.scene.add(m);
  }
  W.puddleAt = (x, z) => {
    for (const p of puddles) {
      const dx = x - p.x, dz = z - p.z;
      const c = Math.cos(p.rot), s = Math.sin(p.rot);
      // eixo a ao longo de (cos, -sin) depois de deitar o círculo (rotação em y)
      const u = dx * c - dz * s, v = dx * s + dz * c;
      if ((u * u) / (p.a * p.a) + (v * v) / (p.b * p.b) < 1) return true;
    }
    return false;
  };

  // ---------- passo ----------
  W.update = (dt, camTarget, hero) => {
    if (!(dt > 0)) return;
    uHeroP.value.set(hero.x, hero.y, hero.z);
    if (ctx.camDir) uCam.value.copy(ctx.camDir).normalize();
    // relâmpago
    if (boltOn) {
      nextStrike -= dt;
      if (nextStrike <= 0) { strikeT = 0; nextStrike = P.strikeMin + rnd() * (P.strikeMax - P.strikeMin); }
      if (strikeT >= 0) { strikeT += dt; if (strikeT > 1.5) strikeT = -1; }
      W.flash = boltEnvelope(strikeT);
    }
    pudMat.uniforms.uFlash.value = W.flash;
    if (!N) return;
    cx = camTarget.x; cz = camTarget.z;
    if (!inited) { inited = true; for (let i = 0; i < N; i++) respawn(i, true); }
    const br = 1 + W.flash * 1.6;
    for (let i = 0; i < N; i++) {
      const k = i * 4;
      let x = drop[k], y = drop[k + 1], z = drop[k + 2], sp = drop[k + 3];
      if (sp > 0) {
        sp -= dt;
        if (sp <= 0) { respawn(i, false); x = drop[k]; y = drop[k + 1]; z = drop[k + 2]; sp = 0; }
      } else {
        x += wx * dt; y -= P.fall * dt; z += wz * dt;
        // a câmera andou: a gota que ficou fora da caixa volta pelo outro lado
        if (x - cx > P.box) x -= 2 * P.box; else if (cx - x > P.box) x += 2 * P.box;
        if (z - cz > P.box) z -= 2 * P.box; else if (cz - z > P.box) z += 2 * P.box;
        const g = y < 3.6 ? ctx.groundY(x, z, y + 0.4) : 0;
        if (y <= g) { y = g + 0.04; sp = P.splashT; }
      }
      drop[k] = x; drop[k + 1] = y; drop[k + 2] = z; drop[k + 3] = sp;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      const splash = sp > 0;
      const v = (splash ? 0.5 : 0.36 + (i % 5) * 0.03) * br;
      col[i * 3] = v * 0.8; col[i * 3 + 1] = v * 0.9; col[i * 3 + 2] = v * 1.1;
      siz[i] = splash ? P.size * 0.7 : P.size;
      gly[i] = splash ? ctx.GL.dot : ctx.GL.slash;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aCol.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aGlyph.needsUpdate = true;
  };

  return W;
}
