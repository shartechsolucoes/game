import { lockPointer } from './ui/pointerLock.ts';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import './ui/hud.css';
import './ui/hud-pedra.css';
import './ui/tela-inicial.css';
import {
  CLASS_DEFS,
  MERCHANT_INTERACT_RADIUS,
  PICKUP_INTERACT_RADIUS,
  setLayerCustom,
  existingLayer,
  isWorldLayer,
  WORLD_BLOCKED_TOOLS,
  type WorldEdit,
  type WorldInfo,
  isPlayerClass,
  type PlayerClass,
  PLAYER_HEIGHT,
  SPELLS,
  type SpellDef,
} from '@ambar/shared';
import { loadCharacterTemplate } from './game/CharacterModel.ts';
import { previewModel } from './ui/Thumbs.ts';
import { createGame } from './game/Engine.ts';
import { Editor, type EditorTool } from './game/Editor.ts';
import { Effects } from './game/Effects.ts';
import { SpellEffects } from './game/Spells.ts';
import { CombatFeedback } from './game/CombatFeedback.ts';
import { Toolbar } from './ui/Toolbar.ts';
import { InventoryPanel, type InventoryTab } from './ui/InventoryPanel.ts';
import { buildLevel1, drawnFloorAt } from './game/Level1.ts';
import { WaterEffects } from './game/WaterEffects.ts';
import { Footprints } from './game/Footprints.ts';
import { BiomeParticles } from './game/BiomeParticles.ts';
import { SimWaterView } from './game/SimWater.ts';
import { refreshTrails } from './game/Trails.ts';
import { PlayerController, SIM_STEP } from './game/PlayerController.ts';
import { setGrassBenders } from './game/Grass.ts';
import { RemoteCreatures } from './game/RemoteCreatures.ts';
import { RemotePickups } from './game/RemotePickups.ts';
import { RemotePlayers, isAllyOf } from './game/RemotePlayers.ts';
import { Network, authHeaders, authToken, serverUrl, type NetPlayer } from './net/Network.ts';
import { StonePanel } from './ui/StonePanel.ts';
import { EditorPanel } from './ui/EditorPanel.ts';
import type { TreeKind } from './game/Trees.ts';
import { underFactor } from './game/UnderAtmosphere.ts';
import { Hud } from './ui/Hud.ts';
import type { MinimapPlayer } from './ui/Minimap.ts';
import { RaidBanner } from './ui/RaidBanner.ts';
import { ShopUI } from './ui/ShopUI.ts';
import { SettingsMenu } from './ui/SettingsMenu.ts';
import { sound } from './game/Sound.ts';
import { GraphicsApplier, loadSettings, sanitizeSettings, saveSettings, type GameSettings } from './game/Settings.ts';

const LAYER_LABELS: Record<number, string> = {
  1: 'Camada 1 · Ilha Esmeralda',
  2: 'Camada 2 · Subterra',
};

interface PendingJoin {
  name: string;
  playerClass: PlayerClass;
  layerId: number;
  fromLayer?: number;
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const joinScreen = document.getElementById('join') as HTMLDivElement;
const form = document.getElementById('join-form') as HTMLFormElement;
const nameInput = document.getElementById('name') as HTMLInputElement;
const joinError = document.getElementById('join-error') as HTMLParagraphElement;
const passwordInput = document.getElementById('password') as HTMLInputElement;
const registerBox = document.getElementById('register') as HTMLInputElement;
const authFields = document.getElementById('auth-fields') as HTMLDivElement;
const authUser = document.getElementById('auth-user') as HTMLDivElement;
const authUserName = document.getElementById('auth-user-name') as HTMLElement;
const authGuest = document.getElementById('auth-guest') as HTMLDivElement;
const cardNome = document.getElementById('card-nome') as HTMLElement;
nameInput.addEventListener('input', () => {
  cardNome.textContent = nameInput.value.trim() || 'Explorador';
});

// Prévia 3D do personagem na tela inicial: renderiza o modelo da Vanguarda (matreus) e troca o desenho SVG pela imagem.
// Enquanto carrega, a Vanguarda não mostra o desenho antigo: a miniatura entra quando pronta.
document.querySelector('.emb-tile[data-class="vanguard"] .emb-art')?.remove();
previewModel('/assets/personagens/matreus.glb', 1.8, Math.PI / 2)
  .then((url) => {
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

// Escolha da classe na tela inicial: só os cartões com `data-class` (os outros ainda estão bloqueados).
const CLASS_BLURBS: Partial<Record<PlayerClass, string>> = {
  vanguard: 'Vanguarda · corpo a corpo, resistente, usa âmbar para se fortalecer. Disponível agora.',
  tracker: 'Rastreador · arqueiro, ataca de longe com o arco. Disponível agora.',
};
const classInput = document.getElementById('player-class') as HTMLInputElement;
const classDesc = document.getElementById('class-desc') as HTMLElement;
for (const tile of document.querySelectorAll<HTMLElement>('.emb-tile[data-class]')) {
  const choose = () => {
    const cls = tile.dataset.class;
    if (!isPlayerClass(cls)) return;
    document.querySelectorAll('.emb-tile.sel').forEach((t) => t.classList.remove('sel'));
    tile.classList.add('sel');
    classInput.value = cls;
    classDesc.textContent = CLASS_BLURBS[cls] ?? CLASS_DEFS[cls].name;
  };
  tile.addEventListener('click', choose);
  tile.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose();
    }
  });
}

// Conta: o token fica no navegador; o servidor confere em toda conexão.
const TOKEN_KEY = 'ambar.token';
let accountName: string | null = null;
/** Há um convite de equipe esperando resposta (Y/N). */
let pendingInvite = false;
/** Só administradores abrem o editor de mapas (o servidor confere de novo em cada chamada). */
let isAdmin = false;

/** Mostra o formulário de login ou o nome da conta logada. */
function renderAuth() {
  authFields.hidden = accountName !== null;
  authUser.hidden = accountName === null;
  authGuest.hidden = accountName !== null;
  nameInput.required = passwordInput.required = accountName === null;
  if (accountName) {
    authUserName.textContent = accountName;
    cardNome.textContent = accountName;
  }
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
    const res = await fetch(`${serverUrl()}/api/me`, { headers: authHeaders() });
    if (res.ok) {
      const me = (await res.json()) as { name: string; admin?: boolean };
      isAdmin = me.admin === true;
      return me.name;
    }
    if (res.status === 401) setSession(null);
  } catch {
    /* servidor fora do ar: tenta de novo ao entrar */
  }
  return null;
}
const interactHint = document.getElementById('interact-hint') as HTMLDivElement;
const transitionOverlay = document.getElementById('transition-overlay') as HTMLDivElement;

// Veio de um portal: troca de camada automaticamente, sem passar pela tela de entrada.
const pendingJoin = readPendingJoin();
const initialLayerId = existingLayer(pendingJoin?.layerId);

/** Estamos no mundo de um jogador (e não na ilha principal)? */
const inWorld = isWorldLayer(initialLayerId);
let world: (WorldInfo & { canBuild: boolean; rev: number }) | null = null;
/** Quem abre o editor: o dono no mundo dele, administradores na ilha. O servidor confere de novo. */
const canBuild = () => (inWorld ? world?.canBuild === true : isAdmin);

// O mapa da Camada 1 mora no banco: busca antes de montar a cena (sem resposta, fica o JSON embutido).
try {
  if (inWorld) {
    const res = await fetch(`${serverUrl()}/api/world/${initialLayerId}`, { headers: authHeaders() });
    if (res.ok) {
      const { custom, ...info } = await res.json();
      setLayerCustom(initialLayerId, custom);
      world = info;
    }
  } else {
    const res = await fetch(`${serverUrl()}/api/layer-custom/${initialLayerId}`);
    if (res.ok) setLayerCustom(initialLayerId, await res.json());
  }
} catch {
  console.warn('Mapa do servidor indisponível; usando o embutido.');
}

// A cena carrega já na tela de entrada, como fundo (ou direto na camada, se veio de um portal).
const { engine, scene, camera, backend } = await createGame(canvas);
console.info(`Gráficos: ${backend}`);
if (import.meta.env.DEV) (window as unknown as { __scene: unknown }).__scene = scene;
const level = buildLevel1(scene, initialLayerId);
const openAir = initialLayerId === 1 || inWorld;
if (import.meta.env.DEV) (window as unknown as { __level: unknown }).__level = level;
// Trilhas de terra do editor (só visual).
refreshTrails(scene, level);
// Anéis e respingos onde há água: rios e lagos simulados, o mar e os vales cheios da Camada 1.
// Camada 1: nascentes, rios e lagos simulados no servidor (shared/waterSim.ts), desenhados em volta da câmera.
const simWater = initialLayerId === 1 ? new SimWaterView(scene, level, camera) : null;
// Com a água simulada, os anéis e respingos viram ondas dela (simWater.ripples).
const waterEffects = openAir ? new WaterEffects(scene, level, simWater?.ripples) : null;
const selfWaterKey = {};
// Camada 1: pegadas que somem aos poucos na areia e na neve, e neve e areia soprando no ar desses biomas.
const footprints = openAir ? new Footprints(scene, level, drawnFloorAt) : null;
const biomeParticles = initialLayerId === 1 ? new BiomeParticles(scene) : null;
const hud = new Hud(level, initialLayerId);
// Clique no mapa inteiro (M) teletransporta, só para administradores (o servidor confere de novo).
hud.onMapPick = (x, z) => {
  if (isAdmin && joined) net.teleport(x, z);
};
// Modelo de cada classe: a Vanguarda é o matreus (guerreiro com combos), o Rastreador é o arqueiro;
// as outras usam o mago até ganharem o próprio.
const [mageTemplate, archerTemplate, matreusTemplate] = await Promise.all([
  loadCharacterTemplate(scene, '/assets/camada1/models/mage.glb'),
  loadCharacterTemplate(scene, '/assets/personagens/arqueiro.glb'),
  loadCharacterTemplate(scene, '/assets/personagens/matreus.glb'),
]);
const templateFor = (playerClass: string) =>
  (playerClass === 'vanguard' ? matreusTemplate : playerClass === 'tracker' ? archerTemplate : null) ?? mageTemplate;
const remotes = new RemotePlayers(scene, templateFor, inWorld);
const creatures = new RemoteCreatures(scene);
const pickups = new RemotePickups(scene);
const net = new Network();
const player = new PlayerController(canvas, camera, level, (locked) => hud.setLocked(locked), mageTemplate);
if (import.meta.env.DEV) (window as unknown as { __player: PlayerController }).__player = player;
// Em dev, `window.__net.teleport(x, z)` leva o administrador a um ponto (o mesmo do teletransporte pelo mapa).
if (import.meta.env.DEV) (window as unknown as { __net: Network }).__net = net;
if (openAir) player.visualFloor = drawnFloorAt; // pés no chão desenhado (só visual)
const merchantChamber = level.rooms.find((c) => c.feature === 'merchant');

// Configurações (F10): aplicadas já na tela de entrada e salvas no navegador.
const settings = loadSettings();
const graphics = new GraphicsApplier(engine, scene, camera);
const statsLine = document.getElementById('ping')?.parentElement ?? null;
statsLine?.append(` · ${backend === 'webgpu' ? 'WebGPU' : 'WebGL'}`);
let settingsUser = ''; // dono das configurações: definido ao entrar; antes disso só vale o cache local
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const applySettings = (s: GameSettings) => {
  sound.setVolume(s.volume);
  graphics.apply(s);
  player.sensitivity = s.sensitivity;
  if (statsLine) statsLine.hidden = !s.showStats;
  saveSettings(s);
  if (!settingsUser) return;
  // Configurações são por jogador: grava no servidor (com atraso, para não enviar a cada pixel do slider).
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void fetch(`${serverUrl()}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(s),
    }).catch(() => undefined);
  }, 600);
};
/** Busca as configurações do jogador no servidor e passa a salvar nelas. */
async function syncUserSettings(name: string) {
  try {
    const res = await fetch(`${serverUrl()}/api/settings`, { headers: authHeaders() });
    const saved = (await res.json()) as Partial<GameSettings> | null;
    if (saved) {
      Object.assign(settings, sanitizeSettings(saved));
      settingsMenu.refresh();
    }
  } catch {
    // servidor sem banco: fica com o cache local
  }
  graphics.apply(settings);
  player.sensitivity = settings.sensitivity;
  if (statsLine) statsLine.hidden = !settings.showStats;
  saveSettings(settings);
  settingsUser = name; // só depois de carregar, para não sobrescrever as salvas com o cache de outro jogador
}
applySettings(settings);
const closeSettings = () => {
  settingsMenu.close();
  if (joined && selfAlive && !editor?.active) {
    canvas.focus();
    lockPointer(canvas);
  }
};
const openSettings = () => {
  settingsMenu.open();
  document.exitPointerLock();
};
const settingsMenu = new SettingsMenu(settings, applySettings, closeSettings, openSettings);

// Modo construtor (dev): só disponível na Camada 1 por enquanto.
const closeToolMenu = () => {
  editorPanel.closeMenu();
  canvas.focus();
  lockPointer(canvas);
};
window.addEventListener('keyup', (e) => {
  if (e.code !== 'AltLeft' && e.code !== 'AltRight') return;
  if (!editor?.active || editorPanel.menuOpen || editorPanel.contextOpen) return;
  e.preventDefault();
  canvas.focus();
  lockPointer(canvas);
});
const editorPanel = new EditorPanel((choice) => {
  if (choice && editor) {
    editor.setTool(choice.tool);
    // Botões dos modelos do Meshy já trazem o tipo: coloca direto, sem seletor.
    if (choice.kind && choice.tool === 'tree') editor.setTreeKind(choice.kind as TreeKind);
    if (choice.kind && choice.tool === 'prop') editor.setPropKind(choice.kind);
    if (choice.kind && choice.tool === 'creature') editor.setCreatureKind(choice.kind);
    if (choice.tool === 'trail')
      editor.setTrailStyle(choice.kind === 'stone' || choice.kind === 'wheat' ? choice.kind : 'dirt');
    if (choice.kind && choice.tool === 'pickup') editor.setPickupKind(choice.kind);
    if (choice.kind && choice.tool === 'portal') editor.setPortalTarget(Number(choice.kind));
    editorPanel.setActive(choice.tool, choice.kind);
  }
  // Escolha pelo menu de baixo: troca a ferramenta e deixa o cursor solto até soltar o Alt.
  if (choice?.stay) {
    editorPanel.closeMenu();
    return;
  }
  closeToolMenu();
});
// Camada 1: o mapa não tem tipo de chão, mas a pintura (cor do chão e água) vale lá também.
editorPanel.setPaintAvailable(!!level.heightmap?.surface || openAir);
if (inWorld) editorPanel.setBlocked(WORLD_BLOCKED_TOOLS, true);
const toolbar = new Toolbar((tool) => {
  player.setTool(tool === 'axe' || tool === 'pick' || tool === 'hammer' ? tool : null);
  canvas.focus();
});
let pickHintShown = false;
let hammerHintShown = false;
const closeInventory = () => {
  inventoryPanel.close();
  canvas.focus();
  lockPointer(canvas);
};
/** Abre a janela do inventário numa aba (Tab: itens; M: mapa). O mouse fica livre enquanto ela está aberta. */
const openInventory = (tab: InventoryTab) => {
  if (!joined || !selfAlive || editor?.active || shopOpen) return;
  inventoryPanel.setPlayer(selfState);
  inventoryPanel.open(tab);
  net.getInventory();
  document.exitPointerLock();
};
const inventoryPanel = new InventoryPanel(closeInventory, (open) => {
  // Aba Mapa: o canvas do mapa do mundo vai para dentro do inventário; o HUD só desenha com o mapa "aberto".
  if (open !== hud.worldMapOpen) hud.toggleWorldMap();
});
// Retorno do combate: arcos, impactos, lascas, mira, marca de acerto e sons (só visual).
const combat = new CombatFeedback(
  scene,
  camera,
  level,
  { enemies: () => remotes.enemies(), creatures: () => creatures.bodies() },
  {
    cave: () => underFactor(),
    splash: waterEffects ? (x, z, power) => waterEffects.splashAt(x, z, power) : undefined,
  },
);
remotes.onSwing = (x, y, z, yaw, pitch, side) => combat.remoteSwing(x, y, z, yaw, pitch, side);
const effects = new Effects(scene, level, combat.fx);
const spellFx = new SpellEffects(scene, combat.fx);
if (import.meta.env.DEV) (window as unknown as { __combat: CombatFeedback }).__combat = combat;
if (import.meta.env.DEV) (window as unknown as { __effects: Effects }).__effects = effects;
const editor = new Editor(scene, initialLayerId, level, (t) => editorPanel.setStatus(t));

/** Liga/desliga o editor (tecla F2 ou botão na tela). Só quem pode construir. */
function toggleEditor() {
  if (!editor) return;
  if (!joined || !canBuild()) return;
  const on = editor.toggle();
  editorPanel.show(on);
  if (on) {
    editorPanel.openMenu(editor.tool);
    document.exitPointerLock();
  }
}

// Botão do editor para teclados sem F2. Aparece só para quem pode construir.
const editorButton = document.createElement('button');
editorButton.type = 'button';
editorButton.className = 'editor-toggle';
editorButton.title = 'Editor de mapas (F2)';
editorButton.textContent = 'Editor (F2)';
editorButton.hidden = true;
editorButton.addEventListener('click', () => toggleEditor());
document.body.append(editorButton);
// Conferido a cada meio segundo: entrar, trocar de mundo ou perder a permissão mudam o botão.
setInterval(() => {
  editorButton.hidden = !(joined && canBuild());
}, 500);
// Defesas: o que o jogador comprou no mercador menos o que já está colocado (sem compra conhecida, não bloqueia).
let defenseOwned: { guarda: number; torre: number } | null = null;
editorPanel.setDefenseStock((kind) =>
  defenseOwned ? { owned: defenseOwned[kind], placed: editor.placedCount(kind) } : null,
);
editorPanel.onTrailRoad = (opts) => editor.setTrailRoad(opts);
// Só em dev: acesso ao editor pelo console, para medir e depurar.
if (import.meta.env.DEV) (window as unknown as { __editor?: Editor }).__editor = editor;
if (import.meta.env.DEV) (window as unknown as { __editor: Editor }).__editor = editor;
// Painel da Ponte de pedra e da Escada de pedra (opções, prévia e Gravar).
const stonePanel = new StonePanel(
  (patch) => editor.setStoneOptions(patch),
  () => editor.confirmStone(),
  () => editor.cancelStone(),
);
editor.stone.onView = (view) => stonePanel.render(view);

let joined = false;
let selfAlive = true;
/** Último estado do próprio jogador, para checar recarga e energia antes de conjurar. */
let selfState: NetPlayer | null = null;

/** Magia já pedida e ainda saindo da mão (até quando, performance.now), para a tecla repetida não conjurar duas vezes. */
const castingUntil = new Map<number, number>();

/**
 * Conjura a magia se a recarga acabou e há energia. O pedido sai quando a mão se estende, com a mira daquele instante;
 * o efeito volta pelo servidor.
 */
function castSpell(spell: SpellDef) {
  if (!selfState || !joined || !selfAlive) return;
  const readyAts = [selfState.spell1ReadyAt, selfState.spell2ReadyAt, selfState.spell3ReadyAt, selfState.spell4ReadyAt];
  if (Date.now() < readyAts[spell.slot - 1] || selfState.energy < spell.energyCost) return;
  if (performance.now() < (castingUntil.get(spell.slot) ?? 0)) return;
  castingUntil.set(spell.slot, performance.now() + 500);
  player.playAction(spell.anim, () => {
    if (!joined || !selfAlive) return;
    const aim = combat.aimFromEyes(player.getPosition(), player.getMotion(), player.getAim());
    net.sendSpell(spell.slot, aim.yaw, aim.pitch);
    combat.localSpell(spell);
  });
}

/** Arremessa uma pedra: ela sai quando a mão solta, com a mira daquele instante. */
function throwRock() {
  player.playAction('throw', () => {
    if (!joined || !selfAlive) return;
    const aim = player.getAim();
    net.sendThrow(aim.yaw, aim.pitch);
    combat.localThrow();
  });
}

/** Golpe de machado: o pedido, o arco e o som saem juntos quando a lâmina atravessa a frente. */
function swingAxe() {
  player.playAttack((side) => {
    if (!joined || !selfAlive) return;
    const aim = player.getAim();
    net.sendAttack(aim.yaw, aim.pitch, 'axe');
    combat.localSwing(player.getPosition(), aim.yaw, aim.pitch, !player.isThirdPerson(), side);
  });
}
let accumulator = 0;
let ambientCave: boolean | null = null;
// O navegador só libera o áudio depois de um gesto do jogador.
window.addEventListener('pointerdown', () => sound.unlock());
window.addEventListener('keydown', () => sound.unlock());
let idleAngle = 0;
let nearMerchant = false;
let shopOpen = false;

const raidBanner = new RaidBanner();
const shop = new ShopUI(
  (itemKey) => net.sendTrade(itemKey, 'buy', 1),
  (itemKey) => net.sendTrade(itemKey, 'sell', 1),
  () => {
    shopOpen = false;
    if (joined && selfAlive) {
      canvas.focus();
      lockPointer(canvas);
    }
  },
  (action, layerId) => (action === 'buy' ? net.buyWorld() : net.enterWorld(layerId)),
  (input) => net.sendWorldGuest(input),
  (op) => net.sendWorldDefense(op),
  (layerId) => net.invadeWorld(layerId),
);

engine.runRenderLoop(() => {
  // Som ambiente: caverna na Subterra, superfície no resto.
  {
    const cave = underFactor() > 0.4;
    if (cave !== ambientCave) {
      ambientCave = cave;
      sound.setAmbient(cave ? 'cave' : 'surface');
    }
  }
  const dt = Math.min(engine.getDeltaTime() / 1000, 0.25);

  if (joined) {
    if (selfAlive) {
      // Simulação em passo fixo; a câmera interpola entre passos.
      accumulator += dt;
      while (accumulator >= SIM_STEP) {
        const input = player.step();
        if (input) net.sendInput(input);
        accumulator -= SIM_STEP;
      }
      player.updateCamera(accumulator / SIM_STEP);
    }
    remotes.update();
    creatures.update(dt, player.getPosition());
    pickups.update(dt, player.getPosition());

    const pos = player.getPosition();
    setGrassBenders([pos, ...remotes.positions(), ...creatures.positions()]);
    if (waterEffects) {
      if (selfAlive) waterEffects.track(selfWaterKey, pos.x, pos.y, pos.z, dt);
      for (const p of remotes.positions()) waterEffects.track(p, p.x, p.y - PLAYER_HEIGHT / 2, p.z, dt);
      waterEffects.update(dt);
    }
    if (footprints) {
      if (selfAlive) footprints.track(selfWaterKey, pos.x, pos.y, pos.z, selfState?.playerClass);
      for (const { pos: p, playerClass } of remotes.walkers())
        footprints.track(p, p.x, p.y - PLAYER_HEIGHT / 2, p.z, playerClass);
      footprints.update(dt);
    }
    biomeParticles?.update(dt, pos.x, pos.y, pos.z);
    combat.update(
      dt,
      pos,
      player.getMotion(),
      player.getAim(),
      toolbar.current,
      selfAlive && player.locked && !editor?.active,
    );
    if (merchantChamber) {
      nearMerchant = Math.hypot(pos.x - merchantChamber.x, pos.z - merchantChamber.z) <= MERCHANT_INTERACT_RADIUS;
    }
    interactHint.hidden = !nearMerchant || shopOpen || !selfAlive;

    if (editor) {
      // A mira do editor sai da câmera: é o ponto sob a cruz da tela, também em terceira pessoa.
      const look = camera.getDirection(Vector3.Forward());
      editor.update(pos, camera.globalPosition, look);
    }
  } else {
    // Câmera girando devagar atrás da tela de entrada
    idleAngle += dt * 0.05;
    camera.position.set(0, 2.2, 0);
    camera.rotation.set(0.05, idleAngle, 0);
    biomeParticles?.update(dt, 0, 0.6, 0);
  }

  scene.render();
});

setInterval(() => {
  const fps = engine.getFps();
  hud.setFps(fps);
  if (joined) graphics.adapt(fps, settings);
}, 500);

// Ataque (botão esquerdo) e arremesso (botão direito): só valem com o mouse travado, vivo e já na partida.
// No modo construtor, clique esquerdo/direito e as teclas 1-3 são redirecionados para o editor.
window.addEventListener('mouseup', () => editor?.setPainting(false));
canvas.addEventListener('mousedown', (e) => {
  if (!joined || !selfAlive) return;
  if (editor?.active) {
    if (e.button === 0) {
      editor.place();
      editor.setPainting(true);
    }
    return;
  }
  if (e.button === 2 && player.locked) {
    // Botão direito: arremessa uma pedra.
    throwRock();
    return;
  }
  if (e.button !== 0 || !player.locked) return;
  // Selecionar: mãos livres, o clique não age.
  if (toolbar.current === 'select') return;
  // O clique esquerdo usa a ferramenta escolhida na barra.
  if (toolbar.current === 'rock') {
    throwRock();
    return;
  }
  if (toolbar.current === 'axe') {
    swingAxe();
    return;
  }
  if (toolbar.current === 'pick' && !pickHintShown) {
    pickHintShown = true;
    hud.addKill('Picareta: ainda não há minérios no mapa para quebrar.');
  } else if (toolbar.current === 'hammer' && !hammerHintShown) {
    hammerHintShown = true;
    hud.addKill('Martelo: a construção de vilas ainda não chegou.');
  }
  player.playAttack();
});
// Roda do mouse no modo construtor: muda o tamanho dos próximos itens.
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!editor?.active || editorPanel.menuOpen) {
      if (!editor?.active && player.locked) toolbar.cycle(e.deltaY > 0 ? 1 : -1);
      return;
    }
    e.preventDefault();
    editor.changeSize(e.deltaY < 0 ? 1 : -1);
  },
  { passive: false },
);
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!editor?.active || editorPanel.menuOpen || editorPanel.contextOpen) return;
  const menu = editor.selectNearest();
  if (!menu) return;
  editorPanel.openContext(
    menu,
    (id) => editor.act(id),
    () => {
      editor.releaseSelection();
      canvas.focus();
      lockPointer(canvas);
    },
  );
  document.exitPointerLock();
});

const EDITOR_TOOL_KEYS: Record<string, EditorTool> = {
  Digit1: 'rock',
  Digit2: 'pillar',
  Digit3: 'mushroom',
  Digit4: 'tree',
  Digit5: 'grass',
  Digit6: 'path',
  Digit7: 'island',
  Digit8: 'raise',
  Digit9: 'lower',
  Digit0: 'pieceStairs',
  Minus: 'pickup',
  Equal: 'prop',
  KeyL: 'light',
  KeyP: 'portal',
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' && !e.repeat) {
    // M abre a janela do inventário na aba Mapa (e fecha se já está nela).
    if (inventoryPanel.isOpen && inventoryPanel.currentTab === 'map') closeInventory();
    else if (inventoryPanel.isOpen) inventoryPanel.showTab('map');
    else openInventory('map');
    return;
  }
  if (e.code === 'F10' || (e.code === 'Escape' && settingsMenu.isOpen)) {
    e.preventDefault();
    if (settingsMenu.isOpen) {
      closeSettings();
    } else {
      openSettings();
    }
    return;
  }
  if (settingsMenu.isOpen) return;
  if (e.code === 'Escape' && editorPanel.contextOpen) {
    editorPanel.closeContext(() => {
      editor.releaseSelection();
      canvas.focus();
      lockPointer(canvas);
    });
    return;
  }
  if (e.code === 'Escape' && inventoryPanel.isOpen) {
    closeInventory();
    return;
  }
  if (e.code === 'Tab') {
    // Tab é do inventário: sem isso o navegador passa o foco para outro elemento.
    e.preventDefault();
    if (e.repeat) return;
    if (inventoryPanel.isOpen) {
      closeInventory();
      return;
    }
    openInventory('inventory');
    return;
  }
  if (e.code === 'F3') {
    // Teletransporte de administrador: digita "x, z" (metros) e vai para lá.
    e.preventDefault();
    if (!isAdmin || !joined) return;
    const answer = window.prompt('Teletransporte (x, z em metros, ex.: -49, -372):', '');
    const [x, z] = (answer ?? '')
      .split(/[ ,;]+/)
      .filter(Boolean)
      .map(Number);
    if (Number.isFinite(x) && Number.isFinite(z)) net.teleport(x, z);
    return;
  }
  if (e.code === 'F2') {
    e.preventDefault();
    toggleEditor();
    return;
  }
  if (editor?.active) {
    if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      editor.undo();
      return;
    }
    // Alt segurado solta o mouse para clicar no menu de baixo; ao soltar, volta a mirar.
    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      e.preventDefault();
      if (!e.repeat) document.exitPointerLock();
      return;
    }
    if (e.code === 'KeyQ') {
      if (editorPanel.menuOpen) {
        closeToolMenu();
      } else {
        editorPanel.openMenu(
          editor.tool,
          editor.tool === 'tree' ? editor.treeKind : editor.tool === 'creature' ? editor.creatureKind : editor.propKind,
        );
        document.exitPointerLock();
      }
      return;
    }
    const tool = EDITOR_TOOL_KEYS[e.code];
    if (tool) {
      editor.setTool(tool);
      editorPanel.setActive(tool);
      return;
    }
    // Ponte e escada de pedra: Enter grava a prévia, Backspace cancela.
    if (e.code === 'Enter' && stonePanel.open) {
      e.preventDefault();
      editor.confirmStone();
      return;
    }
    if (e.code === 'Backspace' && stonePanel.open) {
      e.preventDefault();
      editor.cancelStone();
      return;
    }
    if (e.code === 'KeyR') editor.rotate(e.shiftKey);
    if (e.code === 'KeyT') editor.changePieceLift(1);
    if (e.code === 'KeyG') editor.changePieceLift(-1);
    if (e.code === 'KeyB') editor.cyclePickup(e.shiftKey);
    if (e.code === 'KeyN') editor.cyclePickupSize();
    if (e.code === 'KeyC') editor.toggleStack();
    if (e.code === 'KeyH') editor.toggleHighlight();
    if (e.code === 'KeyZ') editor.changeSize(-1);
    if (e.code === 'KeyX') editor.changeSize(1);
    if (e.code === 'KeyS') editor.save();
    return;
  }
  if (e.code === 'Escape' && shopOpen) {
    shop.close();
    return;
  }
  // Responder ao convite de equipe vale mesmo com o mouse solto, mas só enquanto há um convite pendente.
  if ((e.code === 'KeyY' || e.code === 'KeyN') && !e.repeat && pendingInvite) {
    pendingInvite = false;
    net.partyAnswer(e.code === 'KeyY');
    hud.setPartyInvite(null);
    return;
  }
  if (e.code === 'KeyE' && joined && selfAlive && nearMerchant && !shopOpen) {
    net.openShop();
    return;
  }
  // E também pega o coletável mais perto (quando não há mercador por perto).
  if (e.code === 'KeyE' && joined && selfAlive && !shopOpen) {
    const key = pickups.nearestKey(player.getPosition(), PICKUP_INTERACT_RADIUS);
    if (key) {
      net.takePickup(key);
      return;
    }
  }
  if (!joined || !selfAlive || !player.locked) return;
  if (/^Digit[4-8]$/.test(e.code) && toolbar.selectByKey(e.code.slice(-1))) return;
  // Magias (Q, R, Z, X): só tenta quando a recarga acabou e há energia, para não tocar a animação à toa.
  const spell = SPELLS.find((s) => s.keyCode === e.code);
  if (spell) {
    if (!e.repeat) castSpell(spell);
    return;
  }
  // Equipe: P convida quem está na mira, Y/N respondem ao convite, L sai da equipe.
  if (e.code === 'KeyP' && !e.repeat) {
    const aim = player.getAim();
    net.partyInvite(aim.yaw, aim.pitch);
    return;
  }
  if (e.code === 'KeyL' && !e.repeat) {
    net.partyLeave();
    return;
  }
  if (e.code === 'KeyU' && !e.repeat) {
    net.useItem('energy_tonic');
    return;
  }
  if (e.code === 'KeyT' && !e.repeat && joined && selfAlive && player.locked) {
    throwRock();
    return;
  }
});

accountName = await checkSession();
renderAuth();
// O jogo não tem tela de entrada: sem sessão válida, volta para a página de entrada (/).
if (!accountName) location.replace('/');
document.getElementById('logout')?.addEventListener('click', () => {
  setSession(null);
  location.reload();
});

let pulling = false;
let pullAgain = false;
/** Busca e mostra o que os outros construíram neste mundo, e se ainda podemos construir. */
async function pullWorld(name: string, playerClass: PlayerClass): Promise<void> {
  pullAgain = true;
  if (pulling) return;
  pulling = true;
  try {
    while (pullAgain) {
      pullAgain = false;
      const url = `${serverUrl()}/api/world-edits/${initialLayerId}?since=${world?.rev ?? 0}`;
      const res = await fetch(url, { headers: authHeaders() });
      if (!res.ok) return;
      const news = (await res.json()) as { canBuild: boolean; rev: number; edits: WorldEdit[] | null };
      if (!world || !news.edits || news.edits.some((e) => e.op === 'clear')) {
        // Mudou coisa demais para acompanhar: carrega o mundo de novo.
        localStorageSet('ambar.pendingJoin', JSON.stringify({ name, playerClass, layerId: initialLayerId }));
        transitionOverlay.hidden = false;
        location.reload();
        return;
      }
      world.rev = news.rev;
      world.canBuild = news.canBuild;
      if (!news.canBuild && editor.active) {
        editor.toggle();
        editorPanel.show(false);
      }
      await editor.applyEdits(news.edits.filter((e) => e.by !== name));
    }
  } catch (err) {
    console.warn('Não deu para buscar as construções novas', err);
  } finally {
    pulling = false;
  }
}

async function enterLayer(
  name: string,
  playerClass: PlayerClass,
  layerId: number,
  button?: HTMLButtonElement,
  fromLayer?: number,
): Promise<boolean> {
  try {
    await net.join({ name, token: authToken(), layerId, playerClass, fromLayer });
  } catch (err) {
    console.error(err);
    if (/mundo/i.test(String((err as Error)?.message))) {
      // Mundo fechado ou que não existe mais: volta para a ilha principal.
      localStorageSet('ambar.pendingJoin', JSON.stringify({ name, playerClass, layerId: 1 }));
      location.reload();
      return false;
    }
    if (/login/i.test(String((err as Error)?.message))) {
      // O servidor recusou o token (expirou ou é inválido): volta para o login.
      setSession(null);
      joinError.textContent = 'Sua sessão expirou. Entre de novo.';
      joinScreen.hidden = false;
    } else {
      joinError.textContent = 'Não foi possível conectar ao servidor. Ele está rodando?';
    }
    if (button) button.disabled = false;
    return false;
  }

  hud.setClass(CLASS_DEFS[playerClass]);
  player.setTemplate(templateFor(playerClass));
  hud.setSpells(SPELLS);
  hud.setLayerLabel(world?.name ?? LAYER_LABELS[layerId] ?? `Camada ${layerId}`);
  if (inWorld) {
    if (canBuild())
      hud.addKill(
        world?.owner === name ? 'Este mundo é seu: F2 abre o modo construtor.' : 'Você pode construir aqui: F2.',
      );
    net.onRaid((e) => raidBanner.render(e));
    net.onWorldChanged(() => void pullWorld(name, playerClass));
    // O que foi construído enquanto a página carregava (ou a conexão caiu).
    void pullWorld(name, playerClass);
  }

  net.onState((state) => {
    const self = state.players.get(net.sessionId);
    selfState = self ?? null;
    if (self) {
      player.reconcile(self);
      hud.setVitals(self.hp, self.maxHp, self.energy, self.maxEnergy);
      hud.setSpellCooldowns([self.spell1ReadyAt, self.spell2ReadyAt, self.spell3ReadyAt, self.spell4ReadyAt]);
      selfAlive = self.alive;
      hud.setDead(!self.alive, self.respawnAt);
    }
    remotes.onState(state, net.sessionId);
    creatures.onState(state);
    combat.onState(state, net.sessionId);
    pickups.onState(state);
    hud.setPlayers(state.players.size);

    // Equipe: aliados no painel e no radar.
    const selfParty = self?.partyId ?? '';
    const allies: { name: string; hp: number; maxHp: number; alive: boolean }[] = [];
    if (selfParty) {
      state.players.forEach((p, id) => {
        if (id !== net.sessionId && p.partyId === selfParty)
          allies.push({ name: p.name, hp: p.hp, maxHp: p.maxHp, alive: p.alive });
      });
    }
    hud.setParty(allies);

    const minimapPlayers: MinimapPlayer[] = [];
    state.players.forEach((p, id) => {
      minimapPlayers.push({
        id,
        x: p.x,
        z: p.z,
        y: p.y,
        yaw: p.yaw,
        alive: p.alive,
        isSelf: id === net.sessionId,
        ally: !!self && id !== net.sessionId && isAllyOf(self, p, inWorld),
      });
    });
    hud.updateMinimap(minimapPlayers);
  });
  net.onKill((evt) => {
    const text =
      evt.killerId === evt.victimId ? `${evt.victimName} caiu` : `${evt.killerName} derrotou ${evt.victimName}`;
    hud.addKill(text);
  });
  net.onHit((e) => combat.onHit(e));
  net.onHurt((e) => combat.onHurt(e, selfState?.maxHp ?? 0));
  net.onView((e) => player.setThirdPerson(e.view === 'third'));
  player.onViewChange = (third) => net.sendView(third);
  net.onPartyInvited((e) => {
    pendingInvite = true;
    hud.setPartyInvite(e.from);
    hud.addKill(`${e.from} convidou você para a equipe (Y aceita, N recusa)`);
  });
  net.onPartyInfo((e) => hud.addKill(e.text));
  net.onInventory((s) => inventoryPanel.render(s));
  net.onPickup((e) => {
    hud.addKill(`+${e.quantity} ${e.label}`);
  });
  net.onQuest((q) => {
    hud.setQuest(q);
    inventoryPanel.setQuest(q);
  });
  net.onSkills((s) => inventoryPanel.setSkills(s));
  inventoryPanel.onSkillUpgrade = (spell) => net.sendSkillUpgrade(spell);
  net.onXp((x) => {
    hud.setXp(x);
    inventoryPanel.setXp(x);
  });
  net.onProjSpawn((e) => {
    effects.spawnRock(e);
    if (e.owner !== net.sessionId) remotes.playAction(e.owner, 'throw');
  });
  net.onProjImpact((e) => {
    effects.rockImpact(e);
  });
  net.onTreeHit((e) => {
    effects.treeHit(e.x, e.z);
  });
  net.onTreeFelled((e) => {
    void effects.treeFelled(e);
  });
  net.onTreeGrown((e) => effects.treeGrown(e.x, e.z));
  net.onTreeSync((e) => e.felled.forEach((t) => effects.treeGone(t.x, t.z)));
  net.onWaterSync((e) => simWater?.apply(e));
  net.onSpellFx((e) => {
    spellFx.cast(e);
    // O próprio jogador já tocou a animação ao apertar a tecla; os outros tocam aqui.
    const def = SPELLS.find((s) => s.id === e.spell);
    if (def && e.casterId !== net.sessionId) remotes.playAction(e.casterId, def.anim);
  });
  net.onWallet((w) => hud.setPepitas(w.pepitas));
  net.onShopState((state) => {
    defenseOwned = state.defense ? { guarda: state.defense.guarda, torre: state.defense.torre } : null;
    editorPanel.refreshDefenses();
    if (!shopOpen) document.exitPointerLock();
    shopOpen = true;
    hud.setPepitas(state.pepitas);
    shop.render(state);
  });
  net.onNotice((e) => hud.addKill(e.text));
  net.onLayerChange((evt) => {
    // Troca de camada via portal: guarda os dados e recarrega a página já na nova camada.
    localStorageSet(
      'ambar.pendingJoin',
      JSON.stringify({ name, playerClass, layerId: evt.targetLayer, fromLayer: initialLayerId }),
    );
    transitionOverlay.hidden = false;
    setTimeout(() => location.reload(), 350);
  });
  net.onLeave((code) => {
    console.warn(`Conexão encerrada (código ${code}).`);
    joined = false;
    // Queda inesperada (servidor reiniciou, rede oscilou): volta sozinho para onde o jogador estava.
    if (code === 4000) {
      joinError.textContent = 'Sua conta entrou em outro lugar. Recarregue a página para voltar.';
      joinScreen.hidden = false;
    } else if (code !== 1000) void reconnect(name, playerClass, layerId);
    else {
      joinError.textContent = 'Conexão encerrada. Recarregue a página.';
      joinScreen.hidden = false;
    }
  });
  net.startPing((ms) => hud.setPing(ms));
  void syncUserSettings(name);

  joined = true;
  joinScreen.hidden = true;
  hud.show();
  hud.setLocked(false);
  canvas.focus();
  lockPointer(canvas);
  return true;
}

/** Tenta voltar à sala algumas vezes; o servidor devolve o jogador à última posição salva. */
async function reconnect(name: string, playerClass: PlayerClass, layerId: number) {
  transitionOverlay.hidden = false;
  for (let attempt = 1; attempt <= 10; attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    if (await enterLayer(name, playerClass, layerId)) {
      transitionOverlay.hidden = true;
      return;
    }
  }
  transitionOverlay.hidden = true;
  joinError.textContent = 'Conexão perdida. Recarregue a página.';
  joinScreen.hidden = false;
}

// Veio de um portal (ou recarregou na camada certa): entra direto se a sessão ainda vale; senão pede o login.
if (pendingJoin && accountName) {
  joinScreen.hidden = true;
  // initialLayerId, não pendingJoin.layerId: uma camada que não existe mais (ex.: 2) abriria outra sala da Camada 1.
  void enterLayer(accountName, pendingJoin.playerClass, initialLayerId, undefined, pendingJoin.fromLayer);
} else if (accountName) {
  // Abriu /jogo/ direto (sem passar pela entrada): entra com o personagem padrão na camada inicial.
  joinScreen.hidden = true;
  void enterLayer(accountName, 'vanguard', initialLayerId);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const button = form.querySelector('button') as HTMLButtonElement;
  button.disabled = true;
  joinError.textContent = '';

  const selected = form.querySelector<HTMLInputElement>('input[name="playerClass"]:checked')?.value;
  const playerClass: PlayerClass = isPlayerClass(selected) ? selected : 'vanguard';

  void (async () => {
    // Sem sessão: entra (ou cria a conta) com usuário e senha; o servidor devolve o token.
    if (!accountName) {
      try {
        const res = await fetch(`${serverUrl()}/api/${registerBox.checked ? 'register' : 'login'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: nameInput.value.trim(), password: passwordInput.value }),
        });
        const data = (await res.json().catch(() => ({}))) as { name?: string; token?: string; error?: string };
        if (!res.ok || !data.name || !data.token) {
          joinError.textContent = data.error ?? 'Não foi possível entrar.';
          button.disabled = false;
          return;
        }
        setSession(data.name, data.token);
        await checkSession(); // confere o token novo e descobre se a conta é administradora
        passwordInput.value = '';
      } catch {
        joinError.textContent = 'Não foi possível conectar ao servidor. Ele está rodando?';
        button.disabled = false;
        return;
      }
    }
    const name = accountName as string;
    // Abre na camada onde o jogador parou; se for outra, recarrega já nela.
    const layerId = await fetchLastLayer();
    if (layerId !== initialLayerId) {
      localStorageSet('ambar.pendingJoin', JSON.stringify({ name, playerClass, layerId }));
      location.reload();
      return;
    }
    void enterLayer(name, playerClass, layerId, button);
  })();
});

async function fetchLastLayer(): Promise<number> {
  try {
    const res = await fetch(`${serverUrl()}/api/last-position`, { headers: authHeaders() });
    const saved = (await res.json()) as { layerId?: number } | null;
    return existingLayer(saved?.layerId);
  } catch {
    return 1;
  }
}

function readPendingJoin(): PendingJoin | null {
  try {
    const raw = localStorage.getItem('ambar.pendingJoin');
    if (!raw) return null;
    localStorage.removeItem('ambar.pendingJoin');
    const parsed = JSON.parse(raw) as Partial<PendingJoin>;
    if (typeof parsed.name !== 'string' || !isPlayerClass(parsed.playerClass) || typeof parsed.layerId !== 'number') {
      return null;
    }
    return {
      name: parsed.name,
      playerClass: parsed.playerClass,
      layerId: parsed.layerId,
      fromLayer: typeof parsed.fromLayer === 'number' ? parsed.fromLayer : undefined,
    };
  } catch {
    return null;
  }
}

function localStorageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* modo privado: ignora */
  }
}
