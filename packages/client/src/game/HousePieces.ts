// Kit de casa do editor: piso, paredes (inteira, com porta, com janela), colunas, viga, cerca, escada, telhado,
// empena e alicerce. Cada modelo é montado por código uma vez por cena, com cor por vértice (tábuas de tons
// diferentes, telhas e pedras), e as medidas seguem PIECE_SHAPES (shared/constants.ts), que é o que colide.

import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import {
  GRID_CELL,
  HOUSE_DOOR_HEIGHT,
  HOUSE_DOOR_WIDTH,
  HOUSE_FLOOR,
  HOUSE_RAILING_HEIGHT,
  HOUSE_ROOF_RISE,
  HOUSE_STOREY,
  HOUSE_WALL_HEIGHT,
  HOUSE_WALL_THICK,
  HOUSE_WINDOW_HEAD,
  HOUSE_WINDOW_SILL,
  HOUSE_WINDOW_WIDTH,
  PIECE_SHAPES,
  createRng,
  type HousePiece,
} from '@ambar/shared';
import { jitterRadial, paint } from './Trees.ts';

const HALF = GRID_CELL / 2;

/** Tons das tábuas (madeira clara a média), da estrutura (escura), das telhas e das pedras. */
const PLANK = [
  new Color3(0.72, 0.5, 0.3),
  new Color3(0.64, 0.43, 0.25),
  new Color3(0.78, 0.57, 0.35),
  new Color3(0.58, 0.39, 0.22),
];
const FRAME = new Color3(0.4, 0.25, 0.14);
const CORE = new Color3(0.3, 0.2, 0.12);
const TILE = [new Color3(0.78, 0.34, 0.22), new Color3(0.7, 0.29, 0.19), new Color3(0.84, 0.42, 0.26)];
const STONE = [
  new Color3(0.72, 0.68, 0.6),
  new Color3(0.62, 0.58, 0.52),
  new Color3(0.8, 0.74, 0.62),
  new Color3(0.56, 0.62, 0.42),
];
const GLASS = new Color3(0.5, 0.72, 0.8);
const SHUTTER = new Color3(0.3, 0.56, 0.48);

type Rng = () => number;

/** Peças de um modelo: cada caixa já pintada, depois todas viram uma malha só. */
class Parts {
  readonly list: Mesh[] = [];
  constructor(
    private scene: Scene,
    private name: string,
    readonly rng: Rng,
  ) {}

  /** Caixa centrada em (x, y, z), com giro opcional em X (inclinação) e Y, pintada com `color`. */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: Color3,
    rot: { x?: number; y?: number; z?: number } = {},
  ) {
    const m = MeshBuilder.CreateBox(`${this.name}-${this.list.length}`, { width: w, height: h, depth: d }, this.scene);
    m.position.set(x, y, z);
    m.rotation.set(rot.x ?? 0, rot.y ?? 0, rot.z ?? 0);
    paint(m, color, 0.1, this.rng);
    this.list.push(m);
    return m;
  }

  /** Tom sorteado de uma paleta. */
  pick(palette: Color3[]) {
    return palette[Math.floor(this.rng() * palette.length)];
  }

  merge(): Mesh {
    const mesh = Mesh.MergeMeshes(this.list, true, true)!;
    mesh.name = this.name;
    return mesh;
  }
}

/** Material das peças da casa: só cor por vértice, sem brilho. */
function houseMaterial(scene: Scene): StandardMaterial {
  const found = scene.getMaterialByName('house-piece-mat') as StandardMaterial | null;
  if (found) return found;
  const mat = new StandardMaterial('house-piece-mat', scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 4;
  return mat;
}

/** Vãos de uma parede (m, no sistema dela): x de x0 a x1, altura de y0 a y1. */
interface Hole {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Trechos de [-HALF, HALF] livres dos vãos que cortam a faixa de altura [y0, y1]. */
function freeSpans(holes: Hole[], y0: number, y1: number): [number, number][] {
  let spans: [number, number][] = [[-HALF, HALF]];
  for (const h of holes) {
    if (h.y1 <= y0 + 1e-3 || h.y0 >= y1 - 1e-3) continue;
    const next: [number, number][] = [];
    for (const [a, b] of spans) {
      if (h.x1 <= a || h.x0 >= b) {
        next.push([a, b]);
        continue;
      }
      if (h.x0 > a) next.push([a, h.x0]);
      if (h.x1 < b) next.push([h.x1, b]);
    }
    spans = next;
  }
  return spans.filter(([a, b]) => b - a > 0.02);
}

/**
 * Parede de tábuas deitadas (lambri) dos dois lados de um miolo escuro, com montantes nas pontas e frechais em
 * cima e embaixo. `holes` abre vãos (porta, janela) em todas as camadas.
 */
function plankWall(p: Parts, holes: Hole[], height = HOUSE_WALL_HEIGHT) {
  const ROWS = 10;
  const rowH = height / ROWS;
  const core = HOUSE_WALL_THICK * 0.6;
  for (let r = 0; r < ROWS; r++) {
    const y0 = r * rowH;
    const y1 = y0 + rowH;
    for (const [a, b] of freeSpans(holes, y0, y1)) {
      const w = b - a;
      const cx = (a + b) / 2;
      p.box(w, rowH, core, cx, y0 + rowH / 2, 0, CORE);
      for (const side of [1, -1]) {
        // Cada tábua inclina um pouco para fora embaixo, como lambri sobreposto.
        p.box(w, rowH * 1.08, 0.035, cx, y0 + rowH / 2, side * (core / 2 + 0.02), p.pick(PLANK), {
          x: side * -0.07,
        });
      }
    }
  }
  const trim = HOUSE_WALL_THICK + 0.04;
  for (const [a, b] of freeSpans(holes, 0, 0.12)) p.box(b - a, 0.12, trim, (a + b) / 2, 0.06, 0, FRAME);
  p.box(GRID_CELL, 0.12, trim, 0, height - 0.06, 0, FRAME);
  for (const x of [-HALF + 0.06, HALF - 0.06]) p.box(0.12, height, trim, x, height / 2, 0, FRAME);
}

function floorTemplate(p: Parts) {
  // Base escura (aparece nas frestas) e tábuas no sentido de X.
  p.box(GRID_CELL - 0.02, HOUSE_FLOOR - 0.06, GRID_CELL - 0.02, 0, (HOUSE_FLOOR - 0.06) / 2, 0, CORE);
  const COUNT = 8;
  const w = GRID_CELL / COUNT;
  for (let i = 0; i < COUNT; i++) {
    const z = -HALF + w * (i + 0.5);
    p.box(GRID_CELL - 0.01, 0.06, w - 0.018, 0, HOUSE_FLOOR - 0.03 + (p.rng() - 0.5) * 0.01, z, p.pick(PLANK), {
      y: (p.rng() - 0.5) * 0.006,
    });
  }
}

function foundationTemplate(p: Parts, scene: Scene, name: string) {
  const shape = PIECE_SHAPES.houseFoundation;
  const h = shape.top - shape.bottom;
  p.box(GRID_CELL, h, GRID_CELL, 0, shape.bottom + h / 2, 0, STONE[1]);
  p.box(GRID_CELL + 0.04, 0.1, GRID_CELL + 0.04, 0, shape.top - 0.05, 0, STONE[2]);
  // Pedras arredondadas nas quatro faces, em duas fiadas desencontradas logo abaixo da tampa.
  for (let side = 0; side < 4; side++) {
    const yaw = (side * Math.PI) / 2;
    for (let row = 0; row < 2; row++) {
      const y = shape.top - 0.2 - row * 0.32;
      let x = -HALF + (row ? 0.1 : -0.1);
      let i = 0;
      while (x < HALF) {
        const w = 0.42 + p.rng() * 0.22;
        const cx = Math.max(-HALF + w / 2, Math.min(HALF - w / 2, x + w / 2));
        const stone = MeshBuilder.CreateIcoSphere(
          `${name}-st${side}-${row}-${i}`,
          { radius: 1, subdivisions: 1, flat: true },
          scene,
        );
        stone.scaling.set(w / 2, 0.16 + p.rng() * 0.03, 0.09);
        // Na face +Z da pedra; o giro leva para cada lado do alicerce.
        const lx = cx;
        const lz = HALF + 0.01;
        stone.position.set(lx * Math.cos(yaw) + lz * Math.sin(yaw), y, -lx * Math.sin(yaw) + lz * Math.cos(yaw));
        stone.rotation.set((p.rng() - 0.5) * 0.15, yaw + (p.rng() - 0.5) * 0.2, (p.rng() - 0.5) * 0.15);
        jitterRadial(stone, 0.25);
        paint(stone, p.pick(STONE), 0.25, p.rng);
        p.list.push(stone);
        x += w * 0.95;
        i++;
      }
    }
  }
}

function doorTemplate(p: Parts) {
  const half = HOUSE_DOOR_WIDTH / 2;
  plankWall(p, [{ x0: -half, x1: half, y0: 0, y1: HOUSE_DOOR_HEIGHT }]);
  const depth = HOUSE_WALL_THICK + 0.06;
  for (const s of [-1, 1]) p.box(0.1, HOUSE_DOOR_HEIGHT, depth, s * (half + 0.05), HOUSE_DOOR_HEIGHT / 2, 0, FRAME);
  p.box(HOUSE_DOOR_WIDTH + 0.3, 0.16, depth, 0, HOUSE_DOOR_HEIGHT + 0.08, 0, FRAME);
  p.box(HOUSE_DOOR_WIDTH, 0.03, HOUSE_WALL_THICK, 0, 0.015, 0, FRAME); // soleira
}

function windowTemplate(p: Parts) {
  const half = HOUSE_WINDOW_WIDTH / 2;
  const y0 = HOUSE_WINDOW_SILL;
  const y1 = HOUSE_WINDOW_HEAD;
  const h = y1 - y0;
  plankWall(p, [{ x0: -half, x1: half, y0, y1 }]);
  const depth = HOUSE_WALL_THICK + 0.06;
  for (const s of [-1, 1]) p.box(0.08, h, depth, s * (half + 0.04), (y0 + y1) / 2, 0, FRAME);
  p.box(HOUSE_WINDOW_WIDTH + 0.16, 0.1, depth, 0, y1 + 0.05, 0, FRAME);
  p.box(HOUSE_WINDOW_WIDTH + 0.3, 0.06, HOUSE_WALL_THICK + 0.18, 0, y0 - 0.03, 0, FRAME); // peitoril
  p.box(HOUSE_WINDOW_WIDTH, h, 0.02, 0, (y0 + y1) / 2, 0, GLASS);
  p.box(0.05, h, 0.06, 0, (y0 + y1) / 2, 0, FRAME);
  p.box(HOUSE_WINDOW_WIDTH, 0.05, 0.06, 0, (y0 + y1) / 2, 0, FRAME);
  // Venezianas abertas, do lado de fora (+Z).
  const out = HOUSE_WALL_THICK / 2 + 0.05;
  for (const s of [-1, 1]) {
    const cx = s * (half + 0.09 + half / 2);
    p.box(half - 0.02, h - 0.04, 0.04, cx, (y0 + y1) / 2, out, SHUTTER);
    for (const fy of [0.3, 0.7]) p.box(half - 0.06, 0.05, 0.03, cx, y0 + h * fy, out + 0.03, FRAME);
  }
}

function railingTemplate(p: Parts) {
  const H = HOUSE_RAILING_HEIGHT;
  for (const x of [-HALF + 0.05, 0, HALF - 0.05]) p.box(0.1, H, 0.1, x, H / 2, 0, FRAME);
  p.box(GRID_CELL, 0.08, 0.12, 0, H - 0.04, 0, p.pick(PLANK));
  p.box(GRID_CELL, 0.06, 0.08, 0, 0.15, 0, p.pick(PLANK));
  for (const x of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75])
    p.box(0.045, H - 0.25, 0.045, x, 0.15 + (H - 0.25) / 2, 0, PLANK[3]);
}

function columnTemplate(p: Parts, scene: Scene, name: string) {
  const H = HOUSE_WALL_HEIGHT;
  const post = MeshBuilder.CreateCylinder(`${name}-post`, { diameter: 0.28, height: H, tessellation: 8 }, scene);
  post.position.set(0, H / 2, 0);
  paint(post, PLANK[3], 0.12, p.rng);
  p.list.push(post);
  p.box(0.38, 0.14, 0.38, 0, 0.07, 0, FRAME);
  p.box(0.36, 0.14, 0.36, 0, H - 0.07, 0, FRAME);
}

function beamTemplate(p: Parts) {
  const shape = PIECE_SHAPES.houseBeam;
  const h = shape.top - shape.bottom;
  p.box(GRID_CELL, h, HOUSE_WALL_THICK, 0, shape.bottom + h / 2, 0, FRAME);
}

function stairsTemplate(p: Parts) {
  const shape = PIECE_SHAPES.houseStairs;
  const run = shape.halfD * 2; // 4 m
  const front = shape.offsetZ + shape.halfD; // +Z da escada: onde ela começa, no piso de baixo
  const STEPS = 15;
  const rise = HOUSE_STOREY / STEPS;
  const depth = run / STEPS;
  const width = shape.halfW * 2 - 0.2;
  for (let i = 0; i < STEPS; i++) {
    // O topo de cada degrau fica na rampa da física, no meio dele.
    const top = rise * (i + 0.5);
    p.box(width, 0.06, depth + 0.04, 0, top - 0.03, front - depth * (i + 0.5), p.pick(PLANK));
  }
  const angle = Math.atan2(HOUSE_STOREY, run);
  const length = Math.hypot(HOUSE_STOREY, run) + 0.1;
  for (const s of [-1, 1]) {
    p.box(0.08, 0.32, length, s * (shape.halfW - 0.05), HOUSE_STOREY / 2 - 0.12, front - run / 2, FRAME, {
      x: angle,
    });
  }
}

function roofTemplate(p: Parts) {
  const angle = Math.atan2(HOUSE_ROOF_RISE, GRID_CELL);
  const slope = Math.hypot(HOUSE_ROOF_RISE, GRID_CELL);
  const EAVE = 0.4; // beiral além da ponta baixa
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  // Ponto a `u` m pela encosta, a partir da ponta baixa (+Z), e `n` m para fora da superfície.
  const at = (u: number, n: number) => ({ y: u * sin + n * cos, z: HALF - u * cos + n * sin });
  const len = slope + EAVE;
  const board = at(slope / 2 - EAVE / 2, -0.04);
  p.box(GRID_CELL + 0.04, 0.08, len, 0, board.y, board.z, CORE, { x: angle });
  const ROW = 0.36;
  const rows = Math.ceil(len / ROW);
  for (let r = 0; r < rows; r++) {
    const u = -EAVE + ROW * (r + 0.5);
    const c = at(u, 0.03 + 0.005 * (r % 2));
    // Telhas desencontradas a cada fiada.
    const shift = r % 2 ? 0.25 : 0;
    for (let k = -1; k < 4; k++) {
      const x0 = Math.max(-HALF - 0.02, -HALF + k * 0.5 + shift);
      const x1 = Math.min(HALF + 0.02, -HALF + (k + 1) * 0.5 + shift);
      if (x1 - x0 < 0.05) continue;
      p.box(x1 - x0 - 0.02, 0.05, ROW + 0.08, (x0 + x1) / 2, c.y, c.z, p.pick(TILE), {
        x: angle + 0.06,
        y: (p.rng() - 0.5) * 0.03,
      });
    }
  }
}

function gableTemplate(p: Parts) {
  const ROWS = 8;
  const rowH = HOUSE_ROOF_RISE / ROWS;
  for (let r = 0; r < ROWS; r++) {
    const ym = rowH * (r + 0.5);
    // O triângulo sobe de -X (0) para +X (HOUSE_ROOF_RISE), igual ao telhado ao lado.
    const x0 = -HALF + (ym / HOUSE_ROOF_RISE) * GRID_CELL;
    const w = HALF - x0;
    if (w < 0.05) continue;
    p.box(w, rowH * 1.06, HOUSE_WALL_THICK, x0 + w / 2, ym, 0, p.pick(PLANK), { x: (p.rng() - 0.5) * 0.03 });
  }
  p.box(0.12, HOUSE_ROOF_RISE, HOUSE_WALL_THICK + 0.04, HALF - 0.06, HOUSE_ROOF_RISE / 2, 0, FRAME);
}

/** Modelo (escondido) de uma peça do kit de casa: as instâncias saem dele. */
export function houseTemplate(scene: Scene, kind: HousePiece, name: string): Mesh {
  const p = new Parts(scene, name, createRng(kind.length * 977 + kind.charCodeAt(5)));
  switch (kind) {
    case 'houseFoundation':
      foundationTemplate(p, scene, name);
      break;
    case 'houseFloor':
      floorTemplate(p);
      break;
    case 'houseWall':
      plankWall(p, []);
      break;
    case 'houseDoor':
      doorTemplate(p);
      break;
    case 'houseWindow':
      windowTemplate(p);
      break;
    case 'houseRailing':
      railingTemplate(p);
      break;
    case 'houseColumn':
      columnTemplate(p, scene, name);
      break;
    case 'houseBeam':
      beamTemplate(p);
      break;
    case 'houseStairs':
      stairsTemplate(p);
      break;
    case 'houseRoof':
      roofTemplate(p);
      break;
    case 'houseGable':
      gableTemplate(p);
      break;
  }
  const mesh = p.merge();
  mesh.material = houseMaterial(scene);
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}
