// Ponte de pedra do editor desenhada como modelo (arco, muretas, piso de paralelepípedos e rochas nas pontas), no
// lugar dos voxels, com as pedras do kit (StoneKit.ts). A física continua nas pinceladas gravadas
// (shared/stonework.ts): o modelo é montado a partir delas (bridgesFromDug), com o piso em degraus na altura em que a
// física deixa pisar.
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { bridgesFromDug, createRng, solidSpans, type BridgeShape, type LevelLayout } from '@ambar/shared';
import {
  ARCH,
  Boxes,
  CAP,
  STONE,
  brickWall,
  rock,
  seedOf,
  stoneMaterial,
  stoneSlab,
  type P2,
  type Place,
} from './StoneKit.ts';
import { buildWoodBridge, type GroundAt } from './WoodBridge.ts';

/** Mureta de pedra: espessura e altura acima do piso (m). */
const PARAPET_T = 0.34;
const PARAPET_H = 0.7;
/** Espessura da laje do degrau (m). */
const SLAB = 0.22;
/** O piso do modelo fica este tanto acima do piso da física: os voxels do Aplainar nas pontas não aparecem por cima. */
const LIFT = 0.04;
/** Distância (m) do alto do vão do arco até a face de baixo do piso. */
const ARCH_CROWN = 0.7;
/** Largura (m) do anel de aduelas em volta do vão. */
const ARCH_RING = 0.6;

/** Topo do chão da física em (x, z) que fica até 0,3 m acima de `near` (o piso da ponte, não o morro em volta). */
type FloorAt = (x: number, z: number, near: number) => number | undefined;

function buildBridge(scene: Scene, b: BridgeShape, floorAt?: FloorAt): Mesh {
  const B = new Boxes(createRng(seedOf(b.group)));
  const { pts, halfWidth: R } = b;
  const n = pts.length;
  const p0 = pts[0];
  const s = pts.map((p) => (p.x - p0.x) * b.ux + (p.z - p0.z) * b.uz);
  const half = (i: number) => {
    const prev = i > 0 ? (s[i] - s[i - 1]) / 2 : (s[1] - s[0]) / 2;
    const next = i < n - 1 ? (s[i + 1] - s[i]) / 2 : prev;
    return { back: prev, front: next };
  };
  const total = s[n - 1];
  const lerpCols = (u: number, f: (i: number) => number) => {
    if (u <= s[0]) return f(0);
    if (u >= s[n - 1]) return f(n - 1);
    let i = 0;
    while (i < n - 2 && u > s[i + 1]) i++;
    const t = (u - s[i]) / (s[i + 1] - s[i] || 1);
    return f(i) + (f(i + 1) - f(i)) * t;
  };
  const u0 = -half(0).back;
  const u1 = total + half(n - 1).front;

  // Degraus do piso: cada piso gravado corta tudo acima dele num raio de R, então a física fica no degrau mais baixo
  // por perto, não na curva entre os pisos. O piso do modelo segue esse chão (senão o boneco afunda nas pedras).
  const nearestLv = (u: number) => {
    let best = 0;
    for (let k = 1; k < n; k++) if (Math.abs(s[k] - u) < Math.abs(s[best] - u)) best = k;
    return pts[best].lv;
  };
  const steps: { a: number; b: number; y: number }[] = [];
  const STEP_SAMPLE = 0.05;
  for (let u = u0; u < u1 + STEP_SAMPLE / 2; u += STEP_SAMPLE) {
    const y =
      floorAt?.(
        p0.x + b.ux * u,
        p0.z + b.uz * u,
        lerpCols(u, (k) => pts[k].lv),
      ) ?? nearestLv(u);
    const last = steps[steps.length - 1];
    if (last && Math.abs(last.y - y) < 0.03) last.b = Math.min(u1, u + STEP_SAMPLE / 2);
    else steps.push({ a: last ? last.b : u0, b: Math.min(u1, u + STEP_SAMPLE / 2), y });
  }
  // Degrau curto demais vira parte do vizinho mais baixo (o piso nunca fica acima do chão da física).
  for (let k = 0; k < steps.length;) {
    const st = steps[k];
    if (steps.length > 1 && st.b - st.a < 0.2) {
      const prev = steps[k - 1];
      const next = steps[k + 1];
      const into = !next || (prev && prev.y <= next.y) ? prev : next;
      into.a = Math.min(into.a, st.a);
      into.b = Math.max(into.b, st.b);
      into.y = Math.min(into.y, st.y);
      steps.splice(k, 1);
      if (k > 0) k--;
      continue;
    }
    k++;
  }
  const stepAt = (u: number) => steps.find((st) => u < st.b) ?? steps[steps.length - 1];
  /** Altura do piso do modelo: o degrau da física em u. */
  const deckY = (u: number) => stepAt(u).y + LIFT;
  /** Piso suavizado (média em 1,2 m): topo da mureta e do muro de fora acompanham a ponte sem degraus. */
  const smoothDeck = (u: number) => {
    let sum = 0;
    for (let q = -6; q <= 6; q++) sum += deckY(Math.min(u1, Math.max(u0, u + q * 0.1)));
    return sum / 13;
  };
  const deckUnder = (u: number) => deckY(u) - SLAB;

  // Vãos em arco: um no meio, ou um entre cada par de apoios quando há pilares. Cada arco é meia elipse com a
  // coroa (o alto do vão) ARCH_CROWN abaixo do piso mais baixo por cima dele, e um anel de aduelas em volta.
  const pillarW = (p: { radius: number }) => Math.max(0.9, p.radius * 0.75);
  const supports = [
    { u: 0, w: Math.max(0.6, total * 0.14) },
    ...b.pillars.map((p) => ({ u: s[p.at], w: pillarW(p) })).sort((p, q) => p.u - q.u),
    { u: total, w: Math.max(0.6, total * 0.14) },
  ];
  const arches: { c: number; a: number; rise: number; spring: number }[] = [];
  for (let k = 0; k < supports.length - 1; k++) {
    const u0 = supports[k].u + supports[k].w;
    const u1 = supports[k + 1].u - supports[k + 1].w;
    const a = (u1 - u0) / 2;
    if (a < 0.6) continue;
    const c = (u0 + u1) / 2;
    let crown = Infinity;
    for (let q = 0; q <= 10; q++) crown = Math.min(crown, deckUnder(u0 + ((u1 - u0) * q) / 10));
    crown -= ARCH_CROWN;
    const rise = Math.min(a * 0.95, 4);
    arches.push({ c, a, rise, spring: crown - rise });
  }
  const minUnder = Math.min(...steps.map((st) => st.y)) + LIFT - SLAB;
  /** Fundo dos apoios: abaixo do pé dos arcos e do piso (fica enterrado no chão ou na água). */
  const pierBottom = arches.length ? Math.min(...arches.map((a) => a.spring - 0.8)) : minUnder - 1.5;
  const curve = (u: number, grow: number) => {
    for (const A of arches) {
      const aa = A.a + grow;
      const du = u - A.c;
      if (Math.abs(du) < aa) return A.spring + (A.rise + grow) * Math.sqrt(1 - (du / aa) ** 2);
    }
    return null;
  };
  /** Fundo do corpo: o intradorso do arco no vão, o fundo dos apoios fora dele. */
  const coreBottom = (u: number) => curve(u, 0) ?? pierBottom;

  const wallT = b.parapet ? PARAPET_T : 0;
  const wallTop = (u: number) => (b.parapet ? smoothDeck(u) + PARAPET_H : deckY(u));

  // Miolo do corpo por coluna (fica atrás das pedras e aparece nas frestas) e as pedras do intradorso.
  for (let i = 0; i < n; i++) {
    const { back, front } = half(i);
    const cx = s[i] + (front - back) / 2;
    const hx = (front + back) / 2;
    const top = Math.min(deckY(cx - hx), deckY(cx + hx)) - 0.06;
    // Debaixo do vão o miolo para acima da abóbada (as pedras dela o cobrem); fora do vão desce até o fundo.
    const inArch = curve(cx - hx, 0) !== null || curve(cx + hx, 0) !== null;
    const vault = Math.max(coreBottom(cx - hx), coreBottom(cx + hx), coreBottom(cx)) + 0.12;
    const bottom = Math.min(top - 0.2, inArch ? vault : pierBottom);
    B.core(cx, (top + bottom) / 2, 0, hx, (top - bottom) / 2, R - 0.03);
    if (b.parapet)
      for (const side of [-1, 1]) {
        const yb = Math.min(deckY(cx - hx), deckY(cx + hx)) - 0.1;
        const yt = Math.min(wallTop(cx - hx), wallTop(cx + hx)) - 0.14;
        B.core(cx, (yt + yb) / 2, side * (R - wallT / 2), hx, (yt - yb) / 2, wallT / 2 - 0.03);
      }
  }

  // Piso: em cada degrau, blocos em fiadas desencontradas; entre um degrau e outro, um espelho de pedra virado para o
  // degrau mais baixo.
  const inner = R - wallT;
  for (let k = 0; k < steps.length; k++) {
    const st = steps[k];
    const y = st.y + LIFT;
    brickWall(
      B,
      st.a,
      st.b,
      () => inner,
      () => -inner,
      (u, v, d) => [u, y + d - 0.03, v],
      {
        rowH: 0.55,
        len: 0.8,
        domeK: 0.35,
        thick: 0.2,
        moss: 0,
        seamMoss: 0.4,
        wet: 0,
      },
    );
    const nx = steps[k + 1];
    if (!nx) continue;
    const hi = Math.max(st.y, nx.y) + LIFT;
    const lo = Math.min(st.y, nx.y) + LIFT;
    const face = nx.y > st.y ? -1 : 1;
    brickWall(
      B,
      -inner,
      inner,
      () => hi - 0.03,
      () => lo - 0.25,
      (u, v, d) => [st.b + face * d, v, u],
      {
        rowH: 2,
        len: 0.7,
        thick: 0.25,
        moss: 0,
        seamMoss: 0.3,
        wet: 0,
      },
    );
  }

  for (const side of [-1, 1]) {
    // Face de fora: um muro só, do alto da mureta até o anel do arco (ou até o fundo dos apoios).
    brickWall(
      B,
      u0,
      u1,
      wallTop,
      (u) => curve(u, ARCH_RING) ?? pierBottom,
      (u, v, d) => [u, v, side * (R + d)],
      {
        moss: 0.5,
      },
    );
    // Anel do arco: aduelas em cunha bem salientes, de alturas alternadas, com a pedra-chave mais alta no meio.
    for (const A of arches) {
      let m = Math.max(5, Math.round((Math.PI * (A.a + ARCH_RING / 2)) / 0.7));
      if (m % 2 === 0) m++;
      for (let k = 0; k < m; k++) {
        const at = (t: number, g: number): P2 => {
          const th = Math.PI * t;
          return [A.c - (A.a + g) * Math.cos(th), A.spring + (A.rise + g) * Math.sin(th)];
        };
        const g = k === (m - 1) / 2 ? ARCH_RING + 0.22 : ARCH_RING + (k % 2 ? 0.08 : 0);
        const poly = [at(k / m, 0), at((k + 1) / m, 0), at((k + 1) / m, g), at(k / m, g)];
        stoneSlab(B, poly, (u, v, d) => [u, v, side * (R + 0.09 + d)], B.pick(ARCH), 0.4, 0.4, {
          top: 0.4,
          seam: 0.15,
        });
      }
    }
    if (!b.parapet) continue;
    // Mureta: face de dentro, capa de pedras por cima e postes nas pontas.
    brickWall(
      B,
      u0,
      u1,
      wallTop,
      (u) => deckY(u) - 0.05,
      (u, v, d) => [u, v, side * (inner - d)],
      { moss: 0.4, wet: 0 },
    );
    // Capa: blocos inteiros seguindo a inclinação da mureta, encostados uns nos outros.
    for (let ua = u0; ua < u1 - 0.05;) {
      const ub = Math.min(u1, ua + 0.5 + B.rng() * 0.3);
      const ya = wallTop(ua);
      const yb = wallTop(ub);
      const hx = Math.hypot(ub - ua, yb - ya) / 2;
      B.stone(
        (ua + ub) / 2,
        (ya + yb) / 2 + 0.05,
        side * (R - wallT / 2),
        hx + 0.02,
        0.09,
        wallT / 2 + 0.05,
        B.pick([CAP, ...ARCH]),
        Math.atan2(yb - ya, ub - ua),
        B.rng() < 0.4 ? 0.6 : 0,
      );
      ua = ub;
    }
    for (const end of [u0 + 0.2, u1 - 0.2]) {
      const y = deckY(end);
      B.stone(end, y + (PARAPET_H + 0.2) / 2, side * (R - wallT / 2), 0.24, (PARAPET_H + 0.2) / 2, 0.24, B.pick(STONE));
      B.stone(end, y + PARAPET_H + 0.26, side * (R - wallT / 2), 0.3, 0.08, 0.3, CAP, 0, 0.5);
    }
  }

  // Abóbada: a parte de baixo do arco, em fiadas de pedras ao longo da curva (de um lado ao outro da ponte), e as
  // faces dos apoios abaixo do pé do arco.
  for (const A of arches) {
    const at = (t: number): P2 => {
      const th = Math.PI * t;
      return [A.c - A.a * Math.cos(th), A.spring + A.rise * Math.sin(th)];
    };
    // Comprimento do arco por amostras, para a fiada ter o mesmo tamanho em toda a curva.
    const N = 48;
    const lens = [0];
    for (let k = 1; k <= N; k++) {
      const p = at((k - 1) / N);
      const q = at(k / N);
      lens.push(lens[k - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]));
    }
    const L = lens[N];
    const tOf = (len: number) => {
      let k = 1;
      while (k < N && lens[k] < len) k++;
      return (k - 1 + (len - lens[k - 1]) / (lens[k] - lens[k - 1] || 1)) / N;
    };
    // place: u = distância ao longo da curva, v = de lado, d = para dentro do vão (para baixo/para o centro).
    const place: Place = (u, v, d) => {
      const t = Math.min(1, Math.max(0, tOf(Math.min(L, Math.max(0, u)))));
      const [x, y] = at(t);
      const th = Math.PI * t;
      // Normal para dentro da elipse (aponta para o centro do vão).
      const nx = A.rise * Math.cos(th);
      const ny = -A.a * Math.sin(th);
      const nl = Math.hypot(nx, ny) || 1;
      return [x + (nx / nl) * d, y + (ny / nl) * d, v];
    };
    brickWall(
      B,
      0,
      L,
      () => R + 0.02,
      () => -R - 0.02,
      place,
      { rowH: 0.55, len: 0.85, thick: 0.25, moss: 0, wet: 0 },
    );
    for (const [x, dir] of [
      [A.c - A.a, 1],
      [A.c + A.a, -1],
    ] as const)
      if (A.spring - pierBottom > 0.05)
        brickWall(
          B,
          -R,
          R,
          () => A.spring,
          () => pierBottom,
          (u, v, d) => [x + dir * d, v, u],
          { wet: 1 },
        );
  }

  // Pontas: parede até o fundo e rochas arredondadas amontoadas na base.
  for (const [x, dir] of [
    [u0, -1],
    [u1, 1],
  ] as const) {
    brickWall(
      B,
      -R,
      R,
      () => deckY(x) - 0.02,
      () => pierBottom,
      (u, v, d) => [x + dir * d, v, u],
      { wet: 1 },
    );
    // Pedras soltas em volta do pé da ponta: várias de tamanhos diferentes, meio enterradas.
    const count = 7 + Math.floor(B.rng() * 4);
    for (let k = 0; k < count; k++) {
      const r = 0.3 + B.rng() ** 1.5 * 0.55;
      const z = (B.rng() - 0.5) * 2.6 * R;
      const out = dir * (B.rng() * 0.9 - 0.15);
      rock(B, [x + out, pierBottom + r * 0.35 + B.rng() * 0.3, z], r);
    }
    // Rochas assentadas no chão da cabeceira: nos cantos e encostadas nas laterais, meio enterradas.
    const ground = deckY(x) - LIFT;
    const onGround = 5 + Math.floor(B.rng() * 3);
    for (let k = 0; k < onGround; k++) {
      const r = 0.22 + B.rng() ** 1.5 * 0.4;
      const z = (B.rng() < 0.5 ? -1 : 1) * (R + 0.05 + B.rng() * 0.45);
      rock(B, [x + dir * (0.4 - B.rng() * 1.4), ground - r * 0.2, z], r);
    }
  }

  // Pilares: miolo e as quatro faces até o fundo.
  for (const p of b.pillars) {
    const x0 = s[p.at];
    const w = Math.max(0.9, p.radius * 0.75);
    const top = pierBottom + 0.3;
    B.core(x0, (top + p.bottom) / 2, 0, w - 0.05, (top - p.bottom) / 2, w - 0.05);
    const faces: Place[] = [
      (u, v, d) => [x0 + u, v, w + d],
      (u, v, d) => [x0 + u, v, -w - d],
      (u, v, d) => [x0 + w + d, v, u],
      (u, v, d) => [x0 - w - d, v, u],
    ];
    for (const place of faces)
      brickWall(
        B,
        -w,
        w,
        () => top,
        () => p.bottom,
        place,
        { moss: 0.7, wet: 1 },
      );
  }

  // Duas malhas: a pedra e, presa nela, a madeira e o musgo. Descartar a de pedra leva as duas.
  const mesh = B.stoneGeo.toMesh(`prop-ponte-${b.group}`, scene, stoneMaterial(scene));
  const plain = B.plainGeo.toMesh(`prop-ponte-${b.group}-madeira`, scene, stoneMaterial(scene));
  plain.parent = mesh;
  mesh.position.set(p0.x, 0, p0.z);
  mesh.rotation.y = Math.atan2(-b.uz, b.ux);
  mesh.computeWorldMatrix(true);
  plain.computeWorldMatrix(true);
  mesh.freezeWorldMatrix();
  plain.freezeWorldMatrix();
  return mesh;
}

const built = new Map<string, { sig: string; mesh: Mesh }>();

/** Desenha (ou refaz, se mudou) cada ponte gravada (pedra, madeira ou suspensa) e apaga as que foram removidas. */
export function updateStoneBridges(scene: Scene, layout: LevelLayout): void {
  const seen = new Set<string>();
  const floorAt: FloorAt | undefined = layout.heightmap
    ? (x, z, near) => {
        let top = -Infinity;
        for (const sp of solidSpans(layout, x, z)) if (sp.hi <= near + 0.3 && sp.hi > top) top = sp.hi;
        return top > -Infinity ? top : undefined;
      }
    : undefined;
  const groundAt: GroundAt | undefined = layout.heightmap
    ? (x, z) => {
        const sp = solidSpans(layout, x, z);
        return sp.length ? sp[sp.length - 1].hi : undefined;
      }
    : undefined;
  for (const b of bridgesFromDug(layout.dug)) {
    seen.add(b.group);
    const sig = JSON.stringify(b);
    const cur = built.get(b.group);
    if (cur && cur.sig === sig && !cur.mesh.isDisposed() && cur.mesh.getScene() === scene) continue;
    cur?.mesh.dispose(false, false);
    const mesh = b.material === 'stone' ? buildBridge(scene, b, floorAt) : buildWoodBridge(scene, b, groundAt);
    built.set(b.group, { sig, mesh });
  }
  for (const [group, cur] of built) {
    if (seen.has(group)) continue;
    cur.mesh.dispose(false, false);
    built.delete(group);
  }
}
