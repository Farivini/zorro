# Estudo: combate de espada fluido (v8)

Pedido do Vini: "não ficar chato, sempre as mesmas coisas", "uma defesa", "algo mais fluido", "gladiar com espada".
Só princípios (esgrima de verdade e design de luta em ritmo). Nada copiado de jogo existente.

## O que a esgrima ensina
- **Guarda e linhas.** Todo golpe entra por uma linha: alta (cabeça/ombro) ou baixa (cintura). Quem defende lê a linha
  pelo braço e pela ponta do adversário. -> cada ataque do inimigo tem um sinal próprio e um desenho de corpo próprio.
- **Distância (medida).** Fora da medida ninguém acerta; o afundo (pé da frente avança, corpo baixa) cobre 1-2 m de uma vez.
  Marcha e recuo mudam a medida o tempo todo. -> inimigos avançam e recuam; o herói tem afundo para quem está longe.
- **Parada e resposta.** Desviar a lâmina e responder logo, no tempo em que o outro ainda está aberto, é o coração da
  esgrima. -> aparar no tempo abre a resposta; apertar golpe cedo (durante a aparada) já sai como resposta.
- **Finta.** Ameaça um golpe para tirar a parada do lugar e entrar por outro tempo. -> a finta castiga quem segura
  defesa ou aperta cedo; quem espera a lâmina acender (branca) apara.
- **Batida (na lâmina).** Bater na lâmina do outro tira a guarda do lugar. -> a finta, contra guarda segurada, vira batida
  e quebra a guarda.
- **Esquiva de corpo.** Contra estocada (linha reta) sair para o lado é melhor que recuar. -> esquiva lateral contra
  estocada deixa o inimigo passar reto e abre resposta longa; recuar só evita.
- **Choque/ligação de lâminas.** Quando os dois atacam no mesmo tempo, as lâminas se prendem e vence quem empurra mais.

## O que o design de luta em ritmo ensina
- **Leitura clara:** aviso diferente por tipo, tempo de reação parecido (~0,5 s), janela curta e justa.
- **Tensão e alívio:** um ataca por vez; entre ataques há pausa; resposta/derrubada com câmera lenta curta é o alívio.
- **Variedade sem caos:** sorteio controlado (nunca o mesmo golpe duas vezes seguidas, nem a mesma sequência de combo),
  contexto decide (onde estão os inimigos, para onde aponta o joystick).
- **Personalidade:** o mesmo conjunto de golpes com pesos diferentes já dá dois inimigos diferentes.
- **Custo na defesa passiva:** segurar defesa é seguro mas gasta postura; quem só segura acaba quebrado. Aparar no tempo
  é melhor que segurar, e isso empurra o jogador para o ritmo.

## O que entra (e por quê)
| Herói | Como sai | Por quê |
|---|---|---|
| Estocada | golpe + joystick para o inimigo | linha reta, alcance maior |
| Corte lateral | golpe + joystick de lado | passo de lado cortando |
| Corte recuando | golpe + joystick para trás | recuo com golpe (medida) |
| Afundo | golpe com o inimigo a 2,6–4,8 m | cobre a distância de uma vez |
| Giro | golpe com inimigos dos dois lados | acerta todos em volta |
| Combo variado | golpe repetido | 3 opções por passo, sem repetir sequência |
| Resposta | golpe logo após aparar/esquivar/vencer choque | 3 animações (diagonal, estocada, corte alto) |

| Inimigo | Aviso | Defesa certa |
|---|---|---|
| Corte alto | "!" laranja | aparar no branco, segurar, esquivar |
| Estocada baixa | traço "- - >" na cintura | esquiva de lado (melhor), aparar |
| Combo de dois | "!!" | aparar os dois (o 2º abre resposta) |
| Finta | "~" piscando sobre o "!" | NÃO segurar; esperar o branco |

- Temperamentos: **agressivo** (casaco vinho): cerco curto, pausas curtas, mais combo/finta, aceita choque de lâminas,
  responde quando defende. **Cauteloso** (casaco azul): cerco largo, recua depois de levar ou quando o herói encosta,
  defende mais, prefere estocada, às vezes sai do afundo recuando.
- Defesa: aparar no tempo (sem custo, devolve postura); segurar bloqueia mas gasta postura; postura zero ou batida da
  finta = guarda quebrada (meio segundo sem defesa, só esquiva).
- Choque de espadas: golpe do herói e do inimigo no mesmo tempo prendem as lâminas; apertar golpe rápido empurra.
  Vencer cambaleia o inimigo (resposta); perder quebra a guarda.
- Derrubadas: 3 quedas (senta para trás, ajoelha, gira e cai), câmera lenta no último inimigo e nas respostas.

Custo: mesmos 4 inimigos, mesmas malhas e materiais, poses por canais (sem física), nada alocado por quadro.
