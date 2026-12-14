# Bugs já tratados

Consulte aqui antes de investigar um bug: muitos voltam. Formato: data, sintoma, causa, solução, onde. Novo bug resolvido entra no topo.

## 2026-12-11 — Site publicado mostra "Não foi possível conectar ao servidor"

- **Sintoma:** o jogo publicado em www.oriark.com.br não entra; o erro aparece na tela de entrada.
- **Causa:** o build de produção saiu com o endereço errado. `VITE_SERVER_URL` estava vazio no `.env`, então o cliente ficou com o padrão de desenvolvimento e não apontava para o servidor público.
- **Solução:** recompilar só o cliente com `VITE_SERVER_URL=https://api.oriark.com.br` e enviar a pasta `client/` para o servidor. Conferir antes de enviar que o bundle contém `api.oriark.com.br`.
- **Atenção:** `ws://127.0.0.1:2567` aparece no bundle mesmo assim: é padrão interno do SDK (`@colyseus/sdk`), não o endereço usado. Confira o `api.oriark.com.br`, não o 127.0.0.1.
- **Teste:** `curl https://api.oriark.com.br/health` deve responder 200; entrar no site publicado.

## 2026-12-09 — Animação de ataque ruim: corpo tomba, braços parados, mão vazia

- **Sintoma:** ao atacar, a Vanguarda só se inclinava para a frente; o Rastreador fazia pose de arco sem arco; ninguém segurava arma; o dano e o arco saíam antes do gesto; o arremesso dos outros jogadores não aparecia.
- **Causa:** o GLB da Vanguarda não tem clipe de ataque, e o jogo caía num tombo de 0,38 s do corpo inteiro; nos outros o clipe não era de golpe de machado; tudo saía no clique.
- **Solução:** golpes por poses-chave em código (`AttackPoses.ts`, `PoseRig.ts`), ferramenta na mão (`HeldTools.ts`) e pedido, som e efeitos no instante do impacto (`onHit`). Ver "Golpes do personagem" no `CLAUDE.md`.

## 2026-12-09 — Rastreador anda e corre deitado no chão, e aparece ~0,5 m atrás

- **Sintoma:** o arqueiro desliza deitado quando anda ou corre; parado, fica atrás do ponto onde o jogador está.
- **Causa:** (1) os clipes Walking e Running vieram com outra armadura (giro e escala diferentes da dele). (2) O centro do modelo era medido pela caixa da malha sem contar o esqueleto.
- **Solução:** `corrigirArmadura` em `scripts/juntar-animacoes.mjs` (o `arqueiro.glb` já foi refeito); `CharacterModel.ts` mede o centro pela caixa local quando há esqueleto.

## 2026-12-09 — Bola de Fogo atravessa o inimigo, não causa dano, e os tiros não vão onde a mira aponta

- **Sintoma:** o R passa por dentro do monstro sem dano; magias e pedra erram o peito e a cabeça de monstro grande; em terceira pessoa o tiro sai deslocado da cruz.
- **Causa:** três. (1) O servidor punha a explosão sempre 22 m à frente, na horizontal, sem olhar alvo, rocha nem a inclinação da mira. (2) Todo monstro era uma esfera que só cobria até 1,4 m de altura (`CREATURE_HEIGHT`, `CREATURE_HIT_RADIUS`), e há monstros de até 3 m; nos jogadores a esfera não cobria a cabeça. (3) O servidor atira dos olhos do boneco com o ângulo da câmera, que fica atrás e acima dele.
- **Solução:** (1) a bola voa na direção da mira e explode no primeiro corpo ou obstáculo (`targetsOnRay`, `raySceneHit`, `explodeAt`); o voo dura conforme a distância (`spellFlightMs`, a mesma conta no desenho). (2) Corpo em cilindro com o tamanho do modelo: `CREATURE_BODY` em constants.ts (o cliente desenha com essa altura), `rayBodyHit` e `bodyDistance` em combat.ts. (3) `CombatFeedback.aimFromEyes` acha o ponto sob a cruz e manda o ângulo dos olhos até ele.
- **Atenção:** monstro novo precisa de entrada em `CREATURE_BODY`. A Faísca e o Trovão ainda atravessam rocha (só a Bola de Fogo confere o cenário).
- **Teste:** `npm run test:smoke` (Bola de Fogo no alvo e para o alto).

## 2026-12-08 — Tela toda preta na Subterra (boneco a 10 km de altura)

- **Sintoma:** na Subterra só aparecem o boneco e o HUD, o resto é preto; ao entrar de novo continua igual.
- **Causa:** o teletransporte de administrador (`handleTeleport` em LayerRoom.ts) punha o boneco no topo da faixa de rocha mais alta de `solidSpans`. Na Subterra essa faixa é o teto, que vai até `SPAN_END` (1e4): o boneco ficava em y = 10000, de pé sobre o teto. A posição salva era aceita na volta (não está dentro da rocha, está em cima dela).
- **Solução:** o teletransporte escolhe a faixa mais alta abaixo de `MAX_STAND_Y` (1000 m) com vão de `PLAYER_HEIGHT` acima, e recusa o alvo se a coluna é toda rocha. Posição salva com y ≥ `MAX_STAND_Y` não vale (nasce na chegada).
- **Atenção:** qualquer conta de "topo da rocha" (`spans[spans.length - 1].hi`) dá 10000 onde há teto. Fora da Camada 1 use o chão com vão livre.

## 2026-12-07 — Linhas em polígonos no chão do campo e colunas listradas na montanha

- **Sintoma:** linhas escuras em polígonos (~3 m) no chão gramado; montanha com listras verticais finas.
- **Causa:** o mapa de biomas mistura vulcão no campo (40–56% perto de (-65, 320)). A crosta rachada da cinza e as colunas de basalto do shader (`TerrainMaterial.ts`) entravam pelo peso `bw.a` cheio, mesmo pouco vulcão.
- **Solução:** crosta e basalto só com `smoothstep(0.55, 0.85, bw.a)`: na mistura com o campo ficam só a cor, sem o desenho.
- **Como conferir:** `biomeWeights(x, z)` no ponto.
- **Depois:** o usuário pediu tirar as colunas de basalto também do vulcão (`if (false)` no bloco `terrainBasalt` do shader). Não volte com elas.

## 2026-12-07 — Calombos de pedra no pé dos paredões

- **Sintoma:** montinhos cinza amassados com grama em cima na base das paredes.
- **Causa:** as lajes de `shared/cliffRocks.ts` saíam da parede (até `ROCK_OUT`) já a 0,15 m do pé (`FOOT_CLEAR`), sumindo em 1 m (`FOOT_FADE`).
- **Solução:** `FOOT_CLEAR` 1,2 m e `FOOT_FADE` 4,5 m: a parede encosta lisa no chão e as lajes começam mais acima. Vale para desenho e física (a mesma conta).
- **Não confundir:** a faixa cinza com manchas escuras no barranco é a textura de cascalho (40°–52°, `SLOPE_DEG` em TerrainMaterial.ts), não as lajes.

## 2026-12-07 — Faixas de água na parede dos paredões em volta do lago

- **Sintoma:** listras azuis/escuras verticais na base dos paredões que descem até a água.
- **Causa:** as rochas dos paredões (`shared/cliffRocks.ts`) abrem frestas e emendas para dentro da parede (até `ROCK_IN` + `JOINT_DEPTH`). O pé do paredão era o fundo do lago, então as frestas abriam logo acima da água e a lâmina aparecia por elas.
- **Solução:** `cliffColumn` conta o pé do paredão a partir de `seaLevel + WATER_FOOT` (0,6 m). Abaixo disso as lajes não entram na parede.
- **Atenção:** a água das nascentes pode encher um vale acima do mar; se as faixas voltarem num lago mais alto, o pé tem de usar o nível da água viva, não só o mar.

## 2026-12-07 — Nascente não solta água (servidor manda, jogo descarta)

- **Sintoma:** pinta nascente no editor e nenhuma água aparece; o chão fica como areia molhada.
- **Causa:** em dev a thread do relevo (`server/src/reliefWorker.ts`) morria ao abrir: o Worker não herda o carregador do tsx (`ERR_UNKNOWN_FILE_EXTENSION`, nem com `--import tsx` no execArgv). O servidor nunca recalculava o recorte da água (`heightmap.water`); a grade dele (`grid.sig`) ficava diferente da do cliente e `SimWaterView.apply` descartava todo `water:sync`.
- **Solução:** `server/src/relief.ts` cria o Worker em modo `eval` que chama `register()` de `tsx/esm/api` e depois importa o `.ts`.
- **Como conferir:** no console, comparar `getLiveWater().grid.sig` do cliente com o `sig` da mensagem `water:sync`. Script: `packages/server/scripts/diag-agua.ts --mapa <layer-custom.json>`.

## 2026-12-07 — "A água sumiu" logo depois de mudar código

- **Sintoma:** a água das nascentes some e só volta depois de 1–2 min.
- **Causa:** não é bug: mudar qualquer arquivo de `shared` ou `server` faz o `tsx watch` reiniciar o servidor, e a água simulada não é salva.
- **Solução:** esperar encher de novo. Avisar o usuário antes de mexer em `shared` enquanto ele testa água.

## 2026-12-07 — Paredões ao longe com faixas verdes

- **Sintoma:** paredes das montanhas distantes com listras de grama/musgo; perto ficam de pedra.
- **Causa:** a malha de longe tem 1 vértice a cada 3 m e suaviza a inclinação; o shader lê o paredão como cascalho/barranco.
- **Solução:** em `TerrainMaterial.ts`, com `TERRAIN_FAR`, `ny = pow(ny, 1.8)` (a parede conta como mais íngreme).

## 2026-12-07 — Caverna 3D da nascente

- **Pedido:** nascente sem modelo 3D. `SPRING_CAVE_OFF = true` em `shared/props.ts` (sem desenho e sem colisão).
