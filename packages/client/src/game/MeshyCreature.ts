import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import { CREATURE_BODY, type CreatureKind } from '@ambar/shared';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';

/** Jeito de andar de cada criatura do Meshy (o modelo é uma peça só, então o movimento é do corpo inteiro). */
type Gait = 'still' | 'heavy' | 'scuttle' | 'hop' | 'lizard';

interface CreatureSpec {
  /** Arquivo em public/assets/meshy (1 m de altura, base no chão). */
  file: CreatureKind;
  /** Modelo, quando não tem o nome do tipo (defesas usam modelos que já existem). */
  model?: string;
  /** Altura no jogo (m): a de CREATURE_BODY (shared), que o servidor usa nos acertos. */
  height: number;
  gait: Gait;
  /** A frente do modelo olha para -Z no arquivo: meia volta para olhar para +Z, como o servidor espera. */
  facesBack?: boolean;
  /** Tem esqueleto e animações no GLB (ex.: guardiao-muda): toca as animações em vez do balanço por código. */
  rigged?: boolean;
}

/** Criaturas do jogo, todas geradas no Meshy. O id da criatura escolhe uma delas (RemoteCreatures.ts). */
const SPECS: Omit<CreatureSpec, 'height'>[] = [
  { file: 'guarda', model: 'guardiao-pedra-brasa', gait: 'heavy' },
  { file: 'torre', model: 'gerados/torre', gait: 'still' },
  { file: 'golem-cristal', gait: 'heavy' },
  { file: 'golem-pedra', gait: 'heavy' },
  { file: 'aranha-gelo', gait: 'scuttle' },
  { file: 'criatura-folha', gait: 'hop' },
  { file: 'lagarto-brasa', gait: 'lizard' },
  { file: 'umbraelys', gait: 'heavy' },
  { file: 'filhote-ametista', gait: 'hop' },
  { file: 'monge-ancestral', gait: 'heavy' },
  { file: 'guardiao-muda', gait: 'heavy', rigged: true },
  { file: 'gatinho-brasa', gait: 'hop' },
  { file: 'guardiao-pedra-brasa', gait: 'heavy' },
  { file: 'behemoth-chifrudo', gait: 'heavy' },
  { file: 'sprite-folha-musgo', gait: 'hop' },
  { file: 'behemoth-garra-terra', gait: 'heavy' },
  { file: 'tita-crepusculo', gait: 'heavy' },
  { file: 'chifre-cintilante', gait: 'hop' },
  { file: 'golem-magma-chibi', gait: 'heavy' },
];
export const MESHY_CREATURES: CreatureSpec[] = SPECS.map((s) => ({ ...s, height: CREATURE_BODY[s.file].height }));

const FALLBACK = MESHY_CREATURES.find((s) => s.file === 'golem-cristal')!;

/** Ficha do monstro de um tipo (CREATURE_KINDS); tipo desconhecido usa o primeiro. */
export function creatureSpec(kind: string | undefined): CreatureSpec {
  return MESHY_CREATURES.find((s) => s.file === kind) ?? FALLBACK;
}

/** Além desta distância (m) da câmera, a animação do GLB para: cada cópia com esqueleto custa CPU a cada quadro. */
const ANIM_FAR = 40;

/** Duração (s) do bote de ataque. */
const LUNGE_TIME = 0.45;

const templates = new WeakMap<Scene, Map<string, Promise<Mesh[]>>>();
const containers = new WeakMap<Scene, Map<string, Promise<AssetContainer>>>();

/** Modelo com esqueleto, carregado uma vez por cena e tirado da cena: cada criatura cria a sua cópia (ossos e animações). */
function loadContainer(scene: Scene, file: string): Promise<AssetContainer> {
  let perScene = containers.get(scene);
  if (!perScene) containers.set(scene, (perScene = new Map()));
  let pending = perScene.get(file);
  if (!pending) {
    pending = LoadAssetContainerAsync(`/assets/meshy/${file}.glb`, scene).then((c) => {
      c.removeAllFromScene();
      return c;
    });
    perScene.set(file, pending);
  }
  return pending;
}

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
        // Modelo com esqueleto (ex.: guardiao-muda): sem tirar o esqueleto, o bake colapsa os triângulos num ponto
        // e aparecem barras esticadas. Sem ele, a malha fica na pose de repouso, que é a que o GLB guarda.
        if (m.skeleton) m.skeleton = null;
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
  /** Animações do GLB (só criaturas rigged): nome -> grupo; a que está tocando agora. */
  private anims = new Map<string, AnimationGroup>();
  private current: AnimationGroup | null = null;
  private attacking = false;
  private running = false;
  /** Velocidade suavizada: a posição chega em pacotes do servidor, então a velocidade crua vai a zero entre eles. */
  private smooth = 0;
  private readonly rigged: boolean;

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
    this.rigged = !!spec.rigged;
    if (this.rigged) {
      void loadContainer(scene, spec.file).then(
        (container) => {
          if (this.root.isDisposed()) return;
          const e = container.instantiateModelsToScene((n) => `${name}-${n}`, false);
          for (const root of e.rootNodes) root.parent = this.body;
          for (const g of e.animationGroups) {
            g.stop();
            // A cópia troca o nome (prefixo + nome do GLB): a chave é o nome original, o que o jogo procura.
            this.anims.set(g.name.slice(name.length + 1), g);
          }
        },
        (err) => console.warn(`Modelo da criatura ${spec.file} indisponível`, err),
      );
      return;
    }
    void loadTemplate(scene, spec.model ?? spec.file).then(
      (meshes) => {
        if (this.root.isDisposed()) return;
        for (const m of meshes) m.createInstance(`${name}-${m.name}`).parent = this.body;
      },
      (err) => console.warn(`Modelo da criatura ${spec.file} indisponível`, err),
    );
  }

  update(dt: number, speed: number) {
    if (this.rigged) {
      this.smooth += (speed - this.smooth) * Math.min(1, dt * 4);
      // Longe da câmera ninguém vê a pose: para a animação (poupa CPU) e recomeça quando chega perto.
      const cam = this.root.getScene().activeCamera;
      if (cam && Vector3.Distance(cam.position, this.root.position) > ANIM_FAR) {
        this.attacking = false;
        this.current?.stop();
        this.current = null;
        return;
      }
      // Ataque tocando: espera o fim da animação de golpe; senão anda, corre ou para.
      if (this.attacking) return;
      // Corrida e andar com folga (histerese): na fronteira de velocidade não fica trocando de clipe.
      this.running = this.running ? this.smooth > 1.5 : this.smooth > 2;
      const g = this.anims.get(this.running ? 'run_fast_2' : 'Walking');
      if (!g) return;
      if (g !== this.current) {
        this.current?.stop();
        this.current = g;
        g.start(true, 1);
      }
      // A passada acompanha o chão; parado, congela a pose em vez de voltar ao repouso (o que travava).
      g.speedRatio = this.smooth < 0.1 ? 0 : Math.min(1.5, Math.max(0.35, this.smooth / 2.4));
      return;
    }
    if (this.spec.gait === 'still') return;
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
    if (!this.rigged) return;
    const g = this.anims.get('Charged_Slash');
    if (!g) return;
    this.current?.stop();
    this.current = g;
    this.attacking = true;
    g.start(false, 1, 0, g.to, false);
    // Ao fim do golpe, volta ao andar.
    g.onAnimationGroupEndObservable.addOnce(() => {
      this.attacking = false;
      this.current = null;
    });
  }

  dispose() {
    for (const g of this.anims.values()) g.dispose();
    this.root.dispose(false, false);
  }
}
