// Atlas de letras: uma fileira de células quadradas desenhadas num canvas 2D.
// Sem Z/z de propósito: o herói é original e não usa essa marca.
// Classes de densidade (do vazio ao cheio), cada uma com VARIANTS letras de
// peso parecido, mais letras com nome (faíscas, bordas).

export const CLASSES = [
  [' ', ' ', ' ', ' '],
  ['.', '`', '.', ','],
  [':', '-', "'", ':'],
  ['~', ';', '-', '='],
  ['+', '<', '>', '='],
  ['*', 'x', 's', 'k'],
  ['#', 'S', '&', '%'],
  ['@', 'M', 'H', '#'], // v10: sem N (de lado ele lê como a letra que o herói não usa)
];
export const VARIANTS = 4;
const NAMED = { star: '*', plus: '+', tick: "'", bar: '|', tilde: '~', dot: '.', colon: ':', dash: '-', slash: '/', back: '\\', eq: '=' };

export function createAtlas(THREE, makeCanvas, font) {
  const glyphs = [];
  CLASSES.forEach((row) => row.forEach((g) => glyphs.push(g)));
  const named = {};
  Object.entries(NAMED).forEach(([k, g]) => { named[k] = glyphs.length; glyphs.push(g); });
  const N = glyphs.length;
  const SLOT = 48;
  const cv = makeCanvas(SLOT * N, SLOT);
  const c = cv.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, SLOT * N, SLOT);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '700 40px ' + (font || 'monospace');
  glyphs.forEach((g, i) => c.fillText(g, i * SLOT + SLOT / 2, SLOT / 2 + 2));
  const img = c.getImageData(0, 0, SLOT * N, SLOT);
  // DataTexture: linha 0 = base; o canvas começa no topo, então inverte
  const data = new Uint8Array(SLOT * N * SLOT * 4);
  for (let y = 0; y < SLOT; y++) {
    for (let x = 0; x < SLOT * N; x++) {
      const s = ((SLOT - 1 - y) * SLOT * N + x) * 4;
      const d = (y * SLOT * N + x) * 4;
      const v = img.data[s];
      data[d] = v; data[d + 1] = v; data[d + 2] = v; data[d + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, SLOT * N, SLOT, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { texture: tex, N, classes: CLASSES.length, variants: VARIANTS, named };
}
