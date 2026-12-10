// Página de teste sem servidor: efeitos de combate e mira na Camada 1 (?x=&z=&yaw= para escolher o lugar).
// Teclas: 1 pedra, 2 golpe, 3-6 magias, 7 acerto, 8 abate, 9 dano recebido, 0 troca a mira. Em `window.__teste` ficam
// as mesmas ações para chamar pelo console. `?boneco=matreus` (ou arqueiro, mago) põe um personagem à frente, e as teclas
// G (golpe), H (arremesso), J (Faísca), K (Bola de Fogo) e L (Nova) tocam a animação dele com os efeitos.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import {
  PLAYER_HEIGHT,
  SPELLS,
  THROW_GRAVITY,
  THROW_SPEED,
  forwardVector,
  groundHeight,
  PLAYER_HIT_RADIUS,
  rayBodyHit,
  raySceneHit,
  stepProjectile,
  waterSurfaceAt,
  type SpellId,
} from '@ambar/shared';
import './ui/hud.css';
import { createGame } from './game/Engine.ts';
import { buildLevel1 } from './game/Level1.ts';
import { Character, loadCharacterTemplate, type OneShot } from './game/CharacterModel.ts';
import { CombatFeedback } from './game/CombatFeedback.ts';
import { Effects } from './game/Effects.ts';
import { SpellEffects } from './game/Spells.ts';
import { WaterEffects } from './game/WaterEffects.ts';
import { sound } from './game/Sound.ts';
import type { ToolId } from './ui/Toolbar.ts';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const { engine, scene, camera } = await createGame(canvas);
const layout = buildLevel1(scene);
const params = new URLSearchParams(location.search);
const x0 = Number(params.get('x') ?? 0);
const z0 = Number(params.get('z') ?? 0);
const EYE = 1.6;
camera.position.set(x0, groundHeight(layout, x0, z0) + EYE, z0);
camera.rotation.y = Number(params.get('yaw') ?? 0);
camera.rotation.x = Number(params.get('pitch') ?? 0.05);
camera.attachControl(canvas, true);
camera.speed = 0.25;
camera.keysUp.push(87);
camera.keysDown.push(83);
camera.keysLeft.push(65);
camera.keysRight.push(68);

// Alvos: dois bonecos (jogadores) à frente.
const dummyMat = new StandardMaterial('alvo-mat', scene);
dummyMat.diffuseColor = new Color3(0.55, 0.4, 0.75);
const dummies = [6, 11].map((d, i) => {
  const yaw = camera.rotation.y + (i === 0 ? 0.08 : -0.25);
  const x = x0 + Math.sin(yaw) * d;
  const z = z0 + Math.cos(yaw) * d;
  const m = MeshBuilder.CreateCapsule(`alvo${i}`, { height: PLAYER_HEIGHT, radius: 0.35 }, scene);
  m.material = dummyMat;
  m.position.set(x, groundHeight(layout, x, z) + PLAYER_HEIGHT / 2, z);
  return m;
});

const water = new WaterEffects(scene, layout);
/** Corpo dos bonecos para acertos, como o servidor vê um jogador. */
const bodies = () =>
  dummies.map(({ position: p }) => ({
    x: p.x,
    y: p.y - PLAYER_HEIGHT / 2,
    z: p.z,
    radius: PLAYER_HIT_RADIUS,
    height: PLAYER_HEIGHT,
  }));
const combat = new CombatFeedback(
  scene,
  camera,
  layout,
  { enemies: bodies, creatures: () => [] },
  { cave: () => 0, splash: (x, z, p) => water.splashAt(x, z, p) },
);
const effects = new Effects(scene, layout, combat.fx);
const spells = new SpellEffects(scene, combat.fx);

let tool: ToolId = 'rock';
const feet = () => ({ x: camera.position.x, y: camera.position.y - EYE, z: camera.position.z });
const aim = () => ({ yaw: camera.rotation.y, pitch: camera.rotation.x });

/** Pedras simuladas aqui com a mesma conta do servidor (arco e batida no chão ou num alvo). */
const rocks: { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }[] = [];
let nextId = 1;
function throwRock() {
  const f = feet();
  const a = aim();
  const dir = forwardVector(a.yaw, a.pitch);
  const r = {
    id: nextId++,
    x: f.x + dir.x * 0.6,
    y: f.y + EYE - 0.2,
    z: f.z + dir.z * 0.6,
    vx: dir.x * THROW_SPEED,
    vy: dir.y * THROW_SPEED,
    vz: dir.z * THROW_SPEED,
  };
  rocks.push(r);
  effects.spawnRock(r);
  combat.localThrow();
}

/** Pedra que cai direto num ponto (para ver o impacto na água, na rocha...). */
function dropAt(x: number, z: number) {
  const y = groundHeight(layout, x, z);
  const r = { id: nextId++, x, y: y + 6, z, vx: 0, vy: -2, vz: 0 };
  rocks.push(r);
  effects.spawnRock(r);
}

/** Golpe visto em primeira pessoa; `third` = como os outros veem (arco deitado em volta do corpo). */
function swing(third = false) {
  const a = aim();
  if (!third) return combat.localSwing(feet(), a.yaw, a.pitch, true);
  const d = dummies[0].position;
  combat.remoteSwing(d.x, d.y - PLAYER_HEIGHT / 2, d.z, a.yaw + Math.PI, 0);
}

function spell(id: SpellId) {
  const def = SPELLS.find((s) => s.id === id)!;
  const f = feet();
  const a = aim();
  const fwd = forwardVector(a.yaw, 0);
  const o = { x: f.x + fwd.x * 0.5, y: f.y + EYE - 0.35, z: f.z + fwd.z * 0.5 };
  let e: { x: number; y: number; z: number };
  if (id !== 'nova') {
    const dir = forwardVector(a.yaw, a.pitch);
    const eye = { x: f.x, y: f.y + EYE, z: f.z };
    let len = def.range;
    for (const b of bodies()) len = Math.min(len, rayBodyHit(eye, dir, b, len) ?? len);
    // A Bola de Fogo também para na rocha e no chão (mesma conta do servidor).
    const scene = id === 'fireball' ? raySceneHit(layout, eye, dir, len) : null;
    if (scene !== null) len = Math.max(0, scene - 0.3);
    e = { x: eye.x + dir.x * len, y: eye.y + dir.y * len, z: eye.z + dir.z * len };
  } else {
    e = { x: f.x, y: f.y + 0.1, z: f.z };
    o.x = f.x;
    o.y = f.y + 0.1;
    o.z = f.z;
  }
  spells.cast({ spell: id, casterId: 'eu', ox: o.x, oy: o.y, oz: o.z, ex: e.x, ey: e.y, ez: e.z });
  combat.localSpell(def);
}

function hit(kill = false, i = 0) {
  const d = dummies[i].position;
  combat.fx.bodyHit(d.x, d.y + 0.1, d.z, false, 1);
  combat.onHit({ x: d.x, y: d.y + 0.1, z: d.z, amount: kill ? 160 : 90, kill, creature: false });
}

function hurt() {
  const f = feet();
  const yaw = camera.rotation.y - Math.PI / 2; // da esquerda
  combat.onHurt({ x: f.x + Math.sin(yaw) * 6, z: f.z + Math.cos(yaw) * 6, amount: 180 }, 800);
  sound.sfx('hurt');
}

/** Personagem de verdade à frente, virado para `?giro=` (rad; sem ele, de lado para a câmera). */
const BONECOS: Record<string, string> = {
  matreus: '/assets/personagens/matreus.glb',
  arqueiro: '/assets/personagens/arqueiro.glb',
  mago: '/assets/camada1/models/mage.glb',
};
let boneco: Character | null = null;
const bonecoYaw = camera.rotation.y + Number(params.get('giro') ?? Math.PI / 2);
const template = await loadCharacterTemplate(scene, BONECOS[params.get('boneco') ?? ''] ?? '').catch(() => null);
if (template) {
  boneco = new Character(scene, template, 'self', PLAYER_HEIGHT, true);
  const dir = forwardVector(camera.rotation.y, 0);
  const dist = Number(params.get('dist') ?? 4);
  const bx = camera.position.x + dir.x * dist;
  const bz = camera.position.z + dir.z * dist;
  boneco.root.position.set(bx, groundHeight(layout, bx, bz), bz);
  boneco.root.rotation.y = bonecoYaw;
  boneco.hold('axe');
}
/** Toca a ação no personagem, com o efeito saindo no instante do golpe, como no jogo. */
function agir(action: OneShot) {
  const c = boneco;
  if (!c) return;
  const p = c.root.position;
  if (action === 'attack') c.attack((side) => combat.remoteSwing(p.x, p.y, p.z, bonecoYaw, 0, side));
  else if (action !== 'throw') c.play(action);
  else {
    c.play('throw', () => {
      const d = forwardVector(bonecoYaw, 0);
      const r = { id: nextId++, x: p.x + d.x * 0.6, y: p.y + EYE - 0.2, z: p.z + d.z * 0.6 };
      const rock = { ...r, vx: d.x * THROW_SPEED, vy: 0, vz: d.z * THROW_SPEED };
      rocks.push(rock);
      effects.spawnRock(rock);
    });
  }
}

function setTool(t: ToolId) {
  tool = t;
}

const keys: Record<string, () => void> = {
  Digit1: throwRock,
  Digit2: () => {
    setTool('axe');
    swing();
  },
  Digit3: () => spell('spark'),
  Digit4: () => spell('fireball'),
  Digit5: () => spell('lightning'),
  Digit6: () => spell('nova'),
  Digit7: () => hit(false),
  Digit8: () => hit(true),
  Digit9: hurt,
  KeyG: () => agir('attack'),
  KeyH: () => agir('throw'),
  KeyJ: () => agir('zap'),
  KeyK: () => agir('cast'),
  KeyL: () => agir('buff'),
  Digit0: () => setTool(tool === 'rock' ? 'axe' : tool === 'axe' ? 'select' : 'rock'),
};
window.addEventListener('keydown', (e) => {
  sound.unlock();
  keys[e.code]?.();
});
window.addEventListener('pointerdown', () => sound.unlock());

/**
 * Para a animação e avança a cena quadro a quadro por `ms`, para fotografar o meio de um efeito. Não depende do
 * requestAnimationFrame, que o navegador pausa com a aba escondida. `resume` volta ao normal.
 */
async function freeze(ms: number) {
  engine.stopRenderLoop();
  const channel = new MessageChannel();
  const end = performance.now() + ms;
  while (performance.now() < end) {
    engine.beginFrame();
    frame();
    engine.endFrame();
    const next = performance.now() + 12;
    // Cede a vez (os setTimeout das magias rodam aqui) sem esperar um temporizador, que a aba escondida atrasa.
    while (performance.now() < next)
      await new Promise<void>((done) => {
        channel.port1.onmessage = () => done();
        channel.port2.postMessage(0);
      });
  }
}
const resume = () => engine.runRenderLoop(frame);

(window as unknown as Record<string, unknown>).__teste = {
  throwRock,
  dropAt,
  swing,
  spell,
  hit,
  hurt,
  agir,
  setTool,
  freeze,
  resume,
  camera,
  layout,
  combat,
  bodies,
  groundAt: (x: number, z: number) => groundHeight(layout, x, z),
  waterAt: (x: number, z: number) => waterSurfaceAt(layout, x, z),
};

function frame() {
  const dt = Math.min(engine.getDeltaTime() / 1000, 0.1);
  for (let i = rocks.length - 1; i >= 0; i--) {
    const r = rocks[i];
    let hitDummy = false;
    let done = false;
    for (let s = 0; s < 4 && !done; s++) {
      stepProjectile(r, dt / 4, THROW_GRAVITY);
      hitDummy = dummies.some((d) => Vector3.Distance(d.position, new Vector3(r.x, r.y, r.z)) < 0.85);
      done = hitDummy || r.y <= groundHeight(layout, r.x, r.z);
    }
    if (!done) continue;
    rocks.splice(i, 1);
    effects.rockImpact({ id: r.id, x: r.x, y: r.y, z: r.z, hit: hitDummy });
    if (hitDummy) {
      const d = dummies.find((o) => Vector3.Distance(o.position, new Vector3(r.x, r.y, r.z)) < 0.85)!;
      combat.fx.bodyHit(d.position.x, d.position.y, d.position.z, false, 1.1);
      combat.onHit({ x: d.position.x, y: d.position.y, z: d.position.z, amount: 110, kill: false, creature: false });
    }
  }
  water.update(dt);
  boneco?.update(dt, 0);
  combat.update(dt, feet(), { grounded: true, crouching: false }, aim(), tool, true);
  scene.render();
}
engine.runRenderLoop(frame);
window.addEventListener('resize', () => engine.resize());
