// Material padrão do terreno da Camada 1: textura por projeção (triplanar) a partir da posição no mundo, sem usar as
// coordenadas de textura do modelo. Chão plano fica gramado, encosta fica rocha e perto do mar fica areia. Como só
// depende da posição e da normal, o modelo do mapa, os furos e o terreno de voxels saem com a mesma textura e sem
// emenda entre eles.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MaterialDefines } from '@babylonjs/core/Materials/materialDefines';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import { biomeMap, lavaAt, type Heightmap, type LevelLayout } from '@ambar/shared';

const TEX = '/assets/camada1/textures';
/** Metros por repetição da grama e da areia. A rocha usa três repetições (perto, média e longe), no próprio shader. */
const TILE = 3.2;

class TriplanarPlugin extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private ground: Texture,
    private rock: Texture,
    private seaLevel: number,
    public paint: DynamicTexture,
    /** Retângulo do mapa de pintura no mundo: minX, minZ, 1/largura, 1/profundidade. */
    public paintBox: [number, number, number, number],
    /** Nível da água em cada ponto (ver setTerrainWater): o chão abaixo dele vira leito molhado. */
    public water: RawTexture,
    public waterBox: [number, number, number, number],
  ) {
    super(material, 'TerrainTriplanar', 200, { TERRAIN_TRIPLANAR: false });
    this._enable(true);
  }

  prepareDefines(defines: MaterialDefines): void {
    defines['TERRAIN_TRIPLANAR'] = true;
  }

  getClassName(): string {
    return 'TriplanarPlugin';
  }

  getSamplers(samplers: string[]): void {
    samplers.push('terrainGround', 'terrainRock', 'terrainPaint', 'terrainWater', 'terrainBiome', 'terrainShade');
  }

  getUniforms() {
    return {
      ubo: [
        { name: 'terrainParams', size: 4, type: 'vec4' },
        { name: 'terrainPaintBox', size: 4, type: 'vec4' },
        { name: 'terrainWaterBox', size: 4, type: 'vec4' },
        { name: 'terrainBiomeBox', size: 4, type: 'vec4' },
      ],
      fragment:
        'uniform vec4 terrainParams; uniform vec4 terrainPaintBox; uniform vec4 terrainWaterBox; uniform vec4 terrainBiomeBox;',
    };
  }

  bindForSubMesh(ubo: UniformBuffer): void {
    // z = tempo (s): a marola na margem vai e volta.
    ubo.updateFloat4('terrainParams', 1 / TILE, this.seaLevel, (performance.now() / 1000) % 3600, 0);
    // Pesos dos biomas (setTerrainBiomes): R floresta, G deserto, B neve, A vulcão (rocha escura).
    ubo.updateFloat4('terrainBiomeBox', ...biomeBox);
    ubo.setTexture('terrainBiome', biomeTexture!);
    ubo.setTexture('terrainShade', shadeTexture!);
    ubo.setTexture('terrainGround', this.ground);
    ubo.setTexture('terrainRock', this.rock);
    ubo.updateFloat4('terrainPaintBox', ...this.paintBox);
    ubo.setTexture('terrainPaint', this.paint);
    ubo.updateFloat4('terrainWaterBox', ...this.waterBox);
    ubo.setTexture('terrainWater', this.water);
  }

  getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    // Sem comentários dentro do GLSL: o Babylon junta as linhas e um ';' num comentário quebra o shader.
    // As cores são escolhidas em sRGB (como numa paleta) e viram lineares no fim: sem isso tudo saía lavado.
    // As texturas pintadas são só tons (scripts/pintar-texturas-camada1.mjs); a cor vem do bioma, em três tons (sombra,
    // meio e luz). Rocha em três escalas (19, 61 e 193 m): nenhuma repetição aparece, nem de perto nem de longe.
    // Regras: grama só em chão bem plano; na quina do barranco fica uma beira de terra (lip) e musgo na rocha menos em pé;
    // vColor.r < 0,99 marca voxel dentro do morro (só rocha); vColor.g 0,98 marca leito de lago (areia em qualquer altura);
    // pintura do editor: vermelho = terra, verde = grama, azul = rocha, vermelho + verde = caminho;
    // mapa da água (terrainWater: nível em R e G, B = tem água): chão abaixo do nível vira areia molhada (pedra na
    // encosta), então a margem e o fundo não mostram grama debaixo d'água;
    // terrainShade: sombra dos vales e luz das cristas (mesmo retângulo dos biomas);
    // lava: máscara do mapa da Camada 1 (lavaAt, canal G do terrainShade) no chão pouco inclinado, com crosta escura e
    // brilho próprio (terrainLava soma em finalEmissive).
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D terrainGround;
        uniform sampler2D terrainRock;
        uniform sampler2D terrainPaint;
        uniform sampler2D terrainWater;
        uniform sampler2D terrainBiome;
        uniform sampler2D terrainShade;
        float terrainLava = 0.0;
        vec3 terrainTri(sampler2D t, vec3 p, vec3 w) {
          return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z;
        }
        vec3 paint3(vec3 a, vec3 b, vec3 c, float t) {
          return t < 0.5 ? mix(a, b, clamp(t * 2.0, 0.0, 1.0)) : mix(b, c, clamp(t * 2.0 - 1.0, 0.0, 1.0));
        }
      `,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          vec3 nW = normalize(vNormalW);
          vec3 w = pow(abs(nW), vec3(4.0));
          w /= (w.x + w.y + w.z);
          vec3 pw = vPositionW;
          float far = length(vEyePosition.xyz - pw);

          vec2 gUv = pw.xz * terrainParams.x;
          vec4 gA = texture2D(terrainGround, gUv);
          vec4 gB = texture2D(terrainGround, vec2(gUv.y, -gUv.x) * 0.37 + 0.31);
          float macro = texture2D(terrainGround, pw.xz * 0.0053).g;
          float patchy = texture2D(terrainGround, vec2(pw.z, pw.x) * 0.0211 + 0.17).g;
          float wob = texture2D(terrainGround, pw.xz * 0.083).g;
          float blade = mix(gA.r, gB.r, 0.4);
          float lawn = 1.0 - smoothstep(12.0, 34.0, far);
          blade = mix(blade, 0.5, max(lawn * 0.7, smoothstep(25.0, 140.0, far) * 0.75));
          float grit = mix(gA.b, gB.b, 0.35);

          vec3 rN = terrainTri(terrainRock, pw / 19.0, w);
          vec3 rM = terrainTri(terrainRock, (pw + vec3(7.3, 3.1, 11.7)) / 61.0, w);
          vec3 rL = terrainTri(terrainRock, (pw + vec3(31.0, 13.0, 57.0)) / 193.0, w);
          float kN = 1.0 - smoothstep(45.0, 240.0, far);
          float kM = 1.0 - smoothstep(260.0, 900.0, far);
          float stone = 0.5 + (rN.r - 0.5) * (0.15 + 0.7 * kN) + (rM.r - 0.5) * (0.4 + 0.3 * kM) + (rL.r - 0.5) * 0.45;
          float strata = sin(pw.y * 0.36 + macro * 6.0 + patchy * 2.5);
          float streak = texture2D(terrainGround, vec2((pw.x + pw.z) * 0.031, pw.y * 0.006)).g;
          stone += strata * 0.04 + (macro - 0.5) * 0.12 + (streak - 0.5) * 0.22;
          float gaps = mix(1.0, rN.g, 0.35 * kN) * mix(1.0, rM.g, 0.2);

          vec2 suv = vec2((pw.x - terrainBiomeBox.x) * terrainBiomeBox.z, (pw.z - terrainBiomeBox.y) * terrainBiomeBox.w);
          bool inside = suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0;
          vec4 bw = inside ? texture2D(terrainBiome, suv) : vec4(0.0);
          vec4 shadeT = inside ? texture2D(terrainShade, suv) : vec4(0.5, 0.0, 0.5, 1.0);
          float hollow = shadeT.r;

          float beachEdge = 1.7 + (patchy - 0.5) * 2.0;
          float nearSea = 1.0 - smoothstep(terrainParams.y + beachEdge - 1.0, terrainParams.y + beachEdge, pw.y);
          float ny = nW.y + (wob - 0.5) * 0.16 + (rN.r - 0.5) * 0.12 * kN;
          float flatness = smoothstep(0.78, 0.83, ny);
          float lip = smoothstep(0.66, 0.79, ny) * (1.0 - flatness);
          #ifdef VERTEXCOLOR
          if (vColor.r < 0.99) { flatness = 0.0; lip = 0.0; }
          nearSea = max(nearSea, clamp((1.0 - vColor.g) * 50.0, 0.0, 1.0));
          #endif
          flatness = max(flatness, nearSea * smoothstep(0.55, 0.7, nW.y));

          float gTone = 0.5 + (blade - 0.5) * 1.15 + (macro - 0.5) * 0.75 + (patchy - 0.5) * 0.4;
          vec3 grassC = paint3(vec3(0.25, 0.48, 0.17), vec3(0.44, 0.67, 0.24), vec3(0.66, 0.81, 0.36), gTone);
          grassC = mix(grassC, grassC * vec3(1.1, 1.02, 0.82), smoothstep(0.6, 0.85, patchy) * 0.5);
          grassC *= 1.0 - 0.3 * lawn;
          vec3 dirtC = paint3(vec3(0.27, 0.19, 0.12), vec3(0.46, 0.34, 0.21), vec3(0.64, 0.51, 0.34), 0.5 + (grit - 0.5) * 1.4 + (patchy - 0.5) * 0.4);
          vec3 sandC = paint3(vec3(0.8, 0.67, 0.48), vec3(0.93, 0.83, 0.64), vec3(0.99, 0.94, 0.8), 0.5 + (grit - 0.5) * 0.9 + (macro - 0.5) * 0.5);
          vec3 rockLo = vec3(0.3, 0.31, 0.41);
          vec3 rockMd = vec3(0.57, 0.56, 0.57);
          vec3 rockHi = vec3(0.9, 0.86, 0.77);

          vec3 topC = grassC;
          vec3 lipC = mix(dirtC, grassC * 0.8, 0.55);
          float mossy = 1.0;

          if (bw.r > 0.0) {
            vec3 forestC = paint3(vec3(0.07, 0.2, 0.1), vec3(0.16, 0.36, 0.14), vec3(0.36, 0.53, 0.2), gTone - 0.04);
            topC = mix(topC, forestC, bw.r);
            lipC = mix(lipC, forestC * 0.8, bw.r);
            rockMd = mix(rockMd, vec3(0.4, 0.42, 0.39), bw.r);
          }
          topC = mix(topC, sandC, nearSea);
          if (bw.g > 0.0) {
            vec3 duneC = paint3(vec3(0.72, 0.46, 0.24), vec3(0.89, 0.67, 0.39), vec3(0.98, 0.85, 0.6), 0.5 + (grit - 0.5) * 0.9 + (macro - 0.5) * 0.8 + (patchy - 0.5) * 0.3);
            topC = mix(topC, duneC, bw.g);
            lipC = mix(lipC, duneC * 0.85, bw.g);
            rockLo = mix(rockLo, vec3(0.4, 0.17, 0.14), bw.g);
            rockMd = mix(rockMd, mix(vec3(0.7, 0.34, 0.2), vec3(0.86, 0.55, 0.33), smoothstep(-0.3, 0.3, strata)), bw.g);
            rockHi = mix(rockHi, vec3(0.97, 0.76, 0.5), bw.g);
            flatness = mix(flatness, max(flatness, smoothstep(0.6, 0.7, ny)), bw.g);
            mossy *= 1.0 - bw.g;
          }
          if (bw.a > 0.0) {
            vec3 ashC = paint3(vec3(0.1, 0.075, 0.07), vec3(0.24, 0.18, 0.16), vec3(0.4, 0.3, 0.25), 0.45 + (grit - 0.5) * 0.4 + (blade - 0.5) * 0.8 + (patchy - 0.5) * 0.7);
            topC = mix(topC, ashC, bw.a);
            lipC = mix(lipC, ashC, bw.a);
            rockLo = mix(rockLo, vec3(0.14, 0.08, 0.06), bw.a);
            rockMd = mix(rockMd, vec3(0.42, 0.27, 0.19), bw.a);
            rockHi = mix(rockHi, vec3(0.72, 0.5, 0.36), bw.a);
            mossy *= 1.0 - bw.a;
          }
          float crag = smoothstep(30.0, 85.0, pw.y + (patchy - 0.5) * 30.0) * (1.0 - bw.b) * (1.0 - bw.a) * (1.0 - bw.g);
          if (crag > 0.0) {
            rockLo = mix(rockLo, vec3(0.29, 0.18, 0.18), crag);
            rockMd = mix(rockMd, vec3(0.6, 0.43, 0.31), crag);
            rockHi = mix(rockHi, vec3(0.95, 0.78, 0.56), crag);
            flatness = min(flatness, 1.0 - 0.85 * crag);
            mossy *= 1.0 - crag;
          }
          float ice = max(bw.b, smoothstep(178.0, 198.0, pw.y) * (1.0 - bw.a));
          if (ice > 0.0) {
            float dTone = 0.46 + (macro - 0.5) * 0.7 + (patchy - 0.5) * 0.5 + (grit - 0.5) * 0.35;
            vec3 snowC = paint3(vec3(0.58, 0.71, 0.9), vec3(0.82, 0.89, 0.97), vec3(0.98, 0.99, 1.0), dTone);
            vec3 shoreC = mix(vec3(0.5, 0.64, 0.74), vec3(0.68, 0.78, 0.85), grit);
            topC = mix(topC, mix(snowC, shoreC, nearSea * 0.8), ice);
            lipC = mix(lipC, snowC * 0.92, ice);
            rockLo = mix(rockLo, vec3(0.22, 0.27, 0.4), ice);
            rockMd = mix(rockMd, vec3(0.45, 0.51, 0.62), ice);
            rockHi = mix(rockHi, vec3(0.8, 0.86, 0.93), ice);
            flatness = mix(flatness, smoothstep(0.6, 0.68, ny + (stone - 0.5) * 0.25), ice);
            mossy *= 1.0 - ice;
          }

          vec3 rockC = paint3(rockLo, rockMd, rockHi, stone) * gaps;
          float moss = smoothstep(0.52, 0.74, nW.y + (patchy - 0.5) * 0.3 + (stone - 0.5) * 0.3) * mossy * 0.6;
          rockC = mix(rockC, topC * 0.82, moss);
          rockC = mix(rockC, lipC, lip * 0.75);
          surfaceAlbedo = mix(rockC, topC, flatness);
          surfaceAlbedo *= mix(0.62, 1.16, hollow);
          vec2 puv = vec2((vPositionW.x - terrainPaintBox.x) * terrainPaintBox.z, 1.0 - (vPositionW.z - terrainPaintBox.y) * terrainPaintBox.w);
          vec4 pt = texture2D(terrainPaint, puv);
          if (pt.a > 0.01 && puv.x >= 0.0 && puv.x <= 1.0 && puv.y >= 0.0 && puv.y <= 1.0) {
            vec3 pathC = dirtC * vec3(1.25, 1.18, 1.05);
            float isPath = pt.r * pt.g;
            vec3 painted = dirtC * pt.r * (1.0 - pt.g) + grassC * pt.g * (1.0 - pt.r) + rockC * pt.b + pathC * isPath;
            surfaceAlbedo = mix(surfaceAlbedo, painted, pt.a);
          }
          vec2 wuv = vec2((vPositionW.x - terrainWaterBox.x) * terrainWaterBox.z, (vPositionW.z - terrainWaterBox.y) * terrainWaterBox.w);
          if (wuv.x >= 0.0 && wuv.x <= 1.0 && wuv.y >= 0.0 && wuv.y <= 1.0) {
            vec4 wt = texture2D(terrainWater, wuv);
            if (wt.b > 0.5) {
              float wl = (wt.r * 65280.0 + wt.g * 255.0) / 65535.0 * 80.0 - 40.0;
              float ph = vPositionW.x * 0.31 + vPositionW.z * 0.23 + sin(vPositionW.x * 0.05 - vPositionW.z * 0.04) * 3.0;
              float wave = sin(terrainParams.z * 1.1 + ph);
              float swash = 0.06 * wave;
              float under = clamp((wl + 0.05 + max(swash, 0.0) - vPositionW.y) / 0.35, 0.0, 1.0);
              vec3 wetC = sandC * vec3(0.8, 0.78, 0.74);
              vec3 bedC = mix(rockC * 0.8, wetC, max(flatness, 0.6));
              surfaceAlbedo = mix(surfaceAlbedo, bedC, under);
              float slope = sqrt(max(0.0001, 1.0 - nW.y * nW.y)) / max(0.05, abs(nW.y));
              float band = (0.18 + 0.08 * sin(vPositionW.x * 1.7 + vPositionW.z * 1.3)) * slope;
              float edge = 1.0 - smoothstep(0.0, band + 0.003, abs(wl + swash - vPositionW.y));
              float trail = 1.0 - smoothstep(0.0, band * 0.6 + 0.002, abs(wl + 0.07 - vPositionW.y));
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.93, 0.97, 0.97), max(edge * 0.75, trail * 0.3 * max(0.0, -wave)));
            }
          }
          terrainLava = 0.0;
          if (shadeT.g > 0.05) {
            float lv = smoothstep(0.35, 0.65, shadeT.g) * smoothstep(0.8, 0.9, nW.y);
            float crust = smoothstep(0.55, 0.75, stone + (patchy - 0.5) * 0.6);
            float flow = clamp(wob + sin(terrainParams.z * 0.8 + pw.x * 0.05 + pw.z * 0.04) * 0.25, 0.0, 1.0);
            vec3 lavaC = mix(mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.78, 0.25), flow), vec3(0.16, 0.08, 0.06), crust * 0.7);
            surfaceAlbedo = mix(surfaceAlbedo, lavaC, lv);
            terrainLava = lv * (1.0 - crust * 0.7);
          }
          surfaceAlbedo = pow(max(surfaceAlbedo, vec3(0.0)), vec3(2.2));
        }
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        finalEmissive += vec3(1.0, 0.36, 0.05) * terrainLava * 0.9;
      `,
    };
  }
}

let shared: PBRMaterial | null = null;

/** Material de terreno compartilhado (criado uma vez por cena). */
export function terrainMaterial(scene: Scene, seaLevel: number): PBRMaterial {
  if (shared && shared.getScene() === scene && !shared.isFrozen && scene.materials.includes(shared)) return shared;
  const mat = new PBRMaterial('terreno-triplanar', scene);
  mat.albedoColor = Color3.White();
  mat.metallic = 0;
  mat.roughness = 0.95;
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 4;
  const ground = new Texture(`${TEX}/pintado-chao.webp`, scene);
  const rock = new Texture(`${TEX}/pintado-rocha.webp`, scene);
  for (const t of [ground, rock]) {
    t.wrapU = Texture.WRAP_ADDRESSMODE;
    t.wrapV = Texture.WRAP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 8;
  }
  paintTexture = new DynamicTexture('terreno-pintura', { width: PAINT_W, height: PAINT_H }, scene, false);
  paintTexture.hasAlpha = true;
  paintTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
  paintTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
  paintTexture.getContext().clearRect(0, 0, PAINT_W, PAINT_H);
  paintTexture.update(true);
  // Sem mapa da água ainda: um ponto só, sem água (B = 0).
  waterTexture ??= RawTexture.CreateRGBATexture(
    new Uint8Array(4),
    1,
    1,
    scene,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
  );
  if (!biomeTexture) setTerrainBiomes(scene, undefined);
  plugin = new TriplanarPlugin(mat, ground, rock, seaLevel, paintTexture, [0, 0, 1, 1], waterTexture, waterBox);
  shared = mat;
  return mat;
}

let biomeTexture: RawTexture | null = null;
/** Vales escuros e cristas claras do relevo (0,5 = plano), no mesmo retângulo e grade dos biomas. */
let shadeTexture: RawTexture | null = null;
let biomeBox: [number, number, number, number] = [0, 0, 1, 1];

/** R e B: quanto cada ponto está abaixo (escuro) ou acima (claro) da média em volta (~24 e ~80 m); G: lava (lavaAt). */
function reliefShade(hm: Heightmap, cols: number, rows: number, step: number, minX: number, minZ: number): Uint8Array {
  const h = new Float32Array(cols * rows);
  const skip = step / hm.cell;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = Math.min(hm.cols - 1, Math.round(i * skip));
      const b = Math.min(hm.rows - 1, Math.round(j * skip));
      h[j * cols + i] = hm.data[b * hm.cols + a] / 100;
    }
  }
  const mean = (r: number) => {
    const W = cols + 1;
    const sat = new Float64Array(W * (rows + 1));
    for (let j = 0; j < rows; j++) {
      let acc = 0;
      for (let i = 0; i < cols; i++) {
        acc += h[j * cols + i];
        sat[(j + 1) * W + i + 1] = sat[j * W + i + 1] + acc;
      }
    }
    return (i: number, j: number) => {
      const i0 = Math.max(0, i - r);
      const i1 = Math.min(cols, i + r + 1);
      const j0 = Math.max(0, j - r);
      const j1 = Math.min(rows, j + r + 1);
      return (sat[j1 * W + i1] - sat[j0 * W + i1] - sat[j1 * W + i0] + sat[j0 * W + i0]) / ((i1 - i0) * (j1 - j0));
    };
  };
  const near = mean(3);
  const wide = mean(10);
  const px = new Uint8Array(cols * rows * 4);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const d = (h[k] - near(i, j)) / 9 + (h[k] - wide(i, j)) / 34;
      const v = 0.5 + Math.max(-0.5, Math.min(0.5, d * 0.5));
      px[k * 4] = px[k * 4 + 2] = Math.round(v * 255);
      px[k * 4 + 1] = lavaAt(minX + i * step, minZ + j * step) * 255;
      px[k * 4 + 3] = 255;
    }
  }
  return px;
}

/**
 * Biomas da Camada 1 (shared/biomes.ts) para o shader: uma textura de pesos (4 m por ponto, filtrada, então as bordas
 * se misturam) sobre o retângulo do mapa de alturas. Sem mapa (outras camadas), fica tudo zero.
 */
export function setTerrainBiomes(scene: Scene, layout: LevelLayout | undefined): void {
  const hm = layout?.heightmap;
  biomeTexture?.dispose();
  shadeTexture?.dispose();
  if (!hm) {
    shadeTexture = RawTexture.CreateRGBATexture(new Uint8Array([128, 0, 128, 255]), 1, 1, scene, false, false);
    biomeTexture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene, false, false);
    biomeBox = [0, 0, 1, 1];
    return;
  }
  const width = (hm.cols - 1) * hm.cell;
  const depth = (hm.rows - 1) * hm.cell;
  const map = biomeMap(hm.minX, hm.minZ, width, depth);
  const n = map.weights.length / (map.cols * map.rows);
  const px = new Uint8Array(map.cols * map.rows * 4);
  for (let k = 0; k < map.cols * map.rows; k++) {
    // BIOME_IDS: campos, floresta, deserto, neve, vulcao (campos fica de fora: é o terreno padrão).
    for (let c = 0; c < n - 1; c++) px[k * 4 + c] = Math.round(map.weights[k * n + 1 + c] * 255);
  }
  biomeTexture = RawTexture.CreateRGBATexture(
    px,
    map.cols,
    map.rows,
    scene,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE,
  );
  shadeTexture = RawTexture.CreateRGBATexture(
    reliefShade(hm, map.cols, map.rows, map.step, map.minX, map.minZ),
    map.cols,
    map.rows,
    scene,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE,
  );
  shadeTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
  shadeTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
  biomeTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
  biomeTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const spanX = (map.cols - 1) * map.step;
  const spanZ = (map.rows - 1) * map.step;
  // Centro do texel nas pontas: a grade começa em minX e cada texel é um ponto da grade.
  biomeBox = [map.minX - map.step / 2, map.minZ - map.step / 2, 1 / (spanX + map.step), 1 / (spanZ + map.step)];
}

let waterTexture: RawTexture | null = null;
let waterBox: [number, number, number, number] = [0, 0, 1, 1];

/**
 * Mapa da água para o material do terreno: `levels` (m, NaN onde é seco) numa grade `w` × `h` que cobre `box` no
 * mundo, linha a linha (z). O chão abaixo desse nível é desenhado como leito molhado. Amostragem sem filtro (o nível
 * vai em dois bytes); quem chama deve alargar a água um pouco além da margem, porque o corte é pela altura do chão.
 */
export function setTerrainWater(
  scene: Scene,
  levels: Float32Array,
  w: number,
  h: number,
  box: { minX: number; minZ: number; width: number; depth: number },
): void {
  const pixels = new Uint8Array(w * h * 4);
  for (let k = 0; k < levels.length; k++) {
    const lv = levels[k];
    if (Number.isNaN(lv)) continue;
    const v = Math.round(((Math.min(40, Math.max(-40, lv)) + 40) / 80) * 65535);
    pixels[k * 4] = v >> 8;
    pixels[k * 4 + 1] = v & 255;
    pixels[k * 4 + 2] = 255;
    pixels[k * 4 + 3] = 255;
  }
  waterTexture?.dispose();
  waterTexture = RawTexture.CreateRGBATexture(pixels, w, h, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
  waterTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
  waterTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
  waterBox = [box.minX, box.minZ, 1 / box.width, 1 / box.depth];
  if (plugin) {
    plugin.water = waterTexture;
    plugin.waterBox = waterBox;
  }
}

/** Resolução do mapa de pintura (a ilha inteira). */
const PAINT_W = 1024;
const PAINT_H = 2048;
let paintTexture: DynamicTexture | null = null;
let plugin: TriplanarPlugin | null = null;
let paintSig = '';

/** Cor de cada tipo de pintura no mapa (o shader decodifica): terra, grama, rocha, caminho. */
const PAINT_RGB: Record<string, string> = { d: '255,0,0', g: '0,255,0', r: '0,0,255', p: '255,255,0' };

/**
 * Redesenha o mapa de pintura a partir das pinceladas (só quando mudam). `box` é o retângulo da ilha no mundo.
 * Pinceladas mais novas ficam por cima; a borda é suave.
 */
export function setTerrainPaint(
  strokes: { x: number; z: number; radius: number; kind: string }[],
  box: { minX: number; minZ: number; width: number; depth: number },
): void {
  if (!paintTexture || !plugin) return;
  const sig = JSON.stringify([strokes, box]);
  if (sig === paintSig) return;
  paintSig = sig;
  plugin.paintBox = [box.minX, box.minZ, 1 / box.width, 1 / box.depth];
  const ctx = paintTexture.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, PAINT_W, PAINT_H);
  const sx = PAINT_W / box.width;
  const sz = PAINT_H / box.depth;
  for (const st of strokes) {
    const rgb = PAINT_RGB[st.kind];
    if (!rgb) continue;
    const cx = (st.x - box.minX) * sx;
    const cy = (st.z - box.minZ) * sz;
    const r = Math.max(1, st.radius * sx);
    const g = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r);
    g.addColorStop(0, `rgba(${rgb},1)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  paintTexture.update(true);
}
