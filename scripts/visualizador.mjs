// Serve o visualizador (assets-src/meshy/visualizador.html) e salva as marcações sozinho.
// Uso: npm run visualizador  -> abra http://localhost:5180/visualizador.html
// POST /etiquetas grava assets-src/meshy/etiquetas.json a cada mudança, então não precisa clicar em Exportar.
// Só escuta em 127.0.0.1 (a máquina local).

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets-src', 'meshy');
const PERSONAGENS = join(RAIZ, '..', '..', 'packages', 'client', 'public', 'assets', 'personagens');
/** Personagens do jogo servidos para a vista de escala (só estes nomes). */
const PERSONAGEM_ARQUIVOS = { '/personagem.glb': 'arqueiro.glb', '/personagem-matreus.glb': 'matreus.glb' };
const PORTA = Number(process.env.PORT) || 5180;
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Leva as marcações para o jogo (scripts/preparar-meshy.mjs). Uma de cada vez; se mudar de novo no meio, roda outra. */
let preparando = false;
let pendente = false;
function prepararJogo() {
  if (preparando) {
    pendente = true;
    return;
  }
  preparando = true;
  execFile(
    process.execPath,
    [join(RAIZ, '..', '..', 'scripts', 'preparar-meshy.mjs')],
    { cwd: join(RAIZ, '..', '..') },
    (erro, saida, err) => {
      preparando = false;
      if (erro) console.error('Falha ao levar ao jogo:\n' + (err || erro.message));
      else console.log(saida.trim());
      if (pendente) {
        pendente = false;
        prepararJogo();
      }
    },
  );
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/etiquetas') {
    let corpo = '';
    for await (const pedaco of req) {
      corpo += pedaco;
      if (corpo.length > 2_000_000) {
        res.writeHead(413).end();
        return;
      }
    }
    try {
      const dados = JSON.parse(corpo);
      if (!dados || typeof dados !== 'object') throw new Error('formato');
      await writeFile(join(RAIZ, 'etiquetas.json'), JSON.stringify(dados, null, 1), 'utf8');
      prepararJogo();
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok');
    } catch {
      res.writeHead(400).end('JSON inválido');
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  // Personagem do jogo para a vista de escala do visualizador.
  if (PERSONAGEM_ARQUIVOS[url.pathname]) {
    const fluxo = createReadStream(join(PERSONAGENS, PERSONAGEM_ARQUIVOS[url.pathname]));
    fluxo.on('open', () => {
      res.writeHead(200, { 'content-type': 'model/gltf-binary' });
      fluxo.pipe(res);
    });
    fluxo.on('error', () => res.writeHead(404).end('não encontrado'));
    return;
  }
  const rel = decodeURIComponent(url.pathname === '/' ? '/visualizador.html' : url.pathname).replace(/^\/+/, '');
  const arquivo = join(RAIZ, rel);
  if (!arquivo.startsWith(RAIZ)) {
    res.writeHead(403).end();
    return;
  }
  const fluxo = createReadStream(arquivo);
  fluxo.on('open', () => {
    res.writeHead(200, {
      'content-type': TIPOS[extname(arquivo).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fluxo.pipe(res);
  });
  fluxo.on('error', () => res.writeHead(404).end('não encontrado'));
}).listen(PORTA, '127.0.0.1', () => {
  console.log(`Visualizador em http://localhost:${PORTA}/visualizador.html`);
});
