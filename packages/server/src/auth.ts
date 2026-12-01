// Contas: senha com scrypt e token assinado (HMAC) que o cliente guarda e manda ao entrar.
// O nome da conta é a chave do jogador em todas as tabelas (inventário, posição, missões).

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
export const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,14}[\p{L}\p{N}]$/u;
export const MIN_PASSWORD = 8;

/** Segredo das assinaturas: AUTH_SECRET do .env, ou um arquivo gerado uma vez (assim os tokens sobrevivem a reinícios). */
function loadSecret(): string {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  const file = fileURLToPath(new URL('../../../.auth-secret', import.meta.url));
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = randomBytes(32).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  console.warn('[auth] AUTH_SECRET não definido: gerei .auth-secret na raiz. Em produção, defina AUTH_SECRET no .env.');
  return secret;
}
let secret: string | null = null;
const getSecret = () => (secret ??= loadSecret());

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function validUsername(v: unknown): v is string {
  return typeof v === 'string' && USERNAME_RE.test(v) && !/[ _-]{2}/.test(v);
}

export function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve(`${salt.toString('hex')}:${key.toString('hex')}`),
    ),
  );
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, keyHex] = stored.split(':');
  if (!saltHex || !keyHex) return Promise.resolve(false);
  const expected = Buffer.from(keyHex, 'hex');
  return new Promise((resolve) =>
    scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, (err, key) =>
      resolve(!err && key.length === expected.length && timingSafeEqual(key, expected)),
    ),
  );
}

export function signToken(name: string): string {
  const body = b64(JSON.stringify({ n: name, e: Date.now() + TOKEN_TTL_MS }));
  return `${body}.${createHmac('sha256', getSecret()).update(body).digest('base64url')}`;
}

/** Nome da conta se o token é válido e não expirou; senão null. */
export function verifyToken(token: unknown): string | null {
  if (typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', getSecret()).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { n, e } = JSON.parse(Buffer.from(body, 'base64url').toString()) as { n?: unknown; e?: unknown };
    return typeof n === 'string' && typeof e === 'number' && e > Date.now() ? n : null;
  } catch {
    return null;
  }
}

/**
 * Administradores (podem usar o editor de mapas): nomes de conta em ADMIN_USERS, separados por vírgula.
 * Sem a lista, em desenvolvimento qualquer conta logada é admin; em produção ninguém é.
 */
export function isAdmin(name: string | null): boolean {
  if (!name) return false;
  const list = (process.env.ADMIN_USERS ?? '')
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) return process.env.NODE_ENV !== 'production';
  return list.includes(name.toLowerCase());
}

/** Nome da conta a partir do cabeçalho `Authorization: Bearer <token>`. */
export function nameFromHeader(header: unknown): string | null {
  return typeof header === 'string' && header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
}
