// Teste do dano de queda (Camada 1): solta o boneco de várias alturas sobre chão plano e sobre água funda e mostra o
// dano que o servidor daria (fallDamage × vida máxima da Vanguarda). Rode com: npx tsx scripts/teste-queda.ts
import {
  applyInput,
  buildLayout,
  CLASS_DEFS,
  fallDamage,
  groundHeight,
  waterSurfaceAt,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';

const level = buildLayout(1, { deferRelief: true }) as LevelLayout;
const maxHp = CLASS_DEFS.vanguard.maxHp;

/** Solta o boneco `h` m acima do chão em (x, z) e devolve o dano do pouso. */
function drop(x: number, z: number, h: number) {
  const floor = Math.max(groundHeight(level, x, z), (waterSurfaceAt(level, x, z) ?? -Infinity) - 1.2);
  const s: MoveState = { x, y: floor + h, z, vy: 0, grounded: false, yaw: 0, pitch: 0 };
  for (let f = 0; f < 600; f++) {
    applyInput(
      s,
      { seq: f, forward: 0, right: 0, jump: false, sprint: false, yaw: 0, pitch: 0, dt: 1 / 60 } as PlayerInput,
      1 / 60,
      level,
    );
    if (s.landed) return { ...s.landed, hp: Math.round(fallDamage(s.landed) * maxHp) };
  }
  return null;
}

// Chão plano e seco perto do nascimento; água funda: primeiro ponto do mar com mais de 3 m de fundura.
const flat = { x: 0, z: 0 };
let deep: { x: number; z: number } | null = null;
for (let r = 50; r < 900 && !deep; r += 5)
  for (let a = 0; a < 64 && !deep; a++) {
    const x = Math.cos((a / 64) * Math.PI * 2) * r;
    const z = Math.sin((a / 64) * Math.PI * 2) * r;
    const w = waterSurfaceAt(level, x, z);
    if (w !== undefined && w - groundHeight(level, x, z) > 3) deep = { x, z };
  }

const expected: Record<number, [number, number]> = {
  3: [0, 0],
  4: [0, 0],
  6: [100, 250],
  12: [550, 800],
  25: [maxHp, maxHp],
};
let fail = 0;
for (const h of [3, 4, 6, 12, 25]) {
  const r = drop(flat.x, flat.z, h)!;
  const [lo, hi] = expected[h];
  const ok = r.hp >= lo && r.hp <= hi;
  if (!ok) fail++;
  console.log(
    `queda de ${h} m no chão: impacto ${r.speed.toFixed(1)} m/s, dano ${r.hp} de ${maxHp} ${ok ? 'OK' : `FALHA (esperado ${lo}–${hi})`}`,
  );
}
if (deep) {
  const r = drop(deep.x, deep.z, 12)!;
  if (r.hp > 0) fail++;
  console.log(
    `queda de 12 m na água funda (${deep.x.toFixed(0)}, ${deep.z.toFixed(0)}): fundura ${r.water.toFixed(2)} m, dano ${r.hp} ${r.hp === 0 ? 'OK' : 'FALHA'}`,
  );
} else console.log('sem água funda para testar');
console.log(fail ? `${fail} FALHA(S)` : 'Tudo OK.');
