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
- Botão `*`: liga e desliga o brilho das luzes (halo).

Parâmetros na URL: `?fps=1` mostra fps e resolução, `?fx=0` começa sem brilho, `?dpr=1.5` fixa a resolução, `?vib=0` tira a vibração no acerto.

## Como a imagem é feita

1. O cenário (layer 1) é desenhado com luz e cor normais numa textura pequena, umas 2 amostras por letra.
2. Um quadrado na tela inteira transforma cada célula de uma grade presa ao mundo numa letra, escolhida pela luz e pelas bordas, e pintada com a cor da célula. A grade cresce com o zoom. O halo das janelas e lampiões sai de uma cópia ainda menor da mesma textura.
3. O herói, o boneco, a capa e as faíscas são desenhados por cima com letras presas ao próprio corpo, escondidos atrás de paredes pela profundidade do cenário.

## Bibliotecas

- [three](https://threejs.org) 0.187: cena 3D e shader das letras.
- [nipplejs](https://github.com/yoannmoinet/nipplejs) 1.0: joystick de toque.
- [@fontsource/jetbrains-mono](https://fontsource.org/fonts/jetbrains-mono): fonte das letras servida pelo próprio site.
- [Vite](https://vite.dev) 8: build e divisão em pedaços com cache longo.

## Estrutura

- `src/main.js`: renderer, qualidade adaptativa, controles e laço.
- `src/ascii/pipeline.js` e `src/ascii/atlas.js`: cenário em baixa resolução virando letras.
- `src/world.js`: o cenário (casarão, janelas em arco, árvore, cerca, grama).
- `src/game.js`: shader de letras do herói, capa (pano verlet), faíscas, câmera, colisão.
- `src/rig.js`: esqueleto do herói.
- `src/anim/locomotion.js` e `src/anim/slash.js`: andar/correr/parado e combo de 3 golpes.
- `docs/CONTRATO.md`: convenções do esqueleto e dos módulos de animação.
- `docs/referencia.md`: estudo dos vídeos de referência.
