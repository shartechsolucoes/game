// Página de entrada (/): login ou cadastro, escolha do personagem e depois vai para o jogo (/jogo/).
// Não carrega a cena do jogo; a sessão fica no navegador (mesma origem) e o jogo a lê de lá.

import './ui/hud.css';
import './ui/tela-inicial.css';
import { existingLayer, isPlayerClass, type PlayerClass } from '@ambar/shared';
import { authHeaders, authToken, serverUrl } from './net/Network.ts';
import { previewModel } from './ui/Thumbs.ts';

const TOKEN_KEY = 'ambar.token';
const PENDING_KEY = 'ambar.pendingJoin';

const CLASS_BLURBS: Partial<Record<PlayerClass, string>> = {
  vanguard: 'Vanguarda · corpo a corpo, resistente, usa âmbar para se fortalecer. Disponível agora.',
  tracker: 'Rastreador · arqueiro, ataca de longe com o arco. Disponível agora.',
};

const form = document.getElementById('join-form') as HTMLFormElement;
const nameInput = document.getElementById('name') as HTMLInputElement;
const passwordInput = document.getElementById('password') as HTMLInputElement;
const registerBox = document.getElementById('register') as HTMLInputElement;
const joinError = document.getElementById('join-error') as HTMLParagraphElement;
const cardNome = document.getElementById('card-nome') as HTMLElement;
const authUser = document.getElementById('auth-user') as HTMLDivElement;
const authUserName = document.getElementById('auth-user-name') as HTMLElement;
const authGuest = document.getElementById('auth-guest') as HTMLDivElement;
const authFields = document.getElementById('auth-fields') as HTMLDivElement;
const classDesc = document.getElementById('class-desc') as HTMLElement;
const logoutButton = document.getElementById('logout') as HTMLButtonElement;

let accountName: string | null = null;
let chosenClass: PlayerClass = 'vanguard';

/** Mostra o formulário de login ou o nome da conta logada. */
function renderAuth() {
  authFields.hidden = accountName !== null;
  authUser.hidden = accountName === null;
  authGuest.hidden = accountName !== null;
  nameInput.required = passwordInput.required = accountName === null;
  if (accountName) authUserName.textContent = accountName;
}

function setSession(name: string | null, token = '') {
  accountName = name;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* modo privado: a sessão vale só até recarregar */
  }
  renderAuth();
}

/** Confere o token guardado e devolve o nome da conta (ou null se não há sessão válida). */
async function checkSession(): Promise<string | null> {
  if (!authToken()) return null;
  try {
    const res = await fetch(`${serverUrl()}/api/me`, {
      headers: authHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return ((await res.json()) as { name: string }).name;
    if (res.status === 401) setSession(null);
  } catch {
    /* servidor fora do ar: o jogador tenta de novo ao entrar */
  }
  return null;
}

async function fetchLastLayer(): Promise<number> {
  try {
    const res = await fetch(`${serverUrl()}/api/last-position`, { headers: authHeaders() });
    const saved = (await res.json()) as { layerId?: number } | null;
    return existingLayer(saved?.layerId);
  } catch {
    return 1;
  }
}

nameInput.addEventListener('input', () => {
  cardNome.textContent = nameInput.value.trim() || 'Explorador';
});

// Escolha do personagem: só os cartões com `data-class` (os outros estão bloqueados).
for (const tile of document.querySelectorAll<HTMLElement>('.emb-tile[data-class]')) {
  const choose = () => {
    const cls = tile.dataset.class;
    if (!isPlayerClass(cls)) return;
    chosenClass = cls;
    document.querySelectorAll('.emb-tile.sel').forEach((t) => t.classList.remove('sel'));
    tile.classList.add('sel');
    classDesc.textContent = CLASS_BLURBS[cls] ?? classDesc.textContent;
  };
  tile.addEventListener('click', choose);
  tile.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose();
    }
  });
}

// Miniaturas dos personagens (a Vanguarda mantém o desenho provisório até a miniatura ficar pronta).
previewModel('/assets/personagens/matreus.glb', 1.8, Math.PI / 2)
  .then((url) => {
    document.querySelector('.emb-tile[data-class="vanguard"] .emb-art')?.remove();
    const img = document.createElement('img');
    img.className = 'emb-art';
    img.alt = 'Vanguarda';
    img.src = url;
    document.querySelector('.emb-tile[data-class="vanguard"]')?.append(img);
  })
  .catch((err) => console.warn('Prévia do personagem não gerada', err));
previewModel('/assets/personagens/arqueiro.glb', 1.8, Math.PI / 2)
  .then((url) => {
    const img = document.createElement('img');
    img.className = 'emb-art';
    img.alt = 'Rastreador';
    img.src = url;
    document.querySelector('.emb-tile[data-class="tracker"]')?.append(img);
  })
  .catch((err) => console.warn('Prévia do arqueiro não gerada', err));

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const button = form.querySelector<HTMLButtonElement>('button.emb-jogar');
  if (button) button.disabled = true;
  joinError.textContent = '';

  void (async () => {
    let name = accountName;
    if (!name) {
      try {
        const res = await fetch(`${serverUrl()}/api/${registerBox.checked ? 'register' : 'login'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: nameInput.value.trim(), password: passwordInput.value }),
        });
        const data = (await res.json().catch(() => ({}))) as { name?: string; token?: string; error?: string };
        if (!res.ok || !data.name || !data.token) {
          joinError.textContent = data.error ?? 'Não foi possível entrar.';
          if (button) button.disabled = false;
          return;
        }
        setSession(data.name, data.token);
        name = data.name;
        passwordInput.value = '';
      } catch {
        joinError.textContent = 'Não foi possível conectar ao servidor. Ele está rodando?';
        if (button) button.disabled = false;
        return;
      }
    }
    // Abre na camada onde o jogador parou; o jogo lê este recado ao abrir.
    const layerId = await fetchLastLayer();
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify({ name, playerClass: chosenClass, layerId }));
    } catch {
      /* sem armazenamento: o jogo entra na camada inicial */
    }
    location.href = '/jogo/';
  })();
});

logoutButton.addEventListener('click', () => {
  setSession(null);
  location.reload();
});

accountName = await checkSession();
renderAuth();
