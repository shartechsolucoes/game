// Persistência em MySQL: carteira de Pepitas e inventário dos jogadores.
// Enquanto não existem contas (Marco 2), a chave do jogador é o próprio nome.
// Se o banco não estiver acessível, o mercador fica desativado mas o resto do jogo continua.

import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import {
  ITEMS,
  SKILL_IDS,
  SKILL_MAX_LEVEL,
  STARTING_PEPITAS,
  emptySkillLevels,
  type SkillLevels,
  type SpellId,
  SUBTERRA_LAYER,
  SUBTERRA_ORIGIN,
  WORLD_LAYER_BASE,
  VAULT_MIN_RAID,
  WORLD_PRICE,
  vaultAt,
  type ItemKey,
  type LayerCustomData,
  type RaidTarget,
  type ShopCatalogItem,
  type WorldInfo,
} from '@ambar/shared';

/** Preços do mercador; nome e descrição vêm do catálogo de itens (`ITEMS` no shared). */
const PRICES: Partial<Record<ItemKey, { buyPrice: number; sellPrice: number }>> = {
  arco_pedra: { buyPrice: 350, sellPrice: 0 },
  wood: { buyPrice: 20, sellPrice: 8 },
  amber_shard: { buyPrice: 40, sellPrice: 22 },
  energy_tonic: { buyPrice: 25, sellPrice: 12 },
  fungal_spore: { buyPrice: 10, sellPrice: 4 },
  bone_fragment: { buyPrice: 15, sellPrice: 7 },
  cave_pearl: { buyPrice: 90, sellPrice: 55 },
};

const CATALOG: ShopCatalogItem[] = Object.entries(PRICES).flatMap(([key, price]) =>
  price ? [{ key, name: ITEMS[key as ItemKey].name, description: ITEMS[key as ItemKey].description, ...price }] : [],
);

let pool: Pool | null = null;

/** Conecta ao MySQL e garante as tabelas. Chamado uma vez na subida do servidor. */
export async function initDatabase(): Promise<void> {
  if (!process.env.DB_HOST) {
    console.warn('[db] DB_HOST não configurado; o mercador ficará desativado.');
    return;
  }
  try {
    pool = mysql.createPool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      waitForConnections: true,
      connectionLimit: 5,
    });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_wallet (
        player_name VARCHAR(32) PRIMARY KEY,
        pepitas INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_inventory (
        player_name VARCHAR(32) NOT NULL,
        item_key VARCHAR(32) NOT NULL,
        quantity INT NOT NULL DEFAULT 0,
        PRIMARY KEY (player_name, item_key)
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS trade_log (
        id INT AUTO_INCREMENT PRIMARY KEY,
        player_name VARCHAR(32) NOT NULL,
        item_key VARCHAR(32) NOT NULL,
        kind ENUM('buy', 'sell') NOT NULL,
        quantity INT NOT NULL,
        pepitas_delta INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Mapa montado no modo construtor, um registro por camada.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS layer_custom (
        layer_id INT PRIMARY KEY,
        data LONGTEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Última posição de cada jogador (camada + coordenadas).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_position (
        player_name VARCHAR(32) PRIMARY KEY,
        layer_id INT NOT NULL,
        x DOUBLE NOT NULL,
        y DOUBLE NOT NULL,
        z DOUBLE NOT NULL,
        yaw DOUBLE NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Contas de jogador: o nome de usuário é a chave do jogador nas demais tabelas.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS account (
        username VARCHAR(16) PRIMARY KEY,
        pass_hash VARCHAR(300) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Tipo de visão (primeira ou terceira pessoa) salvo junto com a posição; bancos antigos ganham a coluna.
    await pool
      .query(`ALTER TABLE player_position ADD COLUMN view_mode VARCHAR(8) NOT NULL DEFAULT 'third'`)
      .catch(() => undefined);

    // Configurações do jogo (gráficos, mouse) de cada jogador, em JSON.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_settings (
        player_name VARCHAR(32) PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Habilidades: nível de cada magia (pontos e regras em shared/skills.ts).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_skills (
        player_name VARCHAR(32) PRIMARY KEY,
        spark TINYINT UNSIGNED NOT NULL DEFAULT 0,
        fireball TINYINT UNSIGNED NOT NULL DEFAULT 0,
        lightning TINYINT UNSIGNED NOT NULL DEFAULT 0,
        nova TINYINT UNSIGNED NOT NULL DEFAULT 0
      )
    `);

    // Experiência acumulada de cada jogador (o nível sai da XP; ver shared/progression.ts).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_progress (
        player_name VARCHAR(32) PRIMARY KEY,
        xp INT UNSIGNED NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Mundos comprados, um por jogador. A camada do mundo é WORLD_LAYER_BASE + id; o mapa fica em layer_custom.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_world (
        id INT AUTO_INCREMENT PRIMARY KEY,
        owner VARCHAR(32) NOT NULL UNIQUE,
        name VARCHAR(48) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Amigos com entrada em cada mundo.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_world_guest (
        world_id INT NOT NULL,
        guest VARCHAR(32) NOT NULL,
        can_build TINYINT(1) NOT NULL DEFAULT 0,
        PRIMARY KEY (world_id, guest),
        KEY by_guest (guest)
      )
    `);

    // Cofre, defesas compradas e escudo de cada mundo (tempos em ms).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_world_raid (
        world_id INT PRIMARY KEY,
        is_open TINYINT(1) NOT NULL DEFAULT 0,
        guards INT NOT NULL DEFAULT 0,
        towers INT NOT NULL DEFAULT 0,
        vault INT NOT NULL DEFAULT 0,
        vault_at BIGINT NOT NULL DEFAULT 0,
        shield_until BIGINT NOT NULL DEFAULT 0,
        last_raid VARCHAR(200) NOT NULL DEFAULT ''
      )
    `);

    // Progresso das missões de cada jogador.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_quest (
        player_name VARCHAR(32) NOT NULL,
        quest_id VARCHAR(32) NOT NULL,
        progress TEXT NOT NULL,
        done TINYINT(1) NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (player_name, quest_id)
      )
    `);

    console.log('[db] conectado ao MySQL, tabelas prontas.');
  } catch (err) {
    console.error('[db] falha ao conectar ao MySQL; o mercador ficará desativado.', err);
    pool = null;
  }
}

/**
 * O id 2 era das antigas Ilhas Suspensas e hoje é a Subterra. A linha 2 de layer_custom só vale como Subterra com esta
 * marca (gravada a cada salvamento da camada 2); a antiga, sem ela, é ignorada e, no primeiro salvamento da Subterra,
 * copiada para LEGACY_LAYER2_ID antes de ser substituída. Nada é apagado.
 */
const SUBTERRA_MARK = 'subterra';
const LEGACY_LAYER2_ID = 1002;
/** Posições salvas na camada 2 antes disto são das Ilhas Suspensas: o jogador volta a nascer na Camada 1. */
const SUBTERRA_OPENED_AT = new Date('2026-12-06T00:00:00-03:00');

/** Mapa salvo da camada, ou null se o banco está fora ou ainda não há registro. */
export async function loadLayerCustom(layerId: number): Promise<Partial<LayerCustomData> | null> {
  if (!pool) return null;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT data FROM layer_custom WHERE layer_id = ?', [layerId]);
  const raw = rows[0]?.data as string | undefined;
  const data = raw ? (JSON.parse(raw) as Partial<LayerCustomData>) : null;
  if (data && layerId === SUBTERRA_LAYER && data.mundo !== SUBTERRA_MARK) {
    console.log('[db] linha 2 de layer_custom é das antigas Ilhas Suspensas: ignorada na Subterra.');
    return null;
  }
  return data;
}

/** Grava (ou substitui) o mapa da camada. Lança erro se o banco não está disponível. */
export async function saveLayerCustom(layerId: number, data: Partial<LayerCustomData>): Promise<void> {
  if (!pool) throw new Error('Banco indisponível');
  if (layerId === SUBTERRA_LAYER) {
    data = { ...data, mundo: SUBTERRA_MARK };
    // Guarda a linha antiga (sem a marca) noutro id antes de gravar a Subterra por cima.
    await pool.query(
      `INSERT IGNORE INTO layer_custom (layer_id, data)
       SELECT ?, data FROM layer_custom
       WHERE layer_id = ? AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.mundo')) IS NULL`,
      [LEGACY_LAYER2_ID, SUBTERRA_LAYER],
    );
  }
  await pool.query(
    'INSERT INTO layer_custom (layer_id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)',
    [layerId, JSON.stringify(data)],
  );
}

export interface SavedPosition {
  layerId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Tipo de visão do jogador. */
  view: 'first' | 'third';
}

/** Grava a última posição do jogador. Silencioso se o banco está fora. */
export async function savePosition(playerName: string, pos: SavedPosition): Promise<void> {
  if (!pool) return;
  await pool.query(
    `INSERT INTO player_position (player_name, layer_id, x, y, z, yaw, view_mode) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE layer_id = VALUES(layer_id), x = VALUES(x), y = VALUES(y), z = VALUES(z), yaw = VALUES(yaw),
       view_mode = VALUES(view_mode)`,
    [playerName, pos.layerId, pos.x, pos.y, pos.z, pos.yaw, pos.view],
  );
}

/** Última posição salva, ou null se não há registro ou o banco está fora. */
export async function loadPosition(playerName: string): Promise<SavedPosition | null> {
  if (!pool) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT layer_id, x, y, z, yaw, view_mode, updated_at FROM player_position WHERE player_name = ?',
    [playerName],
  );
  const r = rows[0];
  // Parou nas antigas Ilhas Suspensas (mesmo id da Subterra): como se não houvesse posição salva.
  if (r && r.layer_id === SUBTERRA_LAYER && new Date(r.updated_at) < SUBTERRA_OPENED_AT) return null;
  // Parou na Subterra quando ela era outra camada: o mesmo ponto, agora embaixo da ilha.
  if (r && r.layer_id === SUBTERRA_LAYER) {
    r.layer_id = 1;
    r.x += SUBTERRA_ORIGIN.x;
    r.y += SUBTERRA_ORIGIN.y;
    r.z += SUBTERRA_ORIGIN.z;
  }
  return r
    ? { layerId: r.layer_id, x: r.x, y: r.y, z: r.z, yaw: r.yaw, view: r.view_mode === 'first' ? 'first' : 'third' }
    : null;
}

/** Configurações salvas do jogador, ou null se não há registro ou o banco está fora. */
export async function loadPlayerSettings(playerName: string): Promise<Record<string, unknown> | null> {
  if (!pool) return null;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT data FROM player_settings WHERE player_name = ?', [
    playerName,
  ]);
  const raw = rows[0]?.data as string | undefined;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

/** Grava as configurações do jogador. Silencioso se o banco está fora. */
export async function savePlayerSettings(playerName: string, data: Record<string, unknown>): Promise<void> {
  if (!pool) return;
  await pool.query(
    'INSERT INTO player_settings (player_name, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)',
    [playerName, JSON.stringify(data)],
  );
}

export function isDatabaseReady(): boolean {
  return pool !== null;
}

export function getCatalog(): ShopCatalogItem[] {
  return CATALOG;
}

function findCatalogItem(key: string): ShopCatalogItem | undefined {
  return CATALOG.find((i) => i.key === key);
}

/** Garante que o jogador tem uma carteira (cria com o saldo inicial na primeira vez) e devolve o saldo. */
export async function ensureWallet(playerName: string): Promise<number> {
  if (!pool) return 0;
  await pool.query('INSERT IGNORE INTO player_wallet (player_name, pepitas) VALUES (?, ?)', [
    playerName,
    STARTING_PEPITAS,
  ]);
  const [rows] = await pool.query<RowDataPacket[]>('SELECT pepitas FROM player_wallet WHERE player_name = ?', [
    playerName,
  ]);
  return (rows[0]?.pepitas as number | undefined) ?? 0;
}

export async function getInventory(playerName: string): Promise<{ key: string; quantity: number }[]> {
  if (!pool) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT item_key AS `key`, quantity FROM player_inventory WHERE player_name = ? AND quantity > 0',
    [playerName],
  );
  return rows as { key: string; quantity: number }[];
}

export async function getShopState(playerName: string): Promise<{
  pepitas: number;
  inventory: { key: string; quantity: number }[];
  world: WorldInfo | null;
  visits: WorldInfo[];
}> {
  const pepitas = await ensureWallet(playerName);
  const inventory = await getInventory(playerName);
  return { pepitas, inventory, world: await getWorldOf(playerName), visits: await getVisits(playerName) };
}

const worldInfo = (r: RowDataPacket): WorldInfo => ({
  layerId: WORLD_LAYER_BASE + (r.id as number),
  name: r.name as string,
  owner: r.owner as string,
});

/** Mundo pelo número da camada, ou null se não existe. Lança erro se o banco está fora. */
export async function getWorld(layerId: number): Promise<WorldInfo | null> {
  if (!pool) throw new Error('Banco indisponível');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, owner, name FROM player_world WHERE id = ?', [
    layerId - WORLD_LAYER_BASE,
  ]);
  return rows[0] ? worldInfo(rows[0]) : null;
}

/** Mundo do jogador, ou null se ainda não comprou (ou o banco está fora). */
export async function getWorldOf(playerName: string): Promise<WorldInfo | null> {
  if (!pool) return null;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, owner, name FROM player_world WHERE owner = ?', [
    playerName,
  ]);
  return rows[0] ? worldInfo(rows[0]) : null;
}

/** Mundos que convidaram o jogador. */
async function getVisits(playerName: string): Promise<WorldInfo[]> {
  if (!pool) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT w.id, w.owner, w.name FROM player_world_guest g JOIN player_world w ON w.id = g.world_id
     WHERE g.guest = ? ORDER BY w.name`,
    [playerName],
  );
  return rows.map(worldInfo);
}

/** Amigos de um mundo. Lança erro se o banco está fora. */
export async function loadWorldGuests(layerId: number): Promise<{ name: string; build: boolean }[]> {
  if (!pool) throw new Error('Banco indisponível');
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT guest, can_build FROM player_world_guest WHERE world_id = ? ORDER BY guest',
    [layerId - WORLD_LAYER_BASE],
  );
  return rows.map((r) => ({ name: r.guest as string, build: r.can_build === 1 }));
}

/** Põe o amigo na lista, ou muda se ele constrói. */
export async function saveWorldGuest(layerId: number, guest: string, build: boolean): Promise<void> {
  if (!pool) throw new Error('Banco indisponível');
  await pool.query(
    `INSERT INTO player_world_guest (world_id, guest, can_build) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE can_build = VALUES(can_build)`,
    [layerId - WORLD_LAYER_BASE, guest, build ? 1 : 0],
  );
}

export async function deleteWorldGuest(layerId: number, guest: string): Promise<void> {
  if (!pool) throw new Error('Banco indisponível');
  await pool.query('DELETE FROM player_world_guest WHERE world_id = ? AND guest = ?', [
    layerId - WORLD_LAYER_BASE,
    guest,
  ]);
}

export interface WorldRaidRow {
  open: boolean;
  guarda: number;
  torre: number;
  vault: number;
  at: number;
  shieldUntil: number;
  lastRaid: string;
}
const raidRow = (r: RowDataPacket): WorldRaidRow => ({
  open: r.is_open === 1,
  guarda: r.guards as number,
  torre: r.towers as number,
  vault: r.vault as number,
  at: Number(r.vault_at),
  shieldUntil: Number(r.shield_until),
  lastRaid: r.last_raid as string,
});

/**
 * Muda o cofre e as defesas de um mundo numa transação só. `change` recebe a linha já com o rendimento até agora e
 * devolve a nova, quanto entra (ou sai, negativo) na carteira de `player`, ou um erro (nada muda).
 */
export async function changeWorldRaid(
  layerId: number,
  player: string,
  change: (row: WorldRaidRow, now: number) => { row: WorldRaidRow; pepitas: number; log?: string } | { error: string },
): Promise<{ row: WorldRaidRow; pepitas: number } | { error: string }> {
  if (!pool) throw new Error('Banco indisponível');
  const id = layerId - WORLD_LAYER_BASE;
  await ensureWallet(player);
  await pool.query('INSERT IGNORE INTO player_world_raid (world_id) VALUES (?)', [id]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM player_world_raid WHERE world_id = ? FOR UPDATE', [
      id,
    ]);
    const now = Date.now();
    const before = raidRow(rows[0]);
    const result = change({ ...before, ...vaultAt(before, now) }, now);
    if ('error' in result) {
      await conn.rollback();
      return result;
    }
    const { row, pepitas, log } = result;
    if (pepitas !== 0) {
      const [res] = await conn.query<import('mysql2/promise').ResultSetHeader>(
        'UPDATE player_wallet SET pepitas = pepitas + ? WHERE player_name = ? AND pepitas + ? >= 0',
        [pepitas, player, pepitas],
      );
      if (res.affectedRows !== 1) {
        await conn.rollback();
        return { error: 'Pepitas insuficientes.' };
      }
      await conn.query(
        'INSERT INTO trade_log (player_name, item_key, kind, quantity, pepitas_delta) VALUES (?, ?, ?, 1, ?)',
        [player, log ?? 'vault', pepitas < 0 ? 'buy' : 'sell', pepitas],
      );
    }
    await conn.query(
      `UPDATE player_world_raid SET is_open = ?, guards = ?, towers = ?, vault = ?, vault_at = ?, shield_until = ?,
       last_raid = ? WHERE world_id = ?`,
      [
        row.open ? 1 : 0,
        row.guarda,
        row.torre,
        row.vault,
        Math.round(row.at),
        Math.round(row.shieldUntil),
        row.lastRaid.slice(0, 200),
        id,
      ],
    );
    await conn.commit();
    return { row, pepitas };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Cofre e defesas de um mundo. Lança erro se o banco está fora. */
export async function loadWorldRaid(layerId: number): Promise<WorldRaidRow> {
  if (!pool) throw new Error('Banco indisponível');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM player_world_raid WHERE world_id = ?', [
    layerId - WORLD_LAYER_BASE,
  ]);
  return rows[0]
    ? raidRow(rows[0])
    : { open: false, guarda: 0, torre: 0, vault: 0, at: 0, shieldUntil: 0, lastRaid: '' };
}

/** Alguns mundos abertos, sorteados, que o jogador pode invadir (nem o dele, nem os de amigos que o convidaram). */
export async function listRaidTargets(playerName: string): Promise<RaidTarget[]> {
  if (!pool) return [];
  const now = Date.now();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT w.id, w.owner, w.name, r.* FROM player_world_raid r JOIN player_world w ON w.id = r.world_id
     LEFT JOIN player_world_guest g ON g.world_id = w.id AND g.guest = ?
     WHERE r.is_open = 1 AND r.shield_until < ? AND w.owner <> ? AND g.guest IS NULL ORDER BY RAND() LIMIT 40`,
    [playerName, now, playerName],
  );
  return rows
    .map((r) => ({ ...worldInfo(r), vault: vaultAt(raidRow(r), now).vault }))
    .filter((t) => t.vault >= VAULT_MIN_RAID)
    .slice(0, 12);
}

/** Compra o mundo do jogador (um por conta) numa transação só: cobra e cria, ou não faz nada. */
export async function buyWorld(playerName: string): Promise<{ world: WorldInfo } | { error: string }> {
  if (!pool) return { error: 'O mercador está indisponível no momento.' };
  // Fora da transação: criar a carteira dentro dela prendia dois cliques seguidos um no outro (deadlock).
  await ensureWallet(playerName);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // A carteira travada põe em fila dois cliques seguidos do mesmo jogador.
    const [wallet] = await conn.query<RowDataPacket[]>(
      'SELECT pepitas FROM player_wallet WHERE player_name = ? FOR UPDATE',
      [playerName],
    );
    const [owned] = await conn.query<RowDataPacket[]>('SELECT id FROM player_world WHERE owner = ?', [playerName]);
    const error = owned.length
      ? 'Você já tem um mundo.'
      : ((wallet[0]?.pepitas as number | undefined) ?? 0) < WORLD_PRICE
        ? 'Pepitas insuficientes.'
        : null;
    if (error) {
      await conn.rollback();
      return { error };
    }
    await conn.query('UPDATE player_wallet SET pepitas = pepitas - ? WHERE player_name = ?', [WORLD_PRICE, playerName]);
    const name = `Mundo de ${playerName}`;
    const [res] = await conn.query<import('mysql2/promise').ResultSetHeader>(
      'INSERT INTO player_world (owner, name) VALUES (?, ?)',
      [playerName, name],
    );
    await conn.query(
      'INSERT INTO trade_log (player_name, item_key, kind, quantity, pepitas_delta) VALUES (?, "world", "buy", 1, ?)',
      [playerName, -WORLD_PRICE],
    );
    await conn.commit();
    return { world: { layerId: WORLD_LAYER_BASE + res.insertId, name, owner: playerName } };
  } catch (err) {
    await conn.rollback();
    console.error('[db] erro na compra do mundo', err);
    return { error: 'Erro ao processar a compra.' };
  } finally {
    conn.release();
  }
}

/** Compra ou venda atômica. Retorna o novo saldo, ou um erro (ex.: pepitas insuficientes). */
export async function trade(
  playerName: string,
  itemKey: string,
  kind: 'buy' | 'sell',
  quantity: number,
): Promise<{ pepitas: number } | { error: string }> {
  if (!pool) return { error: 'O mercador está indisponível no momento.' };
  const item = findCatalogItem(itemKey);
  if (!item) return { error: 'Item desconhecido.' };

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('INSERT IGNORE INTO player_wallet (player_name, pepitas) VALUES (?, ?)', [
      playerName,
      STARTING_PEPITAS,
    ]);
    const [walletRows] = await conn.query<RowDataPacket[]>(
      'SELECT pepitas FROM player_wallet WHERE player_name = ? FOR UPDATE',
      [playerName],
    );
    const pepitas = (walletRows[0]?.pepitas as number | undefined) ?? STARTING_PEPITAS;

    if (kind === 'buy') {
      const cost = item.buyPrice * quantity;
      if (pepitas < cost) {
        await conn.rollback();
        return { error: 'Pepitas insuficientes.' };
      }
      await conn.query('UPDATE player_wallet SET pepitas = pepitas - ? WHERE player_name = ?', [cost, playerName]);
      await conn.query(
        'INSERT INTO player_inventory (player_name, item_key, quantity) VALUES (?, ?, ?) ' +
          'ON DUPLICATE KEY UPDATE quantity = quantity + ?',
        [playerName, itemKey, quantity, quantity],
      );
      await conn.query(
        'INSERT INTO trade_log (player_name, item_key, kind, quantity, pepitas_delta) VALUES (?, ?, "buy", ?, ?)',
        [playerName, itemKey, quantity, -cost],
      );
    } else {
      const [invRows] = await conn.query<RowDataPacket[]>(
        'SELECT quantity FROM player_inventory WHERE player_name = ? AND item_key = ? FOR UPDATE',
        [playerName, itemKey],
      );
      const owned = (invRows[0]?.quantity as number | undefined) ?? 0;
      if (owned < quantity) {
        await conn.rollback();
        return { error: 'Você não tem itens suficientes para vender.' };
      }
      const gain = item.sellPrice * quantity;
      await conn.query('UPDATE player_inventory SET quantity = quantity - ? WHERE player_name = ? AND item_key = ?', [
        quantity,
        playerName,
        itemKey,
      ]);
      await conn.query('UPDATE player_wallet SET pepitas = pepitas + ? WHERE player_name = ?', [gain, playerName]);
      await conn.query(
        'INSERT INTO trade_log (player_name, item_key, kind, quantity, pepitas_delta) VALUES (?, ?, "sell", ?, ?)',
        [playerName, itemKey, quantity, gain],
      );
    }

    await conn.commit();
    const [after] = await conn.query<RowDataPacket[]>('SELECT pepitas FROM player_wallet WHERE player_name = ?', [
      playerName,
    ]);
    return { pepitas: (after[0]?.pepitas as number | undefined) ?? 0 };
  } catch (err) {
    await conn.rollback();
    console.error('[db] erro na troca', err);
    return { error: 'Erro ao processar a troca.' };
  } finally {
    conn.release();
  }
}

/**
 * Gravações de missão ainda em curso, por jogador. Quem atravessa um portal conclui a missão numa sala e carrega o
 * progresso na outra logo em seguida: a leitura espera a gravação terminar para não pegar o estado de antes.
 */
const pendingQuestSaves = new Map<string, Promise<unknown>>();

/** Progresso salvo de uma missão, ou null se o jogador ainda não começou (ou o banco está fora). */
export async function loadQuest(
  playerName: string,
  questId: string,
): Promise<{ progress: Record<string, number>; done: boolean } | null> {
  if (!pool) return null;
  await pendingQuestSaves.get(playerName)?.catch(() => undefined);
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT progress, done FROM player_quest WHERE player_name = ? AND quest_id = ?',
    [playerName, questId],
  );
  const r = rows[0];
  if (!r) return null;
  try {
    return { progress: JSON.parse(r.progress as string) as Record<string, number>, done: r.done === 1 };
  } catch {
    return { progress: {}, done: r.done === 1 };
  }
}

export async function saveQuest(
  playerName: string,
  questId: string,
  progress: Record<string, number>,
  done: boolean,
): Promise<void> {
  if (!pool) return;
  const db = pool;
  // Encadeia na gravação anterior do mesmo jogador, para a ordem no banco ser a ordem dos eventos.
  const before = pendingQuestSaves.get(playerName) ?? Promise.resolve();
  const save = before
    .catch(() => undefined)
    .then(() =>
      db.query(
        `INSERT INTO player_quest (player_name, quest_id, progress, done) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE progress = VALUES(progress), done = VALUES(done)`,
        [playerName, questId, JSON.stringify(progress), done ? 1 : 0],
      ),
    );
  pendingQuestSaves.set(playerName, save);
  try {
    await save;
  } finally {
    if (pendingQuestSaves.get(playerName) === save) pendingQuestSaves.delete(playerName);
  }
}

/** Soma Pepitas à carteira do jogador e devolve o novo saldo. */
/** XP total do jogador (0 se nunca ganhou nenhuma ou sem banco). */
export async function getXp(playerName: string): Promise<number> {
  if (!pool) return 0;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT xp FROM player_progress WHERE player_name = ?', [
    playerName,
  ]);
  return (rows[0]?.xp as number | undefined) ?? 0;
}

/** Níveis das habilidades do jogador (todos 0 se nunca subiu nenhuma ou sem banco). */
export async function getSkillLevels(playerName: string): Promise<SkillLevels> {
  const levels = emptySkillLevels();
  if (!pool) return levels;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT spark, fireball, lightning, nova FROM player_skills WHERE player_name = ?',
    [playerName],
  );
  const row = rows[0];
  if (row) for (const id of SKILL_IDS) levels[id] = Number(row[id] ?? 0);
  return levels;
}

/** Sobe uma habilidade um nível, se houver ponto livre (`maxSpent` = nível do jogador − 1) e ela não estiver no máximo. */
export async function upgradeSkill(playerName: string, spell: SpellId, maxSpent: number): Promise<boolean> {
  if (!pool) return false;
  await pool.query('INSERT IGNORE INTO player_skills (player_name) VALUES (?)', [playerName]);
  // `spell` vem de SKILL_IDS (lista fechada, ver parseSkillUpgrade), então não há injeção no nome da coluna.
  const [res] = await pool.query<ResultSetHeader>(
    `UPDATE player_skills SET ${spell} = ${spell} + 1
     WHERE player_name = ? AND ${spell} < ? AND (spark + fireball + lightning + nova) < ?`,
    [playerName, SKILL_MAX_LEVEL, maxSpent],
  );
  return res.affectedRows > 0;
}

/** Soma XP e devolve o novo total. */
export async function addXp(playerName: string, amount: number): Promise<number> {
  if (!pool) return 0;
  await pool.query(
    'INSERT INTO player_progress (player_name, xp) VALUES (?, ?) ON DUPLICATE KEY UPDATE xp = xp + VALUES(xp)',
    [playerName, amount],
  );
  return getXp(playerName);
}

export async function addPepitas(playerName: string, amount: number): Promise<number> {
  if (!pool) return 0;
  await ensureWallet(playerName);
  await pool.query('UPDATE player_wallet SET pepitas = pepitas + ? WHERE player_name = ?', [amount, playerName]);
  return ensureWallet(playerName);
}

/** Soma `quantity` unidades de um item ao inventário do jogador. */
export async function addItem(playerName: string, itemKey: string, quantity: number): Promise<void> {
  if (!pool) return;
  await pool.query(
    `INSERT INTO player_inventory (player_name, item_key, quantity) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`,
    [playerName, itemKey, quantity],
  );
}

/** Gasta 1 unidade de um item do inventário. Devolve false se o jogador não tem. */
export async function consumeItem(playerName: string, itemKey: string): Promise<boolean> {
  if (!pool) return false;
  const [res] = await pool.query<import('mysql2/promise').ResultSetHeader>(
    'UPDATE player_inventory SET quantity = quantity - 1 WHERE player_name = ? AND item_key = ? AND quantity > 0',
    [playerName, itemKey],
  );
  return res.affectedRows > 0;
}

/** Cria a conta. Devolve false se o nome já existe (sem diferenciar maiúsculas). Lança erro se o banco está fora. */
export async function createAccount(username: string, passHash: string): Promise<boolean> {
  if (!pool) throw new Error('Banco indisponível');
  const [res] = await pool.query<import('mysql2/promise').ResultSetHeader>(
    'INSERT IGNORE INTO account (username, pass_hash) VALUES (?, ?)',
    [username, passHash],
  );
  return res.affectedRows > 0;
}

/** Conta pelo nome (nome canônico e hash da senha), ou null. Lança erro se o banco está fora. */
export async function getAccount(username: string): Promise<{ username: string; passHash: string } | null> {
  if (!pool) throw new Error('Banco indisponível');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT username, pass_hash FROM account WHERE username = ?', [
    username,
  ]);
  return rows[0] ? { username: rows[0].username as string, passHash: rows[0].pass_hash as string } : null;
}

/** Uma conta cadastrada, com a última posição salva (se o jogador já entrou no mundo). */
export interface AccountRow {
  username: string;
  createdAt: Date;
  layerId: number | null;
  lastSeen: Date | null;
}

/** Todas as contas, da mais nova para a mais antiga. Lança erro se o banco está fora. */
export async function listAccounts(): Promise<AccountRow[]> {
  if (!pool) throw new Error('Banco indisponível');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.username, a.created_at, p.layer_id, p.updated_at
     FROM account a
     LEFT JOIN player_position p ON p.player_name = a.username
     ORDER BY a.created_at DESC`,
  );
  return rows.map((r) => ({
    username: r.username as string,
    createdAt: r.created_at as Date,
    layerId: (r.layer_id as number | null) ?? null,
    lastSeen: (r.updated_at as Date | null) ?? null,
  }));
}
