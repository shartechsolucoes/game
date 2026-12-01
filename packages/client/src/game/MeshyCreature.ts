import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';

/** Jeito de andar de cada criatura do Meshy (o modelo é uma peça só, então o movimento é do corpo inteiro). */
type Gait = 'heavy' | 'scuttle' | 'hop' | 'lizard';

interface CreatureSpec {
  /** Arquivo em public/assets/meshy (1 m de altura, base no chão). */
  file: string;
  /** Altura no jogo (m). */
  height: number;
  gait: Gait;
  /** A frente do modelo olha para -Z no arquivo: meia volta para olhar para +Z, como o servidor espera. */
  facesBack?: boolean;
}

/** Criaturas do jogo, todas geradas no Meshy. O id da criatura escolhe uma delas (RemoteCreatures.ts). */
export const MESHY_CREATURES: CreatureSpec[] = [
  { file: 'golem-cristal', height: 1.9, gait: 'heavy' },
  { file: 'golem-pedra', height: 2.2, gait: 'heavy' },
  { file: 'aranha-gelo', height: 1.3, gait: 'scuttle' },
  { file: 'criatura-folha', height: 1.1, gait: 'hop' },
  { file: 'lagarto-brasa', height: 0.2, gait: 'lizard' },
  { file: 'umbraelys', height: 2.0, gait: 'heavy' },
  { file: 'filhote-ametista', height: 0.8, gait: 'hop' },
];

/** Ficha do monstro de um tipo (CREATURE_KINDS); tipo desconhecido usa o primeiro. */
export function creatureSpec(kind: string | undefined): CreatureSpec {
  return MESHY_CREATURES.find((s) => s.file === kind) ?? MESHY_CREATURES[0];
}

/** Duração (s) do bote de ataque. */
const LUNGE_TIME = 0.45;

const templates = new WeakMap<Scene, Map<string, Promise<Mesh[]>>>();

/** Modelo da criatura, carregado uma vez por cena. */
function loadTemplate(scene: Scene, file: string): Promise<Mesh[]> {
  let perScene = templates.get(scene);
  if (!perScene) templates.set(scene, (perScene = new Map()));
  let pending = perScene.get(file);
  if (!pending) {
    pending = ImportMeshAsync(`/assets/meshy/${file}.glb`, scene).then((result) => {
      const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.isVisible = false;
        m.isPickable = false;
        const mat = m.material as PBRMaterial | null;
        if (mat) {
          // Menos brilho de metal: fica no mesmo acabamento pintado do resto do jogo.
          mat.metallic = 0.15;
          mat.roughness = 0.75;
          mat.maxSimultaneousLights = 9;
        }
      }
      result.meshes[0].dispose(false, false);
      return meshes;
    });
    perScene.set(file, pending);
  }
  return pending;
}

/**
 * Criatura do Meshy andando sozinha: o servidor decide para onde ela vai (passeia, persegue e ataca); aqui ela
 * balança o corpo no jeito dela (passo pesado, correria de aranha ou pulinhos) e dá um bote ao atacar.
 * Mesma interface que RemoteCreatures espera (`root` no chão, de frente para +Z).
 */
export class MeshyCreature {
  readonly root: TransformNode;
  private body: TransformNode;
  private phase = Math.random() * 10;
  private lunge = 0;

  constructor(
    scene: Scene,
    name: string,
    private spec: CreatureSpec,
  ) {
    this.root = new TransformNode(`${name}-root`, scene);
    this.body = new TransformNode(`${name}-body`, scene);
    this.body.parent = this.root;
    this.body.scaling.setAll(spec.height);
    if (spec.facesBack) this.body.rotation.y = Math.PI;
    void loadTemplate(scene, spec.file).then(
      (meshes) => {
        if (this.root.isDisposed()) return;
        for (const m of meshes) m.createInstance(`${name}-${m.name}`).parent = this.body;
      },
      (err) => console.warn(`Modelo da criatura ${spec.file} indisponível`, err),
    );
  }

  update(dt: number, speed: number) {
    const moving = Math.min(1, speed / 3);
    const gait = this.spec.gait;
    this.phase += dt * (gait === 'scuttle' ? 6 + speed * 4 : gait === 'hop' ? 4 + speed * 3 : 2 + speed * 2.2);
    const s = Math.sin(this.phase);
    let y: number;
    let roll: number;
    let pitch = 0;
    if (gait === 'heavy') {
      // Passo pesado: sobe e desce e balança de lado; parado, só respira.
      y = Math.abs(s) * 0.08 * moving + Math.sin(this.phase * 0.5) * 0.015;
      roll = s * 0.06 * moving;
    } else if (gait === 'scuttle') {
      // Aranha: tremidinha rápida e baixa, inclinando para a frente quando corre.
      y = Math.abs(s) * 0.03 * moving + Math.sin(this.phase * 0.3) * 0.01;
      roll = s * 0.03 * moving;
      pitch = 0.06 * moving;
    } else if (gait === 'lizard') {
      // Lagarto: rebola o corpo de um lado para o outro (como andando em quatro patas) e dá um saltinho ao correr.
      y = Math.abs(s) * 0.012 * moving;
      roll = 0;
      this.body.rotation.y = s * (0.25 + 0.2 * moving);
      pitch = 0.04 * moving;
    } else {
      // Criatura de folha: pulinhos, e um balanço alegre parada.
      y = Math.abs(s) * 0.22 * moving + Math.abs(Math.sin(this.phase * 0.4)) * 0.03;
      roll = Math.sin(this.phase * 0.5) * 0.08;
    }
    if (this.lunge > 0) {
      this.lunge = Math.max(0, this.lunge - dt);
      const k = Math.sin((1 - this.lunge / LUNGE_TIME) * Math.PI);
      this.body.position.z = k * 0.6;
      pitch += k * 0.25;
    } else {
      this.body.position.z = 0;
    }
    this.body.position.y = y;
    this.body.rotation.z = roll;
    if (gait !== 'lizard') this.body.rotation.y = 0;
    this.body.rotation.x = pitch;
  }

  attack() {
    this.lunge = LUNGE_TIME;
  }

  dispose() {
    this.root.dispose(false, false);
  }
}
