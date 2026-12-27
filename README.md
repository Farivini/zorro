# El Enmascarado (nome provisório)

Jogo de espadachim mascarado desenhado só com letras ASCII coladas nas superfícies 3D.
Herói original (chapéu de aba larga, máscara, capa de pano, espada), vila de casas coloniais à noite.

## Fase 1: A praça (v13, refeita na v15)

A primeira fase é também o primeiro contato com o jogo: ela ensina jogando, sem tutorial à parte e sem caixa de texto (v15). No primeiro `!` o tempo quase para e o botão de defender pulsa; na primeira defesa, o golpe pulsa; no primeiro escudo, o chute. O botão de ação pulsa a primeira vez que cada ação aparece. Nesta noite os guardas prenderam o carpinteiro da vila por imposto atrasado; ele está numa jaula ao lado do casarão e vai para o presídio quando o dia nascer.

1. Abertura (5 s, sem controle, qualquer botão pula): a câmera vai da jaula na chuva até o herói na boca da rua, com o título.
2. Rua: um guarda azul sozinho. Primeiro `!` em câmera lenta: defender no branco e responder. O chute desequilibra; golpe logo depois racha a cabeça.
3. Rua fechada (v15): carroças tombadas, caixotes e estacas fecham a boca da praça e o norte da rua. Na casa 2 uma corda de contrapeso desce do terraço até uma estaca: ação na estaca, ele corta a amarra, segura a ponta e sobe até o terraço (espada na bainha).
4. Tábua: do terraço uma tábua atravessa a rua até o alto da carroça grande da barricada (não dá para agarrar a tábua nem a carroça do chão).
5. Dados: embaixo da carroça, três guardas jogam dados em volta de um barril (um deles com escudo). Cair do alto em cima de um derruba de vez. O do escudo segura golpe de frente; o chute arranca o escudo e aí o golpe racha a cabeça.
6. Barril: na praça o escopeteiro mira no herói, erra, e a bala pega o barril junto dos dois guardas da praça (explodem os dois).
7. Escopeteiro: esquivar do tiro e alcançá-lo na recarga.
8. Jaula: o último guarda tem a chave e (v16) arranca a espada da mão na primeira vez que ela bate na dele. A espada fica brilhando no chão; até pegar de volta (ação em cima) a luta é de mão limpa, com o barril e a escada que estão junto da jaula. Depois, segurar ação 1,5 s abre a jaula e o carpinteiro foge pela quina do casarão.
9. Fuga: o sino toca e dois reforços vêm pela estrada até o portão. Ação no feno do portão põe fogo e eles param do lado de fora. Assobio chama o cavalo; a galope, de frente para a cerca, o cavalo pula a cerca e a fase termina (tempo, aparadas e quedas).

Vida: 5 marcas `#` no canto (espada tira 1, bala 2, explosão e fogo 1 ou 2); cada encontro vencido devolve 1. Sem vida as letras do mundo somem uma a uma e ele volta no último ponto de volta (boca da rua, terraço, alto da carroça, praça, jaula) com as 5 marcas; o encontro em curso volta inteiro e os vencidos não voltam. Dificuldade única (normal). Uma seta laranja marca o próximo objetivo (na borda da tela quando ele está fora do quadro). No celular em pé aparece o aviso para deitar o celular e o jogo espera. `?livre=1` abre a cena livre de antes (sem fase, guardas voltando).

Código da fase: `src/level/phase1.js` (roteiro, barricada, carroça, tábua, mesa de dados, jaula, carpinteiro, sino, seta, vida, pontos de volta, câmera lenta do ensino) e `src/level/rope.js` (corda); o combate ganhou encontros (`group`, `hold`, `dormant`, `K.release`, `K.wake`, `K.retry`, `K.halt`), o chute, o escudo, a queda em cima (`K.takedown`), o tiro com roteiro (`K.scriptShot`) e, na v16, a mão limpa (`K.unarmed`, `K.prop`, `K.blind`, guarda `disarm`).

## Rodar

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # gera dist/
```

Na Vercel o projeto é detectado como Vite: build `npm run build`, saída `dist/`. Cada PR ganha uma prévia.

## Controles

- Celular: arraste na metade esquerda para andar (arrastar além do anel, ou o botão `>>`, corre inclinado). À direita: golpe (laranja, 3 golpes em sequência), pular, defender (segure; apertar na hora do golpe inimigo apara), esquiva (para o lado do joystick) e montar/descer (aparece perto do cavalo).
- Luta: cada ataque do guarda tem seu aviso: `!` corte alto, `<- - -` estocada baixa (esquive de lado), `!!` dois golpes (apare os dois), `~` finta (não segure a defesa, espere a lâmina ficar branca). Defender na hora ou esquivar abre a resposta: golpe logo depois derruba. Segurar a defesa gasta postura (barra acima dos botões) e pode quebrar a guarda. Quando as lâminas se prendem, o botão de golpe pulsa: aperte rápido. O golpe muda com o joystick: para o inimigo é estocada, de lado é corte lateral, para trás é corte recuando; longe é afundo; cercado dos dois lados, giro.
- Telhados: pule perto da beirada para se pendurar; empurre para a parede ou pule para subir, para trás para soltar. Caindo em cima da sela, ele monta direto.
- Chute (v13, botão `v` ou F): empurra o guarda da frente e ele cambaleia; golpe logo em seguida é um corte de cima que racha a cabeça.
- Ação (aparece quando tem o que fazer, ou E): montar/descer, corda, soltar (segure), fogo, assobio.
- Mãos limpas (v16): sem a espada na mão, os mesmos botões viram luta de mão. Golpe sai jab, cruzado e gancho em sequência, ou cotovelada para trás quando o guarda está só atrás. Defender desvia com o braço; defender no tempo e golpe logo depois joga o guarda longe (quem estiver no caminho cai junto). Mão não corta: derruba. Objetos pela ação: barril (enfia na cabeça do guarda mais perto, que anda às cegas uns 4 s e esbarra nos colegas), escada de madeira (pega e o golpe gira acertando todos em volta; ação de novo larga) e ripa da cerca (perto da cerca, vira bastão e quebra no 3º golpe). `?maos=0` desliga (o guarda da chave luta como os outros).
- Teclado: WASD ou setas, Shift corre, espaço pula, J golpe, K defende, L esquiva, F chuta, E ação, `+`/`-` ou roda do mouse dão zoom.
- Botão `*`: liga e desliga o brilho das luzes (halo). Botão `♫` (v15): liga e desliga o som.

Clima: chuva em traços de letras, relâmpago de tempos em tempos (a grade enche de letras) e poças com reflexo das luzes e do herói; pisar na poça solta um anel de pontos.

Cortes: a espada tira pedaços dos bonecos. Onde a lâmina passa, as letras do corpo somem (fica o buraco, com a borda clara); golpes fortes soltam o chapéu e o antebraço, e na queda a espada cai da mão. Os pedaços continuam feitos de letras, caem, quicam, rolam e ficam no chão um tempo antes de desmanchar. As lascas voam girando (| / - \\), quicam e ficam no chão como letras do corpo. No boneco de treino o terceiro golpe arranca a cabeça, que volta depois de uns segundos, e os buracos fecham devagar.

Esgrima: a espada tem lâmina que afina até a ponta (um traço `|` no meio, que continua traço em qualquer ângulo), guarda em cruz, punho e pomo; os guardas usam um sabre levemente curvo. Em guarda, o herói fica em en garde (ponta no peito do inimigo, peso no pé de trás, braço livre para cima) e a defesa muda com a linha do ataque (alta, cruzada por cima, baixa). A lâmina vem atrasada no golpe e passa um pouco do ponto (peso da espada); o arco varrido deixa um rastro de letras na direção do corte; a pausa no impacto cresce com a força do golpe e só quem apanha treme; a reação muda com o golpe (estocada dobra a cintura, corte alto joga a cabeça para trás, corte de lado gira o tronco).

Explosões e tiros (v11, primeira parte: o cenário): a cerca (por vão), os caixotes e o barril soltos, a platibanda da frente das casas baixas e o guarda-corpo da sacada quebram. Madeira solta 2 a 4 pedaços compridos e farpas (`| / \ -`), o poste tomba pela base; o barril solta as aduelas e o aro; o adobe solta blocos e uma nuvem de pó. O caixote de cima da pilha cai inteiro quando o de baixo quebra. Quando uma peça quebra, a colisão dela sai junto (dá para passar pela cerca quebrada, o cavalo também). Os caixotes da casa 1, que são o caminho para os telhados, não quebram. A explosão acende as letras em volta (branco amarelado, uns quadros), empurra a câmera, levanta fumaça cinza (feita de letras da própria grade, sobe e vai com o vento), pó e brasas, deixa queimado no chão e nas paredes perto e derruba os guardas no raio. Bala na parede deixa buraco com borda clara (no adobe aparece o tijolo), no chão levanta terra, na madeira solta farpas. As marcas ficam até reiniciar. Pelo console (`?debug=1`) também dá: `game.blast.explode({ x: 0, y: 0.3, z: 5 }, 3, 1)`.

Escopeta (v11): um dos guardas, de jaqueta de couro, leva uma escopeta de pederneira. Ele fica a uns 8 a 12 m, de frente, e recua se você chega perto. Para atirar ele encosta a arma no ombro e aparece uma linha de pontos laranja da boca do cano até você (`· · · *`); a mira segue você com atraso. Quando sai o `*` claro no fecho (fogo na caçoleta) a linha trava e fica clara: é a hora de esquivar de lado. Defender não segura bala; esquivar cedo demais não adianta, a mira acompanha. A bala é um risco de letras claras; se você saiu da linha ela segue e bate no que tiver atrás (cratera na parede, farpa na cerca, terra no chão, outro guarda, ou um barril). Às vezes falha (só o fogo na caçoleta, sem tiro; com chuva falha mais): não esquive antes da hora, ele escorva de novo e mira outra vez. Depois do tiro ele recarrega devagar (uns 7 s, com `...` cinza sobre a cabeça, socando a vareta): é a janela para chegar nele, que nessa hora não defende nem ataca. De perto ele dá coronhada (aviso `!`, apara como corte alto) e defende mal. Um tiro por vez, e nunca junto do ataque de um guarda de espada.

Barris de pólvora: dois na cerca da praça e um junto dos caixotes do casarão (barril escuro com uma faixa clara). Bala no barril estoura na hora. Dois golpes de espada abrem o barril: ele tomba e a pólvora escorre num rastro de `:` no chão. Mais um golpe no barril acende na boca (pavio curto); um golpe perto do rastro, ou uma bala no chão em cima dele, acende ali e o fogo (faísca laranja) corre pelo rastro até o barril, o que dá tempo de sair. Explosão perto estoura o barril em cadeia. O estouro derruba os guardas no raio, quebra cerca e caixotes e empurra e machuca você se estiver dentro (esquivando na hora, só empurra). Os barris voltam quando os guardas voltam. `?explosoes=0` tira escopeta e barris (fica igual à v10).

Fogo que se espalha (v12): madeira, barril, feno e palha pegam fogo e passam para o vizinho. Na boca da rua há fardos de feno ligando a ponta da cerca ao caixote solto, um alpendre de palha nas casas 3 e 4 e um telheiro de palha sobre a pilha de caixotes do casarão. Explosão perto acende; o que ela quebrou vira brasa acesa no chão. O fogo sobe mais fácil que desce, vai mais rápido a favor do vento e um pouco mais devagar na chuva. A peça queimando escurece e brilha em brasa; quando apaga, desaba em pedaços pretos, deixa uma mancha de queimado e brasa no chão por uns segundos (que ainda espalha). Fogo encostado num barril de pólvora acende o pavio. Os guardas não entram no fogo e quem é pego cambaleia e perde vida; você no fogo leva um empurrão e um dano leve. Teto de 14 focos ao mesmo tempo (o que ia pegar espera). As chamas são desenhadas no próprio cenário e viram letras da grade como o resto: calor que sobe e esfria, cortado por ruído que corre para cima, com a borda de cima dentada; o miolo fica branco amarelado (`@ M H #`) e as bordas num âmbar apagado (`+ = | /`), para o laranja forte continuar só na capa. A técnica é a clássica do fogo de demo, estudada nas peças de fogo da biblioteca [ASCII Magic](https://www.ascii-magic.com/ascii) (MIT); o código é nosso. Pelo console (`?debug=1`): `game.fire.igniteAt(-7.5, 0.4, 10, 1.3)` acende a ponta da cerca. `?fogo=0` tira o fogo.

Legibilidade (v14): no celular deitado a câmera fica mais perto, a letra do cenário nunca fica menor que 7 px CSS (antes caía para 3 a 4 px), as letras dos personagens crescem junto, o chão (grama, pátio, rua) fica mais calmo no escuro (menos letras e mais apagadas; luz de lampião continua cheia) e os guardas ficaram um pouco mais claros. `?nitido=0` volta a imagem de antes para comparar.

v15: o contorno escuro saiu (no celular virava uma mancha pontilhada). No lugar, as letras da borda dos personagens (onde a superfície vira de lado para a câmera) ficam mais claras, um contorno feito das próprias letras, sem casca escura. O relâmpago continua acendendo tudo.

Som (v15): feito na hora pelo navegador (Web Audio), sem arquivos: vento da lâmina, metal da aparada e da defesa, baque do escudo e do chute, acerto, queda, tiro com eco, explosão, trovão depois do relâmpago, chuva contínua, chiado e estalos do fogo, galope, sino, assobio, corda e jaula. Começa no primeiro toque (regra do navegador). `?som=0` começa mudo.

Parâmetros na URL: `?maos=0` tira a luta de mão e os objetos, `?som=0` começa sem som, `?nitido=0` volta a imagem da v13, `?livre=1` abre a cena livre sem a fase, `?explosoes=0` tira explosões, peças quebrando, escopeta, barris e fogo, `?fogo=0` só o fogo, `?debug=1` deixa `game` no console, `?cortes=0` tira os pedaços e as lascas, `?chuva=0` tira a chuva e o relâmpago, `?raio=0` só o relâmpago, `?fps=1` mostra fps e resolução, `?fx=0` começa sem brilho, `?dpr=1.5` fixa a resolução, `?vib=0` tira a vibração no acerto.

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
- `src/anim/locomotion.js` e `src/anim/slash.js`: andar/correr/sprint/parado, combo de 3 golpes, defesa, esquiva, contra-ataque.
- `src/anim/traverse.js`: poses de pulo, pouso, pendurado, subida e montado.
- `src/traversal.js`: pulo, pouso nos telhados, agarrar beirada, subir.
- `src/horse.js`: o cavalo (passo, trote, galope).
- `src/weather.js`: chuva, relâmpago e poças.
- `src/audio.js`: sons sintetizados (Web Audio, sem arquivos).
- `src/fx/cuts.js`: cortes (buracos no corpo, pedaços soltos com física, lascas de letra).
- `src/fx/blast.js`: estragos no cenário (crateras e queimados no shader do cenário, fumaça e pó, peças quebráveis) e explosões; a API está no começo do arquivo.
- `src/fx/kegs.js`: barris de pólvora (abrir, rastro, pavio, cadeia).
- `src/fx/fire.js`: fogo que se espalha (nós de combustível, chamas em letras, fumaça, fagulhas, luz, queimaduras); a API está no começo do arquivo.
- `src/combat/combat.js`: guardas, diretor de ataques (um por vez), aparar, esquivar, contra-atacar.
- `docs/CONTRATO-v5.md`: como as partes da v5 se encaixam.
- `docs/CONTRATO.md`: convenções do esqueleto e dos módulos de animação.
- `docs/referencia.md`: estudo dos vídeos de referência.
