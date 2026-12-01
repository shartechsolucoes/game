// Roda `tsx watch` excluindo layer1-custom.json da vigilância de reinício.
// Sem isso, salvar no modo construtor (edita esse arquivo) derruba todo mundo da sala a cada clique em "Salvar".
// Precisa ser caminho absoluto: tsx (no Windows) não casa glob/relativo de forma confiável.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const customDataPath = join(ROOT, 'packages', 'shared', 'src', 'layer1-custom.json');

const child = spawn('npx', ['tsx', 'watch', '--exclude', `"${customDataPath}"`, 'src/index.ts'], {
  cwd: join(ROOT, 'packages', 'server'),
  stdio: 'inherit',
  shell: true,
});
child.on('exit', (code) => process.exit(code ?? 0));
