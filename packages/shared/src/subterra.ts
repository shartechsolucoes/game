// Subterra (Camada 2): o mapa subterrâneo gerado por scripts/gerar-subterra.mjs. Salões ligados por túneis, com chão
// e teto de rocha por ponto da grade (heightmap.data e heightmap.ceilingData, em cm). A física é a mesma de todas as
// camadas (terrain.ts lê o teto); este arquivo só decodifica os dados e responde o bioma de cada ponto.
import type { Heightmap } from './level.ts';
import subterraRaw from './subterra.json';

/** Id antigo da Subterra, de quando era uma camada à parte (testes, posições e edições salvas no banco). Hoje ela fica embaixo da ilha. */
export const SUBTERRA_LAYER = 2;

/** Bioma de um ponto: f fungos, r raízes, c cristais de âmbar, l lava, x rocha. */
export type SubterraBiome = 'f' | 'r' | 'c' | 'l' | 'x';

export interface SubterraHall {
  nome: string;
  x: number;
  z: number;
  /** Raio médio (m); a borda varia até 20% pelo ruído. */
  r: number;
  /** Altura do chão no meio do salão (m). */
  chao: number;
  /** Altura do teto acima do chão no meio (m). */
  teto: number;
  bioma: SubterraBiome;
}

interface SubterraRaw {
  nome: string;
  semente: number;
  cell: number;
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  scale: number;
  offset: [number, number, number];
  /** Ponto da Camada 1 que fica sobre a origem da Subterra (a boca da caverna). */
  origemNaSuperficie: { x: number; z: number };
  data16: string;
  ceil16: string;
  biomas: { cell: number; cols: number; rows: number; minX: number; minZ: number; data: string };
  saloes: SubterraHall[];
  lava: { x: number; z: number; radius: number }[];
  coletaveis: { x: number; z: number; kind: string; y: number; size: string }[];
}

const raw = subterraRaw as unknown as SubterraRaw;

/** Inteiros de 16 bits (cm) em base64 → Float32Array (Node e navegador). */
function decode16(b64: string): Float32Array {
  const bin = (globalThis as unknown as { atob(s: string): string }).atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return Float32Array.from(new Int16Array(bytes.buffer));
}

let terrain: Heightmap | undefined;

/** Chão e teto da Subterra (decodificados na primeira chamada; ninguém altera os vetores). */
export function subterraTerrain(): Heightmap {
  terrain ??= {
    cell: raw.cell,
    cols: raw.cols,
    rows: raw.rows,
    minX: raw.minX,
    minZ: raw.minZ,
    scale: raw.scale,
    offset: raw.offset,
    data: decode16(raw.data16) as unknown as number[],
    ceilingData: decode16(raw.ceil16),
  };
  return terrain;
}

/** Dados fixos da Subterra além do relevo: salões, poças de lava, coletáveis e o ponto correspondente na superfície. */
export const SUBTERRA = {
  nome: raw.nome,
  semente: raw.semente,
  origemNaSuperficie: raw.origemNaSuperficie,
  saloes: raw.saloes,
  lava: raw.lava,
  coletaveis: raw.coletaveis,
} as const;

/** Origem da Subterra no mundo da ilha: embaixo da boca da caverna, ~80 m abaixo da sala (menos que isso, o teto fura o relevo). */
export const SUBTERRA_ORIGIN = { x: raw.origemNaSuperficie.x, y: -27.2, z: raw.origemNaSuperficie.z } as const;
/** Altura (m, no mundo) acima do teto mais alto da Subterra: abaixo dela, com rocha por cima, é a Subterra. */
export const SUBTERRA_TOP = SUBTERRA_ORIGIN.y + 15;

/** Bioma da Subterra em (x, z), pela grade de 4 m gravada pelo gerador; fora do mapa é rocha. */
export function subterraBiomeAt(x: number, z: number): SubterraBiome {
  const b = raw.biomas;
  const i = Math.floor((x - b.minX) / b.cell);
  const j = Math.floor((z - b.minZ) / b.cell);
  if (i < 0 || j < 0 || i >= b.cols || j >= b.rows) return 'x';
  return b.data[j * b.cols + i] as SubterraBiome;
}
