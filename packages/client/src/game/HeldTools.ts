import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Ferramentas que o personagem segura: machado, picareta, martelo e a pedra do arremesso. Feitas por código, com cor
 * por vértice em tons de pintura (sombra embaixo, fio claro). O cabo fica no eixo Z (a cabeça em +Z) e o fio em +Y,
 * que é como a mão do esqueleto segura; a origem é o ponto da pega.
 */
export type HeldTool = 'axe' | 'pick' | 'hammer' | 'stone';

type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const c = Color3.FromHexString(h);
  return [c.r, c.g, c.b];
};
const mixRgb = (a: RGB, b: RGB, k: number): RGB => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
  a[2] + (b[2] - a[2]) * k,
];

/** Ferramentas um pouco maiores que as de verdade: leem melhor de longe, como as proporções dos personagens. */
const TOOL_SCALE = 1.25;

const WOOD_DARK = hex('#5a3620');
const WOOD = hex('#8a5a33');
const LEATHER = hex('#3b2530');
const STEEL_DARK = hex('#3f4658');
const STEEL = hex('#7d8aa0');
const EDGE = hex('#e6eef5');
const AMBER = hex('#ffb02e');
const STONE_DARK = hex('#6c675f');
const STONE = hex('#a39c8f');

class Builder {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  /** Quadrilátero com vértices próprios (face chapada), na ordem anti-horária vista de fora. */
  private quad(p: RGB[], c: RGB[]) {
    const b = this.positions.length / 3;
    p.forEach((v, i) => {
      this.positions.push(...v);
      this.colors.push(...c[i], 1);
    });
    this.indices.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }

  /** Liga anéis seguidos (mesmo número de pontos) e fecha as pontas. */
  loft(rings: { pts: RGB[]; color: RGB[] }[]) {
    const n = rings[0].pts.length;
    for (let i = 0; i < rings.length - 1; i++) {
      const [a, b] = [rings[i], rings[i + 1]];
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        this.quad([a.pts[k], a.pts[j], b.pts[j], b.pts[k]], [a.color[k], a.color[j], b.color[j], b.color[k]]);
      }
    }
    for (const [r, flip] of [
      [rings[0], true],
      [rings[rings.length - 1], false],
    ] as const) {
      for (let k = 1; k < n - 1; k += 2) {
        const ids = [0, k, k + 1, Math.min(k + 2, n - 1)];
        if (flip) ids.reverse();
        this.quad(
          ids.map((i) => r.pts[i]),
          ids.map((i) => r.color[i]),
        );
      }
    }
  }

  /** Cabo: tubo de 6 lados ao longo de Z; `stops` = [z, raio, cor, desvio em Y]. */
  shaft(stops: [number, number, RGB, number?][]) {
    this.loft(
      stops.map(([z, r, color, bow = 0]) => ({
        pts: Array.from({ length: 6 }, (_, k) => {
          const a = (k / 6) * Math.PI * 2;
          return [Math.cos(a) * r * 0.8, Math.sin(a) * r + bow, z] as RGB;
        }),
        color: Array.from({ length: 6 }, (_, k) => mixRgb(color, [0.08, 0.04, 0.1], k % 2 ? 0.28 : 0)),
      })),
    );
  }

  /**
   * Peça de metal ao longo de Y (da parte de trás ao fio): `stops` = [y, z de baixo, z de cima, meia espessura, cor].
   * As quinas são chanfradas.
   */
  blade(stops: [number, number, number, number, RGB][]) {
    this.loft(
      stops.map(([y, z0, z1, t, color]) => {
        const c = Math.min(t, (z1 - z0) * 0.22);
        const low = mixRgb(color, STEEL_DARK, 0.45);
        return {
          pts: [
            [t, y, z0 + c],
            [t, y, z1 - c],
            [t * 0.35, y, z1],
            [-t * 0.35, y, z1],
            [-t, y, z1 - c],
            [-t, y, z0 + c],
            [-t * 0.35, y, z0],
            [t * 0.35, y, z0],
          ] as RGB[],
          color: [low, color, color, color, color, low, low, low],
        };
      }),
    );
  }

  build(name: string, scene: Scene): Mesh {
    const vd = new VertexData();
    vd.positions = this.positions.map((v) => v * TOOL_SCALE);
    vd.colors = this.colors;
    vd.indices = this.indices;
    const normals: number[] = [];
    VertexData.ComputeNormals(vd.positions, vd.indices, normals);
    vd.normals = normals;
    const mesh = new Mesh(name, scene);
    vd.applyToMesh(mesh);
    return mesh;
  }
}

/** Cabo de 78 cm: couro na pega, madeira, anéis de metal. */
function handle(b: Builder, top: number) {
  b.shaft([
    [-0.17, 0.016, STEEL_DARK],
    [-0.16, 0.027, STEEL],
    [-0.135, 0.027, STEEL_DARK],
    [-0.13, 0.021, LEATHER],
    [-0.04, 0.023, LEATHER, 0.002],
    [0.07, 0.021, LEATHER, 0.004],
    [0.075, 0.019, WOOD_DARK, 0.004],
    [0.22, 0.018, WOOD, 0.01],
    [top - 0.12, 0.02, WOOD, 0.006],
    [top, 0.022, WOOD_DARK],
    [top + 0.03, 0.014, WOOD_DARK],
  ]);
}

function build(kind: HeldTool, scene: Scene): Mesh {
  const b = new Builder();
  if (kind === 'axe') {
    const z = 0.46;
    handle(b, z + 0.07);
    // Cabeça: dorso curto, pescoço estreito e lâmina que abre para baixo ("barbada"), com o fio claro.
    b.blade([
      [-0.085, z - 0.035, z + 0.035, 0.026, STEEL_DARK],
      [-0.05, z - 0.045, z + 0.045, 0.032, STEEL],
      [0.0, z - 0.045, z + 0.045, 0.033, STEEL],
      [0.05, z - 0.04, z + 0.045, 0.024, STEEL],
      [0.1, z - 0.07, z + 0.075, 0.018, STEEL],
      [0.15, z - 0.125, z + 0.105, 0.013, mixRgb(STEEL, EDGE, 0.25)],
      [0.175, z - 0.15, z + 0.115, 0.009, EDGE],
      [0.2, z - 0.14, z + 0.1, 0.001, EDGE],
    ]);
    // Cravo de âmbar atravessando o olho do machado.
    b.blade([
      [-0.02, z - 0.02, z + 0.02, 0.04, AMBER],
      [0.02, z - 0.02, z + 0.02, 0.04, AMBER],
    ]);
  } else if (kind === 'pick') {
    const z = 0.47;
    handle(b, z + 0.05);
    const arm = (s: number): [number, number, number, number, RGB][] => [
      [0.03 * s, z - 0.032, z + 0.034, 0.026, STEEL],
      [0.12 * s, z - 0.034, z + 0.02, 0.02, STEEL],
      [0.2 * s, z - 0.05, z - 0.012, 0.013, mixRgb(STEEL, EDGE, 0.3)],
      [0.26 * s, z - 0.076, z - 0.062, 0.004, EDGE],
    ];
    b.blade([...arm(-1).reverse(), ...arm(1)]);
    b.blade([
      [-0.018, z - 0.018, z + 0.02, 0.034, AMBER],
      [0.018, z - 0.018, z + 0.02, 0.034, AMBER],
    ]);
  } else if (kind === 'hammer') {
    const z = 0.43;
    handle(b, z + 0.06);
    b.blade([
      [-0.11, z - 0.05, z + 0.05, 0.05, STEEL_DARK],
      [-0.09, z - 0.06, z + 0.06, 0.06, STEEL],
      [-0.055, z - 0.045, z + 0.045, 0.045, STEEL_DARK],
      [0.055, z - 0.045, z + 0.045, 0.045, STEEL_DARK],
      [0.09, z - 0.06, z + 0.06, 0.06, STEEL],
      [0.11, z - 0.05, z + 0.05, 0.05, mixRgb(STEEL, EDGE, 0.5)],
    ]);
    b.blade([
      [-0.02, z - 0.02, z + 0.02, 0.052, AMBER],
      [0.02, z - 0.02, z + 0.02, 0.052, AMBER],
    ]);
  } else {
    // Pedra: gomo irregular que cabe na mão.
    const ring = (z: number, r: number, color: RGB, s: number) => ({
      pts: Array.from({ length: 6 }, (_, k) => {
        const a = (k / 6) * Math.PI * 2 + s;
        const rr = r * (0.88 + 0.18 * Math.sin(k * 2.4 + s * 5));
        return [Math.cos(a) * rr, Math.sin(a) * rr, z] as RGB;
      }),
      color: Array.from({ length: 6 }, (_, k) => mixRgb(color, STONE_DARK, (k * 0.37 + s) % 0.6)),
    });
    b.loft([
      ring(-0.1, 0.045, STONE_DARK, 0.2),
      ring(-0.05, 0.1, STONE, 0.35),
      ring(0.03, 0.115, STONE, 0.5),
      ring(0.09, 0.06, STONE, 0.7),
    ]);
  }
  return b.build(`held-${kind}`, scene);
}

const protos = new WeakMap<Scene, Partial<Record<HeldTool, Mesh>>>();

/** Uma ferramenta pronta para prender na mão (molde feito uma vez por cena; cada personagem usa uma cópia). */
export function createHeldTool(scene: Scene, kind: HeldTool, name: string) {
  let set = protos.get(scene);
  if (!set) protos.set(scene, (set = {}));
  let proto = set[kind];
  if (!proto) {
    proto = set[kind] = build(kind, scene);
    // PBR como os personagens, para a mesma luz (inclusive a do céu) valer na arma.
    const mat = new PBRMaterial(`held-${kind}-mat`, scene);
    mat.albedoColor = Color3.White();
    mat.metallic = 0;
    mat.roughness = kind === 'stone' ? 0.95 : 0.5;
    mat.maxSimultaneousLights = 9;
    proto.material = mat;
    proto.isVisible = false;
    proto.isPickable = false;
  }
  // Cópia (a malha é a mesma na placa de vídeo), não instância: instância não recebe sombra.
  const mesh = proto.clone(name);
  mesh.isVisible = true;
  mesh.isPickable = false;
  return mesh;
}
