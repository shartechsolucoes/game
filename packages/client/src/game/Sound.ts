/**
 * Sons do jogo (Web Audio): só passos e ambiente, com gravações de campo CC0 do Freesound em public/assets/sons
 * (origem e licença em assets-licenses.json). Cada arquivo de passos é uma caminhada inteira: ao carregar, o jogo acha
 * onde cada passo começa (pico de volume) e toca um passo sorteado de cada vez.
 * O contexto só pode começar depois de um gesto do jogador: `unlock()` no primeiro clique ou tecla.
 */

export type Surface = 'ground' | 'water' | 'snow' | 'sand' | 'rock';

/** Arquivos de passos por chão (o grupo junta mais de uma gravação). */
const STEP_FILES: Record<Surface, string[]> = {
  ground: ['passos-grama', 'passos-grama2'],
  rock: ['passos-cascalho'],
  sand: ['passos-areia'],
  snow: ['passos-neve'],
  water: ['passos-agua'],
};
/** Volume de cada chão (as gravações têm níveis diferentes). */
const STEP_GAIN: Record<Surface, number> = { ground: 0.9, rock: 0.7, sand: 0.9, snow: 0.8, water: 0.7 };

/** Um passo recortado da gravação. */
interface Step {
  buf: AudioBuffer;
  start: number;
  dur: number;
  /** Ganho para todos os passos saírem no mesmo nível. */
  gain: number;
}

/** Acha os passos numa caminhada gravada: picos do volume separados por pelo menos 0,28 s. */
function sliceSteps(buf: AudioBuffer): Step[] {
  const rate = buf.sampleRate;
  const win = Math.round(rate * 0.01);
  const n = Math.floor(buf.length / win);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const ch of chans) for (let k = i * win; k < (i + 1) * win; k++) s += ch[k] * ch[k];
    env[i] = Math.sqrt(s / (win * chans.length));
  }
  const sorted = Array.from(env).sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.3)];
  const loud = sorted[Math.floor(n * 0.97)];
  const thr = floor + (loud - floor) * 0.3;
  const onsets: number[] = [];
  for (let i = 1; i < n; i++)
    if (env[i] >= thr && env[i - 1] < thr && (onsets.length === 0 || i - onsets[onsets.length - 1] > 28))
      onsets.push(i);
  const steps: Step[] = [];
  onsets.forEach((o, j) => {
    const start = Math.max(0, o - 3) * 0.01;
    const end = Math.min(j + 1 < onsets.length ? (onsets[j + 1] - 3) * 0.01 : buf.duration, start + 0.5);
    let peak = 0;
    for (let i = o; i < Math.min(n, o + 15); i++) peak = Math.max(peak, env[i]);
    if (end - start > 0.12) steps.push({ buf, start, dur: end - start, gain: peak });
  });
  // Ganho igual para todos e fora os picos fracos (ruído) ou fortes demais (pancada).
  const peaks = steps.map((s) => s.gain).sort((a, b) => a - b);
  const median = peaks[Math.floor(peaks.length / 2)] ?? 1;
  return steps
    .filter((s) => s.gain > median * 0.45 && s.gain < median * 2.5)
    .map((s) => ({ ...s, gain: Math.min(3, median / s.gain) }));
}

class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 0.7;
  private steps = new Map<Surface, Step[]>();
  private lastStep = new Map<Surface, number>();
  private ambient: { wind: GainNode; filter: BiquadFilterNode } | null = null;
  private ambientKind: 'surface' | 'cave' = 'surface';

  /** Liga o áudio (precisa de gesto do jogador). Pode ser chamado várias vezes. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    void this.load(ctx);
  }

  /** Fecha o áudio (troca do módulo em dev). */
  close() {
    void this.ctx?.close();
    this.ctx = null;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Ambiente: vento aberto na superfície; na caverna o mesmo ar, abafado e baixo. */
  setAmbient(kind: 'surface' | 'cave') {
    this.ambientKind = kind;
    if (!this.ambient || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.ambient.wind.gain.setTargetAtTime(kind === 'surface' ? 0.5 : 0.2, t, 1);
    this.ambient.filter.frequency.setTargetAtTime(kind === 'surface' ? 900 : 350, t, 1);
  }

  footstep(surface: Surface, sprint: boolean) {
    const list = this.steps.get(surface);
    if (!list?.length || !this.ctx || !this.master) return;
    // Sorteia sem repetir o último passo.
    let i = Math.floor(Math.random() * list.length);
    if (i === this.lastStep.get(surface) && list.length > 1) i = (i + 1) % list.length;
    this.lastStep.set(surface, i);
    const s = list[i];
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = s.buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = this.ctx.createGain();
    const vol = s.gain * STEP_GAIN[surface] * (sprint ? 0.5 : 0.38) * (0.85 + Math.random() * 0.15);
    g.gain.setValueAtTime(vol, t);
    g.gain.setValueAtTime(vol, t + s.dur - 0.06);
    g.gain.linearRampToValueAtTime(0, t + s.dur);
    src.connect(g).connect(this.master);
    src.start(t, s.start, s.dur);
  }

  private async load(ctx: AudioContext) {
    const get = async (name: string) => {
      try {
        return await ctx.decodeAudioData(await (await fetch(`/assets/sons/${name}.mp3`)).arrayBuffer());
      } catch {
        console.warn(`Som não carregou: ${name}`);
        return null;
      }
    };
    await Promise.all([
      ...Object.entries(STEP_FILES).map(async ([surface, files]) => {
        const bufs = await Promise.all(files.map(get));
        this.steps.set(
          surface as Surface,
          bufs.flatMap((b) => (b ? sliceSteps(b) : [])),
        );
      }),
      get('vento').then((buf) => buf && this.startAmbient(ctx, buf)),
    ]);
  }

  private startAmbient(ctx: AudioContext, buf: AudioBuffer) {
    if (ctx !== this.ctx || !this.master) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    // Pula o começo e o fim da gravação no laço (entrada e saída do gravador).
    src.loopStart = 0.5;
    src.loopEnd = buf.duration - 0.5;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5; // corte acima de ~900 Hz: tira os passarinhos da gravação e deixa o sopro do vento
    filter.frequency.value = 900;
    const wind = ctx.createGain();
    wind.gain.value = 0;
    src.connect(filter).connect(wind).connect(this.master);
    src.start(0, 0.5);
    this.ambient = { wind, filter };
    this.setAmbient(this.ambientKind);
  }
}

export const sound = new SoundSystem();

// Em dev, ao trocar este arquivo, fecha o áudio antigo (senão ele segue tocando junto com o novo).
import.meta.hot?.dispose(() => sound.close());
