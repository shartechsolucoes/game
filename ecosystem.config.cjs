// PM2 (produção, pelo aaPanel). Uso: `npm run build` e depois `pm2 start ecosystem.config.cjs`.
// Cada camada vira um processo próprio: se um cair, os outros continuam no ar.
// No Marco 0 só existe a Camada 1. As demais ficam prontas para descomentar.
const base = {
  cwd: './packages/server',
  script: 'dist/index.js',
  instances: 1,
  exec_mode: 'fork',
  max_memory_restart: '800M',
  autorestart: true,
  time: true,
  out_file: '../../logs/out.log',
  error_file: '../../logs/error.log',
};

module.exports = {
  apps: [
    { ...base, name: 'ambar-layer-1', env: { NODE_ENV: 'production', PORT: 2601, HOST: '127.0.0.1' } },
    // { ...base, name: 'ambar-layer-2', env: { NODE_ENV: 'production', PORT: 2602, HOST: '127.0.0.1' } },
    // { ...base, name: 'ambar-layer-3', env: { NODE_ENV: 'production', PORT: 2603, HOST: '127.0.0.1' } },
    // { ...base, name: 'ambar-layer-4', env: { NODE_ENV: 'production', PORT: 2604, HOST: '127.0.0.1' } },
    // { ...base, name: 'ambar-layer-5', env: { NODE_ENV: 'production', PORT: 2605, HOST: '127.0.0.1' } },
  ],
};
