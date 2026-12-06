// Material e cores da rocha da Subterra (camada subterrânea): o mesmo terreno de voxels da Camada 1, com outra pintura.
// A cor de cada vértice sai do bioma da caverna (caveVertexColor, em sRGB como uma paleta), e o shader só põe por cima
// os tons da textura pintada de rocha em projeção triplanar e o brilho próprio (fungos, veios de âmbar, lava).
// Cor por vértice: RGB = tom da rocha (já misturado com a cor do brilho onde brilha); A = 1 - brilho.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MaterialDefines } from '@babylonjs/core/Materials/materialDefines';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import { SUBTERRA, subterraBiomeAt, type SubterraBiome } from '@ambar/shared';

const TEX = '/assets/camada1/textures';

type RGB = [number, number, number];

/** Tons (sRGB) de cada bioma: parede, chão, e a cor do brilho (sem brilho: undefined). */
const PALETTE: Record<SubterraBiome, { wall: RGB; floor: RGB; glow?: RGB }> = {
  // Fungos: rocha azul-arroxeada, chão de musgo escuro, manchas de fungo ciano que brilham.
  f: { wall: [0.4, 0.37, 0.5], floor: [0.3, 0.42, 0.4], glow: [0.25, 0.95, 0.85] },
  // Raízes: terra e rocha marrom, sem brilho.
  r: { wall: [0.48, 0.38, 0.29], floor: [0.5, 0.4, 0.28] },
  // Cristais de âmbar: rocha ocre, veios de âmbar nas paredes.
  c: { wall: [0.5, 0.42, 0.34], floor: [0.46, 0.4, 0.33], glow: [1, 0.62, 0.16] },
  // Lava: basalto escuro.
  l: { wall: [0.25, 0.21, 0.21], floor: [0.27, 0.22, 0.2] },
  x: { wall: [0.42, 0.4, 0.38], floor: [0.44, 0.41, 0.37] },
};
const LAVA_GLOW: RGB = [1, 0.45, 0.08];

/** Ruído de valor 3D barato (0–1), para as manchas que brilham não seguirem a grade dos biomas. */
function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Mistura dos biomas em volta de (x, z) (a grade deles é de 4 m): quatro amostras, para a troca não sair quadrada. */
function biomeBlend(x: number, z: number): { wall: RGB; floor: RGB; glow: RGB; glowW: number; amber: number } {
  const wall: RGB = [0, 0, 0];
  const floor: RGB = [0, 0, 0];
  const glow: RGB = [0, 0, 0];
  let glowW = 0;
  let amber = 0;
  for (const [dx, dz] of [
    [-1.6, -1.1],
    [1.3, -1.7],
    [-1.2, 1.5],
    [1.7, 1.2],
  ]) {
    const b = subterraBiomeAt(x + dx, z + dz);
    const p = PALETTE[b];
    for (let n = 0; n < 3; n++) {
      wall[n] += p.wall[n] / 4;
      floor[n] += p.floor[n] / 4;
      if (p.glow) glow[n] += p.glow[n];
    }
    if (p.glow) glowW++;
    if (b === 'c') amber++;
  }
  if (glowW) for (let n = 0; n < 3; n++) glow[n] /= glowW;
  return { wall, floor, glow, glowW: glowW / 4, amber: amber / 4 };
}

/** Brilho (0–1) da lava em (x, z): dentro das poças (SUBTERRA.lava), com a borda um pouco torta. */
function lavaGlow(x: number, z: number): number {
  let g = 0;
  for (const p of SUBTERRA.lava) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d > p.radius * 1.3) continue;
    const r = p.radius * (1 + 0.15 * (noise3(x * 0.3, 0, z * 0.3) * 2 - 1));
    g = Math.max(g, smooth(r + 0.3, r - 1, d));
  }
  return g;
}

/**
 * Cor (RGBA) de um vértice da caverna em (x, y, z) com normal (nx, ny, nz): tom do bioma (chão mais claro, teto mais
 * escuro) e as manchas que brilham. A cor fica no vértice, o shader só aplica os tons da textura e o brilho.
 */
export function caveVertexColor(x: number, y: number, z: number, nx: number, ny: number, nz: number): number[] {
  const b = biomeBlend(x, z);
  const up = smooth(0.45, 0.85, ny);
  const down = smooth(-0.3, -0.8, ny);
  // Variação lenta por altura (estratos) e por posição, para as paredes grandes não ficarem chapadas.
  const strata = 0.9 + 0.1 * Math.sin(y * 1.7 + Math.sin(x * 0.21) * 1.4 + Math.sin(z * 0.17) * 1.2);
  const patch = 0.88 + 0.24 * noise3(x * 0.12, y * 0.12, z * 0.12);
  const shade = strata * patch * (1 - 0.3 * down);
  let rgb: RGB = [0, 1, 2].map((n) => (b.wall[n] + (b.floor[n] - b.wall[n]) * up) * shade) as RGB;
  let glow = 0;
  if (b.glowW > 0) {
    const spots = noise3(x * 0.55, y * 0.55, z * 0.55) * 0.65 + noise3(x * 1.9, y * 1.9, z * 1.9) * 0.35;
    // Âmbar: veios nas paredes; fungos: manchas no chão e no pé das paredes, nunca no teto.
    const wallness = 1 - up;
    const where = b.amber > 0.5 ? wallness * (1 - down) : (1 - down) * (0.5 + 0.5 * up);
    glow = smooth(0.66, 0.8, spots) * where * b.glowW;
    if (glow > 0) rgb = rgb.map((c, n) => c + (b.glow[n] - c) * glow) as RGB;
  }
  const lv = lavaGlow(x, z) * up;
  if (lv > glow) {
    rgb = rgb.map((c, n) => c + (LAVA_GLOW[n] - c) * lv) as RGB;
    glow = lv;
  }
  void nx;
  void nz;
  return [rgb[0], rgb[1], rgb[2], 1 - glow];
}

class CavePlugin extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private rock: Texture,
  ) {
    super(material, 'CaveRock', 200, { CAVE_ROCK: false });
    this._enable(true);
  }

  prepareDefines(defines: MaterialDefines): void {
    defines['CAVE_ROCK'] = true;
  }

  getClassName(): string {
    return 'CavePlugin';
  }

  getSamplers(samplers: string[]): void {
    samplers.push('caveRock');
  }

  getUniforms() {
    return { ubo: [{ name: 'caveParams', size: 4, type: 'vec4' }], fragment: 'uniform vec4 caveParams;' };
  }

  bindForSubMesh(ubo: UniformBuffer): void {
    ubo.updateFloat4('caveParams', (performance.now() / 1000) % 3600, 0, 0, 0);
    ubo.setTexture('caveRock', this.rock);
  }

  getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    // Sem comentários dentro do GLSL (o Babylon junta as linhas). vColor já multiplicou surfaceAlbedo: aqui a cor
    // volta a ser a do vértice, ganha os tons da rocha pintada em duas escalas e vira linear. O brilho (1 - vColor.a)
    // pulsa devagar e soma em finalEmissive.
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D caveRock;
        float caveGlow = 0.0;
        vec3 caveGlowC = vec3(0.0);
        float caveTri(vec3 p, vec3 w) {
          return texture2D(caveRock, p.zy).r * w.x + texture2D(caveRock, p.xz).r * w.y + texture2D(caveRock, p.xy).r * w.z;
        }
      `,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          vec3 nW = normalize(vNormalW);
          vec3 pw = vPositionW;
          vec3 w = pow(abs(nW), vec3(4.0));
          w /= (w.x + w.y + w.z);
          float t1 = caveTri(pw / 7.0, w);
          float t2 = caveTri(pw / 23.0 + 0.37, w);
          float tone = mix(0.72, 1.18, t1 * 0.6 + t2 * 0.4);
          vec3 base = vColor.rgb;
          caveGlow = 1.0 - vColor.a;
          vec3 col = base * mix(tone, 1.0, caveGlow * 0.7);
          surfaceAlbedo = pow(max(col, vec3(0.0)), vec3(2.2));
          float pulse = 0.8 + 0.2 * sin(caveParams.x * 1.3 + pw.x * 0.21 + pw.z * 0.17);
          caveGlowC = pow(base, vec3(2.2)) * caveGlow * pulse * mix(0.75, 1.15, t1);
        }
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        finalEmissive += caveGlowC * 1.6;
      `,
    };
  }
}

let shared: PBRMaterial | null = null;

/** Material da rocha da caverna (um por cena). */
export function caveMaterial(scene: Scene): PBRMaterial {
  if (shared && shared.getScene() === scene && scene.materials.includes(shared)) return shared;
  const mat = new PBRMaterial('caverna-rocha', scene);
  mat.albedoColor = Color3.White();
  mat.metallic = 0;
  mat.roughness = 0.92;
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 6;
  // Lanterna e luzes da caverna com alcance em metros (queda padrão), não a física de luz do PBR.
  mat.usePhysicalLightFalloff = false;
  const rock = new Texture(`${TEX}/pintado-rocha.webp`, scene);
  rock.wrapU = Texture.WRAP_ADDRESSMODE;
  rock.wrapV = Texture.WRAP_ADDRESSMODE;
  rock.anisotropicFilteringLevel = 8;
  new CavePlugin(mat, rock);
  shared = mat;
  return mat;
}
