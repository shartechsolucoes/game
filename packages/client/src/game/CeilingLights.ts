import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import type { LevelLayout } from '@ambar/shared';

/** Luzes reais simultâneas: o resto dos pontos só mostra o brilho até o jogador chegar perto. */
const ACTIVE_LIGHTS = 3;
const LIGHT_COLOR = new Color3(1, 0.72, 0.38);
/** Com queda física, a luz precisa ser forte para chegar ao chão a ~15 m do teto. */
const LIGHT_INTENSITY = 450;
const LIGHT_RANGE = 34;
const BULB_DIAMETER = 0.7;
/** Quanto o ponto fica abaixo do teto (m). */
const CEILING_GAP = 0.5;

interface Field {
  heightAt: (x: number, z: number) => number;
  bulb: Mesh;
  bulbs: Mesh[];
  lights: PointLight[];
  points: { x: number; y: number; z: number; scale: number }[];
}

const fields = new WeakMap<Scene, Field>();

/** Forma do ponto de luz: também serve de prévia no editor. */
export function createBulbMesh(scene: Scene, name: string): Mesh {
  const mesh = MeshBuilder.CreateSphere(name, { diameter: BULB_DIAMETER, segments: 8 }, scene);
  const mat = new StandardMaterial(`${name}-mat`, scene);
  mat.emissiveColor = LIGHT_COLOR;
  mat.disableLighting = true;
  mat.fogEnabled = false;
  mesh.material = mat;
  mesh.isPickable = false;
  return mesh;
}

function getField(scene: Scene, heightAt: Field['heightAt']): Field {
  const existing = fields.get(scene);
  if (existing) return existing;
  const bulb = createBulbMesh(scene, 'ceiling-bulb');
  bulb.isVisible = false;
  const field: Field = { heightAt, bulb, bulbs: [], lights: [], points: [] };
  fields.set(scene, field);

  // Um grupo fixo de luzes muda para os pontos mais próximos: criar uma luz por ponto recompilaria os materiais.
  let since = 0;
  scene.onBeforeRenderObservable.add(() => {
    since += scene.getEngine().getDeltaTime();
    const cam = scene.activeCamera;
    if (since < 250 || !cam || field.points.length === 0) return;
    since = 0;
    assignLights(field, cam.globalPosition);
  });
  return field;
}

function assignLights(field: Field, from: Vector3) {
  const dist = (p: Field['points'][number]) => (p.x - from.x) ** 2 + (p.z - from.z) ** 2;
  const nearest = [...field.points].sort((a, b) => dist(a) - dist(b));
  field.lights.forEach((light, i) => {
    const p = nearest[i];
    light.setEnabled(!!p);
    if (!p) return;
    light.position.set(p.x, p.y, p.z);
    light.intensity = LIGHT_INTENSITY * p.scale;
    light.range = LIGHT_RANGE * Math.max(1, p.scale);
  });
}

/** Desenha os pontos de luz do teto; chamar de novo depois de qualquer mudança no editor. */
export function refreshCeilingLights(scene: Scene, layout: LevelLayout, heightAt?: Field['heightAt']) {
  const known = fields.get(scene);
  const field = known ?? (heightAt ? getField(scene, heightAt) : null);
  if (!field) return;
  for (const b of field.bulbs) b.dispose();
  field.bulbs = [];
  field.points = (layout.ceilingLights ?? []).map((l) => ({
    x: l.x,
    z: l.z,
    y: field.heightAt(l.x, l.z) - CEILING_GAP,
    scale: l.scale,
  }));
  field.points.forEach((p, i) => {
    const inst = field.bulb.clone(`ceiling-bulb-${i}`);
    inst.isVisible = true;
    inst.position.set(p.x, p.y, p.z);
    inst.scaling.setAll(p.scale);
    field.bulbs.push(inst);
  });
  if (field.points.length > 0 && field.lights.length === 0) {
    for (let i = 0; i < ACTIVE_LIGHTS; i++) {
      const light = new PointLight(`ceiling-light-${i}`, Vector3.Zero(), scene);
      light.diffuse = LIGHT_COLOR;
      light.specular = Color3.Black(); // tão forte, o brilho estouraria em vermelho e branco nos materiais metálicos
      light.renderPriority = 1; // cada material tem limite de luzes: estas entram antes das outras
      field.lights.push(light);
    }
  }
  const cam = scene.activeCamera;
  if (field.lights.length > 0) assignLights(field, cam ? cam.globalPosition : Vector3.Zero());
}
