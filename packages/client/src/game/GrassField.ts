// Gramado da Camada 1: grama baixa e densa no estilo da touceira do editor (Grass.ts: lâminas, vento e pisoteio), semeada em volta da
// câmera nos campos e na floresta. Nada é salvo nem passa pela rede: o lugar de cada tufo sai só da posição, então
// todos veem a mesma grama. Os blocos nascem aos poucos (poucos ms por quadro) e somem ao ficar longe; com a distância,
// cada bloco desenha menos tufos.
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { biomeWeights, createRng, groundHeight, insideDigSphere, type LevelLayout } from '@ambar/shared';
import { ROAD_PREFIX, WHEAT_PREFIX } from './Trails.ts';
import { FIELD_FADE, FIELD_LOD_SWITCH, FIELD_RADIUS, fieldKeep, grassFieldProto } from './Grass.ts';

/** Lado (m) do bloco e até onde (m) há grama. */
const CHUNK = 8;
const VIEW = FIELD_FADE.end;
/** Tufos por m² perto da câmera (ao longe, menos: FIELD_FADE em Grass.ts). Poucos e largos (FIELD_RADIUS): metade dos tufos e um terço menos triângulos que 20 tufos estreitos, cobrindo o mesmo chão. */
const DENSITY = 5;
/** Tempo (ms) por quadro para semear blocos novos. */
const BUDGET_MS = 8;
/** Grama só acima disto (m sobre o mar: abaixo é praia) e em chão mais plano que isto. */
const MIN_ABOVE_SEA = 2.2;
const MAX_SLOPE = 0.5;
/** Passo (m) da amostra do chão e dos biomas do bloco: medir em cada tufo custava vários ms por bloco. */
const GROUND_STEP = 0.4;
const BIOME_STEP = 2;
/** Quanto (m) a base entra no chão: o relevo desenhado em voxels arredonda quinas e fica um pouco abaixo da conta. */
const SINK = 0.03;
/** Perto de um corte do editor, o tufo só nasce se o chão existe nele e em volta (a beira do buraco é arredondada). */
const DIG_REACH = 0.5;
/**
 * Até onde (fração da meia largura do ponto) o gramado fica fora das trilhas: a terra e as pedrinhas da beira (a faixa
 * desenhada em Trails.ts vai um pouco além, mas a última parte é só a borda esmaecida).
 */
const TRAIL_EDGE = 1.12;
/** Nas estradas de pedra, a faixa toda (as pedras vão até a beira). */
const ROAD_EDGE = 1.3;
/** Trigo: quantas vezes mais alto que a grama e o tom que multiplica o verde do molde (vira dourado). */
const WHEAT_TALL = 3.2;
const WHEAT_TINT = [2.3, 1.05, 1.6] as const;
/** Pontos seguidos da mesma trilha mais longe que isso (m) não se ligam (o mesmo MAX_LINK de Trails.ts). */
const TRAIL_LINK = 8;

/** Trechos das trilhas de terra e das estradas de pedra (pares de pontos seguidos da mesma passada) com o raio livre. */
function trailSegments(
  layout: LevelLayout,
  wheat = false,
): { ax: number; az: number; bx: number; bz: number; r: number }[] {
  const out: { ax: number; az: number; bx: number; bz: number; r: number }[] = [];
  const last = new Map<string, { x: number; z: number; radius: number }>();
  for (const p of layout.trails ?? []) {
    if (p.kind.startsWith(WHEAT_PREFIX) !== wheat) continue;
    const edge = wheat ? 1 : p.kind.startsWith(ROAD_PREFIX) ? ROAD_EDGE : TRAIL_EDGE;
    // Ponto solto (passada de um clique só) também limpa a grama.
    out.push({ ax: p.x, az: p.z, bx: p.x, bz: p.z, r: p.radius * edge });
    const prev = last.get(p.kind);
    if (prev && Math.hypot(p.x - prev.x, p.z - prev.z) <= TRAIL_LINK)
      out.push({ ax: prev.x, az: prev.z, bx: p.x, bz: p.z, r: Math.max(prev.radius, p.radius) * edge });
    last.set(p.kind, p);
  }
  return out;
}

const AROUND = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Meia diagonal (m) do bloco: o ponto dele mais perto ou mais longe da câmera. */
const HALF_DIAGONAL = CHUNK * Math.SQRT1_2;

interface FieldChunk {
  near: Mesh | null;
  far: Mesh | null;
  count: number;
  x: number;
  z: number;
  cx: number;
  cz: number;
  version: number;
}

/** Liga o gramado à cena. `layout` é lido ao semear: mudou o relevo ou os cortes, os blocos são refeitos. */
export function createGrassField(scene: Scene, layout: LevelLayout): void {
  const chunks = new Map<string, FieldChunk>();
  let queue: FieldChunk[] = [];
  let version = 0;
  let seen: unknown[] = [];
  let since = 1e9;

  const build = (c: FieldChunk) => {
    c.version = version;
    const rng = createRng((Math.imul(c.cx, 73856093) ^ Math.imul(c.cz, 19349663)) >>> 0);
    const sea = layout.seaLevel ?? -Infinity;
    const x0 = c.cx * CHUNK;
    const z0 = c.cz * CHUNK;
    // Chão e biomas amostrados numa grade do bloco (com uma linha de folga para a inclinação).
    const gn = Math.round(CHUNK / GROUND_STEP) + 1;
    const ground = new Float32Array(gn * gn);
    for (let j = 0; j < gn; j++)
      for (let i = 0; i < gn; i++)
        ground[j * gn + i] = groundHeight(layout, x0 + i * GROUND_STEP, z0 + j * GROUND_STEP);
    const bn = CHUNK / BIOME_STEP + 1;
    const campos = new Float32Array(bn * bn);
    const floresta = new Float32Array(bn * bn);
    for (let j = 0; j < bn; j++) {
      for (let i = 0; i < bn; i++) {
        const b = biomeWeights(x0 + i * BIOME_STEP, z0 + j * BIOME_STEP);
        campos[j * bn + i] = b.campos;
        floresta[j * bn + i] = b.floresta;
      }
    }
    const lerp = (field: Float32Array, n: number, step: number, x: number, z: number) => {
      const u = Math.min(n - 1.001, (x - x0) / step);
      const v = Math.min(n - 1.001, (z - z0) / step);
      const i = Math.floor(u);
      const j = Math.floor(v);
      const a = u - i;
      const b = v - j;
      const k = j * n + i;
      return (field[k] * (1 - a) + field[k + 1] * a) * (1 - b) + (field[k + n] * (1 - a) + field[k + n + 1] * a) * b;
    };
    // Trilhas de terra e estradas de pedra que passam perto do bloco: o gramado não nasce em cima.
    const touches = (s: { ax: number; az: number; bx: number; bz: number; r: number }) =>
      Math.min(s.ax, s.bx) - s.r < x0 + CHUNK &&
      Math.max(s.ax, s.bx) + s.r > x0 &&
      Math.min(s.az, s.bz) - s.r < z0 + CHUNK &&
      Math.max(s.az, s.bz) + s.r > z0;
    const roads = trailSegments(layout).filter(touches);
    // Campos de trigo do editor: ali o tufo vira trigo (alto e dourado), em qualquer bioma.
    const fields = trailSegments(layout, true).filter(touches);
    const inside = (list: typeof roads, x: number, z: number) =>
      list.some((s) => {
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const len2 = dx * dx + dz * dz;
        const t = len2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2)) : 0;
        return Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.r;
      });
    const onRoad = (x: number, z: number) => inside(roads, x, z);
    const cuts = (layout.dug ?? []).some(
      (d) => Math.abs(d.x - c.x) < CHUNK + (d.radius ?? 1) * 2 && Math.abs(d.z - c.z) < CHUNK + (d.radius ?? 1) * 2,
    );
    // Um tufo por quadradinho, em ordem sorteada: o tapete sai por igual (sorteio puro deixava falhas e montes) e, ao
    // longe, desenhar só os primeiros continua espalhado.
    const side = Math.round(Math.sqrt(CHUNK * CHUNK * DENSITY));
    const order = Array.from({ length: side * side }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const cell = CHUNK / side;
    const matrices: number[] = [];
    const colors: number[] = [];
    for (const o of order) {
      // Todos os sorteios antes dos testes: um tufo recusado não muda os seguintes.
      const x = x0 + ((o % side) + rng()) * cell;
      const z = z0 + (Math.floor(o / side) + rng()) * cell;
      const size = 0.85 + rng() * 0.35;
      const tall = 0.75 + rng() * 0.5;
      const yaw = rng() * Math.PI * 2;
      const pick = rng();
      const tone = rng();
      const f = lerp(floresta, bn, BIOME_STEP, x, z);
      const green = lerp(campos, bn, BIOME_STEP, x, z) + f;
      const wheat = fields.length > 0 && inside(fields, x, z);
      if (!wheat && pick > green * green) continue;
      if (roads.length && onRoad(x, z)) continue;
      const y = lerp(ground, gn, GROUND_STEP, x, z);
      if (y < sea + MIN_ABOVE_SEA + (tone - 0.5) * 1.2 || y > 34) continue;
      const d = GROUND_STEP;
      const xa = Math.max(x0, x - d);
      const xb = Math.min(x0 + CHUNK, x + d);
      const za = Math.max(z0, z - d);
      const zb = Math.min(z0 + CHUNK, z + d);
      const gx = (lerp(ground, gn, GROUND_STEP, xb, z) - lerp(ground, gn, GROUND_STEP, xa, z)) / (xb - xa);
      const gz = (lerp(ground, gn, GROUND_STEP, x, zb) - lerp(ground, gn, GROUND_STEP, x, za)) / (zb - za);
      if (Math.hypot(gx, gz) > MAX_SLOPE) continue;
      if (cuts) {
        const dug = (ax: number, az: number) =>
          insideDigSphere(layout, x + ax * DIG_REACH, y - 0.05, z + az * DIG_REACH);
        if (dug(0, 0) || AROUND.some(([ax, az]) => dug(ax, az))) continue;
      }
      // Quina ou buraquinho debaixo do tufo: parte dele ficaria no ar.
      const r = FIELD_RADIUS * 1.08;
      const loose = AROUND.some(([ax, az]) => {
        const px = Math.min(x0 + CHUNK, Math.max(x0, x + ax * r));
        const pz = Math.min(z0 + CHUNK, Math.max(z0, z + az * r));
        return y + gx * (px - x) + gz * (pz - z) - lerp(ground, gn, GROUND_STEP, px, pz) > SINK;
      });
      if (loose) continue;
      const patch =
        0.5 + 0.5 * Math.sin(x * 0.13 + Math.sin(z * 0.09) * 2.1) * Math.cos(z * 0.11 + Math.sin(x * 0.07) * 1.7);
      // O tufo acompanha a encosta (a base é puxada para o plano do chão, as lâminas seguem em pé): reto, o lado de
      // baixo ficava no ar.
      const cs = Math.cos(yaw) * size;
      const sn = Math.sin(yaw) * size;
      const sy = size * tall * (0.85 + 0.3 * patch) * (wheat ? WHEAT_TALL : 1);
      matrices.push(cs, gx * cs - gz * sn, -sn, 0, 0, sy, 0, 0, sn, gx * sn + gz * cs, cs, 0, x, y - SINK, z, 1);
      const k = 0.86 + tone * 0.28;
      const warm = patch * 0.12;
      if (wheat) colors.push(k * WHEAT_TINT[0] * (1 + warm), k * WHEAT_TINT[1], k * WHEAT_TINT[2], 1);
      else colors.push(k * (1 + warm) * (1 - 0.45 * f), k * (1 - 0.28 * f), k * (1 - warm * 0.5) * (1 - 0.1 * f), 1);
    }
    c.count = matrices.length / 16;
    if (!c.count) {
      c.near?.setEnabled(false);
      c.far?.setEnabled(false);
      return;
    }
    const matrixData = new Float32Array(matrices);
    const colorData = new Float32Array(colors);
    // Ordem em que os tufos somem com a distância (o shader encolhe cada um quando a fração passa por ele).
    const rankData = new Float32Array(c.count).map((_, i) => (i + 0.5) / c.count);
    const fill = (mesh: Mesh | null, lod: 'near' | 'far') => {
      if (!mesh) {
        mesh = grassFieldProto(scene, lod).clone(`gramado-${lod}-${c.cx},${c.cz}`);
        mesh.makeGeometryUnique(); // as instâncias ficam na geometria: clones não podem compartilhá-la
        mesh.isVisible = true;
        mesh.isPickable = false;
        mesh.setEnabled(false); // quem escolhe qual dos dois aparece é o refresh
      }
      mesh.thinInstanceSetBuffer('matrix', matrixData, 16, true);
      mesh.thinInstanceSetBuffer('color', colorData, 4, true);
      mesh.thinInstanceSetBuffer('grassRank', rankData, 1, true);
      mesh.thinInstanceRefreshBoundingInfo(true);
      return mesh;
    };
    c.near = fill(c.near, 'near');
    c.far = fill(c.far, 'far');
    since = 1e9; // mostra já no próximo quadro
  };

  const refresh = (px: number, pz: number) => {
    // Relevo ou cortes novos: refaz os blocos aos poucos, sem tirar os que estão na tela.
    const now = [layout.heightmap?.data, layout.dug, layout.dug?.length, layout.trails, layout.trails?.length];
    if (now.some((v, i) => v !== seen[i])) {
      seen = now;
      version++;
    }
    const i0 = Math.floor((px - VIEW) / CHUNK);
    const i1 = Math.floor((px + VIEW) / CHUNK);
    const j0 = Math.floor((pz - VIEW) / CHUNK);
    const j1 = Math.floor((pz + VIEW) / CHUNK);
    for (let cx = i0; cx <= i1; cx++) {
      for (let cz = j0; cz <= j1; cz++) {
        const key = `${cx},${cz}`;
        if (chunks.has(key)) continue;
        const x = (cx + 0.5) * CHUNK;
        const z = (cz + 0.5) * CHUNK;
        // O bloco nasce antes de o canto dele entrar na vista (senão aparece de uma vez, quadrado).
        if (Math.hypot(x - px, z - pz) > VIEW + HALF_DIAGONAL) continue;
        chunks.set(key, { near: null, far: null, count: 0, x, z, cx, cz, version: -1 });
      }
    }
    queue = [];
    for (const [key, c] of chunks) {
      const dist = Math.hypot(c.x - px, c.z - pz);
      if (dist > VIEW + HALF_DIAGONAL + CHUNK) {
        c.near?.dispose();
        c.far?.dispose();
        chunks.delete(key);
        continue;
      }
      if (c.version !== version) queue.push(c);
      if (!c.near || !c.far || !c.count) continue;
      // Só desenha os tufos que o ponto mais perto do bloco ainda mostra (o shader some com os demais aos poucos).
      const want = Math.min(c.count, Math.ceil(c.count * fieldKeep(Math.max(0, dist - HALF_DIAGONAL)) + 1));
      // Os dois moldes ficam ligados no bloco que a troca atravessa: o shader escolhe tufo a tufo.
      const { at, band } = FIELD_LOD_SWITCH;
      const near = dist - HALF_DIAGONAL < at + band / 2;
      const far = dist + HALF_DIAGONAL > at - band / 2 && want > 1;
      c.near.setEnabled(near);
      c.far.setEnabled(far);
      if (c.near.thinInstanceCount !== want) c.near.thinInstanceCount = want;
      if (c.far.thinInstanceCount !== want) c.far.thinInstanceCount = want;
    }
    queue.sort((a, b) => Math.hypot(b.x - px, b.z - pz) - Math.hypot(a.x - px, a.z - pz)); // o mais perto sai primeiro
  };

  const observer = scene.onBeforeRenderObservable.add(() => {
    const cam = scene.activeCamera;
    if (!cam) return;
    since += scene.getEngine().getDeltaTime();
    if (since > 100) {
      since = 0;
      refresh(cam.globalPosition.x, cam.globalPosition.z);
    }
    const end = performance.now() + BUDGET_MS;
    while (queue.length && performance.now() < end) build(queue.pop()!);
  });
  scene.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
}
