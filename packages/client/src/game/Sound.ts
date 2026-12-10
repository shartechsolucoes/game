/**
 * Sons do jogo (Web Audio): passos, ambiente e efeitos de combate. Os efeitos de combate são sintetizados aqui
 * (ruído filtrado e tons com envelope, sem arquivo), com volume pela distância e lado (esquerda/direita) pela câmera.
 * Passos e ambiente, com gravações de campo CC0 do Freesound em public/assets/sons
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

/** Efeitos de combate sintetizados (ver `SoundSystem.sfx`). */
export type Sfx =
  | 'swing'
  | 'throw'
  | 'impact'
  | 'impactRock'
  | 'splash'
  | 'hitFlesh'
  | 'hitmarker'
  | 'killmarker'
  | 'hurt'
  | 'zap'
  | 'fireLaunch'
  | 'explosion'
  | 'thunder'
  | 'nova';

/** Até onde (m) um efeito de combate ainda se ouve. */
const SFX_MAX_DIST = 70;
/** Vozes de efeito tocando ao mesmo tempo (as que passam disso são puladas). */
const SFX_MAX_VOICES = 24;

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
  private noiseBuf: AudioBuffer | null = null;
  private voices = 0;
  /** Onde está a câmera (ouvido) e para onde olha, para volume e lado dos efeitos. */
  private ear = { x: 0, y: 0, z: 0, yaw: 0 };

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
    // Um segundo de ruído branco, reaproveitado por todos os efeitos sintetizados.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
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

  /** Posição e direção da câmera (chamado a cada quadro). */
  setListener(x: number, y: number, z: number, yaw: number) {
    this.ear.x = x;
    this.ear.y = y;
    this.ear.z = z;
    this.ear.yaw = yaw;
  }

  /**
   * Toca um efeito de combate. Com `at`, o volume cai com a distância e o som vai para o lado de onde vem;
   * sem `at`, toca no meio (marca de acerto, dano recebido).
   */
  sfx(kind: Sfx, at?: { x: number; y: number; z: number }, gain = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf || this.voices >= SFX_MAX_VOICES) return;
    let vol = gain;
    let pan = 0;
    if (at) {
      const dx = at.x - this.ear.x;
      const dz = at.z - this.ear.z;
      const d = Math.hypot(dx, at.y - this.ear.y, dz);
      if (d > SFX_MAX_DIST) return;
      vol *= 1 / (1 + (d * d) / 120);
      if (d > 0.5) {
        // Direita da câmera (mão esquerda do Babylon): (cos yaw, -sin yaw).
        const h = Math.hypot(dx, dz) || 1;
        pan = Math.max(-1, Math.min(1, ((dx * Math.cos(this.ear.yaw) - dz * Math.sin(this.ear.yaw)) / h) * 0.8));
      }
    }
    if (vol < 0.01) return;
    const out = ctx.createGain();
    out.gain.value = vol;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    out.connect(panner).connect(this.master);
    const t = ctx.currentTime;
    const end = this.synth(kind, ctx, out, t);
    this.voices++;
    setTimeout(
      () => {
        this.voices--;
        out.disconnect();
        panner.disconnect();
      },
      (end + 0.1) * 1000,
    );
  }

  /** Ruído filtrado com envelope; o filtro vai de `f0` a `f1` Hz. */
  private noise(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    dur: number,
    type: BiquadFilterType,
    f0: number,
    f1: number,
    vol: number,
    attack = 0.005,
    q = 1,
  ) {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  /** Tom com a frequência indo de `f0` a `f1` Hz. */
  private tone(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    dur: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    vol: number,
    attack = 0.004,
  ) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Monta o efeito e devolve quanto tempo (s) ele dura. */
  private synth(kind: Sfx, ctx: AudioContext, out: AudioNode, t: number): number {
    const n = (...a: [number, BiquadFilterType, number, number, number, number?, number?]) =>
      this.noise(ctx, out, t, a[0], a[1], a[2], a[3], a[4], a[5], a[6]);
    const r = 0.94 + Math.random() * 0.12; // variação para o mesmo som não cansar
    switch (kind) {
      case 'swing': // assobio do golpe no ar
        n(0.2, 'bandpass', 500 * r, 2400 * r, 0.35, 0.05, 1.6);
        return 0.2;
      case 'throw':
        n(0.24, 'bandpass', 380 * r, 1300 * r, 0.25, 0.04, 1.2);
        return 0.24;
      case 'impact': // terra: baque surdo e poeira
        n(0.28, 'lowpass', 1100 * r, 180, 0.55);
        this.tone(ctx, out, t, 0.16, 'sine', 120 * r, 45, 0.45);
        return 0.28;
      case 'impactRock': // pedra: estalo seco por cima do baque
        n(0.07, 'highpass', 2600 * r, 4000, 0.4);
        this.tone(ctx, out, t, 0.07, 'triangle', 950 * r, 320, 0.22);
        n(0.2, 'lowpass', 900, 150, 0.4);
        return 0.2;
      case 'splash':
        n(0.42, 'bandpass', 1400 * r, 450, 0.45, 0.01, 0.8);
        n(0.32, 'highpass', 3200, 2000, 0.18, 0.02);
        return 0.42;
      case 'hitFlesh': // golpe que pega: soco grave
        n(0.13, 'lowpass', 1600 * r, 280, 0.6);
        this.tone(ctx, out, t, 0.14, 'sine', 170 * r, 60, 0.6);
        return 0.14;
      case 'hitmarker':
        this.tone(ctx, out, t, 0.05, 'triangle', 2100, 1900, 0.16);
        this.tone(ctx, out, t, 0.035, 'square', 3200, 3000, 0.04);
        return 0.06;
      case 'killmarker':
        this.tone(ctx, out, t, 0.05, 'triangle', 2100, 1900, 0.18);
        this.tone(ctx, out, t + 0.07, 0.05, 'triangle', 2600, 2400, 0.18);
        this.tone(ctx, out, t + 0.07, 0.3, 'sine', 880, 440, 0.14);
        return 0.4;
      case 'hurt':
        n(0.22, 'lowpass', 700, 150, 0.5);
        this.tone(ctx, out, t, 0.2, 'sine', 95, 45, 0.5);
        return 0.22;
      case 'zap': // Faísca Arcana
        this.tone(ctx, out, t, 0.16, 'sawtooth', 1500 * r, 280, 0.1);
        n(0.1, 'highpass', 3000, 5000, 0.18);
        return 0.16;
      case 'fireLaunch': // Bola de Fogo saindo: rugido que sobe
        n(0.55, 'lowpass', 280 * r, 1600, 0.4, 0.12, 2);
        return 0.55;
      case 'explosion':
        n(1.1, 'lowpass', 2000 * r, 110, 0.9, 0.005);
        this.tone(ctx, out, t, 0.7, 'sine', 75 * r, 28, 0.8);
        return 1.1;
      case 'thunder':
        n(0.09, 'highpass', 2500, 5000, 0.6);
        n(1.5, 'lowpass', 700 * r, 70, 0.75, 0.02);
        return 1.5;
      case 'nova':
        this.tone(ctx, out, t, 0.38, 'sine', 220 * r, 660 * r, 0.2, 0.02);
        n(0.45, 'bandpass', 700, 3200, 0.25, 0.03, 1.5);
        return 0.45;
    }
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
