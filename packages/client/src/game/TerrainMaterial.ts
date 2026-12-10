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
import { biomeMap, lavaAt, SLOPE_DEG, type Heightmap, type LevelLayout } from '@ambar/shared';

export { SLOPE_DEG };

const TEX = '/assets/camada1/textures';
/** Metros por repetição da grama e da areia. A rocha usa três repetições (perto, média e longe), no próprio shader. */
const TILE = 3.2;
/**
 * Faixas de textura pela inclinação do chão, em graus: até `plano` fica a cobertura do bioma (grama, areia, neve,
 * cinza); até `barranco`, terra com tufos; até `cascalho`, pedra solta; acima, paredão em lajes. A troca é suave em
 * ±SLOPE_BLEND graus, e a borda ondula um pouco com ruído para não sair uma linha reta.
 */
const SLOPE_BLEND = 2.5;
/**
 * Textura das pedras e montanhas (rocha-mina.webp: o paredão Mine Rock Wall do Meshy visto de frente, sem emenda, feita
 * por scripts/textura-rocha-meshy.mjs): cor média da imagem (impressa pelo script), altura/largura e metros por
 * repetição de perto, de meia distância e de longe.
 */
const MINE_MEAN = 'vec3(0.439, 0.399, 0.343)';
const MINE_RATIO = '0.7559';
const MINE_TILES = ['13.0', '37.0', '101.0'] as const;
/** Cosseno do ângulo (o shader compara com a normal y), como literal GLSL. */
const cosDeg = (deg: number) => Math.cos((deg * Math.PI) / 180).toFixed(4);
/** smoothstep que vai de 0 (mais íngreme que `deg`) a 1 (mais plano). */
const slopeStep = (deg: number, v: string) =>
  `smoothstep(${cosDeg(deg + SLOPE_BLEND)}, ${cosDeg(deg - SLOPE_BLEND)}, ${v})`;

const LAVA_GLSL = `
        float lavaHash(vec2 c) { return fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453); }
        float lavaBubble(vec2 p, float t) {
          vec2 c = floor(p / 3.5);
          vec2 f = p / 3.5 - c;
          float h = 0.0;
          for (int dx = -1; dx <= 1; dx++) {
            for (int dz = -1; dz <= 1; dz++) {
              vec2 cc = c + vec2(float(dx), float(dz));
              float r = lavaHash(cc);
              vec2 o = vec2(lavaHash(cc + 7.3), lavaHash(cc + 3.1)) * 0.7 + 0.15;
              float per = 2.5 + r * 3.0;
              float ph = fract(t / per + r * 9.0);
              float grow = smoothstep(0.0, 0.8, ph) * (1.0 - smoothstep(0.85, 0.92, ph));
              float rad = 0.22 + 0.25 * r;
              float d = length(f - vec2(float(dx), float(dz)) - o) / (rad * (0.4 + 0.6 * grow));
              h = max(h, step(0.45, lavaHash(cc + 1.7)) * grow * max(0.0, 1.0 - d * d));
            }
          }
          return h;
        }
        float lavaHeave(vec2 p, float t) {
          return 0.18 * sin(t * 0.9 + p.x * 0.23 + sin(p.y * 0.17 + t * 0.4) * 1.6)
            + 0.12 * sin(t * 1.4 - p.y * 0.31 + p.x * 0.07)
            + 0.55 * lavaBubble(p, t);
        }
`;

class TriplanarPlugin extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    readonly ground: Texture,
    readonly rock: Texture,
    readonly mine: Texture,
    private seaLevel: number,
    public paint: DynamicTexture,
    /** Retângulo do mapa de pintura no mundo: minX, minZ, 1/largura, 1/profundidade. */
    public paintBox: [number, number, number, number],
    /** Nível da água em cada ponto (ver setTerrainWater): o chão abaixo dele vira leito molhado. */
    public water: RawTexture,
    public waterBox: [number, number, number, number],
    /** Material da malha de longe: some dentro do raio em que os voxels já estão prontos (setFarTerrainCut). */
    private far = false,
  ) {
    super(material, 'TerrainTriplanar', 200, { TERRAIN_TRIPLANAR: false, TERRAIN_FAR: false });
    this._enable(true);
  }

  prepareDefines(defines: MaterialDefines): void {
    defines['TERRAIN_TRIPLANAR'] = true;
    defines['TERRAIN_FAR'] = this.far;
  }

  getClassName(): string {
    return 'TriplanarPlugin';
  }

  getSamplers(samplers: string[]): void {
    samplers.push(
      'terrainGround',
      'terrainRock',
      'terrainMine',
      'terrainPaint',
      'terrainWater',
      'terrainBiome',
      'terrainShade',
      'terrainLavaTex',
    );
  }

  getUniforms() {
    return {
      ubo: [
        { name: 'terrainParams', size: 4, type: 'vec4' },
        { name: 'terrainPaintBox', size: 4, type: 'vec4' },
        { name: 'terrainWaterBox', size: 4, type: 'vec4' },
        { name: 'terrainBiomeBox', size: 4, type: 'vec4' },
        { name: 'terrainFarCut', size: 1, type: 'float' },
      ],
      fragment:
        'uniform vec4 terrainParams; uniform vec4 terrainPaintBox; uniform vec4 terrainWaterBox; uniform vec4 terrainBiomeBox; uniform float terrainFarCut;',
      vertex: 'uniform vec4 terrainParams; uniform vec4 terrainBiomeBox;',
    };
  }

  bindForSubMesh(ubo: UniformBuffer): void {
    // z = tempo (s): a marola na margem vai e volta.
    ubo.updateFloat4('terrainParams', 1 / TILE, this.seaLevel, (performance.now() / 1000) % 3600, 0);
    // Pesos dos biomas (setTerrainBiomes): R floresta, G deserto, B neve, A vulcão (rocha escura).
    ubo.updateFloat4('terrainBiomeBox', ...biomeBox);
    ubo.setTexture('terrainBiome', biomeTexture!);
    ubo.setTexture('terrainShade', shadeTexture!);
    ubo.setTexture('terrainLavaTex', lavaTexture!);
    ubo.setTexture('terrainGround', this.ground);
    ubo.setTexture('terrainRock', this.rock);
    ubo.setTexture('terrainMine', this.mine);
    ubo.updateFloat4('terrainPaintBox', ...this.paintBox);
    ubo.setTexture('terrainPaint', this.paint);
    ubo.updateFloat4('terrainWaterBox', ...this.waterBox);
    ubo.setTexture('terrainWater', this.water);
    ubo.updateFloat('terrainFarCut', this.far ? farCut : 0);
  }

  getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType === 'vertex') {
      // Lava sobe e desce: ondas lentas e bolhas que incham e estouram (lavaHeave). Só desenho: a física não muda.
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
          uniform sampler2D terrainShade;
          ${LAVA_GLSL}
        `,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
          {
            vec2 luv = vec2((worldPos.x - terrainBiomeBox.x) * terrainBiomeBox.z, (worldPos.z - terrainBiomeBox.y) * terrainBiomeBox.w);
            if (luv.x >= 0.0 && luv.x <= 1.0 && luv.y >= 0.0 && luv.y <= 1.0) {
              float lvV = smoothstep(0.5, 0.6, texture2D(terrainShade, luv).g) * smoothstep(0.9, 0.97, normalize(mat3(finalWorld) * normalUpdated).y);
              if (lvV > 0.0) worldPos.y += lvV * lavaHeave(worldPos.xz, terrainParams.z);
            }
          }
        `,
      };
    }
    if (shaderType !== 'fragment') return null;
    // Sem comentários dentro do GLSL: o Babylon junta as linhas e um ';' num comentário quebra o shader.
    // As cores são escolhidas em sRGB (como numa paleta) e viram lineares no fim: sem isso tudo saía lavado.
    // As texturas pintadas são só tons (scripts/pintar-texturas-camada1.mjs); a cor vem do bioma, em três tons (sombra,
    // meio e luz). Rocha em três escalas (19, 61 e 193 m): nenhuma repetição aparece, nem de perto nem de longe.
    // Regras: uma textura por faixa de inclinação (SLOPE_DEG: plano, barranco de terra com tufos, cascalho, paredão em
    // lajes); na zona de pedra das minas (crag) só o chão bem plano escapa da rocha;
    // vColor.r < 0,99 marca voxel dentro do morro (só rocha); vColor.g 0,98 marca leito de lago (areia em qualquer altura);
    // pintura do editor: vermelho = terra, verde = grama, azul = rocha, vermelho + verde = caminho;
    // mapa da água (terrainWater: nível em R e G, B = tem água): chão abaixo do nível vira areia molhada (pedra na
    // encosta), então a margem e o fundo não mostram grama debaixo d'água;
    // terrainShade: sombra dos vales e luz das cristas (mesmo retângulo dos biomas);
    // lava: máscara do mapa da Camada 1 (lavaAt, canal G do terrainShade) no chão pouco inclinado, com crosta escura e
    // brilho próprio (terrainLava soma em finalEmissive);
    // detalhe de perto (kD, até 50 m, fora do chão plano): a mesma textura da rocha em 3,2 m (faces talhadas e vincos)
    // e 0,85 m (pincelada miúda), senão a pedra pintada em 26 m saía lisa e borrada colada na câmera.
    // terrainMine (rocha-mina.webp) é a textura das pedras e montanhas (pedido do usuário: o paredão Mine Rock Wall do
    // Meshy): a forma e os veios saem dela (mineD, claro e escuro em volta da média), a cor média é a do bioma puxada
    // para a da imagem nos campos, na floresta e nas minas. Três tamanhos trocados com a distância, com a divisa
    // ondulada por ruído, para a repetição não aparecer de longe. O musgo das frestas só fica onde há musgo.
    // Perto (crisp, até ~70 m) o musgo na rocha tem borda definida e mancha cheia; de longe continua a névoa larga
    // de 60%, que de perto parecia um véu verde borrado sobre a pedra.
    // Nos campos e na floresta o cascalho (40° a 52°) é quase só pedra: com metade grama, as fendas dos paredões
    // viravam línguas de mato subindo a montanha (recusado pelo usuário). O musgo só pega até ~45° (antes o ruído punha
    // musgo em parede de quase 80°).
    // Malha de longe (TERRAIN_FAR): dentro do raio terrainFarCut em volta da câmera os voxels já estão na tela, então
    // ela some ali e nunca aparece na frente deles nem por cima de um corte.
    return {
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
        #ifdef TERRAIN_FAR
        if (length(vPositionW.xz - vEyePosition.xz) < terrainFarCut) discard;
        #endif
      `,
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D terrainGround;
        uniform sampler2D terrainRock;
        uniform sampler2D terrainMine;
        uniform sampler2D terrainPaint;
        uniform sampler2D terrainWater;
        uniform sampler2D terrainBiome;
        uniform sampler2D terrainShade;
        uniform sampler2D terrainLavaTex;
        ${LAVA_GLSL}
        float terrainLava = 0.0;
        vec3 terrainTri(sampler2D t, vec3 p, vec3 w) {
          return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z;
        }
        vec3 mineTri(vec3 p, vec3 w, float size) {
          vec2 k = vec2(1.0, 1.0 / ${MINE_RATIO}) / size;
          return texture2D(terrainMine, p.zy * k).rgb * w.x + texture2D(terrainMine, p.xz * k + 0.37).rgb * w.y + texture2D(terrainMine, p.xy * k + 0.71).rgb * w.z;
        }
        vec3 paint3(vec3 a, vec3 b, vec3 c, float t) {
          return t < 0.5 ? mix(a, b, clamp(t * 2.0, 0.0, 1.0)) : mix(b, c, clamp(t * 2.0 - 1.0, 0.0, 1.0));
        }
        vec4 terrainSlab4(vec2 p) {
          vec2 ip = floor(p);
          vec2 fp = fract(p);
          float d1 = 9.0;
          float d2 = 9.0;
          vec2 r1 = vec2(0.0);
          vec2 id1 = vec2(0.0);
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = fract(sin(vec2(dot(ip + g, vec2(127.1, 311.7)), dot(ip + g, vec2(269.5, 183.3)))) * 43758.5453);
              vec2 r = g + 0.1 + o * 0.8 - fp;
              float d = dot(r, r);
              if (d < d1) { d2 = d1; d1 = d; r1 = r; id1 = ip + g; } else if (d < d2) { d2 = d; }
            }
          }
          float h = fract(sin(dot(id1, vec2(41.3, 289.1))) * 43758.5453);
          float a = h * 6.2832;
          float tilt = dot(vec2(cos(a) * 0.45, 0.35 + sin(a) * 0.25), -r1);
          float edge = sqrt(d2) - sqrt(d1);
          float bevel = (1.0 - smoothstep(0.05, 0.3, edge)) * clamp(-r1.y * 2.5, 0.0, 1.0);
          return vec4(h, edge, bevel, tilt);
        }
        vec4 terrainPebble(vec2 p) {
          vec2 ip = floor(p);
          vec2 fp = fract(p);
          float d1 = 9.0;
          vec2 r1 = vec2(0.0);
          vec2 id1 = vec2(0.0);
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = fract(sin(vec2(dot(ip + g, vec2(127.1, 311.7)), dot(ip + g, vec2(269.5, 183.3)))) * 43758.5453);
              vec2 r = g + 0.25 + o * 0.5 - fp;
              float d = dot(r, r);
              if (d < d1) { d1 = d; r1 = r; id1 = ip + g; }
            }
          }
          float h = fract(sin(dot(id1, vec2(41.3, 289.1))) * 43758.5453);
          return vec4(h, sqrt(d1), -r1);
        }
        vec2 terrainStone(vec4 pb, float rad) {
          float inside = 1.0 - smoothstep(rad - 0.05, rad, pb.y);
          vec2 q = pb.zw / max(rad, 0.01);
          float bulge = sqrt(max(0.0, 1.0 - dot(q, q)));
          float lit = 0.35 + 0.45 * clamp(dot(vec3(q, bulge), normalize(vec3(-0.45, 0.55, 0.7))), 0.0, 1.0) + 0.12 * bulge;
          float ring = (1.0 - smoothstep(rad, rad + 0.14, pb.y)) * (1.0 - inside);
          return vec2(inside, inside > 0.0 ? lit : 1.0 - 0.4 * ring);
        }
        vec3 terrainBasalt(float u, float y) {
          float c = u / 1.7;
          float ic = floor(c);
          float fc = c - ic;
          float hc = fract(sin(ic * 78.233 + 1.3) * 43758.5453);
          float face = fc < 0.28 + hc * 0.15 ? 1.0 : (fc < 0.66 + hc * 0.1 ? 0.74 : 0.52);
          float seam = 1.0 - smoothstep(0.0, 0.045, min(fc, 1.0 - fc));
          float jy = fract((y + hc * 9.0) / (2.2 + hc * 2.5));
          float joint = (1.0 - smoothstep(0.0, 0.035, min(jy, 1.0 - jy))) * step(0.35, hc);
          return vec3(face * (0.85 + hc * 0.3), seam, joint);
        }
        vec3 terrainSlab(vec2 p) {
          vec4 s = terrainSlab4(p);
          return vec3(s.x + s.w * 0.9, s.y, s.z);
        }
        vec3 terrainSlabs(vec2 uvX, vec2 uvZ, float wx, float wz) {
          vec3 acc = vec3(0.0);
          if (wx > 0.03) acc += terrainSlab(uvX) * wx;
          if (wz > 0.03) acc += terrainSlab(uvZ) * wz;
          return acc / max(0.0001, (wx > 0.03 ? wx : 0.0) + (wz > 0.03 ? wz : 0.0));
        }
      `,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          vec3 nW = normalize(vNormalW);
          vec3 pw = vPositionW;
          vec3 w = pow(abs(nW), vec3(4.0));
          w /= (w.x + w.y + w.z);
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
          float steepR = 1.0 - smoothstep(0.3, 0.62, abs(nW.y));
          stone += strata * 0.04 * (1.0 - steepR) + (macro - 0.5) * 0.12 + (streak - 0.5) * 0.22 * (1.0 - 0.75 * steepR);
          float gaps = mix(1.0, rN.g, 0.35 * kN) * mix(1.0, rM.g, 0.2);

          vec2 suv = vec2((pw.x - terrainBiomeBox.x) * terrainBiomeBox.z, (pw.z - terrainBiomeBox.y) * terrainBiomeBox.w);
          bool inside = suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0;
          vec4 bw = inside ? texture2D(terrainBiome, suv) : vec4(0.0);
          vec4 shadeT = inside ? texture2D(terrainShade, suv) : vec4(0.5, 0.0, 0.5, 1.0);
          float hollow = shadeT.r;

          float beachEdge = 1.7 + (patchy - 0.5) * 2.0;
          float nearSea = 1.0 - smoothstep(terrainParams.y + beachEdge - 1.0, terrainParams.y + beachEdge, pw.y);
          float ny = nW.y + (wob - 0.5) * 0.07 + (rN.r - 0.5) * 0.05 * kN;
          #ifdef TERRAIN_FAR
          ny = pow(clamp(ny, 0.0, 1.0), 1.8);
          #endif
          float flatness = ${slopeStep(SLOPE_DEG.plano, 'ny')};
          float bank = ${slopeStep(SLOPE_DEG.barranco, 'ny')};
          float scree = ${slopeStep(SLOPE_DEG.cascalho, 'ny')};
          #ifdef VERTEXCOLOR
          if (vColor.r < 0.99) { flatness = 0.0; bank = 0.0; }
          nearSea = max(nearSea, clamp((1.0 - vColor.g) * 50.0, 0.0, 1.0));
          #endif
          flatness = max(flatness, nearSea * smoothstep(0.55, 0.7, nW.y));

          float clump = texture2D(terrainGround, pw.xz * 0.117 + 0.61).g;
          float tuftM = texture2D(terrainGround, vec2(pw.z, -pw.x) * 0.043 + 0.29).g;
          float gTone = 0.5 + (blade - 0.5) * 1.15 + (macro - 0.5) * 0.75 + (patchy - 0.5) * 0.4 + (clump - 0.5) * 0.3 * (1.0 - smoothstep(60.0, 220.0, far)) + (tuftM - 0.5) * 0.25;
          vec3 grassC = paint3(vec3(0.25, 0.48, 0.17), vec3(0.44, 0.67, 0.24), vec3(0.66, 0.81, 0.36), gTone);
          grassC = mix(grassC, grassC * vec3(1.1, 1.02, 0.82), smoothstep(0.6, 0.85, patchy) * 0.5);
          grassC = mix(grassC, grassC * vec3(1.12, 1.08, 0.7), smoothstep(0.62, 0.8, tuftM) * 0.45);
          grassC = mix(grassC, grassC * vec3(0.78, 0.9, 0.95), smoothstep(0.6, 0.78, clump) * 0.35 * (1.0 - smoothstep(60.0, 220.0, far)));
          grassC *= 1.0 - 0.3 * lawn;
          vec3 dirtC = paint3(vec3(0.27, 0.19, 0.12), vec3(0.46, 0.34, 0.21), vec3(0.64, 0.51, 0.34), 0.5 + (grit - 0.5) * 1.4 + (patchy - 0.5) * 0.4);
          vec3 sandC = paint3(vec3(0.8, 0.67, 0.48), vec3(0.93, 0.83, 0.64), vec3(0.99, 0.94, 0.8), 0.5 + (grit - 0.5) * 0.9 + (macro - 0.5) * 0.5);
          vec3 rockLo = vec3(0.22, 0.22, 0.29);
          vec3 rockMd = vec3(0.5, 0.47, 0.44);
          vec3 rockHi = vec3(0.76, 0.72, 0.65);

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
            float rip = sin(dot(pw.xz, vec2(0.55, 0.83)) * 3.4 + wob * 9.0 + patchy * 14.0);
            duneC *= 1.0 + rip * 0.06 * (1.0 - smoothstep(15.0, 90.0, far));
            float peakTop = smoothstep(0.6, 0.72, hollow);
            topC = mix(topC, duneC, bw.g * (1.0 - peakTop));
            lipC = mix(lipC, duneC * 0.85, bw.g * (1.0 - peakTop));
            rockLo = mix(rockLo, vec3(0.42, 0.35, 0.29), bw.g);
            rockMd = mix(rockMd, vec3(0.77, 0.69, 0.57), bw.g);
            rockHi = mix(rockHi, vec3(0.95, 0.9, 0.78), bw.g);
            flatness = mix(flatness, max(flatness, smoothstep(0.6, 0.7, ny)), bw.g);
            mossy *= 1.0 - bw.g;
          }
          if (bw.a > 0.0) {
            vec3 ashC = paint3(vec3(0.1, 0.075, 0.07), vec3(0.24, 0.18, 0.16), vec3(0.4, 0.3, 0.25), 0.45 + (grit - 0.5) * 0.4 + (blade - 0.5) * 0.8 + (patchy - 0.5) * 0.7);
            if (far < 140.0) {
              vec4 cr = terrainSlab4(pw.xz / 2.8 + 3.0);
              float kc = (1.0 - smoothstep(60.0, 140.0, far)) * smoothstep(0.55, 0.85, bw.a);
              float gap = 1.0 - smoothstep(0.012, 0.03, cr.y);
              float wall = (1.0 - smoothstep(0.03, 0.07, cr.y)) * (1.0 - gap);
              float lip = smoothstep(0.06, 0.08, cr.y) * (1.0 - smoothstep(0.08, 0.13, cr.y));
              float sunk = 1.0 - smoothstep(0.13, 0.35, cr.y);
              float plate = (0.85 + cr.x * 0.3) * (1.0 - 0.12 * sunk);
              float shade = (1.0 - 0.85 * gap) * (1.0 - 0.45 * wall) * (1.0 + 0.28 * lip);
              ashC *= mix(1.0, plate * shade, kc);
            }
            topC = mix(topC, ashC, bw.a);
            lipC = mix(lipC, ashC, bw.a);
            rockLo = mix(rockLo, vec3(0.07, 0.065, 0.075), bw.a);
            rockMd = mix(rockMd, vec3(0.26, 0.22, 0.22), bw.a);
            rockHi = mix(rockHi, vec3(0.56, 0.45, 0.38), bw.a);
            mossy *= 1.0 - bw.a;
          }
          float crag = smoothstep(30.0, 85.0, pw.y + (patchy - 0.5) * 30.0) * (1.0 - bw.b) * (1.0 - bw.a) * (1.0 - bw.g);
          if (crag > 0.0) {
            rockLo = mix(rockLo, vec3(0.36, 0.33, 0.3), crag);
            rockMd = mix(rockMd, vec3(0.7, 0.66, 0.58), crag);
            rockHi = mix(rockHi, vec3(0.92, 0.89, 0.8), crag);
            float bare = 1.0 - 0.85 * crag * (1.0 - smoothstep(0.86, 0.93, ny));
            flatness = min(flatness, bare);
            bank = min(bank, bare);
            mossy *= 1.0 - crag;
          }
          float ice = max(bw.b, smoothstep(178.0, 198.0, pw.y) * (1.0 - bw.a));
          vec3 snowC = vec3(0.9, 0.94, 0.98);
          if (ice > 0.0) {
            float drift = 1.0 - smoothstep(25.0, 160.0, far);
            float dPh = dot(pw.xz, vec2(0.83, 0.55)) + wob * 7.0 + patchy * 12.0;
            float dune = sin(dPh * 1.25) + 0.45 * sin(dPh * 3.1 + macro * 9.0);
            float dTone = 0.62 + (macro - 0.5) * 0.45 + (patchy - 0.5) * 0.3 + (ny - 0.9) * 1.1 + dune * 0.06 * drift;
            snowC = paint3(vec3(0.55, 0.66, 0.88), vec3(0.8, 0.87, 0.96), vec3(0.95, 0.97, 1.0), dTone);
            vec3 shoreC = mix(vec3(0.5, 0.64, 0.74), vec3(0.68, 0.78, 0.85), grit);
            topC = mix(topC, mix(snowC, shoreC, nearSea * 0.8), ice);
            lipC = mix(lipC, snowC * 0.92, ice);
            rockLo = mix(rockLo, vec3(0.22, 0.27, 0.4), ice);
            rockMd = mix(rockMd, vec3(0.45, 0.51, 0.62), ice);
            rockHi = mix(rockHi, vec3(0.8, 0.86, 0.93), ice);
            flatness = mix(flatness, ${slopeStep(SLOPE_DEG.barranco, 'ny + (macro - 0.5) * 0.15')}, ice);
            mossy *= 1.0 - ice;
          }


          float cliff = 1.0 - scree;
          float ledge = 0.0;
          float redBand = 0.0;
          if (cliff > 0.0 && far < 1100.0) {
            float wq = w.x + w.z + 0.0001;
            vec2 warp = vec2(texture2D(terrainGround, vec2(pw.y * 0.019, (pw.x - pw.z) * 0.011)).g, texture2D(terrainGround, vec2((pw.x + pw.z) * 0.013 + 0.41, pw.y * 0.023)).g) - 0.5;
            vec2 uvX = vec2(pw.z, pw.y) + warp * vec2(2.4, 1.4);
            vec2 uvZ = vec2(pw.x, pw.y) + warp * vec2(2.4, 1.4);
            float soft = (1.0 - bw.g) * (1.0 - bw.a);
            vec3 big = terrainSlabs(uvX / vec2(14.0, 9.0), uvZ / vec2(14.0, 9.0), w.x / wq, w.z / wq);
            float cMask = (texture2D(terrainGround, uvX * 0.031 + 0.23).g * w.x + texture2D(terrainGround, uvZ * 0.031 + 0.57).g * w.z) / wq;
            float kBig = 1.0 - smoothstep(600.0, 1100.0, far);
            float slabTone = (big.x - 0.5) * mix(0.65, 0.28, soft) * (1.0 - 0.45 * smoothstep(150.0, 500.0, far));
            float crack = (1.0 - smoothstep(mix(0.015, 0.006, soft), mix(0.05, 0.022, soft), big.y)) * (1.0 - smoothstep(110.0, 420.0, far)) * mix(0.3, 1.0, smoothstep(0.4, 0.6, cMask));
            float bevel = big.z * (1.0 - smoothstep(300.0, 800.0, far));
            float kNear = 1.0 - smoothstep(60.0, 150.0, far);
            if (kNear > 0.0) {
              vec3 sm = terrainSlabs(uvX / vec2(5.5, 2.4), uvZ / vec2(5.5, 2.4), w.x / wq, w.z / wq);
              float sMask = smoothstep(0.5, 0.62, cMask + (sm.x - 0.5) * 0.25);
              slabTone += (sm.x - 0.5) * mix(0.25, 0.08, soft) * kNear;
              crack = max(crack, (1.0 - smoothstep(0.02, 0.06, sm.y)) * mix(0.7, 0.0, soft) * kNear * sMask);
              bevel = max(bevel, sm.z * kNear * (0.4 + 0.6 * sMask));
            }
            crack *= 1.0 - 0.65 * ice;
            slabTone *= 1.0 - 0.4 * ice;
            float k = cliff * kBig;
            float faceLight = (nW.y + 0.15) * 0.35 * soft * (1.0 - ice);
            vec3 facet = terrainTri(terrainRock, (pw + vec3(3.7, 1.9, 5.3)) / 26.0, w);
            float kF = 1.0 - smoothstep(40.0, 130.0, far);
            float fb = facet.r * 3.0;
            float fq = (floor(fb) + smoothstep(0.42, 0.58, fract(fb))) / 3.0;
            float facetT = mix(facet.r, fq, 0.8) - 0.5;
            float facetK = soft * (1.0 - 0.6 * ice) * (0.55 + 0.45 * kN);
            float stoneC = 0.5 + (stone - 0.5) * mix(0.3, 0.15, soft) + slabTone * (1.0 - 0.45 * facetK) + bevel * 0.18 + faceLight;
            stoneC += facetT * 0.6 * facetK + (facet.b - 0.5) * 0.05 * facetK * kF;
            stone = mix(stone, stoneC, k);
            gaps = mix(gaps, (1.0 - mix(0.55, 0.18, soft) * crack) * mix(1.0, 0.55 + 0.45 * smoothstep(0.05, 0.35, facet.g), facetK), k);
            ledge = bevel * k;
            if (ice > 0.01) {
              float fr = texture2D(terrainGround, vec2((uvX.x * w.x + uvZ.x * w.z) / wq * 0.09, pw.y * 0.012)).g;
              gaps *= 1.0 - 0.16 * ice * k * smoothstep(0.55, 0.8, fr);
            }
            if (bw.g > 0.01) {
              float ly = (pw.y + warp.x * 2.2 + (macro - 0.5) * 6.0) / 4.5;
              float li = floor(ly);
              float lf = ly - li;
              float lh = fract(sin(li * 12.9898 + 4.1) * 43758.5453);
              float shelf = (1.0 - smoothstep(0.0, 0.12, lf)) * (1.0 - smoothstep(200.0, 600.0, far));
              float lipHi = smoothstep(0.82, 1.0, lf);
              float dk = k * bw.g;
              stone = mix(stone, 0.5 + (lh - 0.5) * 0.25 + lipHi * 0.08 + (stone - 0.5) * 0.25 + (big.x - 0.5) * 0.15, dk);
              gaps = mix(gaps, (1.0 - 0.2 * shelf) * (1.0 - 0.3 * crack * step(0.5, cMask)), dk);
              redBand = step(0.8, lh) * dk;
            }
            if (false) {
              vec3 bX = terrainBasalt(pw.z + warp.x * 0.4, pw.y);
              vec3 bZ = terrainBasalt(pw.x + warp.y * 0.4, pw.y);
              vec3 bt = (bX * w.x + bZ * w.z) / wq;
              float vk = k * smoothstep(0.55, 0.85, bw.a);
              float lines = max(bt.y, bt.z) * (1.0 - smoothstep(80.0, 300.0, far));
              stone = mix(stone, 0.42 + (bt.x - 0.75) * 1.1 + (stone - 0.5) * 0.15, vk);
              gaps = mix(gaps, 1.0 - 0.7 * lines, vk);
            }
          }
          float kD = (1.0 - smoothstep(10.0, 50.0, far)) * (1.0 - flatness);
          if (kD > 0.0) {
            vec3 dA = terrainTri(terrainRock, (pw + vec3(5.1, 2.3, 8.7)) / 3.2, w);
            float dB = terrainTri(terrainRock, (pw + vec3(1.7, 6.1, 3.9)) / 0.85, w).b;
            stone += ((dA.r - 0.5) * 0.5 + (dB - 0.5) * 0.25) * kD;
            gaps *= mix(1.0, 0.45 + 0.55 * smoothstep(0.05, 0.3, dA.g), kD * 0.9);
          }
          float mineFar = far * (0.75 + 0.5 * patchy);
          float mine2 = smoothstep(70.0, 130.0, mineFar);
          float mine3 = smoothstep(330.0, 560.0, mineFar);
          vec3 mineT = mineTri(pw, w, ${MINE_TILES[0]});
          if (mine2 > 0.0) mineT = mix(mineT, mineTri(pw + 11.3, w, ${MINE_TILES[1]}), mine2);
          if (mine3 > 0.0) mineT = mix(mineT, mineTri(pw + 29.7, w, ${MINE_TILES[2]}), mine3);
          float mineL = dot(mineT, vec3(0.299, 0.587, 0.114));
          float mineMoss = smoothstep(0.03, 0.12, mineT.g - mineT.r);
          float mineD = mineL / dot(${MINE_MEAN}, vec3(0.299, 0.587, 0.114));
          float mineOwn = (1.0 - bw.g) * (1.0 - bw.a) * (1.0 - ice);
          mineD = mix(1.0, mineD, 1.0 - 0.35 * bw.g - 0.35 * ice);
          vec3 mineHue = mix(vec3(1.0), (mineT / ${MINE_MEAN}) / max(mineL / dot(${MINE_MEAN}, vec3(0.299, 0.587, 0.114)), 0.05), 0.75 * mineOwn * (1.0 - mineMoss));
          vec3 mineBase = paint3(rockLo, rockMd, rockHi, 0.5 + (stone - 0.5) * mix(0.22, 0.6, bw.g));
          mineBase = mix(mineBase, ${MINE_MEAN} * 1.2 * (1.0 + (stone - 0.5) * 0.35), 0.6 * mineOwn);
          vec3 mineC = mineBase * mineHue * mineD;
          mineC = mix(mineC, vec3(0.34, 0.45, 0.15) * (0.5 + mineL), mineMoss * mineOwn * 0.8);
          vec3 rockC = mineC * mix(1.0, gaps, mix(0.3, 0.8, bw.g));
          rockC *= mix(vec3(1.0), vec3(1.05, 0.93, 0.85), redBand);
          if (bw.r > 0.01) {
            vec3 mossC = paint3(vec3(0.12, 0.25, 0.08), vec3(0.24, 0.42, 0.13), vec3(0.42, 0.58, 0.2), 0.5 + (blade - 0.5) * 0.6 + (stone - 0.5) * 0.5);
            float mz = ledge * 2.0 + (patchy - 0.45) * 1.2 + (nW.y - 0.2) * 0.8;
            rockC = mix(rockC, mossC, bw.r * mix(smoothstep(0.35, 0.7, mz), smoothstep(0.5, 0.56, mz), 1.0 - smoothstep(15.0, 70.0, far)) * 0.85);
          }
          float rime = smoothstep(0.15, 0.5, ledge + (nW.y - 0.3) * 0.8 + (patchy - 0.5) * 0.5);
          rockC = mix(rockC, snowC * 0.95, ice * rime * 0.85);
          float crisp = 1.0 - smoothstep(15.0, 70.0, far);
          float mossN = nW.y + (patchy - 0.5) * 0.12 + (stone - 0.5) * 0.1;
          float moss = mix(smoothstep(0.62, 0.76, mossN) * 0.6, smoothstep(0.7, 0.74, mossN) * 0.85, crisp) * mossy;
          rockC = mix(rockC, topC * 0.82, moss);
          float dirtPatch = 0.18 + 0.6 * smoothstep(0.55, 0.75, patchy * 0.6 + grit * 0.4);
          vec3 bankBase = mix(lipC, mix(topC * 0.8, dirtC, dirtPatch), mossy);
          if (bw.r > 0.01) {
            float leafy = smoothstep(0.58, 0.68, gA.b * 0.55 + gB.r * 0.45 + (patchy - 0.5) * 0.3);
            vec3 leafC = mix(vec3(0.55, 0.3, 0.12), vec3(0.62, 0.5, 0.18), gB.b);
            bankBase = mix(bankBase, leafC, bw.r * leafy * 0.75 * (1.0 - smoothstep(20.0, 80.0, far)));
          }
          vec3 screeC = rockC;
          if (scree > 0.001 && bank < 0.999) {
            vec3 rockAvg = mineC;
            vec3 dirtS = mix(bankBase, rockAvg, 0.65 * mossy) * mix(0.78, 0.82, mossy);
            float kP = 1.0 - smoothstep(18.0, 60.0, far);
            screeC = mix(dirtS, rockAvg, mix(0.3, 0.8, mossy));
            if (kP > 0.0) {
              vec4 pb = terrainPebble(pw.xz / 0.5);
              float has = step(0.45, pb.x);
              float ang = atan(pb.w, pb.z);
              float lump = 1.0 + 0.22 * sin(ang * 3.0 + pb.x * 40.0) + 0.12 * sin(ang * 5.0 + pb.x * 17.0);
              vec4 pq = vec4(pb.x, pb.y / lump, pb.zw / lump);
              vec2 st = terrainStone(pq, 0.17 + fract(pb.x * 7.1) * 0.14);
              vec3 pebC = mix(dirtS, paint3(rockLo, rockMd, rockHi, 0.34 + fract(pb.x * 13.7) * 0.22), 0.6) * (0.75 + 0.4 * st.y);
              screeC = mix(screeC, mix(dirtS * mix(1.0, mix(1.0, st.y, 0.6), has), pebC, st.x * has), kP);
            }
          }
          float tuft = smoothstep(0.6, 0.72, blade * 0.4 + patchy * 0.5 + wob * 0.35 + (flatness - 0.5) * 0.3);
          vec3 bankC = mix(bankBase, topC * 0.88, tuft * mossy);
          surfaceAlbedo = rockC;
          surfaceAlbedo = mix(surfaceAlbedo, screeC, scree);
          surfaceAlbedo = mix(surfaceAlbedo, bankC, bank);
          surfaceAlbedo = mix(surfaceAlbedo, topC, flatness);
          surfaceAlbedo *= mix(0.62, mix(1.16, 1.02, ice * flatness), hollow);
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
            float lv = smoothstep(0.5, 0.6, shadeT.g) * smoothstep(0.85, 0.93, nW.y);
            float tm = terrainParams.z;
            vec2 fp = pw.xz + vec2(sin(tm * 0.11 + pw.z * 0.07), cos(tm * 0.09 + pw.x * 0.06)) * 1.5;
            // Textura da lava (Meshy, lava-crosta.webp): crosta escura com veios acesos; o brilho dos veios vira emissivo.
            vec2 lu = fp * 0.025 + vec2(tm * 0.0015, tm * 0.001);
            vec3 lt = texture2D(terrainLavaTex, lu).rgb;
            float lum = dot(lt, vec3(0.299, 0.587, 0.114));
            float glow = smoothstep(0.3, 0.6, lum);
            float bub = lavaBubble(pw.xz, tm);
            vec3 lavaC = mix(lt, vec3(1.0, 0.7, 0.2), smoothstep(0.4, 0.95, bub) * 0.8);
            surfaceAlbedo = mix(surfaceAlbedo, lavaC, lv);
            terrainLava = lv * max(glow * (0.8 + 0.4 * sin(tm * 1.3 + pw.x * 0.21 + pw.z * 0.17)), bub * 1.5);
          }
          surfaceAlbedo = pow(max(surfaceAlbedo, vec3(0.0)), vec3(2.2));
        }
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        finalEmissive += vec3(1.0, 0.3, 0.04) * terrainLava * 1.3;
      `,
    };
  }
}

let shared: PBRMaterial | null = null;
let sharedFar: PBRMaterial | null = null;
let farPlugin: TriplanarPlugin | null = null;
/** Material de perto de que o de longe copiou as texturas: se ele for refeito, o de longe também é. */
let farBase: PBRMaterial | null = null;
/** Raio (m) em volta da câmera em que a malha de longe não é desenhada (setFarTerrainCut). */
let farCut = 0;

/** Raio em volta da câmera em que todos os pedaços de voxels já estão prontos: lá a malha de longe some. */
export function setFarTerrainCut(radius: number): void {
  farCut = Math.max(0, radius);
}

/** Material da malha de longe: o mesmo terreno, sem desenhar dentro do raio dos voxels prontos. */
export function terrainFarMaterial(scene: Scene, seaLevel: number): PBRMaterial {
  const near = terrainMaterial(scene, seaLevel);
  if (sharedFar && farBase === near && !sharedFar.isFrozen && scene.materials.includes(sharedFar)) return sharedFar;
  const mat = new PBRMaterial('terreno-longe', scene);
  mat.albedoColor = Color3.White();
  mat.metallic = 0;
  mat.roughness = near.roughness;
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 4;
  const p = plugin!;
  farPlugin = new TriplanarPlugin(
    mat,
    p.ground,
    p.rock,
    p.mine,
    seaLevel,
    p.paint,
    p.paintBox,
    p.water,
    p.waterBox,
    true,
  );
  sharedFar = mat;
  farBase = near;
  return mat;
}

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
  const mine = new Texture(`${TEX}/rocha-mina.webp`, scene);
  lavaTexture ??= new Texture(`${TEX}/lava-crosta.webp`, scene);
  lavaTexture.wrapU = Texture.WRAP_ADDRESSMODE;
  lavaTexture.wrapV = Texture.WRAP_ADDRESSMODE;
  lavaTexture.anisotropicFilteringLevel = 8;
  for (const t of [ground, rock, mine]) {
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
  plugin = new TriplanarPlugin(mat, ground, rock, mine, seaLevel, paintTexture, [0, 0, 1, 1], waterTexture, waterBox);
  shared = mat;
  return mat;
}

/** Textura da lava (lava-crosta.webp): crosta escura com veios acesos, usada no desenho da lava da Camada 1. */
let lavaTexture: Texture | null = null;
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
  for (const pl of [plugin, farPlugin]) {
    if (!pl) continue;
    pl.water = waterTexture;
    pl.waterBox = waterBox;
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
  if (farPlugin) farPlugin.paintBox = plugin.paintBox;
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
