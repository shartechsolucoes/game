// Céu aberto (Camada 1) com ciclo de dia e noite: uma cúpula desenhada por shader (degradê do céu, sol, duas luas
// com fase, estrelas e nuvens pintadas à mão que andam com o vento). A cada quadro a hora do jogo move o sol e as
// luas e acerta a luz da cena (sol de dia, luar à noite). A cúpula fica centrada na câmera (infiniteDistance) e não
// recebe névoa nem luz.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Effect } from '@babylonjs/core/Materials/effect';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { DAY_CYCLE_OFFSET_HOURS, DAY_CYCLE_SECONDS, MOON_PERIODS } from '@ambar/shared';

/** Raio da cúpula (m): dentro do plano de corte da câmera (maxZ = 1200). */
const RADIUS = 1000;
/** Faixa de nuvens pintada em volta do horizonte (scripts/pintar-nuvens.mjs) e a altura (rad) do topo dela. */
const CLOUD_MAP = '/assets/camada1/textures/pintado-nuvens.webp';
const CLOUD_TOP = 0.785;
/** Raio aparente (rad) do sol e das duas luas (a Lua Prata grande, a Lua de Âmbar pequena). */
const SUN_SIZE = 0.03;
const MOON_SIZES = [0.06, 0.036] as const;
/** Órbitas: inclinação (rad) sobre o horizonte e giro (rad) do nascente. O sol sobe até ~58°. */
const SUN_ORBIT = { tilt: 0.55, yaw: 0.6, lift: 0.08 };
const MOON_ORBITS = [
  { tilt: 0.35, yaw: 0.15, phase: -0.07 },
  { tilt: 0.85, yaw: -0.9, phase: 0.08 },
] as const;
/** Quanto (em voltas) cada lua se adianta ou atrasa ao longo do ciclo de fases (muda a fase e a hora em que nasce). */
const MOON_WOBBLE = 0.09;
/** Força do luar de cada lua cheia no alto (intensidade da luz direcional). */
const MOON_LIGHT = [0.42, 0.2] as const;
/** As nuvens andam devagar; o tempo do shader volta a zero a cada 6 h reais (salto raro, longe de todos). */
const SHADER_TIME_WRAP = 6 * 3600;

const NIGHT_HEMI = new Color3(0.42, 0.52, 0.86);
const NIGHT_HORIZON = new Color3(0.11, 0.16, 0.31);
const DAY_HORIZON = new Color3(0.74, 0.89, 0.98);
const DUSK_HORIZON = new Color3(0.72, 0.42, 0.58);
const DUSK_SUN = new Color3(1, 0.56, 0.32);
const MOON_TINTS = [new Color3(0.62, 0.72, 1), new Color3(1, 0.72, 0.38)] as const;

const VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 sunDir;
uniform vec3 moonDir0;
uniform vec3 moonDir1;
uniform float time;
uniform sampler2D cloudMap;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = r * p * 2.03 + 17.1;
    a *= 0.5;
  }
  return v;
}

// Lua como esfera vista de longe: a fase sai de onde o sol bate nela. Devolve a cor em rgb e a cobertura em a.
vec4 moon(vec3 d, vec3 m, float radius, vec3 tint, float seed, float night) {
  float mu = dot(d, m);
  float edge = cos(radius);
  if (mu < edge - 0.001) return vec4(0.0);
  vec3 ref = abs(m.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(ref, m));
  vec3 up = cross(m, right);
  vec2 q = vec2(dot(d, right), dot(d, up)) / sin(radius);
  float r2 = dot(q, q);
  float mask = 1.0 - smoothstep(0.9, 1.0, r2);
  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 n = right * q.x + up * q.y - m * z;
  float lit = smoothstep(-0.18, 0.3, dot(n, sunDir));
  // Manchas pintadas (mares e crateras) em dois tons.
  float spots = smoothstep(0.45, 0.62, fbm(q * 2.2 + seed));
  vec3 surf = tint * (1.0 - 0.28 * spots) * (0.85 + 0.15 * z);
  vec3 c = mix(vec3(0.07, 0.09, 0.19) + tint * 0.05, surf, lit);
  // De dia a parte escura some no azul; à noite ela tapa as estrelas.
  float alpha = mask * mix(lit * 0.75, 1.0, night);
  return vec4(c, alpha);
}

void main() {
  vec3 d = normalize(vDir);
  float sunEl = sunDir.y;
  float day = smoothstep(-0.16, 0.12, sunEl);
  float night = 1.0 - smoothstep(-0.22, 0.02, sunEl);
  float dusk = 1.0 - smoothstep(0.0, 0.32, abs(sunEl + 0.02));
  float h = max(d.y, 0.0);

  // Degradê: dia azul, noite azul-marinho, e o horizonte do lado do sol queima em laranja e rosa no nascer e no pôr.
  vec3 zen = mix(vec3(0.035, 0.06, 0.17), vec3(0.08, 0.35, 0.78), day);
  vec3 hor = mix(vec3(0.11, 0.16, 0.31), vec3(0.74, 0.89, 0.98), day);
  vec2 dh = normalize(d.xz + vec2(1e-4));
  vec2 sh = normalize(sunDir.xz + vec2(1e-4));
  float towardSun = dot(dh, sh) * 0.5 + 0.5;
  zen = mix(zen, vec3(0.25, 0.25, 0.52), dusk * 0.5);
  vec3 duskHor = mix(vec3(0.72, 0.42, 0.58), vec3(1.0, 0.56, 0.3), towardSun);
  hor = mix(hor, duskHor, dusk * (0.35 + 0.65 * towardSun));
  // Três faixas: horizonte claro, azul-celeste vivo no meio e azul fundo no alto.
  vec3 midSky = mix(mix(hor, zen, 0.5), vec3(0.27, 0.63, 0.96), 0.8 * day * (1.0 - dusk));
  vec3 col = mix(hor, midSky, smoothstep(0.0, 0.3, h));
  col = mix(col, zen, smoothstep(0.18, 0.95, h));

  // Estrelas: um ponto por célula de uma grade em volta da cúpula, piscando devagar.
  if (night > 0.0) {
    vec3 sp = d * 160.0;
    vec3 c = floor(sp);
    vec3 f = fract(sp) - 0.5;
    float r = hash(c.xy + c.z * 17.31);
    if (r > 0.962) {
      vec3 jit = (vec3(hash(c.xy + 3.1), hash(c.yz + 7.7), hash(c.zx + 1.3)) - 0.5) * 0.5;
      float s = smoothstep(0.26, 0.0, length(f - jit));
      float tw = 0.65 + 0.35 * sin(time * (1.5 + r * 3.0) + r * 90.0);
      vec3 starCol = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.9, 0.75), hash(c.zy));
      col += starCol * s * tw * night * smoothstep(0.0, 0.18, d.y) * (0.8 + 9.0 * (r - 0.962));
    }
  }

  float above = smoothstep(-0.01, 0.01, d.y);

  // Brilho em volta das luas (só à noite) e as luas.
  col += vec3(0.5, 0.58, 0.85) * pow(max(dot(d, moonDir0), 0.0), 400.0) * 0.35 * night * above;
  col += vec3(0.9, 0.6, 0.3) * pow(max(dot(d, moonDir1), 0.0), 600.0) * 0.25 * night * above;
  vec4 m1 = moon(d, moonDir1, ${MOON_SIZES[1].toFixed(4)}, vec3(1.0, 0.74, 0.42), 31.0, night);
  col = mix(col, m1.rgb, m1.a * above);
  vec4 m0 = moon(d, moonDir0, ${MOON_SIZES[0].toFixed(4)}, vec3(0.86, 0.9, 1.0), 7.0, night);
  col = mix(col, m0.rgb, m0.a * above);

  // Sol: halo largo, brilho perto e o disco (laranja quando baixo).
  float mu = max(dot(d, sunDir), 0.0);
  float sunUp = smoothstep(-0.12, 0.04, sunEl);
  vec3 sunCol = mix(vec3(1.0, 0.6, 0.32), vec3(1.0, 0.96, 0.84), smoothstep(0.0, 0.3, sunEl));
  col += sunCol * (pow(mu, 12.0) * 0.14 + pow(mu, 90.0) * 0.4) * sunUp;
  float disc = smoothstep(cos(${(SUN_SIZE * 1.15).toFixed(4)}), cos(${SUN_SIZE.toFixed(4)}), dot(d, sunDir));
  col = mix(col, vec3(1.0, 0.98, 0.9) * mix(vec3(1.0), sunCol, 0.5) * 1.15, disc * above * sunUp);

  // Nuvens: no alto, véus finos e poucos; em volta do horizonte, a faixa de cúmulos pintados.
  if (d.y > -0.01) {
    float bright = mix(0.42, 1.0, day);
    vec3 lightDir = normalize(mix(moonDir0, sunDir, smoothstep(-0.2, 0.0, sunEl)));
    vec3 litC = mix(mix(vec3(0.4, 0.46, 0.66), vec3(1.0, 0.995, 0.97), day), vec3(1.0, 0.76, 0.58), dusk * 0.85) * bright;
    vec3 midC = mix(mix(vec3(0.24, 0.29, 0.46), vec3(0.87, 0.91, 0.97), day), vec3(0.86, 0.58, 0.6), dusk * 0.8) * bright;
    vec3 shadeC = mix(mix(vec3(0.15, 0.19, 0.33), vec3(0.64, 0.75, 0.9), day), vec3(0.5, 0.4, 0.6), dusk * 0.75) * bright;

    float up = max(d.y, 0.0);
    if (up > 0.12) {
      vec2 uv = d.xz / (up + 0.22) * 0.9 + vec2(time * 0.003, time * 0.0011);
      vec2 bend = vec2(fbm(uv * 0.5 + 3.0), fbm(uv * 0.5 + 19.0)) - 0.5;
      float veil = fbm(vec2(uv.x * 0.7 + uv.y * 0.35, uv.y * 2.3 - uv.x * 0.7) + bend * 2.2);
      float patches = smoothstep(0.42, 0.66, fbm(uv * 0.55 + 31.0));
      float cir = smoothstep(0.42, 0.8, veil) * patches * smoothstep(0.12, 0.35, up);
      col = mix(col, litC, cir * 0.6);
    }

    vec2 cuv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + time * 0.00005, asin(clamp(up, 0.0, 1.0)) / ${CLOUD_TOP.toFixed(3)});
    vec3 cl = cuv.y < 1.0 ? texture2D(cloudMap, cuv).rgb : vec3(0.0);
    float cover = cl.g;
    if (cover > 0.0) {
      // Três tons: barriga azulada, meio e topo ao sol, com passagem macia entre eles.
      vec3 cc = mix(shadeC, midC, smoothstep(0.2, 0.46, cl.r));
      cc = mix(cc, litC, smoothstep(0.5, 0.74, cl.r));
      cc = mix(cc, mix(hor, litC, 0.35), cl.b * 0.6);
      cc += sunCol * pow(mu, 14.0) * 0.3 * sunUp;
      cc += vec3(0.5, 0.58, 0.8) * pow(max(dot(d, moonDir0), 0.0), 90.0) * 0.4 * night;
      col = mix(col, cc, cover * mix(1.0, 0.85, night));
    }
    // Véu de ar rente ao horizonte: o pé das nuvens e o mar se encontram sem linha dura.
    col = mix(col, hor, (1.0 - smoothstep(0.0, 0.07, up)) * 0.7);
  }

  if (d.y < 0.0) col = mix(col, hor, smoothstep(0.0, -0.05, d.y));
  gl_FragColor = vec4(col, 1.0);
}`;

Effect.ShadersStore['ambarSkyVertexShader'] = VERTEX;
Effect.ShadersStore['ambarSkyFragmentShader'] = FRAGMENT;

/** Luzes da cena que o céu comanda (as de applyAtmosphere) e as cores de dia da camada. */
export interface SkyLights {
  hemi: HemisphericLight;
  sun: DirectionalLight;
  /** Cor do sol do meio-dia. */
  sunColor: Color3;
  /** Rebote do chão de dia. */
  bounce: Color3;
}

/** 0 à noite, 1 de dia: lido por materiais que brilham sozinhos (água) para não acenderem no escuro. */
let daylight = 1;
/** Direção (vetor unitário) até o sol de verdade, mesmo à noite (a luz da cena vira luar e não serve). */
const sunNow = new Vector3(0, 1, 0);

/** Onde está o sol e quanto é dia (0 a 1) neste quadro: os raios de sol (Shadows.ts) seguem isto. */
export function skyState(): { sun: Vector3; daylight: number } {
  return { sun: sunNow, daylight };
}

/** Relógio do céu para o HUD: hora do jogo e onde cada astro está na própria órbita. */
export interface SkyClock {
  /** Há céu com ciclo nesta camada (só a Camada 1). */
  active: boolean;
  /** Hora do jogo (0–24). */
  hour: number;
  /** Altura (y do vetor unitário) do sol. */
  sunY: number;
  /** Volta da órbita (0–1): 0 nasce, 0,25 no alto, 0,5 se põe. Sol, depois Lua Prata e Lua de Âmbar. */
  turns: [number, number, number];
  /** Parte iluminada de cada lua (0 nova, 1 cheia), a mesma conta do luar. */
  moonLit: [number, number];
}
const clock: SkyClock = { active: false, hour: 12, sunY: 1, turns: [0.25, 0.75, 0.75], moonLit: [1, 1] };

/** Estado do relógio do céu neste quadro (o objeto é reaproveitado: leia, não guarde). */
export function skyClock(): Readonly<SkyClock> {
  return clock;
}
const dimmed = new Map<StandardMaterial, { left: Color3; emissive: Color3 }>();

/** O brilho próprio (emissivo e reflexo lateral) deste material acompanha a luz do dia. */
export function dimAtNight(mat: StandardMaterial): void {
  if (dimmed.has(mat)) return;
  const left = mat.emissiveFresnelParameters?.leftColor.clone() ?? Color3.Black();
  dimmed.set(mat, { left, emissive: mat.emissiveColor.clone() });
  mat.onDisposeObservable.addOnce(() => dimmed.delete(mat));
  applyDim(mat);
}

function applyDim(mat: StandardMaterial): void {
  const base = dimmed.get(mat)!;
  const k = 0.18 + 0.82 * daylight;
  base.emissive.scaleToRef(0.4 + 0.6 * daylight, mat.emissiveColor);
  if (mat.emissiveFresnelParameters) base.left.scaleToRef(k, mat.emissiveFresnelParameters.leftColor);
}

/** Hora do jogo (0–24). Em dev dá para fixar com `?hora=20` na URL ou `window.__ceu.hora = 20` no console. */
function gameHour(now: number): number {
  const fixed = devSky.hora;
  if (typeof fixed === 'number' && Number.isFinite(fixed)) return ((fixed % 24) + 24) % 24;
  const hours = (now / 1000 / DAY_CYCLE_SECONDS) * 24 * devSky.velocidade + DAY_CYCLE_OFFSET_HOURS;
  return ((hours % 24) + 24) % 24;
}

const devSky: { hora: number | null; velocidade: number; astros?: { sol: Vector3; luas: Vector3[] } } = {
  hora: null,
  velocidade: 1,
};
{
  const h = Number(new URLSearchParams(location.search).get('hora'));
  if (new URLSearchParams(location.search).has('hora') && Number.isFinite(h)) devSky.hora = h;
  if (import.meta.env.DEV) (window as unknown as { __ceu?: typeof devSky }).__ceu = devSky;
}

/** Ponto de uma órbita no céu (vetor unitário até o astro): `angle` 0 nasce no horizonte, π/2 no alto. */
function orbit(angle: number, tilt: number, yaw: number, lift: number, out: Vector3): Vector3 {
  const x = Math.cos(angle);
  const y = Math.sin(angle) * Math.cos(tilt) + lift;
  const z = Math.sin(angle) * Math.sin(tilt);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return out.set(x * c - z * s, y, x * s + z * c).normalize();
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Cria o céu e liga o ciclo de dia e noite às luzes da cena. */
export function createSky(scene: Scene, lights: SkyLights): void {
  const dome = MeshBuilder.CreateSphere(
    'ceu',
    { diameter: RADIUS * 2, segments: 32, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  const mat = new ShaderMaterial(
    'ceu-mat',
    scene,
    { vertex: 'ambarSky', fragment: 'ambarSky' },
    {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'sunDir', 'moonDir0', 'moonDir1', 'time'],
      samplers: ['cloudMap'],
    },
  );
  mat.backFaceCulling = false;
  // Sem mipmap: na emenda da volta (±180°) a derivada salta e o mipmap riscava uma linha vertical.
  const clouds = new Texture(CLOUD_MAP, scene, true);
  clouds.wrapU = Texture.WRAP_ADDRESSMODE;
  clouds.wrapV = Texture.CLAMP_ADDRESSMODE;
  mat.setTexture('cloudMap', clouds);
  dome.material = mat;
  dome.infiniteDistance = true;
  dome.isPickable = false;
  dome.applyFog = false;

  const sunDir = new Vector3();
  const moons = [new Vector3(), new Vector3()];
  devSky.astros = { sol: sunDir, luas: moons };
  const lightDir = new Vector3();
  const tmp = new Vector3();
  const dayHemi = lights.hemi.diffuse.clone();
  const dayGround = lights.bounce.clone();
  const dayAmbient = scene.ambientColor.clone();
  const horizon = new Color3();
  const moonColor = new Color3();
  const sunColor = new Color3();

  const update = () => {
    const now = Date.now();
    const hour = gameHour(now);
    const days = devSky.hora === null ? (now / 1000 / DAY_CYCLE_SECONDS) * devSky.velocidade : hour / 24;
    orbit(((hour - 6) / 24) * Math.PI * 2, SUN_ORBIT.tilt, SUN_ORBIT.yaw, SUN_ORBIT.lift, sunDir);
    clock.hour = hour;
    clock.sunY = sunDir.y;
    clock.turns[0] = ((((hour - 6) / 24) % 1) + 1) % 1;
    MOON_ORBITS.forEach((o, i) => {
      // As duas luas andam do lado oposto ao sol (no alto à meia-noite), cada uma um pouco adiantada ou atrasada,
      // e vão e voltam devagar no ciclo de fases: à noite as duas estão quase sempre no céu.
      const wobble = Math.sin((days / MOON_PERIODS[i]) * Math.PI * 2) * MOON_WOBBLE;
      const turns = (hour - 6) / 24 + 0.5 + o.phase + wobble;
      orbit((turns % 1) * Math.PI * 2, o.tilt, o.yaw, 0, moons[i]);
      clock.turns[i + 1] = ((turns % 1) + 1) % 1;
      clock.moonLit[i] = (1 - Vector3.Dot(moons[i], sunDir)) / 2;
    });

    mat.setVector3('sunDir', sunDir);
    mat.setVector3('moonDir0', moons[0]);
    mat.setVector3('moonDir1', moons[1]);
    mat.setFloat('time', (now / 1000) % SHADER_TIME_WRAP);

    // Mesmas contas do shader para a luz: sol de dia, luar à noite (cada lua pelo quanto está alta e cheia).
    const el = sunDir.y;
    const day = smooth(-0.16, 0.12, el);
    const dusk = 1 - smooth(0, 0.32, Math.abs(el + 0.02));
    daylight = day;
    sunNow.copyFrom(sunDir);
    const sunI = 1.5 * smooth(-0.03, 0.2, el);
    let moonI = 0;
    lightDir.setAll(0);
    moonColor.set(0, 0, 0);
    moons.forEach((m, i) => {
      const lit = (1 - Vector3.Dot(m, sunDir)) / 2; // 1 = lua cheia
      const b = MOON_LIGHT[i] * smooth(-0.02, 0.15, m.y) * lit * (1 - day);
      moonI += b;
      lightDir.addInPlace(m.scale(b));
      moonColor.addInPlace(MOON_TINTS[i].scale(b));
    });
    if (moonI > 0) moonColor.scaleInPlace(1 / moonI);
    lightDir.addInPlace(sunDir.scaleToRef(sunI, tmp));
    if (lightDir.lengthSquared() < 1e-6) lightDir.set(0, 1, 0);
    lightDir.normalize();
    lightDir.y = Math.max(lightDir.y, 0.12); // nunca vem de baixo do chão
    lights.sun.direction.copyFrom(lightDir.normalize().scaleInPlace(-1));
    Color3.LerpToRef(DUSK_SUN, lights.sunColor, smooth(0.02, 0.35, el), sunColor);
    const total = sunI + moonI;
    lights.sun.intensity = total;
    if (total > 0) Color3.LerpToRef(moonColor, sunColor, sunI / total, lights.sun.diffuse);

    lights.hemi.intensity = 0.3 + 0.65 * day;
    Color3.LerpToRef(NIGHT_HEMI, dayHemi, day, lights.hemi.diffuse);
    Color3.LerpToRef(lights.hemi.diffuse, DUSK_SUN, dusk * 0.25, lights.hemi.diffuse);
    dayGround.scaleToRef(0.35 + 0.65 * day, lights.hemi.groundColor);
    dayAmbient.scaleToRef(0.45 + 0.55 * day, scene.ambientColor);

    // Cor do horizonte (fundo e névoa), a mesma do shader olhando para longe do sol.
    Color3.LerpToRef(NIGHT_HORIZON, DAY_HORIZON, day, horizon);
    Color3.LerpToRef(horizon, DUSK_HORIZON, dusk * 0.35, horizon);
    scene.clearColor.set(horizon.r, horizon.g, horizon.b, 1);
    scene.fogColor = horizon;

    for (const m of dimmed.keys()) applyDim(m);
  };
  clock.active = true;
  update();
  const obs = scene.onBeforeRenderObservable.add(update);
  dome.onDisposeObservable.add(() => {
    scene.onBeforeRenderObservable.remove(obs);
    clock.active = false;
  });
}
