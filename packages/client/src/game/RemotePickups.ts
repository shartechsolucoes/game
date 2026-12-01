import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { PICKUPS, pickupAmount, type PickupDef } from '@ambar/shared';
import type { NetPickup, NetState } from '../net/Network.ts';

/** Altura (m) em que o coletável paira acima do ponto colocado. */
const HOVER = 0.7;
/** Até essa distância (m) do jogador, o coletável mostra a ficha: nome e quantidade que ele dá. */
const INFO_RANGE = 4;
const SIZE_NAMES: Record<string, string> = { pequeno: 'pequeno', medio: 'médio', grande: 'grande' };

interface View {
  mesh: Mesh;
  baseY: number;
  phase: number;
  size: string | undefined;
  info: Mesh;
}

/** Ficha do coletável: nome, quantidade que ele entrega (base do tipo × tamanho) e tamanho no mapa. */
function createPickupInfo(scene: Scene, id: string, kind: string, size: string | undefined): Mesh {
  const def: PickupDef = PICKUPS[kind] ?? PICKUPS.amber_shard;
  const amount = pickupAmount(kind, size);
  const tex = new DynamicTexture(`pickup-info-tex-${id}`, { width: 512, height: 168 }, scene, false);
  const ctx = tex.getContext();
  ctx.fillStyle = 'rgba(10, 14, 22, 0.85)';
  ctx.fillRect(0, 0, 512, 168);
  tex.drawText(def.label, null, 50, 'bold 36px sans-serif', '#ffd36a', null, true);
  tex.drawText(
    `Quantidade: ${amount} · tamanho ${SIZE_NAMES[size ?? ''] ?? 'padrão'}`,
    null,
    100,
    '26px sans-serif',
    '#f3efe6',
    null,
    true,
  );
  tex.drawText('Passe por cima ou aperte E', null, 150, '22px sans-serif', '#9fd8ff', null, true);
  tex.update();
  const info = MeshBuilder.CreatePlane(`pickup-info-${id}`, { width: 1.8, height: 0.6 }, scene);
  info.billboardMode = Mesh.BILLBOARDMODE_ALL;
  info.isPickable = false;
  info.applyFog = false;
  info.setEnabled(false);
  const mat = new StandardMaterial(`pickup-info-mat-${id}`, scene);
  mat.diffuseTexture = tex;
  mat.emissiveTexture = tex;
  mat.disableLighting = true;
  info.material = mat;
  return info;
}

/** Cria o visual de um coletável: brilho sem luz (as luzes da cena são limitadas) e cor do tipo. */
export function createPickupMesh(
  scene: Scene,
  kind: string,
  materials: Map<string, StandardMaterial>,
  alpha = 1,
): Mesh {
  const def: PickupDef = PICKUPS[kind] ?? PICKUPS.amber_shard;
  const key = `${kind}-${alpha}`;
  let mat = materials.get(key);
  if (!mat) {
    mat = new StandardMaterial(`pickup-${key}`, scene);
    const c = new Color3(...def.color);
    mat.diffuseColor = c;
    mat.emissiveColor = c.scale(0.85);
    mat.alpha = alpha;
    mat.disableLighting = true;
    materials.set(key, mat);
  }
  let mesh: Mesh;
  if (def.shape === 'gem') {
    mesh = MeshBuilder.CreatePolyhedron(`pickup-${kind}`, { type: 1, size: 0.3 }, scene);
    mesh.scaling.y = 1.5;
  } else if (def.shape === 'bone') {
    mesh = MeshBuilder.CreateCapsule(`pickup-${kind}`, { radius: 0.09, height: 0.55, tessellation: 8 }, scene);
    mesh.rotation.z = Math.PI / 2.6;
  } else {
    mesh = MeshBuilder.CreateSphere(`pickup-${kind}`, { diameter: 0.45, segments: 8 }, scene);
  }
  mesh.material = mat;
  mesh.isPickable = false;
  // Fragmento de âmbar: o modelo do Shard (Meshy) entra no lugar do cristal; o giro e o sobe-desce são do poliedro.
  const model = PICKUP_MODELS[kind];
  if (model) {
    mesh.isVisible = false;
    void attachPickupModel(scene, mesh, model);
  }
  return mesh;
}

/** Desenha os coletáveis do servidor: pairam, giram e somem enquanto esperam para reaparecer. */
export class RemotePickups {
  private views = new Map<string, View>();
  private materials = new Map<string, StandardMaterial>();
  private time = 0;

  constructor(private scene: Scene) {}

  /** Chamado a cada atualização de estado do servidor. */
  onState(state: NetState) {
    if (!state.pickups) return;
    const seen = new Set<string>();
    state.pickups.forEach((p: NetPickup, key: string) => {
      seen.add(key);
      let v = this.views.get(key);
      if (!v || v.mesh.metadata !== p.kind || v.size !== p.size) {
        v?.mesh.dispose();
        v?.info.dispose(false, true);
        const mesh = createPickupMesh(this.scene, p.kind, this.materials);
        mesh.metadata = p.kind;
        const info = createPickupInfo(this.scene, key.replace(/[^a-z0-9]/gi, '_'), p.kind, p.size);
        v = { mesh, baseY: p.y + HOVER, phase: (p.x * 7.3 + p.z * 3.1) % (Math.PI * 2), size: p.size, info };
        mesh.position.set(p.x, v.baseY, p.z);
        this.views.set(key, v);
      }
      v.baseY = p.y + HOVER;
      v.mesh.position.x = p.x;
      v.mesh.position.z = p.z;
      v.mesh.setEnabled(p.active);
    });
    for (const [key, v] of this.views) {
      if (!seen.has(key)) {
        v.mesh.dispose();
        v.info.dispose(false, true);
        this.views.delete(key);
      }
    }
  }

  /** Chave do coletável ativo mais perto de `pos`, até `range` m (é o que a tecla E pega). */
  nearestKey(pos: { x: number; z: number }, range: number): string | null {
    let best: string | null = null;
    let bestD = range;
    for (const [key, v] of this.views) {
      if (!v.mesh.isEnabled()) continue;
      const d = Math.hypot(pos.x - v.mesh.position.x, pos.z - v.mesh.position.z);
      if (d <= bestD) {
        bestD = d;
        best = key;
      }
    }
    return best;
  }

  /** Chamado a cada quadro. `near` é a posição do jogador: a ficha aparece quando ele passa perto. */
  update(dt: number, near?: { x: number; y: number; z: number }) {
    this.time += dt;
    for (const v of this.views.values()) {
      if (!v.mesh.isEnabled()) continue;
      v.mesh.position.y = v.baseY + Math.sin(this.time * 2 + v.phase) * 0.12;
      v.mesh.rotation.y += dt * 1.5;
      const perto = !!near && Math.hypot(near.x - v.mesh.position.x, near.z - v.mesh.position.z) < INFO_RANGE;
      v.info.setEnabled(perto);
      v.info.position.set(v.mesh.position.x, v.mesh.position.y + 0.6, v.mesh.position.z);
    }
  }
}

/** Tamanho (m) do Shard no coletável: o modelo tem 1 m de altura no arquivo. */
const PICKUP_SIZE = 0.5;
/** Coletáveis com modelo do Meshy (o resto usa a forma simples). */
const PICKUP_MODELS: Record<string, string> = {
  amber_shard: '/assets/meshy/ambar-cristais.glb',
  coracao_azure: '/assets/meshy/coracao-azure.glb',
};
const pickupTemplates = new WeakMap<Scene, Map<string, Promise<TransformNode>>>();

/** Carrega o modelo de um coletável uma vez por cena; cada coletável recebe uma cópia. */
function loadPickupModel(scene: Scene, url: string): Promise<TransformNode> {
  let perScene = pickupTemplates.get(scene);
  if (!perScene) pickupTemplates.set(scene, (perScene = new Map()));
  let pending = perScene.get(url);
  if (!pending) {
    pending = ImportMeshAsync(url, scene).then((result) => {
      const root = result.meshes[0] as unknown as TransformNode;
      root.setEnabled(false);
      return root;
    });
    perScene.set(url, pending);
  }
  return pending;
}

/** Põe a cópia do modelo como filha do coletável: ela gira e sobe e desce junto com ele. */
async function attachPickupModel(scene: Scene, holder: Mesh, url: string): Promise<void> {
  try {
    const template = await loadPickupModel(scene, url);
    if (holder.isDisposed()) return;
    const model = template.instantiateHierarchy(holder);
    if (!model) return;
    model.setEnabled(true);
    model.position.setAll(0);
    model.scaling.setAll(PICKUP_SIZE);
    for (const m of model.getChildMeshes()) m.isPickable = false;
  } catch (err) {
    console.warn('Modelo do coletável indisponível', err);
  }
}
