# Oriark: Gênese de Mundos

FPS online para navegador ambientado num arquipélago em guerra, com dinossauros e criaturas místicas. A história está em HISTORIA.md.
Este repositório está no **Marco 0**: base multiplayer jogável na Camada 1 (Grutas de Fungos).

## Requisitos

- Node.js 20 ou mais novo (recomendado: LTS atual)
- Navegador com WebGL2 (Chrome, Edge, Firefox)

## Rodar localmente

```bash
npm install
cp .env.example .env      # no Windows: copy .env.example .env
npm run assets            # baixa as texturas CC0 (uma vez; precisa de internet)
npm run dev
```

- Jogo: http://localhost:5173 (abra duas abas para ver dois jogadores)
- Saúde do servidor: http://localhost:2567/health
- Painel admin: http://localhost:2567/monitor (usuário e senha do `.env`)

Controles: **WASD** mover · **Espaço** pular · **Shift** correr · clique para travar o mouse · **Esc** solta.

Sem `npm run assets` o jogo funciona com cores lisas no lugar das texturas.

## Scripts

| Comando              | Faz                                                                            |
| -------------------- | ------------------------------------------------------------------------------ |
| `npm run dev`        | Servidor e cliente juntos, com recarga automática                              |
| `npm run build`      | Checagem de tipos + build de produção                                          |
| `npm run start`      | Inicia o servidor compilado (`packages/server/dist`)                           |
| `npm run lint`       | ESLint                                                                         |
| `npm run format`     | Prettier                                                                       |
| `npm run assets`     | Baixa texturas PBR CC0 do Poly Haven                                           |
| `npm run test:smoke` | Teste com 2 jogadores e tentativas de trapaça (servidor precisa estar rodando) |

## Estrutura

```
packages/
  shared/   constantes, mensagens, layout da camada e física de movimento (usados pelos dois lados)
  server/   Colyseus: sala por camada, servidor autoritativo, /health e /monitor
  client/   Vite + Babylon.js: cena, câmera FPS, previsão/reconciliação, HUD em HTML/CSS
scripts/    download de assets
```

### Como o multiplayer funciona

1. O cliente envia só **inputs** (teclas, direção da câmera, duração do passo), 60 por segundo.
2. O servidor roda a **mesma física** (`shared/movement.ts`) e decide a posição real.
3. O cliente **prevê** o próprio movimento na hora e, quando o servidor responde, **reconcilia**: volta para a posição oficial e reaplica os inputs ainda não confirmados.
4. Os outros jogadores são desenhados **100 ms no passado**, interpolando entre atualizações.
5. Anti-trapaça: o servidor nunca simula mais tempo do que passou de verdade (`MAX_INPUT_BUDGET`), limita mensagens por segundo e descarta inputs malformados.

## Texturas

`npm run assets` baixa texturas CC0 (uso livre, inclusive comercial) do [Poly Haven](https://polyhaven.com) para
`packages/client/public/assets/camada1/textures/`, com créditos em `manifest.json`.
Para trocar uma textura, edite a lista `SLOTS` em `scripts/download-assets.mjs` e rode o comando de novo.

## Publicar no aaPanel

1. **Build** no servidor: `npm ci && npm run build`.
2. **Servidor de jogo (PM2):** no gerenciador Node/PM2 do aaPanel, ou pelo terminal:
   ```bash
   pm2 start ecosystem.config.cjs && pm2 save
   ```
   O processo `ambar-layer-1` escuta em `127.0.0.1:2601` (só acessível pelo Nginx).
3. **Cliente (site estático):** crie o site `jogo.seudominio.com.br` apontando para `packages/client/dist`.
   Antes do build, defina no `.env`: `VITE_SERVER_URL=https://servidor.seudominio.com.br`.
4. **Proxy do servidor:** crie o site `servidor.seudominio.com.br` e use este bloco no Nginx:

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:2601;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_read_timeout 3600s;
   }
   ```

5. **SSL:** ative Let's Encrypt nos dois sites (o navegador exige `wss://` em páginas `https`).
6. **Firewall:** libere só 80 e 443. Restrinja `/monitor` por IP no Nginx, se possível.

## Próximos marcos

Ver `CLAUDE.md`, seção 12.
