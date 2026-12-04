// Kit de pedra talhada low poly: blocos com frente plana e borda arredondada, muros em fiadas desencontradas,
// rochas arredondadas. Montado como cor por vértice numa malha só. Usado pela ponte de pedra (StoneBridge.ts) e
// pensado para muros e casas com o mesmo estilo.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';

// Estilo low poly: cor chapada por face, sem textura; o volume vem dos chanfros e da luz.
export const STONE = [
  new Color3(0.74, 0.73, 0.7),
  new Color3(0.66, 0.66, 0.63),
  new Color3(0.8, 0.79, 0.75),
  new Color3(0.6, 0.6, 0.57),
  new Color3(0.7, 0.68, 0.62),
  new Color3(0.76, 0.71, 0.62),
  new Color3(0.66, 0.67, 0.68),
];
export const STONE_CORE = new Color3(0.3, 0.3, 0.29);
export const ARCH = [new Color3(0.84, 0.83, 0.79), new Color3(0.78, 0.77, 0.73)];
export const CAP = new Color3(0.8, 0.79, 0.75);
/** Rochas da base das pontas. */
export const ROCK = [new Color3(0.58, 0.57, 0.55), new Color3(0.52, 0.52, 0.5), new Color3(0.64, 0.62, 0.58)];
/** Pedras com musgo: cinza puxado para o verde. */
export const MOSSY = [new Color3(0.64, 0.67, 0.56), new Color3(0.6, 0.64, 0.52)];
export const MOSS = [new Color3(0.4, 0.56, 0.2), new Color3(0.48, 0.64, 0.24), new Color3(0.36, 0.5, 0.2)];

export type Rng = () => number;

/** Musgo pintado na pedra: no que olha para cima (`top`) e no fundo das juntas (`seam`), de 0 a 1. */
export type Moss = { top: number; seam: number };
const NO_MOSS: Moss = { top: 0, seam: 0 };
const mix = (a: number, b: number, t: number) => Math.min(1, a + (b - a) * t);
/** Manchas de musgo (ruído suave pela posição): o musgo cobre partes do topo, não o topo inteiro. */
const patch = (x: number, y: number, z: number) =>
  Math.max(0, Math.min(1, 0.35 + 0.9 * Math.sin(x * 2.1 + z * 1.7) * Math.sin(z * 2.6 - x * 1.2 + y * 1.9)));

export type V3 = [number, number, number];

/** Vértices de uma malha em montagem: posição, normal e cor (uma cor chapada por face). */
export class Geo {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /** Polígono convexo plano (3 ou 4 cantos) com normal para fora do centro `mid`. */
  face(pts: V3[], mid: V3, color: Color3, shade: number) {
    const [a, b, c] = pts;
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    if (n[0] * (cx - mid[0]) + n[1] * (cy - mid[1]) + n[2] * (cz - mid[2]) < 0) n = [-n[0], -n[1], -n[2]];
    // Topo um pouco mais claro e base mais escura: dá volume mesmo na sombra.
    // Cada faceta com um tom levemente diferente (sorteio fixo pela posição): a pedra fica lapidada, low poly.
    const facet = 1 + ((Math.abs(Math.sin(cx * 12.9898 + cy * 78.233 + cz * 37.719) * 43758.5453) % 1) - 0.5) * 0.08;
    const k = shade * facet * (n[1] > 0.5 ? 1.05 : n[1] < -0.5 ? 0.78 : 0.94);
    const base = this.pos.length / 3;
    for (const p of pts) {
      this.pos.push(...p);
      this.nor.push(...n);
      this.col.push(Math.min(1, color.r * k), Math.min(1, color.g * k), Math.min(1, color.b * k), 1);
    }
    for (let i = 1; i < pts.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }

  /** Polígono com uma normal por canto (sombreado suave, para a frente arredondada das pedras). */
  smooth(pts: { p: V3; n: V3 }[], color: Color3, shade: number, moss = 0, mossColor = color) {
    const base = this.pos.length / 3;
    for (const { p, n } of pts) {
      this.pos.push(...p);
      this.nor.push(...n);
      // Mais claro onde a normal olha para cima: leitura de volume mesmo na sombra.
      const k = shade * (0.9 + Math.max(0, n[1]) * 0.12);
      const g = moss * Math.max(0, Math.min(1, (n[1] - 0.2) / 0.5)) * patch(p[0], p[1], p[2]);
      this.col.push(
        mix(color.r * k, mossColor.r, g),
        mix(color.g * k, mossColor.g, g),
        mix(color.b * k, mossColor.b, g),
        1,
      );
    }
    for (let i = 1; i < pts.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }

  toMesh(name: string, scene: Scene, material: StandardMaterial): Mesh {
    const mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = this.pos;
    vd.normals = this.nor;
    vd.colors = this.col;
    vd.indices = this.idx;
    vd.applyToMesh(mesh, false);
    mesh.material = material;
    mesh.useVertexColors = true;
    mesh.hasVertexAlpha = false;
    mesh.receiveShadows = true;
    return mesh;
  }
}

/** Blocos da ponte: pedra (cantos chanfrados, forma irregular) e madeira/musgo (caixas retas). */
export class Boxes {
  readonly stoneGeo = new Geo();
  readonly plainGeo = new Geo();
  constructor(readonly rng: Rng) {}

  pick(palette: Color3[]) {
    return palette[Math.floor(this.rng() * palette.length)];
  }

  /**
   * Bloco de centro (x, y, z) e meias medidas (hx, hy, hz) no sistema da ponte (x ao longo, z de lado), inclinado
   * `pitch` rad em torno de z. Com `bevel`, os cantos e arestas são chanfrados e cada canto sai um pouco torto
   * (`jitter`), então nenhum bloco é igual ao outro.
   */
  private solid(
    geo: Geo,
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    color: Color3,
    pitch: number,
    bevel: number,
    jitter: number,
  ) {
    const c = Math.cos(pitch);
    const s = Math.sin(pitch);
    const tone = 1 + (this.rng() - 0.5) * 0.14;
    const b = Math.min(bevel, hx * 0.45, hy * 0.45, hz * 0.45);
    const j = () => (this.rng() - 0.5) * 2 * jitter;
    const place = (px: number, py: number, pz: number): V3 => [x + px * c - py * s, y + px * s + py * c, z + pz];
    const mid: V3 = [x, y, z];
    const signs = [-1, 1];
    // Para cada canto, três pontos: recuados nos dois eixos que não são o da face (P[0] na face x, P[1] na y, P[2] na z).
    const P = new Map<string, V3[]>();
    for (const sx of signs)
      for (const sy of signs)
        for (const sz of signs) {
          const dx = j();
          const dy = j();
          const dz = j();
          P.set(`${sx}${sy}${sz}`, [
            place(sx * hx + dx, sy * (hy - b) + dy, sz * (hz - b) + dz),
            place(sx * (hx - b) + dx, sy * hy + dy, sz * (hz - b) + dz),
            place(sx * (hx - b) + dx, sy * (hy - b) + dy, sz * hz + dz),
          ]);
        }
    const at = (sx: number, sy: number, sz: number, axis: number) => P.get(`${sx}${sy}${sz}`)![axis];
    const face = (pts: V3[]) => geo.face(pts, mid, color, tone);
    // Faces principais.
    for (const sx of signs) face([at(sx, -1, -1, 0), at(sx, 1, -1, 0), at(sx, 1, 1, 0), at(sx, -1, 1, 0)]);
    for (const sy of signs) face([at(-1, sy, -1, 1), at(1, sy, -1, 1), at(1, sy, 1, 1), at(-1, sy, 1, 1)]);
    for (const sz of signs) face([at(-1, -1, sz, 2), at(1, -1, sz, 2), at(1, 1, sz, 2), at(-1, 1, sz, 2)]);
    if (b <= 0.001) return;
    // Chanfros das 12 arestas e triângulos dos 8 cantos.
    for (const sx of signs)
      for (const sy of signs) face([at(sx, sy, -1, 0), at(sx, sy, -1, 1), at(sx, sy, 1, 1), at(sx, sy, 1, 0)]);
    for (const sx of signs)
      for (const sz of signs) face([at(sx, -1, sz, 0), at(sx, -1, sz, 2), at(sx, 1, sz, 2), at(sx, 1, sz, 0)]);
    for (const sy of signs)
      for (const sz of signs) face([at(-1, sy, sz, 1), at(-1, sy, sz, 2), at(1, sy, sz, 2), at(1, sy, sz, 1)]);
    for (const sx of signs)
      for (const sy of signs) for (const sz of signs) face([at(sx, sy, sz, 0), at(sx, sy, sz, 1), at(sx, sy, sz, 2)]);
  }

  /** Caixa reta só com cor (madeira, musgo, miolo). */
  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, color: Color3, pitch = 0) {
    this.solid(this.plainGeo, x, y, z, hx, hy, hz, color, pitch, Math.min(0.015, hx, hy, hz) * 0.6, 0);
  }

  /** Miolo da ponte: pedra sem chanfro (aparece nos espelhos dos degraus e nas juntas). */
  core(x: number, y: number, z: number, hx: number, hy: number, hz: number) {
    this.solid(this.stoneGeo, x, y, z, hx, hy, hz, STONE_CORE, 0, 0, 0);
  }

  /**
   * Bloco de pedra no mesmo estilo de stoneSlab: caixa de cantos e arestas arredondados (sombreado liso), base escura.
   * Centro (x, y, z), meias medidas (hx, hy, hz), inclinado `pitch` rad em torno de z, musgo no topo `moss` (0 a 1).
   */
  stone(x: number, y: number, z: number, hx: number, hy: number, hz: number, color: Color3, pitch = 0, moss = 0) {
    const r = Math.min(0.07, Math.min(hx, hy, hz) * 0.45) * (0.7 + this.rng() * 0.3);
    const tone = 0.9 + this.rng() * 0.16;
    const mc = this.pick(MOSS);
    const cs = Math.cos(pitch);
    const sn = Math.sin(pitch);
    const H: V3 = [hx, hy, hz];
    const I: V3 = [hx - r, hy - r, hz - r];
    const t = r * Math.tan(Math.PI / 8);
    const coords = (i: number) => [-H[i], -I[i] - t, -I[i], I[i], I[i] + t, H[i]];
    const geo = this.stoneGeo;
    for (let a = 0; a < 3; a++)
      for (const sg of [-1, 1]) {
        const b = (a + 1) % 3;
        const c = (a + 2) % 3;
        const cb = coords(b);
        const cc = coords(c);
        const ids: number[][] = [];
        for (let i = 0; i < 6; i++) {
          ids.push([]);
          for (let j = 0; j < 6; j++) {
            const q: V3 = [0, 0, 0];
            q[a] = sg * H[a];
            q[b] = cb[i];
            q[c] = cc[j];
            const cl = q.map((v, k) => Math.max(-I[k], Math.min(I[k], v))) as V3;
            const n = norm([q[0] - cl[0], q[1] - cl[1], q[2] - cl[2]]);
            const p: V3 = [cl[0] + n[0] * r, cl[1] + n[1] * r, cl[2] + n[2] * r];
            const wn: V3 = [n[0] * cs - n[1] * sn, n[0] * sn + n[1] * cs, n[2]];
            ids[i].push(geo.pos.length / 3);
            geo.pos.push(x + p[0] * cs - p[1] * sn, y + p[0] * sn + p[1] * cs, z + p[2]);
            geo.nor.push(...wn);
            const k = tone * (0.9 + Math.max(0, wn[1]) * 0.16) * (wn[1] < -0.5 ? 0.55 : 1) * (0.97 + this.rng() * 0.06);
            const g = moss * Math.max(0, Math.min(1, (wn[1] - 0.3) / 0.5)) * patch(x + p[0], y + p[1], z + p[2]) * 1.4;
            geo.col.push(mix(color.r * k, mc.r, g), mix(color.g * k, mc.g, g), mix(color.b * k, mc.b, g), 1);
          }
        }
        for (let i = 0; i < 5; i++)
          for (let j = 0; j < 5; j++)
            geo.idx.push(ids[i][j], ids[i + 1][j], ids[i + 1][j + 1], ids[i][j], ids[i + 1][j + 1], ids[i][j + 1]);
      }
  }
  /** Mancha de musgo sobre a face de cima de uma caixa (topo em `top`). */
  mossTop(x: number, top: number, z: number, hx: number, hz: number) {
    const w = hx * (0.4 + this.rng() * 0.5);
    const d = hz * (0.4 + this.rng() * 0.5);
    const ox = (this.rng() - 0.5) * (hx - w) * 2;
    const oz = (this.rng() - 0.5) * (hz - d) * 2;
    this.box(x + ox, top + 0.012, z + oz, w, 0.014, d, this.pick(MOSS));
  }

  /** Mancha de musgo na face de fora (lado `side`) de um bloco da lateral. */
  mossSide(x: number, y: number, face: number, side: number, hx: number, hy: number) {
    const w = hx * (0.35 + this.rng() * 0.5);
    const h = hy * (0.4 + this.rng() * 0.6);
    const oy = (this.rng() - 0.5) * (hy - h) * 2;
    this.box(x + (this.rng() - 0.5) * (hx - w) * 2, y + oy, face + side * 0.015, w, h, 0.016, this.pick(MOSS));
  }
}

/** Material da ponte: só a cor por vértice, sem brilho (low poly, como as peças da casa). */
export function stoneMaterial(scene: Scene): StandardMaterial {
  const found = scene.getMaterialByName('pedra-talhada-mat') as StandardMaterial | null;
  if (found) return found;
  const mat = new StandardMaterial('pedra-talhada-mat', scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 4;
  return mat;
}

export type P2 = [number, number];
/** Ponto da face de uma parede: (u ao longo, v para cima, d para fora) → posição no sistema da ponte. */
export type Place = (u: number, v: number, d: number) => V3;

export const centroid = (poly: P2[]): P2 => [
  poly.reduce((s, p) => s + p[0], 0) / poly.length,
  poly.reduce((s, p) => s + p[1], 0) / poly.length,
];

/** Encolhe o polígono `by` m em direção ao centro. */
export function shrink(poly: P2[], by: number): P2[] {
  const [cx, cy] = centroid(poly);
  return poly.map(([x, y]) => {
    const d = Math.hypot(x - cx, y - cy) || 1;
    const k = Math.max(0.05, (d - by) / d);
    return [cx + (x - cx) * k, cy + (y - cy) * k];
  });
}

/** Corta cada canto (um passo de Chaikin): a pedra fica com os cantos arredondados. */
export function roundCorners(poly: P2[], t = 0.22): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    out.push([a[0] + (b[0] - a[0]) * (1 - t), a[1] + (b[1] - a[1]) * (1 - t)]);
  }
  return out;
}

export function area(poly: P2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/**
 * Uma pedra esculpida: o contorno `poly` (na face) com cantos gastos de raios diferentes, frente quase plana e borda
 * arredondada lisa que desce até a junta. O fundo da borda sai escuro na cor dos vértices (sombra da junta), então as
 * pedras se encostam e a junta aparece como um sulco escuro, como nas referências esculpidas.
 */
export function stoneSlab(
  B: Boxes,
  poly: P2[],
  place: Place,
  color: Color3,
  thick: number,
  domeK = 1,
  moss: Moss = NO_MOSS,
) {
  if (poly.length < 3 || area(poly) < 0.006) return;
  const outline: P2[] = [];
  const push = (p: P2) => {
    const q = outline[outline.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.008) outline.push(p);
  };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length];
    const p = poly[i];
    const b = poly[(i + 1) % poly.length];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1;
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    // Canto gasto: quase sempre pequeno, às vezes bem roído.
    // Lasca reta (canto quebrado) em alguns cantos.
    const chip = B.rng() < 0.08;
    const r = chip ? 0.14 + B.rng() * 0.1 : B.rng() < 0.15 ? 0.13 + B.rng() * 0.08 : 0.03 + B.rng() * 0.07;
    const ta = Math.min(0.4, r / la);
    const tb = Math.min(0.4, r / lb);
    const pa: P2 = [p[0] + (a[0] - p[0]) * ta, p[1] + (a[1] - p[1]) * ta];
    const pb: P2 = [p[0] + (b[0] - p[0]) * tb, p[1] + (b[1] - p[1]) * tb];
    push(pa);
    if (!chip) push([pa[0] * 0.25 + p[0] * 0.5 + pb[0] * 0.25, pa[1] * 0.25 + p[1] * 0.5 + pb[1] * 0.25]);
    push(pb);
  }
  if (outline.length > 3) {
    const f = outline[0];
    const l = outline[outline.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.008) outline.pop();
  }
  if (outline.length < 3 || area(outline) < 0.006) return;
  const [cu, cv] = centroid(outline);
  const size = Math.sqrt(area(outline));
  const bw = Math.min(0.09, Math.max(0.035, size * 0.11));
  const bd = bw * 0.85;
  const out = 0.01 + B.rng() * 0.03 * Math.max(0.5, domeK);
  const dome = size * 0.035 * domeK;
  const gu = (B.rng() - 0.5) * 0.07;
  const gv = (B.rng() - 0.5) * 0.07;
  const tilt = (u: number, v: number) => gu * (u - cu) + gv * (v - cv);
  const tone = 0.86 + B.rng() * 0.22;
  const mc = B.pick(MOSS);
  const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const normalAt = (u: number, v: number) => norm(sub(place(u, v, 1), place(u, v, 0)));

  const geo = B.stoneGeo;
  const vert = (p: V3, n: V3, ao: number) => {
    const id = geo.pos.length / 3;
    geo.pos.push(...p);
    geo.nor.push(...n);
    // Topo da pedra um pouco mais claro (luz pintada), fundo da junta escuro.
    const k = tone * ao * (0.9 + Math.max(0, n[1]) * 0.16) * (0.97 + B.rng() * 0.06);
    const up = Math.max(0, Math.min(1, (n[1] - 0.3) / 0.5));
    const g = Math.min(1, moss.top * up * patch(p[0], p[1], p[2]) * 1.5 + moss.seam * (1 - ao) * 2.5);
    const mk = 0.8 + 0.2 * ao;
    geo.col.push(mix(color.r * k, mc.r * mk, g), mix(color.g * k, mc.g * mk, g), mix(color.b * k, mc.b * mk, g), 1);
    return id;
  };
  const quad = (a: number, b: number, c: number, d: number) => geo.idx.push(a, b, c, a, c, d);

  const RINGS = 3;
  const AO = [0.6, 0.8, 0.94, 1];
  const rings: number[][] = Array.from({ length: RINGS + 1 }, () => []);
  const back: number[] = [];
  for (const [u, v] of outline) {
    let du = cu - u;
    let dv = cv - v;
    const dist = Math.hypot(du, dv) || 1;
    du /= dist;
    dv /= dist;
    const w = Math.min(bw, dist * 0.6);
    const N = normalAt(u, v);
    const E = norm(sub(place(u - du * 0.01, v - dv * 0.01, out), place(u, v, out)));
    for (let k = 0; k <= RINGS; k++) {
      const th = ((k / RINGS) * Math.PI) / 2;
      const ins = w * (1 - Math.cos(th));
      const iu = u + du * ins;
      const iv = v + dv * ins;
      const dep = out - bd + bd * Math.sin(th) + tilt(iu, iv) * Math.sin(th);
      const n = norm([
        E[0] * bd * Math.cos(th) + N[0] * w * Math.sin(th),
        E[1] * bd * Math.cos(th) + N[1] * w * Math.sin(th),
        E[2] * bd * Math.cos(th) + N[2] * w * Math.sin(th),
      ]);
      rings[k].push(vert(place(iu, iv, dep), n, AO[k]));
    }
    back.push(vert(place(u, v, out - thick), E, 0.45));
  }
  const m = outline.length;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    quad(back[i], back[j], rings[0][j], rings[0][i]);
    for (let k = 0; k < RINGS; k++) quad(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]);
  }
  // Frente: leque a partir do centro, um pouco abaulado e liso.
  const c = vert(place(cu, cv, out + dome), normalAt(cu, cv), 1.03);
  for (let i = 0; i < m; i++) geo.idx.push(c, rings[RINGS][i], rings[RINGS][(i + 1) % m]);
}
export function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Recorta o polígono no semiplano a·p <= c. */
export function clipHalf(poly: P2[], a: P2, c: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = a[0] * p[0] + a[1] * p[1] - c;
    const fq = a[0] * q[0] + a[1] * q[1] - c;
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/**
 * Muro de blocos em fiadas desencontradas (aparelho de pedra talhada): fiadas de altura ~`rowH`, blocos de
 * comprimento ~`len` com tamanhos sorteados, cantos arredondados e frente levemente abaulada. Cobre u em [u0, u1] e,
 * em cada u, de `bottom(u)` a `top(u)` (recorte pela corda no trecho de cada bloco).
 */
export function brickWall(
  B: Boxes,
  u0: number,
  u1: number,
  top: (u: number) => number,
  bottom: (u: number) => number,
  place: Place,
  opts: {
    rowH?: number;
    len?: number;
    domeK?: number;
    thick?: number;
    /** Musgo no topo das pedras (0 a 1). */
    moss?: number;
    /** Musgo no fundo das juntas. */
    seamMoss?: number;
    /** Musgo extra nas juntas das fiadas de baixo (perto da água). */
    wet?: number;
    colors?: Color3[];
  } = {},
) {
  const rowH = opts.rowH ?? 0.52;
  const len = opts.len ?? 0.95;
  let yMax = -Infinity;
  let yMin = Infinity;
  for (let k = 0; k <= 40; k++) {
    const u = u0 + ((u1 - u0) * k) / 40;
    yMax = Math.max(yMax, top(u));
    yMin = Math.min(yMin, bottom(u));
  }
  if (!(yMax - yMin > 0.04) || !(u1 - u0 > 0.05)) return;
  for (let yt = yMax; yt > yMin + 0.02;) {
    const yb = yt - rowH * (0.85 + B.rng() * 0.3);
    // Juntas verticais um pouco inclinadas (a mesma para as duas pedras vizinhas: continuam encostadas).
    const lean = () => (B.rng() - 0.5) * (yt - yb) * 0.4;
    const cl = (u: number) => Math.min(u1, Math.max(u0, u));
    // A primeira e a última pedra da fiada têm ponta reta e nunca ficam finas (lasca solta na beira).
    let la = 0;
    for (let ua = u0 - B.rng() * len * 0.6; ua < u1 - 0.01;) {
      let ub = ua + len * (0.65 + B.rng() * 0.7);
      if (ub < u0 + len * 0.35) ub = u0 + len * (0.35 + B.rng() * 0.3);
      let lb = lean();
      if (u1 - ub < len * 0.35) {
        ub = u1;
        lb = 0;
      }
      let poly: P2[] = [
        [cl(ua - la / 2), yb],
        [cl(ub - lb / 2), yb],
        [cl(ub + lb / 2), yt],
        [cl(ua + la / 2), yt],
      ];
      la = lb;
      const a = Math.min(...poly.map((p) => p[0]));
      const c = Math.max(...poly.map((p) => p[0]));
      if (c - a < 0.02) {
        ua = ub;
        continue;
      }
      const span = c - a || 1;
      const st = (top(c) - top(a)) / span;
      poly = clipHalf(poly, [-st, 1], top(a) - st * a);
      const sb = (bottom(c) - bottom(a)) / span;
      if (poly.length >= 3) poly = clipHalf(poly, [sb, -1], -(bottom(a) - sb * a));
      ua = ub;
      if (poly.length < 3) continue;
      const wide = Math.max(...poly.map((p) => p[0])) - Math.min(...poly.map((p) => p[0]));
      const tall = Math.max(...poly.map((p) => p[1])) - Math.min(...poly.map((p) => p[1]));
      if (area(poly) < 0.008 || Math.min(wide, tall) < 0.05) continue;
      const low = Math.max(0, Math.min(1, (yMax - centroid(poly)[1]) / (yMax - yMin)));
      const mossTop = (opts.moss ?? 0.5) * (B.rng() < 0.6 ? 0.4 + B.rng() * 0.8 : 0.1);
      const seam = (opts.seamMoss ?? 0.12) + low * low * (opts.wet ?? 0.6);
      stoneSlab(B, poly, place, B.pick(opts.colors ?? STONE), opts.thick ?? 0.22, opts.domeK ?? 0.3, {
        top: mossTop,
        seam,
      });
    }
    yt = yb;
  }
}

/** Rocha arredondada low poly (esfera grossa com os vértices puxados ao acaso), para a base das pontas. */
export function rock(B: Boxes, c: V3, r: number) {
  // Seixo achatado e liso (sombreado suave), com a base cortada reta: fica assentado, meio enterrado.
  const LAT = 6;
  const LON = 9;
  const rx = r * (0.95 + B.rng() * 0.45);
  const ry = r * (0.55 + B.rng() * 0.25);
  const rz = r * (0.9 + B.rng() * 0.35);
  const floor = c[1] - ry * 0.35;
  const grid: { p: V3; n: V3 }[][] = [];
  for (let i = 0; i <= LAT; i++) {
    const th = (Math.PI * i) / LAT;
    const row: { p: V3; n: V3 }[] = [];
    for (let j = 0; j < LON; j++) {
      const ph = (2 * Math.PI * j) / LON;
      const k = i === 0 || i === LAT ? 1 : 0.92 + B.rng() * 0.14;
      const x = rx * k * Math.sin(th) * Math.cos(ph);
      const y = ry * k * Math.cos(th);
      const z = rz * k * Math.sin(th) * Math.sin(ph);
      row.push({
        p: [c[0] + x, Math.max(floor, c[1] + y), c[2] + z],
        n: norm([x / (rx * rx), y / (ry * ry), z / (rz * rz)]),
      });
    }
    grid.push(row);
  }
  const color = B.pick(ROCK);
  const tone = 1 + (B.rng() - 0.5) * 0.12;
  const moss = B.rng() < 0.6 ? 0.4 + B.rng() * 0.5 : 0;
  const mc = B.pick(MOSS);
  for (let i = 0; i < LAT; i++)
    for (let j = 0; j < LON; j++) {
      const j2 = (j + 1) % LON;
      B.stoneGeo.smooth([grid[i][j], grid[i][j2], grid[i + 1][j2], grid[i + 1][j]], color, tone, moss, mc);
    }
}

export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Monta a malha de uma ponte, no sistema dela: origem no primeiro piso, x ao longo da ponte, z para o lado. */
