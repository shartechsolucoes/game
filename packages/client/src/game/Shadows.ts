// Sombras do sol e raios de sol (Camada 1). As sombras são suaves e claras, no estilo pintado: o sol (ou o luar, à
// noite) é a luz que projeta, e a luz ambiente azulada continua dentro da sombra, então nada fica preto. Quem faz
// sombra é escolhido pelo nome da malha (cenário, relevo de voxels, jogadores e criaturas); a grama, a malha de longe e
// a água não projetam. Os raios saem do sol de verdade quando ele aparece na tela entre copas e montanhas, e somem
// à noite. As duas coisas têm opção nas configurações (setLightingOptions).
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { VolumetricLightScatteringPostProcess } from '@babylonjs/core/PostProcesses/volumetricLightScatteringPostProcess';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Camera } from '@babylonjs/core/Cameras/camera';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Scene } from '@babylonjs/core/scene';
import { skyState } from './Sky.ts';

/** Lado (px) do mapa de sombra (sombra macia não precisa de mapa grande). */
const SHADOW_SIZE = 1024;
/** Até onde (m) há sombra: além disso a névoa e a distância já apagam o detalhe. */
const SHADOW_RANGE = 45;
/** De quantos em quantos quadros a lista de quem faz sombra é refeita pela distância, e a folga (m) dela. */
const CASTER_REFRESH_FRAMES = 15;
const CASTER_MARGIN = 10;
/** Só modelos maiores que isto (m, raio) fazem sombra: arbustos e cogumelos são muitos e a sombra deles nem aparece. */
const CASTER_MIN_RADIUS = 1.5;
/** O mapa de sombra é refeito a cada N quadros (o cenário é parado; desenhar todo quadro custava caro). */
const SHADOW_REFRESH = 3;
/** Lado (m) do quadrado que o mapa cobre, centrado na câmera, e distância (m) da luz até o centro. */
const SHADOW_FRUSTUM = 2 * (SHADOW_RANGE + CASTER_MARGIN);
const SHADOW_LIGHT_DISTANCE = 150;
/**
 * Distância (m) que o mapa de sombra finge ter de todo modelo ao escolher o LOD: sombra macia não precisa do detalhe,
 * então as árvores entram na versão leve (`.longe.glb`, ~10% dos triângulos) mesmo perto da câmera. Abaixo do corte
 * de distância dos modelos (300 m em Props.ts), senão eles somem da sombra.
 */
const SHADOW_LOD_DISTANCE = 150;
/** Quanto do sol sobra dentro da sombra (0 = só a luz ambiente, que já é forte e deixa a sombra clara). */
const SHADOW_DARKNESS = 0;
/** A luz só gira a sombra quando o sol andou mais que isto (rad): girar todo quadro fazia a borda tremer. */
const SHADOW_TURN_STEP = 0.004;

/**
 * Fazem sombra: modelos de cenário, personagens e criaturas. O relevo de voxels (centenas de pedaços) só recebe:
 * desenhá-lo no mapa de sombra a cada quadro derrubava o FPS.
 */
const CASTERS = /^(prop-|self-|remote-|merchant-|creature-|editor-creature-|portal)/;
/**
 * Recebem sombra: o relevo, as trilhas, os túneis, os personagens e a grama (ela cobre o chão: sem receber, a sombra do
 * boneco sumia e voltava conforme os tufos; com o filtro baixo, uma leitura por pixel, custa pouco). Ficam de fora os
 * modelos de cenário (as árvores Meshy recebendo sombra custavam ~2,5 ms de GPU).
 */
const RECEIVERS = /^(dig-vox-|self-|remote-|merchant-|creature-|editor-creature-|tunnel-|trilha|gramado-|grass-)/;
/** Fora do passe dos raios: o céu (senão tapa o sol), a grama (milhares de tufos, ninguém vê o sol por ela) e a água. */
const RAY_SKIP = /^(ceu|gramado-|grass-|mar1|vale1|trilha)/;

/** Raios: distância (m) do disco que os emite (atrás da cúpula do céu, raio 1000, então não aparece) e raio dele. */
const RAY_SOURCE_DISTANCE = 1100;
const RAY_SOURCE_RADIUS = 70;
const RAY_EXPOSURE = 0.12;
const RAY_COLOR = new Color3(1, 0.93, 0.74);

export interface LightingOptions {
  shadows: boolean;
  sunRays: boolean;
}

let options: LightingOptions = { shadows: true, sunRays: false };
const appliers = new Set<() => void>();

/** Liga ou desliga as sombras e os raios (configurações do jogador). */
export function setLightingOptions(next: LightingOptions): void {
  options = { ...next };
  for (const apply of appliers) apply();
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Liga as sombras do sol (`sun`, a luz que o céu move) e os raios de sol à cena. */
export function createSunLighting(scene: Scene, sun: DirectionalLight): void {
  const camera = scene.activeCamera;
  if (!camera) return;

  // Um mapa só (sem cascatas: o Babylon exige pelo menos duas, e cada uma redesenha todos os modelos), em volta da
  // câmera: a luz enquadra só quem está na lista (pickCasters), e o que fica fora do mapa conta como iluminado.
  const generator = new ShadowGenerator(SHADOW_SIZE, sun);
  // Enquadramento fixo, preso à grade dos pixels do mapa: enquadrar pela lista de quem faz sombra (que muda ao andar)
  // mudava o tamanho e o lugar de cada pixel e a sombra tremia no mapa todo.
  sun.autoUpdateExtends = false;
  sun.autoCalcShadowZBounds = false;
  sun.shadowFrustumSize = SHADOW_FRUSTUM;
  sun.shadowMinZ = 1;
  sun.shadowMaxZ = SHADOW_LIGHT_DISTANCE * 2;
  generator.usePercentageCloserFiltering = true;
  // Filtro baixo: o médio pesava em todo pixel que recebe sombra.
  generator.filteringQuality = ShadowGenerator.QUALITY_LOW;
  // Bias pequeno: ele é uma fração da faixa de profundidade da luz (300 m), e 0,002 eram 60 cm, o que tirava a
  // sombra das pernas (ela começava no quadril, solta do pé).
  generator.bias = 0.0001;
  generator.normalBias = 0.01;
  generator.setDarkness(SHADOW_DARKNESS);
  generator.transparencyShadow = false;
  const casters = generator.getShadowMap()!;
  // Câmera só para o LOD: ortográfica, o Babylon mede a "distância" pelo minZ dela, igual para todos os modelos.
  const lodCamera = new TargetCamera('sombra-lod', Vector3.Zero(), scene, false);
  lodCamera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  lodCamera.minZ = SHADOW_LOD_DISTANCE;
  casters.cameraForLOD = lodCamera;

  const classify = (mesh: AbstractMesh) => {
    const name = mesh.name;
    if (RECEIVERS.test(name)) {
      mesh.receiveShadows = true;
      // As instâncias usam o material da malha de origem: ela é que precisa ler a sombra.
      const source = (mesh as { sourceMesh?: Mesh }).sourceMesh;
      if (source) source.receiveShadows = true;
    }
    if (CASTERS.test(name)) pool.add(mesh);
  };
  // Todos os candidatos ficam no `pool`; o mapa só desenha os que estão perto da câmera (o relevo de voxels e os
  // modelos da ilha inteira custavam caro a quadro).
  const pool = new Set<AbstractMesh>();
  let frame = 0;
  const pickCasters = () => {
    const eye = camera.globalPosition;
    const list = casters.renderList!;
    list.length = 0;
    for (const mesh of pool) {
      const sphere = mesh.getBoundingInfo().boundingSphere;
      const c = sphere.centerWorld;
      const big = sphere.radiusWorld >= CASTER_MIN_RADIUS || !mesh.name.startsWith('prop-');
      if (big && Math.hypot(c.x - eye.x, c.z - eye.z) - sphere.radiusWorld < SHADOW_RANGE + CASTER_MARGIN)
        list.push(mesh);
    }
  };
  for (const mesh of scene.meshes) classify(mesh);
  const added = scene.onNewMeshAddedObservable.add((mesh) => classify(mesh));
  // Pedaços de voxel e modelos descartados saem da lista (senão ela cresce a cada passo do jogador).
  const removed = scene.onMeshRemovedObservable.add((mesh) => {
    pool.delete(mesh);
    const list = casters.renderList!;
    const i = list.indexOf(mesh);
    if (i >= 0) list.splice(i, 1);
    if (rays) {
      const j = rays.excludedMeshes.indexOf(mesh);
      if (j >= 0) rays.excludedMeshes.splice(j, 1);
    }
  });

  // Raios de sol: um disco claro no lugar do sol, que só o passe dos raios enxerga (a cúpula fica na frente dele).
  const source = MeshBuilder.CreateDisc('raios-sol', { radius: RAY_SOURCE_RADIUS, tessellation: 24 }, scene);
  source.billboardMode = Mesh.BILLBOARDMODE_ALL;
  source.isPickable = false;
  source.applyFog = false;
  const sourceMat = new StandardMaterial('raios-sol-mat', scene);
  sourceMat.disableLighting = true;
  sourceMat.emissiveColor = RAY_COLOR;
  sourceMat.diffuseColor = RAY_COLOR.clone();
  source.material = sourceMat;
  let rays: VolumetricLightScatteringPostProcess | null = null;
  const skipped = (mesh: AbstractMesh) => RAY_SKIP.test(mesh.name);
  const makeRays = (cam: Camera) => {
    const pp = new VolumetricLightScatteringPostProcess(
      'raios',
      0.25,
      cam,
      source,
      40,
      Texture.BILINEAR_SAMPLINGMODE,
      scene.getEngine(),
      false,
    );
    pp.useDiffuseColor = true;
    pp.exposure = RAY_EXPOSURE;
    pp.decay = 0.97;
    pp.weight = 0.6;
    pp.density = 0.9;
    pp.excludedMeshes = scene.meshes.filter(skipped);
    return pp;
  };
  const excludeNew = scene.onNewMeshAddedObservable.add((mesh) => {
    if (rays && skipped(mesh)) rays.excludedMeshes.push(mesh);
  });
  let raysOn = false;
  const setRays = (on: boolean) => {
    if (on === raysOn) return;
    raysOn = on;
    if (on) {
      if (!rays) rays = makeRays(camera);
      else camera.attachPostProcess(rays);
    } else if (rays) camera.detachPostProcess(rays);
  };

  const apply = () => {
    sun.shadowEnabled = options.shadows;
    // Quem refaz o mapa é o laço abaixo (frames de SHADOW_REFRESH), junto com a luz: assim nunca se lê um mapa
    // desenhado com a luz em outro lugar.
    casters.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    if (options.shadows) casters.resetRefreshCounter();
    if (!options.sunRays) setRays(false);
  };
  appliers.add(apply);
  apply();

  const shadowDir = sun.direction.clone();
  const forward = new Vector3();
  const right = new Vector3();
  const up = new Vector3();
  const center = new Vector3();
  const texel = SHADOW_FRUSTUM / SHADOW_SIZE;
  /** Põe a luz atrás da câmera, com o centro do mapa preso à grade de pixels dele (perpendicular ao sol). */
  const placeLight = () => {
    const d = shadowDir;
    Vector3.CrossToRef(Math.abs(d.y) > 0.99 ? Vector3.Forward() : Vector3.Up(), d, right);
    right.normalize();
    Vector3.CrossToRef(d, right, up);
    const eye = camera.globalPosition;
    const a = Math.round(Vector3.Dot(eye, right) / texel) * texel;
    const b = Math.round(Vector3.Dot(eye, up) / texel) * texel;
    const c = Vector3.Dot(eye, d);
    center.copyFrom(right).scaleInPlace(a).addInPlace(up.scale(b)).addInPlace(d.scale(c));
    sun.position.copyFrom(center).subtractInPlace(d.scale(SHADOW_LIGHT_DISTANCE));
  };
  const update = scene.onBeforeRenderObservable.add(() => {
    const tick = frame++;
    if (options.shadows && tick % CASTER_REFRESH_FRAMES === 0) pickCasters();
    // O céu move a luz a cada quadro; a sombra (direção e lugar) só muda quando o mapa é refeito.
    if (!options.shadows) shadowDir.copyFrom(sun.direction);
    else if (tick % SHADOW_REFRESH === 0) {
      if (Vector3.Dot(shadowDir, sun.direction) < Math.cos(SHADOW_TURN_STEP)) shadowDir.copyFrom(sun.direction);
      placeLight();
      casters.resetRefreshCounter();
    }
    sun.direction.copyFrom(shadowDir);

    const { sun: toSun, daylight } = skyState();
    source.position.copyFrom(camera.globalPosition).addInPlace(toSun.scale(RAY_SOURCE_DISTANCE));
    // Força dos raios: de dia, com o sol acima do horizonte e perto do centro da tela (de lado, os feixes saíam de
    // fora da tela e riscavam tudo).
    camera.getDirectionToRef(Vector3.Forward(), forward);
    const facing = smooth(0.82, 0.96, Vector3.Dot(forward, toSun));
    const strength = daylight * smooth(0.0, 0.12, toSun.y) * facing;
    const want = options.sunRays && strength > 0.01;
    setRays(want);
    if (rays && want) {
      rays.exposure = RAY_EXPOSURE * strength;
      // Sol baixo: raios mais quentes.
      Color3.LerpToRef(new Color3(1, 0.62, 0.34), RAY_COLOR, smooth(0.05, 0.35, toSun.y), sourceMat.diffuseColor);
    }
  });

  scene.onDisposeObservable.addOnce(() => {
    appliers.delete(apply);
    scene.onNewMeshAddedObservable.remove(added);
    scene.onNewMeshAddedObservable.remove(excludeNew);
    scene.onMeshRemovedObservable.remove(removed);
    scene.onBeforeRenderObservable.remove(update);
  });
}
