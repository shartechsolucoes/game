// Clima da descida e da Subterra, embaixo da ilha: conforme a câmera desce com rocha por cima, o sol e o azul do céu
// somem, a névoa escurece e a lanterna acende. Roda depois do céu (Sky.ts), que escreve as luzes do dia a cada quadro.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import type { Scene } from '@babylonjs/core/scene';
import { SUBTERRA_ORIGIN, groundHeight, underVoid, type LevelLayout } from '@ambar/shared';

/** Cor e densidade da névoa da caverna: a ~40 m metade sumiu, a ~65 m quase tudo. */
const CAVE_FOG = new Color3(0.06, 0.065, 0.085);
const CAVE_FOG_DENSITY = 0.022;
const CAVE_HEMI = new Color3(0.5, 0.56, 0.7);
const CAVE_BOUNCE = new Color3(0.28, 0.22, 0.18);
const CAVE_AMBIENT = new Color3(0.08, 0.08, 0.1);
const LANTERN_INTENSITY = 3;
const LANTERN_RANGE = 26;
/** A escuridão vai de 0 a 1 nestes metros de descida a partir do piso da sala da caverna. */
const FADE_DEPTH = 14;
/** Rocha (m) que precisa haver acima da câmera para contar como embaixo da terra. */
const COVER = 4;

let factor = 0;

/** Quanto a câmera está na escuridão da descida ou da Subterra: 0 na ilha, 1 lá embaixo. */
export function underFactor(): number {
  return factor;
}

export function createUnderAtmosphere(
  scene: Scene,
  layout: LevelLayout,
  lights: { hemi: HemisphericLight; sun: DirectionalLight },
): void {
  const top = layout.cave?.floor ?? 0;
  const lantern = new PointLight('lanterna', Vector3.Zero(), scene);
  lantern.diffuse = new Color3(1, 0.84, 0.62);
  lantern.specular = new Color3(0.2, 0.17, 0.12);
  lantern.range = LANTERN_RANGE;
  lantern.setEnabled(false);
  const glows = layout.lavaPools.map((p, n) => {
    const y = underVoid(layout, p.x, p.z)?.lo ?? SUBTERRA_ORIGIN.y;
    const glow = new PointLight(`lava-luz-${n}`, new Vector3(p.x, y + 2, p.z), scene);
    glow.diffuse = new Color3(1, 0.42, 0.1);
    glow.specular = Color3.Black();
    glow.intensity = 3;
    glow.range = p.radius * 4 + 8;
    glow.setEnabled(false);
    return glow;
  });

  // Densidade da ilha: a das configurações (distância de visão), que pode mudar a qualquer hora.
  let surfaceFog = scene.fogDensity;
  let written = NaN;
  scene.onBeforeRenderObservable.add(() => {
    if (scene.fogDensity !== written) surfaceFog = scene.fogDensity;
    const cam = scene.activeCamera?.globalPosition;
    const covered = cam && cam.y < top + 2 && cam.y < groundHeight(layout, cam.x, cam.z) - COVER;
    const t = covered ? Math.min(1, Math.max(0, (top + 2 - cam.y) / FADE_DEPTH)) : 0;
    factor = t * t * (3 - 2 * t);
    const k = factor;
    written = surfaceFog + (CAVE_FOG_DENSITY - surfaceFog) * k;
    scene.fogDensity = written;
    if (lantern.isEnabled() !== k > 0.01) lantern.setEnabled(k > 0.01);
    for (const g of glows) {
      const on = k > 0.5 && !!cam && Vector3.DistanceSquared(g.position, cam) < (g.range + 60) ** 2;
      if (g.isEnabled() !== on) g.setEnabled(on);
    }
    if (!cam || k === 0) return;
    lantern.position.set(cam.x, cam.y + 0.5, cam.z);
    lantern.intensity = LANTERN_INTENSITY * k;
    lights.sun.intensity *= 1 - k;
    lights.hemi.intensity += (0.9 - lights.hemi.intensity) * k;
    Color3.LerpToRef(lights.hemi.diffuse, CAVE_HEMI, k, lights.hemi.diffuse);
    Color3.LerpToRef(lights.hemi.groundColor, CAVE_BOUNCE, k, lights.hemi.groundColor);
    Color3.LerpToRef(scene.ambientColor, CAVE_AMBIENT, k, scene.ambientColor);
    const fog = Color3.Lerp(scene.fogColor, CAVE_FOG, k);
    scene.fogColor = fog;
    scene.clearColor.set(fog.r, fog.g, fog.b, 1);
  });
}
