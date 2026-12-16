// Página HTML com as contas cadastradas (/admin/users). Só monta o texto; os dados vêm de listAccounts().

import type { AccountRow } from './db.ts';

const TZ = 'America/Sao_Paulo';
const DAY_MS = 24 * 3600 * 1000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (d: Date | null) => (d ? d.toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) : '—');
/** Dia no fuso de São Paulo, no formato AAAA-MM-DD (para comparar "hoje"). */
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });

export function renderUsersPage(accounts: AccountRow[], now = new Date()): string {
  const today = dayKey(now);
  const weekAgo = now.getTime() - 7 * DAY_MS;
  const dayAgo = now.getTime() - DAY_MS;

  const total = accounts.length;
  const createdToday = accounts.filter((a) => dayKey(a.createdAt) === today).length;
  const createdWeek = accounts.filter((a) => a.createdAt.getTime() >= weekAgo).length;
  const seenDay = accounts.filter((a) => a.lastSeen && a.lastSeen.getTime() >= dayAgo).length;

  const rows = accounts
    .map(
      (a) =>
        `<tr><td>${esc(a.username)}</td><td>${fmt(a.createdAt)}</td><td>${fmt(a.lastSeen)}</td><td>${a.layerId ?? '—'}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Âmbar — Usuários</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #15110d; color: #f1e6d4; }
  h1 { font-size: 20px; margin: 0 0 16px; }
  .cards { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 20px; }
  .card { background: #241c15; border: 1px solid #3d3026; border-radius: 8px; padding: 12px 16px; min-width: 160px; }
  .card b { display: block; font-size: 26px; color: #e0a54a; }
  .card span { font-size: 13px; opacity: 0.8; }
  input { background: #241c15; color: #f1e6d4; border: 1px solid #3d3026; border-radius: 6px; padding: 8px 10px; width: 260px; margin-bottom: 12px; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #3d3026; }
  th { position: sticky; top: 0; background: #15110d; color: #e0a54a; font-weight: 600; }
  tr:hover td { background: #1f1812; }
  .note { font-size: 12px; opacity: 0.7; margin-top: 12px; }
</style>
</head>
<body>
<h1>Contas cadastradas</h1>
<div class="cards">
  <div class="card"><b>${total}</b><span>contas no total</span></div>
  <div class="card"><b>${createdWeek}</b><span>criadas nos últimos 7 dias</span></div>
  <div class="card"><b>${createdToday}</b><span>criadas hoje</span></div>
  <div class="card"><b>${seenDay}</b><span>no mundo nas últimas 24 h (aprox.)</span></div>
</div>
<input id="busca" type="search" placeholder="Buscar usuário">
<table>
<thead><tr><th>Usuário</th><th>Criado em</th><th>Última posição salva</th><th>Camada</th></tr></thead>
<tbody id="lista">${rows}</tbody>
</table>
<p class="note">Horários em São Paulo. A posição é salva a cada 10 s enquanto o jogador está no mundo e ao sair, então mostra quando ele jogou pela última vez. Quem ficou parado pode aparecer mais antigo, e o banco não guarda registro de login.</p>
<script>
  const busca = document.getElementById('busca');
  busca.addEventListener('input', () => {
    const q = busca.value.trim().toLowerCase();
    for (const tr of document.querySelectorAll('#lista tr')) {
      tr.hidden = q !== '' && !tr.cells[0].textContent.toLowerCase().includes(q);
    }
  });
</script>
</body>
</html>`;
}
