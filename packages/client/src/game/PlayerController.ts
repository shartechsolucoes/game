import { lockPointer } from '../ui/pointerLock.ts';
import { type UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { type Mesh } from '@babylonjs/core/Meshes/mesh';
import {
  MAX_PITCH,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  PLAYER_EYE_HEIGHT,
  applyInput,
  eyeHeight,
  caveCeiling,
  cellKey,
  inVoxelRegion,
  pointSolid,
  walkSpans,
  volumeField,
  walkFloor,
  worldToCell,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';
import { Character, type CharacterTemplate, type OneShot } from './CharacterModel.ts';
import type { HeldTool } from './HeldTools.ts';
import { sound, type Surface } from './Sound.ts';
import { biomeAt, isUnderground, waterSurfaceAt } from '@ambar/shared';
import type { NetPlayer } from '../net/Network.ts';

/** Passo fixo da simulação local (s). 60 inputs/s, abaixo do limite do servidor. */
export const SIM_STEP = 1 / 60;
const MOUSE_SENSITIVITY = 0.0022;
/** Pontos (m, em volta do centro) onde se mede o chão desenhado sob os pés do boneco. */
const FOOT_SAMPLES: [number, number][] = [
  [0, 0],
  [0.15, 0],
  [-0.15, 0],
  [0, 0.15],
  [0, -0.15],
];
/** Distância da câmera em terceira pessoa (m) e deslocamento lateral sobre o ombro. */
const THIRD_PERSON_DISTANCE = 3.2;
/** Rapidez (1/s) com que a câmera em terceira pessoa alcança o boneco no plano: 20 = atraso de ~50 ms. */
const CAMERA_FOLLOW_RATE = 20;
/** Giro (rad, ~20°) para cada lado em que também se mede a distância livre da câmera em terceira pessoa. */
const CAMERA_PROBE_TURN = 0.35;
/** Velocidade (1/s) com que a câmera se aproxima quando uma parede fica entre ela e o boneco. */
const CAMERA_CLOSE_RATE = 10;
/** A câmera só volta a se afastar quando sobra mais que isto (m) de espaço: evita ir e voltar na parede irregular. */
const CAMERA_REOPEN_MARGIN = 0.25;
/** Velocidade (1/s) com que a posição final da câmera em terceira pessoa alcança o ponto calculado. */
const CAMERA_SETTLE_RATE = 18;
/** Distância livre (m) abaixo da qual a câmera está sem espaço (túnel baixo, colada na parede). */
const CAMERA_TIGHT_FREE = 0.6;
/** Abaixo desta distância (m) entre a câmera e o boneco, o modelo some (a câmera estaria dentro dele). */
const CAMERA_HIDE_BODY = 0.5;
/** Mudança de altura (m) acima da qual a câmera vai direto em vez de suavizar (portal, queda); passa da escalada (1,3 m). */
const CAMERA_SNAP_HEIGHT = 1.6;
/** Tempo (ms) com espaço livre antes de a câmera voltar a se afastar depois de ficar sem espaço. */
const CAMERA_TIGHT_HOLD_MS = 400;
/**
 * Folga da câmera até a rocha da física (m). A caverna é desenhada em voxels de 0,5 m e a superfície lisa pode ficar
 * até meio voxel para dentro do vão: com menos folga a câmera passava da malha e mostrava o mapa por dentro.
 */
const CAMERA_CLEARANCE = 0.5;
/** Distância mínima (m) da câmera até a rocha desenhada da caverna (valor do campo de voxels). */
const CAMERA_ROCK_MARGIN = 0.4;
/** Direções em que a câmera procura ar quando cai na rocha desenhada: 16 para os lados, depois cima e baixo. */
const ESCAPE_DIRS: [number, number, number][] = [
  ...Array.from({ length: 16 }, (_, i): [number, number, number] => [
    Math.cos((i / 16) * Math.PI * 2),
    0,
    Math.sin((i / 16) * Math.PI * 2),
  ]),
  [0, -1, 0],
  [0, 1, 0],
];
const THIRD_PERSON_SHOULDER = 0; // câmera centrada atrás do personagem (sem deslocamento de ombro)

/**
 * Jogador local em primeira pessoa.
 * - Previsão: aplica o input na hora, sem esperar o servidor.
 * - Reconciliação: ao receber o estado do servidor, volta para ele e reaplica os inputs ainda não confirmados.
 */
export class PlayerController {
  private state: MoveState = { x: 0, y: 0, z: 0, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  private prev = { x: 0, y: 0, z: 0 };
  private pending: PlayerInput[] = [];
  /** Metros andados no chão desde o último passo (som de passos). */
  private stepDist = 0;
  private seq = 0;
  private keys = new Set<string>();
  private yaw = 0;
  private facing = 0;
  private pitch = 0;
  private initialized = false;
  private body: Mesh;
  private character: Character | null = null;
  /** Vida anterior do jogador local (para tocar o tranco de dano). */
  private lastHp: number | null = null;
  /** Ferramenta escolhida na barra, para a mão do boneco (null = mãos livres). */
  private tool: HeldTool | null = null;
  private camBaseY = 0;
  /** Altura dos pés suavizada para a câmera em primeira pessoa (ver updateCamera). */
  private fpBaseY = NaN;
  private camDist = THIRD_PERSON_DISTANCE;
  /** Altura suavizada da câmera em terceira pessoa (NaN até o primeiro quadro). */
  private camY = NaN;
  /** Altura dos olhos suavizada (agachar e levantar). */
  private eyeLevel = PLAYER_EYE_HEIGHT;
  /** Ponto (x,z) suavizado que a câmera em terceira pessoa segue (NaN até o primeiro quadro). */
  private camFollowX = NaN;
  private camFollowZ = NaN;
  /** Posição final da câmera em terceira pessoa no quadro anterior (para suavizar os saltos perto da rocha). */
  private camLast: { x: number; y: number; z: number } | null = null;
  /** Até quando (ms, performance.now) a câmera fica sem se afastar depois de ficar sem espaço. */
  private camTightUntil = 0;
  private lastBodyX = 0;
  private lastBodyZ = 0;
  private thirdPerson = true;
  /** Quanto o boneco está erguido acima da física para pisar no chão desenhado (suavizado). */
  private footLift = 0;
  /**
   * Altura do chão desenhado sob os pés (Camada 1, ver drawnFloorAt): só visual. A física pisa no mapa de alturas, que
   * em rocha irregular fica abaixo do desenho, e o boneco parecia afundar na pedra.
   */
  visualFloor?: (x: number, z: number, y: number) => number | undefined;
  /** Avisado quando o jogador troca de visão (V), para salvar junto com a posição. */
  onViewChange?: (thirdPerson: boolean) => void;

  /** Troca o modelo do próprio personagem (cada classe tem o seu; null = cápsula). */
  setTemplate(template: CharacterTemplate | null) {
    this.character?.dispose();
    this.character = template ? new Character(this.camera.getScene(), template, 'self', PLAYER_HEIGHT, true) : null;
    this.character?.hold(this.tool);
    this.body.isVisible = !this.character;
  }

  /** Ferramenta na mão do boneco. */
  setTool(tool: HeldTool | null) {
    this.tool = tool;
    this.character?.hold(tool);
  }

  /** Aplica a visão salva (sem avisar de volta). */
  setThirdPerson(on: boolean) {
    this.thirdPerson = on;
  }
  locked = false;
  /** Multiplicador da sensibilidade do mouse (configurações). */
  sensitivity = 1;

  constructor(
    canvas: HTMLCanvasElement,
    private camera: UniversalCamera,
    private level: LevelLayout,
    private onLockChange: (locked: boolean) => void,
    template: CharacterTemplate | null = null,
  ) {
    this.body = MeshBuilder.CreateCapsule('self', { height: PLAYER_HEIGHT, radius: PLAYER_RADIUS }, camera.getScene());
    const mat = new StandardMaterial('selfMat', camera.getScene());
    // sem iluminação: evita o custo das luzes de ponto dos cogumelos neste material
    mat.disableLighting = true;
    mat.emissiveColor = new Color3(0.9, 0.6, 0.2);
    this.body.material = mat;
    this.body.isPickable = false;
    if (template) {
      this.character = new Character(camera.getScene(), template, 'self', PLAYER_HEIGHT, true);
      this.body.isVisible = false;
    }
    canvas.addEventListener('click', () => {
      if (!this.locked) lockPointer(canvas);
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.keys.clear();
      this.onLockChange(this.locked);
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      const k = MOUSE_SENSITIVITY * this.sensitivity;
      this.yaw += e.movementX * k;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + e.movementY * k));
    });
    window.addEventListener('keydown', (e) => {
      if (this.locked) this.keys.add(e.code);
      if (this.locked && e.code === 'KeyV') {
        this.thirdPerson = !this.thirdPerson;
        this.onViewChange?.(this.thirdPerson);
      }
      // Cortar árvore e minerar: animações prontas, ainda sem efeito no jogo (liga/desliga).
      if (this.locked && !e.repeat && (e.code === 'KeyF' || e.code === 'KeyG')) {
        const action = e.code === 'KeyF' ? 'chop' : 'mine';
        this.character?.setLoop(this.character.currentLoop === action ? null : action);
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Um passo fixo: lê o teclado, prevê o movimento e devolve o input para enviar. */
  step(): PlayerInput | null {
    if (!this.initialized) return null;
    const k = this.keys;
    const input: PlayerInput = {
      seq: ++this.seq,
      forward: (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0),
      right: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0),
      jump: k.has('Space'),
      sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
      crouch: k.has('KeyC'),
      yaw: this.yaw,
      pitch: this.pitch,
      dt: SIM_STEP,
    };
    this.prev = { x: this.state.x, y: this.state.y, z: this.state.z };
    applyInput(this.state, input, input.dt, this.level);
    this.playMoveSounds(input);
    this.pending.push(input);
    if (this.pending.length > 240) this.pending.shift(); // sem resposta há 4 s: descarta os mais velhos
    return input;
  }

  /** Passos, pulo e pouso do próprio jogador (só na previsão, nunca na reaplicação da reconciliação). */
  private playMoveSounds(input: PlayerInput) {
    const s = this.state;
    const water = waterSurfaceAt(this.level, s.x, s.z);
    const under = isUnderground(this.level, s.x, s.z, s.y);
    const inWater = !under && water !== undefined && water > s.y + 0.15; // só com o pé de fato na água
    if (s.landed) {
      this.stepDist = 0;
      return;
    }
    if (!s.grounded) return;
    this.stepDist += Math.hypot(s.x - this.prev.x, s.z - this.prev.z);
    const stride = input.sprint ? 2.2 : 1.7;
    if (this.stepDist < stride) return;
    this.stepDist = 0;
    let surface: Surface;
    if (inWater) surface = 'water';
    else if (under || this.level.heightmap?.ceilingData) surface = 'rock';
    else {
      const b = biomeAt(s.x, s.z);
      surface = b === 'neve' ? 'snow' : b === 'deserto' ? 'sand' : b === 'vulcao' ? 'rock' : 'ground';
    }
    sound.footstep(surface, input.sprint);
  }

  /** Recebe o estado autoritativo do servidor para o jogador local. */
  reconcile(server: NetPlayer) {
    if (!server.alive) this.character?.cancelAction();
    if (this.lastHp !== null && server.hp < this.lastHp) this.character?.hurt();
    this.lastHp = server.hp;
    if (!this.initialized) {
      this.yaw = server.yaw;
      this.pitch = server.pitch;
      this.seq = server.lastSeq;
      this.initialized = true;
    }
    this.state.x = server.x;
    this.state.y = server.y;
    this.state.z = server.z;
    this.state.vy = server.vy;
    this.state.grounded = server.grounded;
    this.state.crouching = server.crouching;
    this.pending = this.pending.filter((i) => i.seq > server.lastSeq);
    for (const input of this.pending) applyInput(this.state, input, input.dt, this.level);
  }

  /** Toca o golpe. `onHit` roda no instante em que ele acerta, com o lado do arco (ver CombatFx.swing). */
  playAttack(onHit?: (side: number) => void) {
    if (this.character) this.character.attack(onHit);
    else onHit?.(1);
  }

  /** Toca uma ação única (arremesso, magia). `onHit` roda quando a pedra ou a magia sai da mão. */
  playAction(action: OneShot, onHit?: () => void) {
    if (this.character) this.character.play(action, onHit);
    else onHit?.();
  }

  /** Direção atual da mira, para enviar junto de ataques e habilidades. */
  getAim(): { yaw: number; pitch: number } {
    return { yaw: this.yaw, pitch: this.pitch };
  }

  /** Câmera em terceira pessoa (atrás do boneco) ou primeira. */
  isThirdPerson(): boolean {
    return this.thirdPerson;
  }

  /** No chão ou no ar, e agachado (para a mira abrir e fechar). */
  getMotion(): { grounded: boolean; crouching: boolean } {
    return { grounded: this.state.grounded, crouching: !!this.state.crouching };
  }

  /** Posição prevista atual, para checagens de proximidade no cliente (ex.: NPC do mercador). */
  getPosition(): { x: number; y: number; z: number } {
    return { x: this.state.x, y: this.state.y, z: this.state.z };
  }

  /** Posiciona a câmera, interpolando entre os dois últimos passos para suavizar em monitores acima de 60 Hz. */
  updateCamera(alpha: number) {
    const s = this.state;
    const x = this.prev.x + (s.x - this.prev.x) * alpha;
    const y = this.prev.y + (s.y - this.prev.y) * alpha;
    const z = this.prev.z + (s.z - this.prev.z) * alpha;
    // Olhos descem e sobem suave ao agachar e levantar.
    const dtEye = this.camera.getScene().getEngine().getDeltaTime() / 1000;
    this.eyeLevel += (eyeHeight(this.state) - this.eyeLevel) * Math.min(1, dtEye * 12);
    this.body.setEnabled(this.thirdPerson);
    this.character?.root.setEnabled(this.thirdPerson);
    if (!this.thirdPerson && this.character) {
      // Boneco escondido, mas o golpe corre: é ele que diz o instante em que o machado acerta ou a pedra sai.
      this.character.update(dtEye, 0);
      this.facing = this.yaw;
    }
    if (this.thirdPerson) {
      this.body.position.set(x, y + PLAYER_HEIGHT / 2, z);
      this.body.rotation.y = this.yaw;
      if (this.character) {
        const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;
        // Pés no chão desenhado: o ponto mais alto sob a base do corpo (centro e 4 pontos a 15 cm), até 1 m acima.
        let lift = 0;
        if (this.visualFloor && this.state.grounded) {
          for (const [ox, oz] of FOOT_SAMPLES) {
            const h = this.visualFloor(x + ox, z + oz, y);
            if (h !== undefined) lift = Math.max(lift, h - y);
          }
        }
        this.footLift += (lift - this.footLift) * Math.min(1, dt * 15);
        this.character.root.position.set(x, y + this.footLift, z);
        // O corpo vira para onde anda; girar só a câmera não gira nem desloca o personagem.
        const speed = dt > 0 ? Math.hypot(x - this.lastBodyX, z - this.lastBodyZ) / dt : 0;
        // No golpe, no arremesso e na magia ele vira depressa para a mira, mesmo andando de lado ou para trás.
        const striking = this.character.striking;
        if (striking || speed > 0.5) {
          const target = striking ? this.yaw : Math.atan2(x - this.lastBodyX, z - this.lastBodyZ);
          let diff = (target - this.facing) % (Math.PI * 2);
          if (diff > Math.PI) diff -= Math.PI * 2;
          else if (diff < -Math.PI) diff += Math.PI * 2;
          this.facing += diff * Math.min(1, dt * (striking ? 30 : 12));
        }
        this.character.root.rotation.y = this.facing;
        // Pulo: só a decolagem (subindo); cair de um degrau não toca o pulo.
        this.character.setCrouching(!!this.state.crouching);
        this.character.setAirborne(!this.state.grounded && this.state.vy > 0);
        this.character.setAim(this.pitch);
        this.character.update(dt, speed);
        this.lastBodyX = x;
        this.lastBodyZ = z;
      }
      const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;
      // A câmera acompanha a altura dos pés com suavização: degraus, pedras e pulos não a sacodem.
      this.camBaseY += (y - this.camBaseY) * Math.min(1, dt * 14);
      if (Math.abs(y - this.camBaseY) > CAMERA_SNAP_HEIGHT) this.camBaseY = y;
      const by = this.camBaseY;
      const camEy = by + this.eyeLevel;
      const cp = Math.cos(this.pitch);
      const fy = -Math.sin(this.pitch);
      const sh = THIRD_PERSON_SHOULDER;
      const maxY = camEy + 0.8;
      const minY = by + 0.3;
      // O ponto que a câmera segue anda junto do boneco com uma suavização curta (~50 ms): os trancos de um quadro ao
      // deslizar numa parede ou passar pelos ressaltos dos cortes não sacodem a tela.
      if (!Number.isFinite(this.camFollowX) || Math.hypot(x - this.camFollowX, z - this.camFollowZ) > 2) {
        this.camFollowX = x;
        this.camFollowZ = z;
      } else {
        const follow = Math.min(1, dt * CAMERA_FOLLOW_RATE);
        this.camFollowX += (x - this.camFollowX) * follow;
        this.camFollowZ += (z - this.camFollowZ) * follow;
      }
      const tx = this.camFollowX;
      const tz = this.camFollowZ;
      const at = (d: number, turn = 0) => {
        const k = Math.min(1, d);
        const yaw = this.yaw + turn;
        const cx = tx - Math.sin(yaw) * cp * d + Math.cos(yaw) * sh * k;
        const cz = tz - Math.cos(yaw) * cp * d - Math.sin(yaw) * sh * k;
        // Colinas: a câmera nunca fica abaixo do chão do ponto onde está. O chão é o da altura do jogador (dentro de
        // um corte é o piso da caverna, não o topo da montanha acima dela).
        const floor = walkFloor(this.level, cx, cz, by + 0.5) + 0.4;
        let cy = Math.max(floor, Math.min(maxY, Math.max(minY, camEy - fy * d + 0.3)));
        // Teto de caverna: a câmera desce para ficar abaixo dele (senão sobe para dentro da rocha e mostra o mapa por
        // dentro), mas nunca abaixo do chão.
        const ground = floor - 0.4;
        let ceiling = Infinity;
        for (const sp of walkSpans(this.level, cx, cz)) if (sp.lo > ground + 0.05) ceiling = Math.min(ceiling, sp.lo);
        if (cy > ceiling - CAMERA_CLEARANCE) cy = Math.max(ground + 0.1, ceiling - CAMERA_CLEARANCE);
        // Rocha no lugar da câmera (parede ou teto de caverna) conta como bloqueio, como a parede da grade.
        const open =
          this.level.openCells.has(cellKey(...worldToCell(cx, cz))) &&
          !pointSolid(this.level, cx, cy, cz) &&
          // Um pouco abaixo da folga: o teto já limitou cy a exatamente essa distância da rocha.
          !pointSolid(this.level, cx, cy + CAMERA_CLEARANCE - 0.1, cz) &&
          // Rocha desenhada (voxels): a parede lisa pode ficar até meio voxel para dentro do vão da física.
          !this.inDrawnRock(cx, cy, cz);
        return { cx, cy, cz, open };
      };
      // Distância livre máxima numa direção: passos de 0,25 m e refino por bisseção (sem saltos de 20 cm).
      const freeAt = (turn: number) => {
        let free = 0;
        let blocked = -1;
        for (let d = 0.25; d <= THIRD_PERSON_DISTANCE + 1e-6; d += 0.25) {
          if (at(d, turn).open) free = d;
          else {
            blocked = d;
            break;
          }
        }
        if (blocked < 0) return THIRD_PERSON_DISTANCE;
        let lo = free;
        let hi = blocked;
        for (let i = 0; i < 5; i++) {
          const mid = (lo + hi) / 2;
          if (at(mid, turn).open) lo = mid;
          else hi = mid;
        }
        return lo;
      };
      // Na caverna, a parede irregular fazia a distância livre pular (3 m, 1 m, 0) a cada pequeno giro, e a câmera
      // pulava junto. A menor entre a direção da câmera e CAMERA_PROBE_TURN para cada lado já conta com a parede que
      // vem ao girar. Céu aberto: a primeira já dá a distância toda e as outras nem são medidas.
      let free = freeAt(0);
      if (free < THIRD_PERSON_DISTANCE) free = Math.min(free, freeAt(CAMERA_PROBE_TURN), freeAt(-CAMERA_PROBE_TURN));
      // Túnel baixo: sem espaço nem perto do boneco, a câmera vai para a cabeça. Ela só volta a se afastar depois de
      // CAMERA_TIGHT_HOLD_MS seguidos com espaço; antes, saía no primeiro vão e voltava no quadro seguinte (saltos de 2 m).
      const now = performance.now();
      if (free < CAMERA_TIGHT_FREE) this.camTightUntil = now + CAMERA_TIGHT_HOLD_MS;
      else if (now < this.camTightUntil) free = Math.min(free, this.camDist);
      // Encosta na hora só se o lugar atual da câmera virou rocha; se a parede só ficou entre ela e o boneco, chega
      // perto suavemente. Ao liberar espaço, volta devagar.
      if (free < this.camDist) {
        if (!at(this.camDist).open) this.camDist = free;
        else this.camDist += (free - this.camDist) * Math.min(1, dt * CAMERA_CLOSE_RATE);
      } else if (free > this.camDist + CAMERA_REOPEN_MARGIN)
        this.camDist += (free - this.camDist) * Math.min(1, dt * 4);
      const c = at(this.camDist);
      // Câmera colada no boneco (vão apertado): esconde o modelo, senão a tela mostra o personagem por dentro.
      this.character?.root.setEnabled(this.camDist > CAMERA_HIDE_BODY);
      // O chão sob a câmera muda aos saltos na rocha irregular, e a altura dela pulava junto (tela "piscando" ao
      // andar). A altura segue o alvo com suavização, só sem entrar no chão; se o ponto suavizado cair na rocha (teto,
      // parede), volta para o alvo exato.
      if (!Number.isFinite(this.camY) || Math.abs(c.cy - this.camY) > 3) this.camY = c.cy;
      else this.camY += (c.cy - this.camY) * Math.min(1, dt * 8);
      let cy = Math.max(this.camY, walkFloor(this.level, c.cx, c.cz, by + 0.5) + 0.15);
      if (
        pointSolid(this.level, c.cx, cy, c.cz) ||
        pointSolid(this.level, c.cx, cy + 0.3, c.cz) ||
        this.inDrawnRock(c.cx, cy, c.cz)
      ) {
        cy = c.cy;
      }
      this.camY = cy;
      const safe = this.clearOfDrawnRock(c.cx, cy, c.cz, by, this.camLast);
      // Perto da parede, o ponto livre escolhido trocava de lado de um quadro para o outro (0,7 m para cima, depois
      // para baixo). A câmera vai até ele com suavização curta, desde que o ponto do meio do caminho esteja no ar; se
      // cair na rocha, vai direto. Salto grande (portal, renascer) não é suavizado.
      let fin = safe;
      const last = this.camLast;
      if (last && Math.hypot(safe.x - last.x, safe.y - last.y, safe.z - last.z) < 4) {
        const t = Math.min(1, dt * CAMERA_SETTLE_RATE);
        const mid = {
          x: last.x + (safe.x - last.x) * t,
          y: last.y + (safe.y - last.y) * t,
          z: last.z + (safe.z - last.z) * t,
        };
        if (!this.inDrawnRock(mid.x, mid.y, mid.z) && !pointSolid(this.level, mid.x, mid.y, mid.z)) fin = mid;
      }
      this.camLast = fin;
      this.camera.position.set(fin.x, fin.y, fin.z);
    } else {
      this.camLast = null;
      // Andando no chão, a altura dos olhos segue os pés com suavização curta: os ressaltos do chão cavado e da rocha
      // criada (10 a 30 cm de um quadro para o outro) sacudiam a tela. No ar (pulo, queda) segue exata.
      const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;
      if (!this.state.grounded || !Number.isFinite(this.fpBaseY) || Math.abs(y - this.fpBaseY) > CAMERA_SNAP_HEIGHT)
        this.fpBaseY = y;
      else this.fpBaseY += (y - this.fpBaseY) * Math.min(1, dt * 18);
      const fy = this.fpBaseY;
      // Primeira pessoa: os olhos ficam abaixo do teto de caverna (túnel baixo ou pulo encostado no teto).
      const ceiling = caveCeiling(this.level, x, z, y, 0);
      const eye = Math.max(y + 0.3, Math.min(fy + this.eyeLevel, ceiling - CAMERA_CLEARANCE));
      const safe = this.clearOfDrawnRock(x, eye, z, y);
      this.camera.position.set(safe.x, safe.y, safe.z);
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  /** Verdadeiro se (x,y,z) está dentro da rocha desenhada da caverna ou perto demais dela (só no terreno de voxels). */
  private inDrawnRock(x: number, y: number, z: number): boolean {
    return inVoxelRegion(this.level, x, z) && volumeField(this.level, x, y, z) > -CAMERA_ROCK_MARGIN;
  }

  /**
   * Última garantia: se o ponto escolhido ainda cai na rocha desenhada (rosto colado na parede, túnel baixo), procura o
   * ar mais perto em volta (para os lados, para cima e para baixo, sem descer dos pés). A física deixa o corpo encostar
   * na parede exata, e a parede desenhada fica até meio voxel mais para dentro: sem isso os olhos entravam nela.
   */
  private clearOfDrawnRock(
    x: number,
    y: number,
    z: number,
    feetY: number,
    prefer?: { x: number; y: number; z: number } | null,
  ): { x: number; y: number; z: number } {
    if (!this.inDrawnRock(x, y, z)) return { x, y, z };
    // Até 3 m: com 1,2 m, a câmera dentro de uma rocha mais grossa ficava presa lá dentro.
    for (let d = 0.1; d <= 3 + 1e-6; d += 0.1) {
      // Entre os pontos livres à mesma distância, o mais perto de onde a câmera estava: na ordem fixa das direções, a
      // escolha trocava de lado de um quadro para o outro e a câmera pulava quase 2 m na caverna.
      let best: { x: number; y: number; z: number } | null = null;
      let bestDist = Infinity;
      for (const [ox, oy, oz] of ESCAPE_DIRS) {
        const cx = x + ox * d;
        const cy = y + oy * d;
        const cz = z + oz * d;
        if (cy < feetY + 0.2) continue;
        if (this.inDrawnRock(cx, cy, cz)) continue;
        if (!prefer) return { x: cx, y: cy, z: cz };
        const dist = Math.hypot(cx - prefer.x, cy - prefer.y, cz - prefer.z);
        if (dist < bestDist) {
          bestDist = dist;
          best = { x: cx, y: cy, z: cz };
        }
      }
      if (best) return best;
    }
    return { x, y, z };
  }
}
