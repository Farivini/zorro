# O mascarado em ASCII

Cena de teste de um jogo de espadachim mascarado desenhado só com letras ASCII coladas nas superfícies 3D.
Herói original (chapéu de aba larga, máscara, capa de pano, espada), pracinha de vila à noite, boneco de treino.

## Rodar

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # gera dist/
```

Na Vercel o projeto é detectado como Vite: build `npm run build`, saída `dist/`. Cada PR ganha uma prévia.

## Controles

- Celular: arraste na metade esquerda para andar (joystick), botão laranja para golpear (3 golpes em sequência).
- Teclado: WASD ou setas, Shift corre, espaço golpeia, `+`/`-` ou roda do mouse dão zoom.
- Botão `*`: liga e desliga o brilho (bloom).

Parâmetros na URL: `?fps=1` mostra fps e resolução, `?fx=0` começa sem brilho, `?dpr=1.5` fixa a resolução, `?vib=0` tira a vibração no acerto.

## Bibliotecas

- [three](https://threejs.org) 0.187: cena 3D e shader das letras.
- [postprocessing](https://github.com/pmndrs/postprocessing) 6.39: bloom com mipmap blur (lâmina, janelas, lampiões, faíscas), vinheta e aberração cromática curta no impacto. Exige three < 0.188.
- [nipplejs](https://github.com/yoannmoinet/nipplejs) 1.0: joystick de toque.
- [@fontsource/jetbrains-mono](https://fontsource.org/fonts/jetbrains-mono): fonte das letras servida pelo próprio site.
- [Vite](https://vite.dev) 8: build e divisão em pedaços com cache longo.

## Estrutura

- `src/main.js`: renderer, pós-processamento, qualidade adaptativa, controles e laço.
- `src/game.js`: atlas de letras, shader, cena, capa (pano verlet), faíscas, câmera, colisão.
- `src/rig.js`: esqueleto do herói.
- `src/anim/locomotion.js` e `src/anim/slash.js`: andar/correr/parado e combo de 3 golpes.
- `docs/CONTRATO.md`: convenções do esqueleto e dos módulos de animação.
- `docs/referencia.md`: estudo dos vídeos de referência.
