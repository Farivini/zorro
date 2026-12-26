# Contrato da animação v1 (mascarado em ASCII)

Código em /mnt/project-files/jogo/v1/. ES modules puros, sem build. three.js r160 (o módulo recebe THREE por parâmetro, nunca importa).
Quem integra é a sessão principal (game.js, rig.js, index.html). Cada agente só escreve o SEU arquivo.

## Esqueleto (rig) — criado por rig.js
Objeto `rig` com THREE.Group por junta. Herói olha para +z local, lado DIREITO = -x, cima = +y. Unidades em metros.
Todas as juntas têm rotação 0 = pose neutra: em pé, braços e pernas pendurados retos para baixo (-y).

- `rig.root`   : grupo do herói (posição e yaw no mundo são do game.js, NÃO mexa)
- `rig.pelvis` : em (0, 0.95, 0) relativo ao root. Pode mexer em position (bob/sway, use `rig.rest.pelvisY`=0.95 como base) e rotation.
- `rig.spine`  : filho do pelvis em (0, 0.12, 0)
- `rig.chest`  : filho do spine em (0, 0.30, 0)
- `rig.neck`   : filho do chest em (0, 0.22, 0)
- `rig.head`   : filho do neck em (0, 0.12, 0)
- `rig.hat`    : filho do head em (0, 0.10, 0) (chapéu; use rotation para atraso/balanço secundário, rest rotation.x = -0.08)
- `rig.shoulderR` / `rig.shoulderL`: filhos do chest em (∓0.27, 0.20, 0) (R em x=-0.27). Braço de cima 0.34 m para -y.
- `rig.elbowR` / `rig.elbowL`: filhos do ombro em (0, -0.34, 0). Antebraço 0.32 m.
- `rig.wristR` / `rig.wristL`: filhos do cotovelo em (0, -0.32, 0). A ESPADA está presa no wristR: lâmina ao longo de -y do pulso, ponta em (0,-1.08,0) local.
- `rig.hipR` / `rig.hipL`: filhos do pelvis em (∓0.12, -0.02, 0). Coxa 0.44 m.
- `rig.kneeR` / `rig.kneeL`: filhos do quadril em (0, -0.44, 0). Canela 0.44 m.
- `rig.ankleR` / `rig.ankleL`: filhos do joelho em (0, -0.44, 0). Pé aponta para +z.
- `rig.rest`: { pelvisY: 0.95, hatX: -0.08 }

Convenções de rotação (Euler XYZ, radianos):
- Membro pendurado (-y): rotation.x NEGATIVO joga o membro para FRENTE (+z); positivo joga para trás.
- Joelho: rotation.x POSITIVO dobra a canela para trás (dobra correta). Nunca negativo.
- Cotovelo: rotation.x NEGATIVO dobra o antebraço para frente (dobra correta).
- Ombro: rotation.z: para o braço DIREITO (x=-0.27), z NEGATIVO abre o braço para fora (lado -x); para o ESQUERDO, z POSITIVO abre para fora.
- Tronco (spine/chest) rotation.y positivo gira o peito para a esquerda do herói (anti-horário visto de cima).
- Pelvis/spine rotation.x positivo inclina para frente (tronco vai para +z).

## Módulo de locomoção — anim/locomotion.js (agente "loco")
```js
export function createLocomotion(THREE, opts) // opts: { walkSpeed: 2.6, runSpeed: 5.0 }
// retorna objeto L com:
L.face            // yaw atual em rad (0 = olhando +z do mundo). game.js copia para root.rotation.y
L.speed           // m/s atual (escalar, sempre >= 0)
L.update(dt, input, ctx)
//   input: { mx, my, run }  joystick em [-1,1] (my>0 = para cima na tela). magnitude = intensidade
//   ctx:   { screenRight:{x,z}, screenUp:{x,z}, moveScale (0..1, golpe reduz), lunge (m/s extra para frente vindo do golpe) }
//   retorna { vx, vz } velocidade no mundo para este quadro (game.js integra e faz colisão)
L.pose(rig, dt)    // escreve a pose de corpo inteiro: andar/correr/parado (idle respirando), inclinação na aceleração e nas curvas,
                   // balanço de quadril, contra-rotação ombro/quadril, joelhos dobrando, pés, braços balançando, cabeça estável,
                   // chapéu com atraso (mola) reagindo a aceleração/parada/giro.
L.setFace(a)       // para restaurar estado salvo
```
Requisitos: aceleração e frenagem suaves (sem velocidade instantânea), giro gradual com velocidade angular limitada e um pouco de inércia
(ao virar 180°, desacelera e gira), ciclo de passos ligado à distância percorrida (sem patinar), transição contínua parado→andar→correr,
parada com leve assentamento (overshoot amortecido). O braço direito segura a espada: no andar ele balança menos e fica um pouco à frente.
Nada de keyword/estado brusco: tudo por molas/lerp com dt (independente de FPS; teste com dt 1/30 e 1/120).

## Módulo de golpe — anim/slash.js (agente "slash")
```js
export function createSlash(THREE, opts) // opts: { onHit(comboIndex) }  chamado UMA vez por golpe no quadro de contato
// retorna S com:
S.trigger()        // apertou golpe. Se no meio de um golpe, guarda (buffer) e encadeia o próximo do combo na janela certa
S.update(dt)
S.weight           // 0..1: quanto o golpe domina a parte de cima (sobe rápido ao começar, cai suave no fim)
S.moveScale        // 0..1 multiplicador de velocidade de andar enquanto golpeia
S.lunge            // m/s para frente (passo de avanço no corte), 0 fora do golpe
S.trail            // true só na fase rápida do corte (para partículas de rastro)
S.active           // true durante o golpe
S.pose(rig, dt)    // roda DEPOIS de L.pose: mistura (lerp por weight) ombros, cotovelos, pulso direito, chest, spine,
                   // e um pouco de pelvis/quadris (base firme no corte). Não mexe em root.
```
Requisitos: combo de 3 golpes diferentes (1: diagonal de cima-direita para baixo-esquerda; 2: horizontal de volta; 3: estocada/subida forte),
cada um com antecipação (prepara), corte rápido, impacto (contato ~ no meio), follow-through e recuperação. Easing de verdade
(não linear), arcos com sobreposição (ombro lidera, cotovelo e pulso atrasam). Tronco gira e o peso vai para frente no corte.
Janela de encadeamento; se não apertar, volta suave à pose do andar (weight cai). Duração total por golpe ~0.45–0.6 s.

## Teste
Cada agente testa o próprio módulo em Node com um rig falso (Groups do three em /tmp/tdeps/node_modules/three/build/three.module.js),
simulando alguns segundos com dt variado, e confere: sem NaN, ângulos dentro de limites plausíveis, continuidade (sem saltos > 0.35 rad entre quadros a 60 fps).
A sessão principal tem um harness que renderiza a cena em PNG (xvfb-run node /tmp/harness/run.mjs ...), pode ser usado depois da integração.
