import { defineConfig, type Plugin } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Só em dev: POST /__icon?name=tree-sentinela.png grava o PNG enviado em public/assets/icons/.
 * Usado por icons.html para gerar as miniaturas do editor a partir dos modelos.
 */
function iconSaver(): Plugin {
  return {
    name: 'icon-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__icon', (req, res) => {
        const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9-]+\.png$/.test(name)) {
          res.statusCode = 400;
          res.end('nome inválido');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const dir = resolve(here, 'public/assets/icons');
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, name), Buffer.concat(chunks));
          res.end('ok');
        });
      });
    },
  };
}

export default defineConfig({
  // Lê o .env da raiz do projeto (VITE_SERVER_URL).
  envDir: '../..',
  server: { port: 5177, host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    // Duas páginas: a entrada (/) e o jogo (/jogo/).
    rollupOptions: {
      input: {
        entrada: fileURLToPath(new URL('./index.html', import.meta.url)),
        jogo: fileURLToPath(new URL('./jogo/index.html', import.meta.url)),
      },
    },
  },
  plugins: [iconSaver()],
});
