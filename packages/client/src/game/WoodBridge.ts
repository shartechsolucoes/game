// Ponte de madeira (cavaletes, postes e corda) e ponte suspensa (pórticos, cordas de mão e tirantes) do editor,
// desenhadas como modelo low poly a partir das caixas gravadas (shared/stonework.ts, woodBridgeDug). A física é das
// caixas: o topo das tábuas é o topo do piso delas, então o que se vê é onde se pisa.
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { createRng, ROPE_GATE_OUT, WOOD_DECK_OVERLAP, type BridgeShape } from '@ambar/shared';
import { Boxes, Geo, STONE, rock, seedOf, stoneMaterial, type V3 } from './StoneKit.ts';

const c = (r: number, g: number, b: number) => new Color3(r, g, b);
// Madeira alaranjada e quente das referências (estilo cartoon), corda clara e ferragem cinza.
const PLANK = [c(0.8, 0.46, 0.22), c(0.76, 0.42, 0.19), c(0.84, 0.51, 0.25), c(0.72, 0.4, 0.18), c(0.82, 0.48, 0.2)];
const BEAM = [c(0.64, 0.35, 0.16), c(0.6, 0.32, 0.14)];
const POST = [c(0.74, 0.41, 0.19), c(0.7, 0.38, 0.17), c(0.77, 0.44, 0.2)];
const ROPE = [c(0.82, 0.72, 0.53), c(0.68, 0.58, 0.42)];
const METAL = c(0.6, 0.62, 0.64);
const METAL_DARK = c(0.3, 0.31, 0.33);
const NAIL = c(0.33, 0.25, 0.2);

/** O topo das tábuas fica este tanto acima do piso da física (não some no chão das pontas). */
const LIFT = 0.02;
const PLANK_T = 0.08;
/** Altura da corda de mão e do topo dos postes acima do piso (m). */
const RAIL_H = 1.0;
const POST_SPACING = 2.2;

type P2 = [number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Seção retangular w × h com os cantos chanfrados `ch` (8 lados: a madeira fica com a borda gasta). */
function rect(w: number, h: number, ch = Math.min(w, h) * 0.18): P2[] {
  const x = w / 2;
  const y = h / 2;
  return [
    [-x + ch, -y],
    [x - ch, -y],
    [x, -y + ch],
    [x, y - ch],
    [x - ch, y],
    [-x + ch, y],
    [-x, y - ch],
    [-x, -y + ch],
  ];
}

function circle(r: number, n: number): P2[] {
  return Array.from({ length: n }, (_, i) => [
    r * Math.cos((i / n) * Math.PI * 2),
    r * Math.sin((i / n) * Math.PI * 2),
  ]);
}

/**
 * Peça reta de `a` a `b` com a seção dada (x de lado, y para cima, em relação a `upRef`). `caps` fecha as pontas.
 * Cada face com cor chapada (low poly).
 */
function extrude(geo: Geo, a: V3, b: V3, sec: P2[], color: Color3, upRef: V3 = [0, 1, 0], caps = true, shade = 1) {
  const dir = norm(sub(b, a));
  let ref = upRef;
  if (Math.abs(dir[0] * ref[0] + dir[1] * ref[1] + dir[2] * ref[2]) > 0.95) ref = [1, 0, 0];
  const side = norm(cross(dir, ref));
  const up = cross(side, dir);
  const at = (o: V3, p: P2): V3 => [
    o[0] + side[0] * p[0] + up[0] * p[1],
    o[1] + side[1] * p[0] + up[1] * p[1],
    o[2] + side[2] * p[0] + up[2] * p[1],
  ];
  const A = sec.map((p) => at(a, p));
  const B = sec.map((p) => at(b, p));
  const mid: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  for (let i = 0; i < sec.length; i++) {
    const j = (i + 1) % sec.length;
    geo.face([A[i], A[j], B[j], B[i]], mid, color, shade);
  }
  if (caps) {
    geo.face(A, mid, color, shade);
    geo.face(B, mid, color, shade);
  }
}

/** Corda pela linha de pontos: gomos curtos de dois tons alternados (parece trançada). */
function rope(geo: Geo, pts: V3[], r: number) {
  const sec = circle(r, 6);
  let k = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(...sub(b, a));
    const m = Math.max(1, Math.round(len / 0.22));
    for (let q = 0; q < m; q++) {
      const t0 = q / m;
      const t1 = (q + 1) / m + 0.02;
      const p0: V3 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, a[2] + (b[2] - a[2]) * t0];
      const p1: V3 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, a[2] + (b[2] - a[2]) * t1];
      extrude(geo, p0, p1, sec, ROPE[k++ % 2], [0, 1, 0], false);
    }
  }
}

/** Corda caída entre dois pontos (parábola com `sag` m no meio). */
function swag(a: V3, b: V3, sag: number, n = 8): V3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  });
}

/** Parafuso de cabeça redonda com arruela, saindo da face em `p` na direção `out`. */
function bolt(geo: Geo, p: V3, out: V3, r = 0.05) {
  const e: V3 = [p[0] + out[0] * 0.025, p[1] + out[1] * 0.025, p[2] + out[2] * 0.025];
  extrude(geo, p, e, circle(r, 8), METAL);
  const f: V3 = [e[0] + out[0] * 0.025, e[1] + out[1] * 0.025, e[2] + out[2] * 0.025];
  extrude(geo, e, f, circle(r * 0.55, 6), METAL_DARK);
}

/** Cabeça de prego: um quadradinho escuro rente ao topo da tábua. */
function nail(geo: Geo, u: number, y: number, v: number, k: number) {
  const h = 0.022;
  const lift = 0.004;
  const pts: V3[] = [
    [u - h, y + lift - k * h, v - h],
    [u + h, y + lift + k * h, v - h],
    [u + h, y + lift + k * h, v + h],
    [u - h, y + lift - k * h, v + h],
  ];
  geo.face(pts, [u, y - 1, v], NAIL, 1);
}

/** Chão (topo da rocha) no ponto do mundo, ou undefined sem mapa. */
export type GroundAt = (x: number, z: number) => number | undefined;

export function buildWoodBridge(scene: Scene, b: BridgeShape, groundAt?: GroundAt): Mesh {
  const B = new Boxes(createRng(seedOf(b.group)));
  const wood = B.plainGeo;
  const rnd = B.rng;
  const R = b.halfWidth;
  const p0 = b.pts[0];
  // Caixas do piso no sistema da ponte: u ao longo (a partir do centro da primeira), topo e inclinação.
  const deck = b.pts.map((p) => ({
    u: (p.x - p0.x) * b.ux + (p.z - p0.z) * b.uz,
    lv: p.lv,
    k: p.k ?? 0,
    hl: p.hl ?? 0.25,
  }));
  const uStart = deck[0].u - deck[0].hl;
  const uEnd = deck[deck.length - 1].u + deck[deck.length - 1].hl;
  /** Pontas de verdade (A e B): as caixas das pontas entram WOOD_DECK_OVERLAP na terra. */
  const uA = uStart + WOOD_DECK_OVERLAP;
  const uB = uEnd - WOOD_DECK_OVERLAP;
  let cursor = 0;
  /** Topo do piso da física em u (o mais alto das caixas que cobrem u). */
  const deckY = (u: number): number => {
    const x = Math.min(uEnd, Math.max(uStart, u));
    while (cursor > 0 && deck[cursor].u - deck[cursor].hl > x) cursor--;
    while (cursor < deck.length - 1 && deck[cursor].u + deck[cursor].hl < x) cursor++;
    let y = -Infinity;
    for (let i = Math.max(0, cursor - 1); i <= Math.min(deck.length - 1, cursor + 1); i++) {
      const d = deck[i];
      if (Math.abs(x - d.u) <= d.hl + 1e-6) y = Math.max(y, d.lv + d.k * (x - d.u));
    }
    return y > -Infinity ? y : deck[cursor].lv;
  };
  const slopeAt = (u: number) => (deckY(u + 0.05) - deckY(u - 0.05)) / 0.1;
  /** Ponto do mundo para (u, v) da ponte. */
  const world = (u: number, v: number) => ({ x: p0.x + b.ux * u - b.uz * v, z: p0.z + b.uz * u + b.ux * v });
  const ground = (u: number, v: number, fallback: number) => {
    const w = world(u, v);
    return groundAt?.(w.x, w.z) ?? fallback;
  };
  const rope_ = b.material === 'rope';

  // Tábuas atravessadas, com uma fresta entre elas, pontas desencontradas e um leve giro; pregos sobre as vigas.
  const pitch = rope_ ? 0.32 : 0.31;
  const plankW = rope_ ? 0.26 : 0.28;
  const stringerV = rope_ ? [-(R - 0.2), R - 0.2] : R > 1.2 ? [-(R - 0.12), 0, R - 0.12] : [-(R - 0.12), R - 0.12];
  for (let u = uStart + pitch / 2; u < uEnd - plankW / 2 + 1e-6; u += pitch) {
    const k = slopeAt(u);
    const y = deckY(u) + LIFT - PLANK_T / 2;
    const up = norm([-k, 1, 0]);
    const skew = (rnd() - 0.5) * 0.05;
    const l0 = R + (rnd() - 0.4) * 0.08;
    const l1 = R + (rnd() - 0.4) * 0.08;
    const color = B.pick(PLANK);
    extrude(
      wood,
      [u - skew, y, -l0],
      [u + skew, y, l1],
      rect(plankW, PLANK_T, 0.02),
      color,
      up,
      true,
      0.92 + rnd() * 0.16,
    );
    for (const v of stringerV) {
      const t = (v + l0) / (l0 + l1);
      const uu = u - skew + 2 * skew * t;
      nail(wood, uu - 0.07, y + PLANK_T / 2 - 0.07 * k, v, k);
      nail(wood, uu + 0.07, y + PLANK_T / 2 + 0.07 * k, v, k);
    }
  }

  // Vigas debaixo das tábuas: um trecho por caixa do piso (as retas seguidas viram um trecho só).
  const runs: { u0: number; u1: number; y0: number; y1: number }[] = [];
  for (const d of deck) {
    const u0 = Math.max(uStart, d.u - d.hl);
    const u1 = Math.min(uEnd, d.u + d.hl);
    const y0 = d.lv + d.k * (u0 - d.u);
    const y1 = d.lv + d.k * (u1 - d.u);
    const last = runs[runs.length - 1];
    if (last && Math.abs((last.y1 - last.y0) / (last.u1 - last.u0) - d.k) < 0.002 && Math.abs(last.u1 - u0) < 0.05)
      Object.assign(last, { u1, y1 });
    else runs.push({ u0, u1, y0, y1 });
  }
  const beamH = rope_ ? 0.12 : 0.22;
  const beamW = rope_ ? 0.1 : 0.16;
  for (const v of stringerV)
    for (const r of runs) {
      const dy = LIFT - PLANK_T - beamH / 2 + 0.005;
      extrude(wood, [r.u0, r.y0 + dy, v], [r.u1, r.y1 + dy, v], rect(beamW, beamH), B.pick(BEAM));
    }

  if (!rope_) {
    // Travessas nas pontas, assentadas no chão debaixo do piso, com pedras em volta.
    for (const [u, dir] of [
      [uA, -1],
      [uB, 1],
    ] as const) {
      const y = deckY(u) + LIFT - PLANK_T - beamH - 0.13;
      extrude(wood, [u, y, -R - 0.25], [u, y, R + 0.25], rect(0.28, 0.26), B.pick(BEAM));
      for (const side of [-1, 1]) {
        const v = side * (R + 0.35 + rnd() * 0.3);
        rock(B, [u + dir * (0.2 + rnd() * 0.6), ground(u, v, y) - 0.05, v], 0.25 + rnd() * 0.2);
      }
    }

    // Pernas: poste até o chão, travessa debaixo das vigas e, nas altas, mão-francesa em X entre o par.
    const pairs = new Map<number, { u: number; side: number; bottom: number }[]>();
    for (const l of b.legs ?? []) {
      const key = Math.round(l.u * 10);
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key)!.push(l);
    }
    for (const legs of pairs.values()) {
      const u = legs[0].u;
      const top = deckY(u) + LIFT - PLANK_T - beamH;
      for (const l of legs) {
        extrude(wood, [u, l.bottom + 0.2, l.side], [u, top, l.side], rect(0.24, 0.24), B.pick(POST));
        B.stone(u, l.bottom + 0.22, l.side, 0.22, 0.14, 0.22, B.pick(STONE));
        bolt(wood, [u, top - 0.25, l.side + Math.sign(l.side) * 0.12], [0, 0, Math.sign(l.side)]);
      }
      const cap = top - 0.13;
      extrude(wood, [u, cap, -R - 0.12], [u, cap, R + 0.12], rect(0.2, 0.24), B.pick(BEAM), [0, 1, 0]);
      if (legs.length === 2) {
        const bottom = Math.max(legs[0].bottom, legs[1].bottom) + 0.4;
        const v = Math.abs(legs[0].side);
        if (cap - bottom > 1.6) {
          const hi = cap - 0.35;
          const lo = Math.max(bottom, hi - 2.6);
          extrude(wood, [u + 0.16, hi, -v], [u + 0.16, lo, v], rect(0.1, 0.14), B.pick(BEAM), [1, 0, 0]);
          extrude(wood, [u - 0.16, hi, v], [u - 0.16, lo, -v], rect(0.1, 0.14), B.pick(BEAM), [1, 0, 0]);
          extrude(wood, [u, lo, -v - 0.1], [u, lo, v + 0.1], rect(0.14, 0.16), B.pick(BEAM));
        }
      }
    }

    if (b.parapet) {
      // Postes do lado de fora das vigas de beira, com tampa, parafusos e a corda caída de um topo ao outro.
      const span = uB - uA;
      const m = Math.max(1, Math.round(span / POST_SPACING));
      const tops: Record<number, V3[]> = { [-1]: [], [1]: [] };
      for (let j = 0; j <= m; j++) {
        const u = uA + 0.12 + ((span - 0.24) * j) / m;
        const y = deckY(u);
        for (const side of [-1, 1]) {
          const v = side * (R + 0.1);
          const yTop = y + RAIL_H + 0.05;
          extrude(wood, [u, y - 0.42, v], [u, yTop, v], rect(0.2, 0.2), B.pick(POST), [1, 0, 0]);
          extrude(wood, [u, yTop - 0.02, v], [u, yTop + 0.06, v], rect(0.25, 0.25, 0.04), B.pick(POST), [1, 0, 0]);
          const out: V3 = [0, 0, side];
          bolt(wood, [u, y - 0.2, v + side * 0.1], out);
          bolt(wood, [u, yTop - 0.1, v + side * 0.1], out, 0.04);
          tops[side].push([u, yTop - 0.1, v + side * 0.13]);
        }
      }
      for (const side of [-1, 1]) {
        const t = tops[side];
        for (let j = 0; j < t.length - 1; j++) rope(wood, swag(t[j], t[j + 1], 0.12), 0.03);
      }
    }
  } else {
    // Ponte suspensa: pórticos nas pontas, cordas de mão, tirantes verticais com nós, corda na beira do piso e amarras
    // dos pórticos até estacas no chão.
    const gates = [
      { u: uA - ROPE_GATE_OUT, dir: -1 },
      { u: uB + ROPE_GATE_OUT, dir: 1 },
    ];
    const postV = R + 0.2;
    const GATE_H = 2.55;
    const handY = (u: number) => deckY(Math.min(uB, Math.max(uA, u))) + RAIL_H + 0.05;
    for (const g of gates) {
      const gy = deckY(g.dir < 0 ? uA : uB) - 0.05;
      for (const side of [-1, 1]) {
        const v = side * postV;
        extrude(wood, [g.u, gy - 0.3, v], [g.u, gy + GATE_H, v], rect(0.34, 0.34, 0.05), B.pick(POST), [1, 0, 0]);
        B.stone(g.u, gy + 0.08, v, 0.3, 0.16, 0.3, B.pick(STONE));
        // Parafusos na frente do poste: no alto (viga) e na altura da corda de mão.
        for (const face of [-1, 1]) {
          bolt(wood, [g.u + face * 0.17, gy + GATE_H - 0.45, v], [face, 0, 0], 0.06);
          bolt(wood, [g.u + face * 0.17, handY(g.u), v], [face, 0, 0], 0.05);
        }
        // Mão-francesa entre o poste e a viga de baixo, do lado de dentro.
        // Vai da face de dentro do poste até a face de baixo da viga de baixo (centro em GATE_H - 0,2).
        extrude(
          wood,
          [g.u, gy + GATE_H - 0.95, v - side * 0.15],
          [g.u, gy + GATE_H - 0.27, v - side * 0.72],
          rect(0.14, 0.16),
          B.pick(BEAM),
          [1, 0, 0],
        );
        // Amarra: do alto do poste para fora e para baixo, até uma estaca.
        const su = g.u + g.dir * 2.2;
        const sv = v + side * 0.5;
        const sy = ground(su, sv, gy - 0.5);
        extrude(wood, [su, sy - 0.15, sv], [su, sy + 0.4, sv], rect(0.12, 0.12), B.pick(BEAM), [1, 0, 0]);
        rope(wood, swag([g.u + g.dir * 0.18, gy + GATE_H - 0.3, v], [su, sy + 0.32, sv], 0.15, 10), 0.03);
      }
      // Viga de cima com as pontas para fora, e uma de baixo entre os postes.
      const ly = gy + GATE_H + 0.15;
      extrude(wood, [g.u, ly, -postV - 0.5], [g.u, ly, postV + 0.5], rect(0.38, 0.3, 0.05), B.pick(POST));
      extrude(wood, [g.u, ly - 0.35, -postV], [g.u, ly - 0.35, postV], rect(0.24, 0.2), B.pick(BEAM));
      for (const face of [-1, 1])
        for (const side of [-1, 1]) bolt(wood, [g.u + face * 0.19, ly, side * postV], [face, 0, 0], 0.06);
    }
    for (const side of [-1, 1]) {
      const v = side * (R + 0.03);
      // Corda de mão: de pórtico a pórtico, seguindo o piso (que já cede no meio).
      const hand: V3[] = [];
      for (let u = gates[0].u; u < gates[1].u; u += 0.5) hand.push([u, handY(u), side * (postV - 0.05)]);
      hand.push([gates[1].u, handY(gates[1].u), side * (postV - 0.05)]);
      // Entre o pórtico e a ponta do piso, a corda vai do poste para a beira.
      const handAt = (u: number): V3 => [u, handY(u), u < uA || u > uB ? side * (postV - 0.05) : v];
      rope(
        wood,
        hand.map((p) => handAt(p[0])),
        0.035,
      );
      // Corda na beira do piso.
      const edge: V3[] = [];
      for (let u = uA - 0.1; u < uB + 0.1; u += 0.5) edge.push([u, deckY(u) - 0.02, v]);
      edge.push([uB + 0.1, deckY(uB) - 0.02, v]);
      rope(wood, edge, 0.03);
      // Tirantes verticais com um nó em cima e outro embaixo.
      for (let u = uA + 0.25; u < uB - 0.1; u += 0.5) {
        const yb = deckY(u) - 0.02;
        const yt = handY(u);
        extrude(wood, [u, yb, v], [u, yt, v], circle(0.018, 5), ROPE[1], [1, 0, 0], false);
        for (const y of [yb, yt])
          extrude(wood, [u, y - 0.04, v], [u, y + 0.04, v], circle(0.05, 6), ROPE[0], [1, 0, 0]);
      }
    }
  }

  // Duas malhas: a madeira (com corda e ferragem) e, presa nela, as pedras.
  const mesh = wood.toMesh(`prop-ponte-${b.group}`, scene, stoneMaterial(scene));
  const stones = B.stoneGeo.pos.length
    ? B.stoneGeo.toMesh(`prop-ponte-${b.group}-pedra`, scene, stoneMaterial(scene))
    : null;
  if (stones) stones.parent = mesh;
  mesh.position.set(p0.x, 0, p0.z);
  mesh.rotation.y = Math.atan2(-b.uz, b.ux);
  mesh.computeWorldMatrix(true);
  mesh.freezeWorldMatrix();
  if (stones) {
    stones.computeWorldMatrix(true);
    stones.freezeWorldMatrix();
  }
  return mesh;
}
