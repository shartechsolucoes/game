import type { Scene } from '@babylonjs/core/scene';
import type { AbstractEngine as Engine } from '@babylonjs/core/Engines/abstractEngine';
import type { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { setLightingOptions } from './Shadows.ts';

export interface GameSettings {
  /** Escala de renderização (0.5 = metade da resolução, 1 = nativa). */
  resolution: number;
  /** Brilho dos cristais e lava (GlowLayer). */
  glow: boolean;
  /** Multiplicador da distância de visão (névoa mais rala = enxerga mais longe). */
  viewDistance: number;
  /** Campo de visão em graus. */
  fov: number;
  /** Multiplicador da sensibilidade do mouse. */
  sensitivity: number;
  /** Mostra ping e FPS no painel. */
  showStats: boolean;
  /** Sombras do sol (árvores, pedras, relevo e personagens). */
  shadows: boolean;
  /** Raios de sol entre copas e montanhas. */
  godRays: boolean;
  /** Volume geral dos sons (0 = mudo). */
  volume: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  resolution: 1,
  glow: true,
  viewDistance: 1,
  fov: 66,
  sensitivity: 1,
  showStats: true,
  shadows: true,
  godRays: false,
  volume: 0.7,
};

const STORAGE_KEY = 'ambar.settings';
/** Quanto a resolução automática pode tirar da escolhida (0,3: de 100% vai no mínimo a 70%; meia resolução borrava tudo). */
const MAX_DROP = 0.3;

/** Completa com o padrão e prende cada valor nos limites (dados vindos do servidor ou do navegador). */
export function sanitizeSettings(raw: Partial<Record<keyof GameSettings, unknown>>): GameSettings {
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const d = DEFAULT_SETTINGS;
  return {
    resolution: num(raw.resolution, 0.5, 1, d.resolution),
    glow: bool(raw.glow, d.glow),
    viewDistance: num(raw.viewDistance, 0.5, 3, d.viewDistance),
    fov: num(raw.fov, 55, 100, d.fov),
    sensitivity: num(raw.sensitivity, 0.3, 2.5, d.sensitivity),
    showStats: bool(raw.showStats, d.showStats),
    shadows: bool(raw.shadows, d.shadows),
    godRays: bool(raw.godRays, d.godRays),
    volume: num(raw.volume, 0, 1, d.volume),
  };
}

/** Cópia local (cache): vale na tela de entrada, antes de saber quem é o jogador. */
export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeSettings(JSON.parse(raw) as Partial<GameSettings>);
  } catch {
    // armazenamento bloqueado ou JSON inválido: segue com o padrão
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: GameSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // sem persistência, tudo bem
  }
}

/** Aplica as configurações gráficas na engine/cena/câmera. Sensibilidade e estatísticas ficam por conta de quem as usa. */
export class GraphicsApplier {
  private baseFogDensity: number;

  constructor(
    private engine: Engine,
    private scene: Scene,
    private camera: UniversalCamera,
  ) {
    // Precisa ser criado depois de montar a fase, para capturar a névoa dela.
    this.baseFogDensity = scene.fogDensity;
  }

  /** Quanto a resolução foi reduzida automaticamente por causa do FPS baixo (0 = nada). */
  private drop = 0;
  private lowSamples = 0;
  private highSamples = 0;

  /**
   * Resolução dinâmica: com FPS abaixo de 40 por ~3 s, diminui a resolução de renderização aos poucos (no máximo
   * MAX_DROP); com FPS acima de 52 por ~4 s, devolve. A escolha do jogador nas configurações é o teto. Antes caía
   * até a metade e só voltava com 58 FPS seguidos, o que num monitor de 60 Hz quase nunca acontece: depois de uma
   * travada qualquer o jogo ficava em meia resolução, todo borrado.
   */
  adapt(fps: number, s: GameSettings) {
    if (document.hidden || fps <= 0) return;
    this.lowSamples = fps < 40 ? this.lowSamples + 1 : 0;
    this.highSamples = fps >= 52 ? this.highSamples + 1 : 0;
    const floor = Math.max(0, Math.min(MAX_DROP, s.resolution - 0.5));
    if (this.lowSamples >= 6 && this.drop < floor) {
      this.drop = Math.min(floor, this.drop + 0.1);
      this.lowSamples = 0;
      this.apply(s);
    } else if (this.highSamples >= 8 && this.drop > 0) {
      this.drop = Math.max(0, this.drop - 0.1);
      this.highSamples = 0;
      this.apply(s);
    }
  }

  apply(s: GameSettings) {
    this.engine.setHardwareScalingLevel(1 / Math.max(0.5, s.resolution - this.drop));
    this.scene.fogDensity = this.baseFogDensity / s.viewDistance;
    this.camera.fov = (s.fov * Math.PI) / 180;
    for (const layer of this.scene.effectLayers) layer.isEnabled = s.glow;
    setLightingOptions({ shadows: s.shadows, sunRays: s.godRays });
  }
}
