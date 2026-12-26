# Contrato v5: telhados, cavalo, corrida e combate

Quatro frentes em paralelo. Cada uma é dona só dos seus arquivos. Quem junta tudo
em `src/game.js` e `src/main.js` é a sessão principal: ninguém mais edita esses dois.
Convenções do esqueleto continuam em `docs/CONTRATO.md` (rig: +z frente, -x direita, +y cima, metros).
`mat(o)` (em game.js) cria o material de letras presas ao corpo: { cell, base, baseCol:[r,g,b], emi:[r,g,b], fill, noise, uv, uvx, uvy, double, glow }.

## Entrada (game.input, preenchida pelo main.js)
- `mx, my`: joystick em [-1,1] (my>0 = cima da tela). Magnitude = intensidade.
- `run`: Shift / botão "correr" (sprint).
- `jump`, `dodge`, `parry`, `mount`: `true` no quadro em que o botão foi apertado (borda). `parryHeld`: true enquanto segura defender.
- O golpe continua `game.slash()` (já existe).

## Estados do herói (string `heroState`)
`'ground'`, `'air'`, `'hang'`, `'climb'`, `'ride'`, `'mounting'`, `'dismount'`.
Combate não é um estado à parte: é uma camada por cima de `'ground'`.

## 1) Vila e travessia: `src/world.js` + `src/traversal.js`  (frente "vila")
`buildWorld(ctx)` passa a devolver também:
```js
{ circles, limit,                 // como hoje (chão)
  platforms: [{ minx, maxx, minz, maxz, y }], // tetos andáveis (caixas alinhadas aos eixos), y = altura do piso
  spawn: { x, z, face },          // onde o herói começa
  horseSpawn: { x, z, face },     // onde o cavalo começa (no chão, em área aberta)
  enemySpawns: [{ x, z }],        // 3 a 5 pontos no chão, área aberta (não em telhado)
  bounds: { minx, maxx, minz, maxz } } // área total andável no chão (substitui limit quando existir)
```
`createTraversal(THREE, world, opts)` → objeto `T`:
```js
T.state            // 'ground' | 'air' | 'hang' | 'climb'
T.pos              // THREE.Vector3 do pé do herói no mundo (y = altura)
T.vel              // THREE.Vector3
T.ledge            // em 'hang': { x, z, y, nx, nz } ponto da beirada e normal para fora
T.t                // tempo no estado atual (s)
T.groundY(x, z)    // altura do chão/telhado sob (x,z)
T.update(dt, input, horiz) // horiz = { vx, vz } vindo da locomoção no chão; devolve nada, atualiza pos/vel/state
T.setPos(x, y, z)
```
Regras: gravidade ~ -22 m/s², pulo ~ 7 m/s (sobe ~1,1 m); no ar mantém a velocidade horizontal (controle aéreo leve);
pulo correndo alcança vãos de até ~3,5 m; ao cair perto de uma beirada (borda de plataforma) com o peito abaixo
dela e indo para ela, agarra (`hang`); em `hang`: joystick para a parede ou `jump` = sobe (`climb`, ~0,6 s, termina no
teto); para trás = solta; colisão com paredes das casas (não atravessa); casas baixas (beiral 2,4 a 3,2 m) para dar
para agarrar pulando do chão; caixotes/escadas/sacadas para subir. Telhados planos (estilo colonial com parapeito
baixo) ou de pouca inclinação, com vãos entre casas. Desempenho: tudo em caixas, sem física pesada.

## 2) Corrida e poses de travessia: `src/anim/locomotion.js` + `src/anim/traverse.js`  (frente "animação")
- Locomoção ganha um terceiro nível: `sprint` (input.run com joystick cheio), ~6,5 m/s, tronco inclinado para a frente
  (~0,35 rad), braços em corrida, passada longa, sem tremer. Transição suave andar→correr→sprint.
- `createTraversePose(THREE)` → `P.pose(rig, dt, ctx)` roda DEPOIS de `L.pose` e mistura por cima, com ctx:
  `{ state, vy, speed, t, landing (0..1 impacto do pouso), hangSide }`. Poses: subida do pulo, queda, pouso (agacha e
  recupera), pendurado (braços para cima, pés na parede), subindo (puxa e põe o joelho), montado no cavalo (`state:'ride'`,
  pernas abertas, tronco acompanhando `ctx.horseGait` 0..3 e `ctx.horsePhase`).
- Sem saltos de pose (molas com dt), independente de FPS.

## 3) Cavalo: `src/horse.js`  (frente "cavalo")
`createHorse(THREE, mat, opts)` → `H`:
```js
H.root            // THREE.Group (posição/yaw no mundo setados pelo H.update)
H.saddle          // Object3D: onde fica o quadril do herói montado (o herói segue a matriz dele)
H.gait            // 0 parado, 1 passo, 2 trote, 3 galope
H.phase           // fase do ciclo de passada (0..1)
H.speed, H.face
H.update(dt, input, ctx) // ctx: { ridden:bool, screenRight, screenUp, groundY(x,z), circles, bounds }
H.setPos(x, z, face)
```
Desenho ORIGINAL (não o cavalo de nenhum personagem existente): pelagem clara manchada (letras claras), crina e cauda
com mola, sela com toque quente, cabeça que balança no passo. Quatro patas com ciclo de passo/trote/galope ligado à
distância (sem patinar). Com cavaleiro: aceleração e curva mais pesadas que o herói, galope ~9 m/s.

## 4) Combate e inimigos: `src/combat/*.js` + `src/anim/slash.js` (+ opção nova em `src/rig.js`)  (frente "combate")
- `createRig(THREE, mat, C, opts)` aceita `opts.look` para inimigos (cores/chapéu/sem capa) SEM mudar o herói quando `opts` falta.
- `createCombat(THREE, ctx)` → `K` com inimigos (3 a 5), cada um com rig próprio (reusar createRig + locomotion + slash), espada.
  ctx: `{ scene, mat, hero: { getPos(), getFace(), rig }, spawns, emit(sparkOpts), onHeroHit(dmg), onEnemyDown(i) }`.
  `K.update(dt, input, heroInfo)`; `K.heroAction` diz o que o herói deve tocar ('parry','dodge','counter', null) com
  `K.heroLunge` / `K.heroFace` quando o contra-ataque puxa o herói até o alvo.
- Ritmo do gênero: inimigos cercam o herói e só UM ataca por vez; antes do golpe aparece aviso (letra/brilho laranja sobre o
  inimigo ~0,5 s). Defender no tempo certo (janela ~0,25 s) = aparar e abrir o inimigo; contra-ataque (golpe logo após aparar)
  derruba; esquiva (input.dodge + direção) = passo/rolamento rápido com invencibilidade curta. Golpes normais do herói
  acertam inimigos (2 a 3 golpes derrubam), inimigos se defendem às vezes. Inimigo derrubado se desfaz em letras/faíscas.
- Poses de defesa/esquiva/contra-ataque do herói: em `src/anim/slash.js` (ou novo `src/anim/defense.js`), com a mesma
  mistura por peso usada no golpe.
- Mecânica do gênero apenas; nada copiado de jogo existente.

## Desempenho (vale para todos)
Celular Android já roda liso; não pode piorar. Poucas malhas, reusar materiais (cada `mat()` é um shader), nada de sombras,
nada de física pesada, nada de alocação por quadro.
