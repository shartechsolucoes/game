import { config } from 'dotenv';
import { lagLog, markLag } from './lag.ts';
import { fileURLToPath } from 'node:url';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { monitor } from '@colyseus/monitor';
import express from 'express';
import basicAuth from 'express-basic-auth';
import {
  LAYER_ROOM,
  PORTAL_LAYERS,
  WORLD_BLOCKED_TOOLS,
  WORLD_MAX_ITEMS,
  buildLayout,
  cleanWorldItem,
  existingLayer,
  getLayer1Custom,
  getLayerCustom,
  isWorldLayer,
  setLayer1Custom,
  setLayerCustom,
  type LayerCustomData,
  DEFENSES,
  DEFENSE_PORTAL_DISTANCE,
  WORLD_EXIT_PORTAL,
  inClearZone,
  isDefenseKind,
  type DefenseKind,
} from '@ambar/shared';
import {
  createAccount,
  getAccount,
  initDatabase,
  isDatabaseReady,
  listAccounts,
  loadLayerCustom,
  loadPlayerSettings,
  loadPosition,
  saveLayerCustom,
  savePlayerSettings,
} from './db.ts';
import {
  MIN_PASSWORD,
  hashPassword,
  isAdmin,
  nameFromHeader,
  signToken,
  validUsername,
  verifyPassword,
} from './auth.ts';
import {
  canBuildWorld,
  canEnterWorld,
  editsSince,
  defenseOf,
  ensureWorld,
  inOrder,
  invaderOf,
  recordEdit,
  worldRev,
} from './worlds.ts';
import { renderUsersPage } from './usersPage.ts';
import { LayerRoom } from './rooms/LayerRoom.ts';

// .env fica na raiz do projeto (vale para src/ em dev e dist/ em produção).
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const BACKUP_DIR = fileURLToPath(new URL('../backups', import.meta.url));

/** Guarda o mapa anterior antes de cada salvamento do editor (últimos 50), para poder desfazer um engano. */
async function backupLayerCustom(layerId: number, data: Partial<LayerCustomData>): Promise<void> {
  try {
    await mkdir(BACKUP_DIR, { recursive: true });
    await writeFile(`${BACKUP_DIR}/layer${layerId}-${Date.now()}.json`, JSON.stringify(data));
    const files = (await readdir(BACKUP_DIR)).filter((f) => f.startsWith(`layer${layerId}-`)).sort();
    for (const f of files.slice(0, -50)) await unlink(`${BACKUP_DIR}/${f}`);
  } catch (err) {
    console.warn('[editor] não foi possível gravar o backup', err);
  }
}

const PORT = Number(process.env.PORT ?? 2567);
const HOST = process.env.HOST ?? '127.0.0.1';
const MONITOR_USER = process.env.MONITOR_USER ?? 'admin';
const MONITOR_PASSWORD = process.env.MONITOR_PASSWORD ?? '';

if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_USERS) {
  console.warn('[aviso] ADMIN_USERS vazio em produção: ninguém poderá usar o editor de mapas.');
}
if (!MONITOR_PASSWORD) {
  console.warn('[aviso] MONITOR_PASSWORD vazio: o painel /monitor ficará desativado.');
}

const server = new Server({
  // Tolera ~25 s sem resposta (aba em segundo plano, cena pesada carregando) antes de derrubar o jogador.
  transport: new WebSocketTransport({ pingInterval: 5000, pingMaxRetries: 4 }),
  greet: false,
  express: (app) => {
    app.set('trust proxy', 1);

    app.get('/health', async (_req, res) => {
      const rooms = await matchMaker.query({ name: LAYER_ROOM });
      const players = rooms.reduce((sum, r) => sum + r.clients, 0);
      res.json({
        ok: true,
        rooms: rooms.length,
        players,
        ...(process.env.NODE_ENV !== 'production' ? { lag: lagLog } : {}),
      });
    });

    // Mapa da Camada 1 (o cliente busca antes de montar a cena).
    app.get('/api/layer1-custom', (_req, res) => {
      res.json(getLayer1Custom());
    });
    // Mapa editado de qualquer camada.
    app.get('/api/layer-custom/:id', (req, res) => {
      const layerId = existingLayer(req.params.id);
      // Mundo de jogador só para quem entra nele (rota abaixo).
      if (isWorldLayer(layerId)) return void res.status(403).json({ error: 'Esse mundo está fechado.' });
      res.json(getLayerCustom(layerId));
    });
    /** Nome de quem pede, se pode entrar no mundo; senão já responde o erro. */
    const worldVisitor = async (req: express.Request, res: express.Response) => {
      const name = nameFromHeader(req.headers.authorization) ?? '';
      try {
        const info = await ensureWorld(Number(req.params.id));
        if (info && canEnterWorld(info, name)) return { info, name };
        res.status(info ? 403 : 404).json({ error: info ? 'Esse mundo está fechado.' : 'Esse mundo não existe.' });
      } catch {
        res.status(503).json({ error: 'Mundo indisponível no momento.' });
      }
      return null;
    };
    // Mundo de jogador: nome, dono, mapa e o número da última edição já contida nele.
    app.get('/api/world/:id', async (req, res) => {
      const v = await worldVisitor(req, res);
      if (!v) return;
      const { info, name } = v;
      res.json({
        ...info,
        canBuild: canBuildWorld(info, name),
        rev: worldRev(info.layerId),
        custom: getLayerCustom(info.layerId),
      });
    });
    // O que mudou no mundo depois de `since`; edits null = recarregar.
    app.get('/api/world-edits/:id', async (req, res) => {
      const v = await worldVisitor(req, res);
      if (!v) return;
      res.json({
        canBuild: canBuildWorld(v.info, v.name),
        rev: worldRev(v.info.layerId),
        edits: editsSince(v.info.layerId, Number(req.query.since)),
      });
    });

    // Contas: cadastro, login e conferência do token. Tentativas por IP são limitadas (anti força bruta).
    const attempts = new Map<string, { count: number; resetAt: number }>();
    const tooMany = (ip: string) => {
      const now = Date.now();
      const a = attempts.get(ip);
      if (!a || now > a.resetAt) {
        attempts.set(ip, { count: 1, resetAt: now + 60_000 });
        return false;
      }
      return ++a.count > 10;
    };
    const authBody = express.json({ limit: '2kb' });
    app.post('/api/register', authBody, async (req, res) => {
      if (tooMany(req.ip ?? '')) return void res.status(429).json({ error: 'Muitas tentativas. Espere um minuto.' });
      const { username, password } = (req.body ?? {}) as { username?: unknown; password?: unknown };
      if (!validUsername(username))
        return void res.status(400).json({ error: 'Usuário: 3 a 16 letras, números, espaço, _ ou -.' });
      if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 100)
        return void res.status(400).json({ error: `A senha precisa ter ao menos ${MIN_PASSWORD} caracteres.` });
      try {
        if (!(await createAccount(username, await hashPassword(password))))
          return void res.status(409).json({ error: 'Esse usuário já existe.' });
        res.json({ name: username, token: signToken(username) });
      } catch (err) {
        console.error('[auth] falha ao cadastrar', err);
        res.status(503).json({ error: 'Cadastro indisponível no momento.' });
      }
    });
    app.post('/api/login', authBody, async (req, res) => {
      if (tooMany(req.ip ?? '')) return void res.status(429).json({ error: 'Muitas tentativas. Espere um minuto.' });
      const { username, password } = (req.body ?? {}) as { username?: unknown; password?: unknown };
      try {
        const account =
          typeof username === 'string' && typeof password === 'string' ? await getAccount(username) : null;
        // Mesma resposta para usuário inexistente e senha errada.
        if (!account || !(await verifyPassword(password as string, account.passHash)))
          return void res.status(401).json({ error: 'Usuário ou senha incorretos.' });
        res.json({ name: account.username, token: signToken(account.username) });
      } catch (err) {
        console.error('[auth] falha no login', err);
        res.status(503).json({ error: 'Login indisponível no momento.' });
      }
    });
    app.get('/api/me', (req, res) => {
      const name = nameFromHeader(req.headers.authorization);
      if (!name) return void res.status(401).json({ error: 'Sessão inválida.' });
      res.json({ name, admin: isAdmin(name) });
    });

    // Última posição salva do jogador: o cliente usa para abrir já na camada certa.
    app.get('/api/last-position', async (req, res) => {
      const name = nameFromHeader(req.headers.authorization);
      if (!name) return void res.status(401).json(null);
      res.json(await loadPosition(name).catch(() => null));
    });

    // Configurações do jogador (por nome). O cliente valida os limites ao aplicar; aqui só guardamos campos conhecidos.
    const SETTING_KEYS = new Set([
      'resolution',
      'glow',
      'viewDistance',
      'fov',
      'sensitivity',
      'showStats',
      'shadows',
      'sunRays',
      'godRays',
      'volume',
    ]);
    app.get('/api/settings', async (req, res) => {
      const name = nameFromHeader(req.headers.authorization);
      if (!name) return void res.status(401).json(null);
      res.json(await loadPlayerSettings(name).catch(() => null));
    });
    app.put('/api/settings', express.json({ limit: '4kb' }), async (req, res) => {
      const name = nameFromHeader(req.headers.authorization);
      if (!name) return void res.status(401).json({ ok: false });
      if (typeof req.body !== 'object' || req.body === null) {
        res.status(400).json({ ok: false });
        return;
      }
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
        if (SETTING_KEYS.has(k) && (typeof v === 'number' || typeof v === 'boolean')) clean[k] = v;
      }
      try {
        await savePlayerSettings(name, clean);
        res.json({ ok: true });
      } catch (err) {
        console.error('[settings] falha ao salvar', err);
        res.status(503).json({ ok: false });
      }
    });

    // Editor de mapas: só administradores (token de uma conta listada em ADMIN_USERS). No mundo de um jogador, o dono.
    app.use('/dev', async (req, res, next) => {
      const name = nameFromHeader(req.headers.authorization);
      if (!name) return void res.status(401).json({ ok: false, error: 'Faça login.' });
      const layerId = Number(req.path.split('/')[2]);
      if (isWorldLayer(layerId)) {
        try {
          const info = await ensureWorld(layerId);
          if (info && canBuildWorld(info, name) && /^\/layer-(item|clear)\//.test(req.path)) {
            // Durante a invasão ninguém constrói: o dono poderia murar o cofre na frente do invasor.
            if (invaderOf(layerId))
              return void res.status(409).json({ ok: false, error: 'Há um invasor no mundo: construa depois.' });
            return next();
          }
        } catch {
          return void res.status(503).json({ ok: false, error: 'Banco indisponível' });
        }
        return void res.status(403).json({ ok: false, error: 'Só o dono constrói neste mundo.' });
      }
      if (!isAdmin(name)) {
        console.warn(`[editor] acesso negado a ${name}`);
        return void res.status(403).json({ ok: false, error: 'Só administradores editam o mapa.' });
      }
      next();
    });
    /** Edições da mesma camada em fila (ver inOrder). */
    const queued =
      (handler: (req: express.Request<{ id: string }>, res: express.Response) => Promise<void>) =>
      (req: express.Request<{ id: string }>, res: express.Response) =>
        void inOrder(existingLayer(req.params.id), () => handler(req, res)).catch((err) => {
          console.error('[editor] falha na edição', err);
          if (!res.headersSent) res.status(500).json({ ok: false });
        });
    // Modo construtor: salva o que foi montado no banco (tabela layer_custom).
    app.use(express.json({ limit: '2mb' }));
    app.post('/dev/save-layer/:id', async (req, res) => {
      const layerId = existingLayer(req.params.id);
      const data = req.body as Partial<LayerCustomData>;
      // O editor só conhece o que cavou nesta sessão: mescla com os blocos do mapa já salvos
      // e preserva portal/mercador, senão salvar apagaria o mapa.
      const existing = getLayerCustom(layerId);
      const merged = new Map<string, [number, number]>();
      for (const c of [...(existing.openCells ?? []), ...(data.openCells ?? [])]) merged.set(`${c[0]},${c[1]}`, c);
      const payload: LayerCustomData = {
        // Campo ausente = cliente que não conhece o item (ex.: aba desatualizada): mantém o que já estava salvo.
        rocks: data.rocks ?? existing.rocks ?? [],
        pillars: data.pillars ?? existing.pillars ?? [],
        mushrooms: data.mushrooms ?? existing.mushrooms ?? [],
        trees: data.trees ?? existing.trees ?? [],
        props: data.props ?? existing.props ?? [],
        ceilingLights: data.ceilingLights ?? existing.ceilingLights ?? [],
        openCells: [...merged.values()],
        surfacePaint: existing.surfacePaint,
        pieces: existing.pieces,
        tunnels: existing.tunnels,
        sculpt: existing.sculpt,
        portals: existing.portals,
        portal: existing.portal,
        merchant: existing.merchant,
      };
      try {
        await backupLayerCustom(layerId, existing);
        await saveLayerCustom(layerId, payload);
      } catch (err) {
        console.error('[editor] falha ao salvar no banco', err);
        res.status(503).json({ ok: false, error: 'Banco indisponível' });
        return;
      }
      setLayerCustom(layerId, payload);
      console.log(
        `[editor] Camada ${layerId} salva no banco (${payload.rocks.length} pedras, ${payload.pillars.length} colunas, ` +
          `${payload.mushrooms.length} cogumelos, ${payload.trees?.length ?? 0} árvores, ${payload.openCells.length} blocos abertos).`,
      );
      res.json({ ok: true });
    });

    // Editor: cada colocação/remoção chega como uma operação sobre o que está salvo agora, e não como o
    // mapa inteiro. Assim uma aba desatualizada não apaga o que outra aba (ou outra pessoa) fez.
    const ITEM_KEYS = {
      rock: 'rocks',
      pillar: 'pillars',
      mushroom: 'mushrooms',
      tree: 'trees',
      grass: 'grass',
      prop: 'props',
      light: 'ceilingLights',
      path: 'paths',
      trail: 'trails',
      island: 'islands',
      raise: 'terrain',
      lower: 'terrain',
      paintDirt: 'surfacePaint',
      paintWater: 'surfacePaint',
      spring: 'surfacePaint',
      paintGrass: 'surfacePaint',
      paintRock: 'surfacePaint',
      paintPath: 'surfacePaint',
      createGround: 'surfacePaint',
      removeGround: 'surfacePaint',
      tunnel: 'tunnels',
      dig: 'dug',
      flatten: 'sculpt',
      smooth: 'sculpt',
      pieceBlock: 'pieces',
      pieceSlab: 'pieces',
      pieceStairs: 'pieces',
      pieceWall: 'pieces',
      pieceBridge: 'pieces',
      // Kit de casa (HOUSE_PIECES em shared/constants.ts): a ferramenta tem o nome do tipo da peça.
      houseFoundation: 'pieces',
      houseFloor: 'pieces',
      houseWall: 'pieces',
      houseDoor: 'pieces',
      houseWindow: 'pieces',
      houseColumn: 'pieces',
      houseBeam: 'pieces',
      houseRailing: 'pieces',
      houseStairs: 'pieces',
      houseRoof: 'pieces',
      houseGable: 'pieces',
      steps: 'steps',
      pickup: 'pickups',
      creature: 'creatures',
      portal: 'portals',
    } as const;
    /** Tipos de pincelada de volume aceitos no lote (sem `kind` é corte de rocha). */
    const VOLUME_KINDS = new Set(['add', 'raise', 'lower', 'flat', 'level', 'smooth', 'ramp', 'box']);
    app.post(
      '/dev/layer-item/:id',
      queued(async (req, res) => {
        const layerId = existingLayer(req.params.id);
        const { op, tool, item } = req.body as {
          op?: string;
          tool?: keyof typeof ITEM_KEYS;
          item?: { x?: number; z?: number; y?: number; yaw?: number; kind?: string };
        };
        const key = tool ? ITEM_KEYS[tool] : undefined;
        if (!key || (op !== 'add' && op !== 'remove') || typeof item?.x !== 'number' || typeof item?.z !== 'number') {
          res.status(400).json({ ok: false });
          return;
        }
        if (
          key === 'portals' &&
          (!(PORTAL_LAYERS as readonly number[]).includes(Number(item.kind)) || Number(item.kind) === layerId)
        ) {
          res.status(400).json({ ok: false, error: 'Destino do portal inválido.' });
          return;
        }
        const world = isWorldLayer(layerId);
        // Mundo de jogador: nada do que dá itens, XP ou depende do mapa principal, e só números dentro do limite.
        const cleanItem = world ? cleanWorldItem(item) : item;
        if (
          world &&
          (!cleanItem ||
            WORLD_BLOCKED_TOOLS.includes(tool!) ||
            ['terrain', 'sculpt', 'tunnels', 'pickups', 'portals'].includes(key) ||
            (key === 'surfacePaint' && !'dgrp'.includes(String(cleanItem.kind || '?'))) ||
            (key === 'dug' && cleanItem.kind !== undefined && !VOLUME_KINDS.has(String(cleanItem.kind))))
        ) {
          res.status(400).json({ ok: false, error: 'Isso não pode ser colocado no seu mundo.' });
          return;
        }
        // Guardas e torres: só os comprados no mercador, do tamanho normal e longe do portal.
        const defense = world && key === 'creatures';
        if (defense && op === 'add') {
          if (!isDefenseKind(cleanItem!.kind))
            return void res.status(400).json({ ok: false, error: 'Só guardas e torres ficam no seu mundo.' });
          const far = Math.hypot(cleanItem!.x! - WORLD_EXIT_PORTAL.x, cleanItem!.z! - WORLD_EXIT_PORTAL.z);
          if (far < DEFENSE_PORTAL_DISTANCE)
            return void res
              .status(400)
              .json({ ok: false, error: `Defesas ficam a pelo menos ${DEFENSE_PORTAL_DISTANCE} m do portal.` });
          delete (cleanItem as Record<string, unknown>).scale;
        }
        // Chegada ao cofre e ao portal sempre livre.
        const reach = (i: { radius?: number | string }) =>
          key === 'dug' || key === 'rocks' ? Number(i.radius ?? 1) : 0;
        const blocks = key !== 'surfacePaint' && key !== 'grass' && key !== 'trails' && key !== 'paths';
        if (world && op === 'add' && blocks && inClearZone(cleanItem!.x!, cleanItem!.z!, reach(cleanItem as object)))
          return void res.status(400).json({ ok: false, error: 'Perto do cofre e do portal não se constrói.' });
        const existing = getLayerCustom(layerId);
        // Primeira edição de portais: a lista começa com os de fábrica da camada, que passam a ser editáveis como os demais.
        const seeded =
          key === 'portals' && !existing.portals
            ? buildLayout(layerId, { deferRelief: true })
                .portals.filter((p) => !p.fixed)
                .map((p) => ({ x: p.x, z: p.z, yaw: p.yaw ?? 0, kind: String(p.targetLayer) }))
            : null;
        const list = [...(seeded ?? existing[key] ?? [])] as {
          x: number;
          z: number;
          y?: number;
          yaw?: number;
          kind?: string;
        }[];
        // Remover em pincel: vários blocos numa operação só (cada um com x, y, z numéricos; sem repetir os já cavados).
        // Pinceladas de volume (com `radius`) também vêm em lote (scripts que montam ilhas inteiras): um backup só.
        const batch = (req.body as { items?: unknown }).items;
        const before = list.length;
        if (key === 'dug' && op === 'add' && Array.isArray(batch)) {
          const have = new Set(list.map((o) => `${Math.floor(o.x)},${Math.floor(o.y ?? 0)},${Math.floor(o.z)}`));
          const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
          for (const raw of batch.slice(0, 2000) as Record<string, unknown>[]) {
            const b = (world ? cleanWorldItem(raw) : raw) as Record<string, unknown>;
            if (!num(b?.x) || !num(b.y) || !num(b.z)) continue;
            if (world && inClearZone(b.x as number, b.z as number, reach(b as object))) continue;
            const [x, y, z] = [b.x, b.y, b.z] as number[];
            if (num(b.radius) && (b.radius as number) > 0 && (b.radius as number) <= 40) {
              const edit: Record<string, number | string> = { x, y, z, radius: b.radius as number };
              if (typeof b.kind === 'string' && VOLUME_KINDS.has(b.kind)) edit.kind = b.kind;
              for (const f of ['height', 'yaw', 'delta', 'length'] as const) if (num(b[f])) edit[f] = b[f] as number;
              // Obra de pedra do editor (ponte, escada): as pinceladas dela saem juntas.
              if (typeof b.group === 'string' && /^[a-z0-9-]{1,40}$/.test(b.group)) edit.group = b.group;
              list.push(edit as { x: number; z: number });
              continue;
            }
            const k = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
            if (have.has(k)) continue;
            have.add(k);
            list.push({ x, y, z });
          }
        } else if (op === 'add') {
          // Um monstro por ponto: colocar de novo no mesmo lugar troca o que estava ali (não empilha).
          if (key === 'creatures') {
            for (let i = list.length - 1; i >= 0; i--) {
              if (Math.hypot(list[i].x - item.x!, list[i].z - item.z!) < 0.5) list.splice(i, 1);
            }
          }
          list.push(
            key === 'portals'
              ? {
                  x: item.x,
                  z: item.z,
                  yaw: typeof item.yaw === 'number' ? item.yaw : 0,
                  kind: String(Number(item.kind)),
                }
              : (cleanItem as { x: number; z: number }),
          );
        } else {
          // Peças empilhadas dividem o mesmo (x,z): a altura, o giro e o tipo é que as diferenciam.
          // Remover em lote (`items`, Ctrl+Z de uma passada inteira): um backup só. Tira sempre o mais recente igual.
          const targets = (Array.isArray(batch) ? batch.slice(0, 2000) : [item]) as (typeof item)[];
          for (const t of targets) {
            if (typeof t?.x !== 'number' || typeof t.z !== 'number') continue;
            const g = (t as { group?: unknown }).group;
            const same = (o: (typeof list)[number]) =>
              key === 'pieces'
                ? o.y === t.y && o.yaw === t.yaw && o.kind === t.kind
                : // Pincelada de obra de pedra: várias no mesmo (x,z); só sai a da mesma obra, altura e tipo.
                  typeof g !== 'string' ||
                  ((o as { group?: string }).group === g &&
                    o.y === t.y &&
                    (o.kind ?? undefined) === (t.kind ?? undefined));
            for (let i = list.length - 1; i >= 0; i--) {
              const o = list[i];
              if (Math.abs(o.x - t.x) < 0.01 && Math.abs(o.z - t.z) < 0.01 && same(o)) {
                list.splice(i, 1);
                break;
              }
            }
          }
        }
        if (defense && op === 'add') {
          const kind = cleanItem!.kind as DefenseKind;
          const owned = defenseOf(layerId)?.[kind] ?? 0;
          if (list.filter((i) => i.kind === kind).length > owned) {
            const { plural } = DEFENSES[kind];
            const error = owned
              ? `${plural} no mundo: ${owned} de ${owned} comprados. Compre mais no mercador.`
              : `Compre ${plural.toLowerCase()} no mercador da ilha para colocar aqui.`;
            res.status(400).json({ ok: false, error });
            return;
          }
        }
        if (world && op === 'add' && list.length > WORLD_MAX_ITEMS) {
          res.status(400).json({ ok: false, error: 'Limite de itens deste tipo atingido no seu mundo.' });
          return;
        }
        const payload = { ...existing, [key]: list } as LayerCustomData;
        try {
          markLag(`backup (${op} ${tool})`);
          if (!world) await backupLayerCustom(layerId, existing);
          markLag(`salvar no banco (${op} ${tool})`);
          await saveLayerCustom(layerId, payload);
        } catch (err) {
          console.error('[editor] falha ao salvar no banco', err);
          res.status(503).json({ ok: false });
          return;
        }
        markLag(`antes de setLayerCustom (${op} ${tool})`);
        const t0 = performance.now();
        setLayerCustom(layerId, payload);
        if (world) {
          const touched = op === 'add' ? list.slice(before) : Array.isArray(batch) ? batch.slice(0, 2000) : [item];
          recordEdit(layerId, {
            by: nameFromHeader(req.headers.authorization) ?? '',
            op,
            tool: tool!,
            items: touched.map(cleanWorldItem).filter((i) => i !== null),
          });
        }
        markLag(`depois de setLayerCustom (${op} ${tool}, ${Math.round(performance.now() - t0)} ms)`);
        console.log(`[editor] Camada ${layerId}: ${op} ${tool} (${list.length} ${key})`);
        res.json({ ok: true });
      }),
    );

    // Limpa todos os itens do editor da camada (pedras, colunas, árvores, grama, caminhos, escadas, terreno...),
    // mantendo a estrutura do mapa (blocos abertos, portal e mercador). O mapa anterior vai para o backup.
    app.post(
      '/dev/layer-clear/:id',
      queued(async (req, res) => {
        const layerId = existingLayer(req.params.id);
        const existing = getLayerCustom(layerId);
        const payload = {
          rocks: [],
          pillars: [],
          mushrooms: [],
          trees: [],
          grass: [],
          props: [],
          ceilingLights: [],
          paths: [],
          islands: [],
          steps: [],
          pickups: [],
          creatures: [],
          terrain: [],
          surfacePaint: [],
          pieces: [],
          tunnels: [],
          sculpt: [],
          openCells: existing.openCells ?? [],
          portals: existing.portals,
          portal: existing.portal,
          merchant: existing.merchant,
        } as LayerCustomData;
        try {
          await backupLayerCustom(layerId, existing);
          await saveLayerCustom(layerId, payload);
        } catch (err) {
          console.error('[editor] falha ao limpar o mapa', err);
          res.status(503).json({ ok: false });
          return;
        }
        setLayerCustom(layerId, payload);
        recordEdit(layerId, { by: '', op: 'clear', tool: '', items: [] });
        console.log(`[editor] Camada ${layerId}: todos os itens removidos`);
        res.json({ ok: true });
      }),
    );

    if (MONITOR_PASSWORD) {
      app.use('/monitor', basicAuth({ users: { [MONITOR_USER]: MONITOR_PASSWORD }, challenge: true }), monitor());
      // Lista de contas cadastradas: mesma senha do /monitor.
      app.get(
        '/admin/users',
        basicAuth({ users: { [MONITOR_USER]: MONITOR_PASSWORD }, challenge: true }),
        async (_req, res) => {
          try {
            res.type('html').send(renderUsersPage(await listAccounts()));
          } catch (err) {
            console.error('[admin] falha ao listar contas', err);
            res.status(503).type('html').send('<p>Banco indisponível no momento.</p>');
          }
        },
      );
    }
  },
});

// Uma sala por camada: `layerId` separa as instâncias no matchmaking.
server.define(LAYER_ROOM, LayerRoom).filterBy(['layerId']);

await initDatabase();
// Mapa da Camada 1: o do banco manda; na primeira vez, semeia o banco com o JSON embutido.
try {
  const stored = await loadLayerCustom(1);
  if (stored) setLayer1Custom(stored);
  else if (isDatabaseReady()) await saveLayerCustom(1, getLayer1Custom());
} catch (err) {
  console.error('[db] não foi possível carregar o mapa da Camada 1; usando o JSON embutido.', err);
}
// Demais camadas: sem carregar aqui, o que foi posto nelas sumia a cada reinício do servidor (estava no banco, mas a
// camada abria vazia), e a edição seguinte gravava a camada vazia por cima do banco.
for (const layerId of PORTAL_LAYERS.filter((l) => l !== 1)) {
  try {
    const stored = await loadLayerCustom(layerId);
    if (stored) setLayerCustom(layerId, stored);
  } catch (err) {
    console.error(`[db] não foi possível carregar o mapa da Camada ${layerId}.`, err);
  }
}
// Monta os mapas antes de aceitar conexões: a primeira montagem da Camada 1 (mapa de alturas grande, mar e lagos)
// leva ~2 s e fica em cache. Feita aqui, a primeira sala abre na hora em vez de travar quem entra.
markLag('preparar mapas (boot)');
for (const layerId of PORTAL_LAYERS) {
  const t0 = performance.now();
  buildLayout(layerId, { deferRelief: true });
  console.log(`[mapa] camada ${layerId} pronta em ${Math.round(performance.now() - t0)} ms`);
}
// Num reinício do modo watch a porta pode demorar a ser liberada pelo processo antigo: tenta de novo.
for (let attempt = 1; ; attempt++) {
  try {
    await server.listen(PORT, HOST);
    break;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || attempt >= 20) throw err;
    console.warn(`[servidor] porta ${PORT} ocupada, tentando de novo (${attempt}/20)...`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
markLag('servidor no ar');
console.log(`Oriark: servidor em http://${HOST}:${PORT}`);
if (MONITOR_PASSWORD) console.log(`Painel admin: http://${HOST}:${PORT}/monitor (contas: /admin/users)`);
