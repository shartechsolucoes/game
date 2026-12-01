import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';

const BASE = `${import.meta.env.BASE_URL}assets/camada1/textures/`;

interface SlotFiles {
  id: string;
  albedo?: string;
  normal?: string;
  arm?: string;
}

interface Manifest {
  slots: Record<string, SlotFiles>;
}

export interface SurfaceBinding {
  slot: string;
  material: PBRMaterial;
  uScale: number;
  vScale: number;
  /** Só a cor (albedo): pula normal e ARM, bem mais leve para a GPU. */
  albedoOnly?: boolean;
}

/**
 * Aplica as texturas PBR baixadas por `npm run assets` (manifest.json).
 * Se ainda não foram baixadas, não faz nada e o nível fica com as cores padrão.
 */
export async function applySurfaceTextures(scene: Scene, bindings: SurfaceBinding[]): Promise<void> {
  let manifest: Manifest;
  try {
    const res = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    manifest = (await res.json()) as Manifest;
  } catch {
    console.info('[texturas] não encontradas; rode `npm run assets` para baixar as texturas CC0.');
    return;
  }

  for (const b of bindings) {
    const files = manifest.slots[b.slot];
    if (!files?.albedo) continue;
    const m = b.material;
    const load = (file: string) => {
      const t = new Texture(BASE + file, scene);
      t.uScale = b.uScale;
      t.vScale = b.vScale;
      return t;
    };

    m.albedoTexture = load(files.albedo);
    m.albedoColor = Color3.White();

    if (b.albedoOnly) continue;

    if (files.normal) {
      m.bumpTexture = load(files.normal);
      // Mapas do Poly Haven seguem a convenção OpenGL; a cena do Babylon é de mão esquerda.
      m.invertNormalMapX = true;
      m.invertNormalMapY = false;
    }

    if (files.arm) {
      // ARM = oclusão (R), rugosidade (G), metal (B) num arquivo só.
      m.metallicTexture = load(files.arm);
      m.useAmbientOcclusionFromMetallicTextureRed = true;
      m.useRoughnessFromMetallicTextureGreen = true;
      m.useMetallnessFromMetallicTextureBlue = true;
      m.metallic = 1;
      m.roughness = 1;
    }
  }
  console.info(
    '[texturas] aplicadas:',
    Object.values(manifest.slots)
      .map((s) => s.id)
      .join(', '),
  );
}
