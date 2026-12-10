// Física de movimento compartilhada.
// O servidor usa para decidir a posição real; o cliente usa para prever o próprio
// movimento sem esperar a rede. Por ser o mesmo código, a previsão bate com o servidor.

import {
  BACKWARD_SPEED_MULTIPLIER,
  SLIDE_MAX_SPEED,
  EDGE_SLIP_SPEED,
  EDGE_UNSUPPORTED,
  SLIDE_SLOPE,
  SLIDE_SPEED,
  FALL_GRAVITY_MULTIPLIER,
  FALL_DAMAGE_LETHAL_SPEED,
  FALL_DAMAGE_MIN_SPEED,
  FALL_WATER_SAFE_DEPTH,
  GRAVITY,
  STRAFE_SPEED_MULTIPLIER,
  GRID_CELL,
  JUMP_VELOCITY,
  MANTLE_MAX_HEIGHT,
  MANTLE_REACH,
  MANTLE_GRAB_SPEED,
  MAX_INPUT_DT,
  MAX_PITCH,
  MAX_WALK_SLOPE,
  PLAYER_RADIUS,
  SPRINT_SPEED,
  WALK_SPEED,
  PIECE_SHAPES,
  PLAYER_HEIGHT,
  CROUCH_HEIGHT,
  CROUCH_EYE_HEIGHT,
  PLAYER_EYE_HEIGHT,
  CROUCH_SPEED_MULTIPLIER,
  HEAD_CLEARANCE,
  TUNNEL_HALF_WIDTH,
  TUNNEL_HEIGHT,
  WATER_DEEP_SPEED,
  WATER_FULL_DRAG_DEPTH,
  WATER_GRAVITY_MULTIPLIER,
  WATER_JUMP_MIN_DEPTH,
  WATER_JUMP_MULTIPLIER,
  WATER_SHALLOW_SPEED,
  WATER_SINK_DRAG,
  LAVA_LIQUID_DEPTH,
  SWIM_FLOAT_DEPTH,
  type PieceBox,
} from './constants.ts';
import { cellKey, worldToCell } from './level.ts';
import {
  bodyBlocked,
  caveCeiling,
  groundHeight,
  isBlockedGround,
  isUnderground,
  rockInBody,
  tunnelAt,
  tunnelLocal,
  walkFloor,
  climbFloor,
  pointSolid,
} from './terrain.ts';
import { waterCurrentAt, waterSurfaceAt } from './water.ts';
import { lavaAt } from './biomes.ts';
import type { CircleCollider, LevelLayout, PlacedPiece } from './level.ts';
import type { PlayerInput } from './messages.ts';

export interface MoveState {
  x: number;
  y: number;
  z: number;
  vy: number;
  grounded: boolean;
  yaw: number;
  pitch: number;
  /** Agachado (corpo de CROUCH_HEIGHT). Sem o campo, em pé. */
  crouching?: boolean;
  /**
   * Pouso no último applyInput: velocidade de queda (m/s) e fundura da água (m) onde pousou. Só existe no passo em que
   * o jogador voltou ao chão; o servidor usa para o dano de queda (fallDamage). Não é estado: não vai para a rede.
   */
  landed?: { speed: number; water: number };
}

/**
 * Fração da vida máxima (0 a 1) que uma queda tira: nada até FALL_DAMAGE_MIN_SPEED, a vida inteira em
 * FALL_DAMAGE_LETHAL_SPEED, em linha reta entre as duas. Água no pouso amortece (funda, de FALL_WATER_SAFE_DEPTH, zera).
 */
export function fallDamage(landed: { speed: number; water: number }): number {
  const hit = (landed.speed - FALL_DAMAGE_MIN_SPEED) / (FALL_DAMAGE_LETHAL_SPEED - FALL_DAMAGE_MIN_SPEED);
  const cushion = Math.max(0, 1 - landed.water / FALL_WATER_SAFE_DEPTH);
  return clamp(hit, 0, 1) * cushion;
}

/** Altura do corpo agora: agachado ou em pé. */
export function bodyHeight(s: Pick<MoveState, 'crouching'>): number {
  return s.crouching ? CROUCH_HEIGHT : PLAYER_HEIGHT;
}

/** Altura dos olhos agora: agachado ou em pé. */
export function eyeHeight(s: Pick<MoveState, 'crouching'>): number {
  return s.crouching ? CROUCH_EYE_HEIGHT : PLAYER_EYE_HEIGHT;
}

/** Degrau que o jogador sobe andando (m). Acima disso, só pulando. */
export const STEP_HEIGHT = 0.6;
/** Trecho à frente (m, uma célula do mapa) usado para medir a inclinação média ao subir. */
const CLIMB_LOOKAHEAD = 0.75;
/** Subida (m) num passo que passa sem conferir o topo do degrau: ondulação do chão. */
const STEP_TOP_FREE = 0.05;
/** Distância (m) entre os pontos do corpo testados contra a rocha (bodyInsideRock). */
const BODY_PROBE_STEP = 0.25;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
/** A de menor módulo entre duas inclinações com o mesmo sinal; 0 se elas discordam (crista ou fundo de vale). */
/** A de menor módulo entre duas inclinações com o mesmo sinal; 0 se elas discordam (crista ou fundo de vale). */
const minmod = (a: number, b: number) => (a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b);

/**
 * Aplica um passo de input ao estado (altera `s`). `dt` já deve estar validado.
 */
export function applyInput(s: MoveState, input: PlayerInput, dt: number, level: LevelLayout): void {
  const step = clamp(dt, 0, MAX_INPUT_DT);
  s.landed = undefined;
  const wasGrounded = s.grounded;

  let forward = clamp(input.forward, -1, 1);
  let right = clamp(input.right, -1, 1);
  const len = Math.hypot(forward, right);
  if (len > 1) {
    forward /= len;
    right /= len;
  }

  s.yaw = input.yaw % (Math.PI * 2);
  s.pitch = clamp(input.pitch, -MAX_PITCH, MAX_PITCH);
  // Agachar: segurando a tecla. Ao soltar, só levanta se houver espaço para o corpo inteiro em cima.
  if (input.crouch) s.crouching = true;
  else if (s.crouching && canStand(s, level)) s.crouching = false;
  const crouching = !!s.crouching;

  // Babylon usa sistema de mão esquerda: yaw 0 olha para +Z, direita é +X.
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  // Sprint só vale andando para a frente; costas e lateral pura são mais lentos.
  const directional =
    forward < 0 ? BACKWARD_SPEED_MULTIPLIER : forward === 0 && right !== 0 ? STRAFE_SPEED_MULTIPLIER : 1;
  const depth = waterDepth(s, level);
  const drag =
    depth > 0
      ? WATER_SHALLOW_SPEED + (WATER_DEEP_SPEED - WATER_SHALLOW_SPEED) * Math.min(1, depth / WATER_FULL_DRAG_DEPTH)
      : 1;
  const speed = crouching
    ? WALK_SPEED * CROUCH_SPEED_MULTIPLIER * directional * drag
    : (input.sprint && forward > 0 ? SPRINT_SPEED : WALK_SPEED) * directional * drag;
  let dx = (sin * forward + cos * right) * speed * step;
  let dz = (cos * forward - sin * right) * speed * step;
  // A correnteza leva quem está na água, mesmo parado.
  const current = depth > 0 ? waterCurrentAt(level, s.x, s.z) : null;
  if (current) {
    dx += current.x * step;
    dz += current.z * step;
  }
  // Escorrega em encosta íngreme: quanto mais inclinado o chão, mais rápido desce (só no chão, fora da água).
  let edge: [number, number] | null = null;
  // Chão mais íngreme que MAX_WALK_SLOPE: escorrega e não pula (pular seguido subia o paredão aos saltos).
  let steep = false;
  if (level.heightmap && s.grounded && depth <= 0) {
    const e = 0.75; // uma célula do mapa: amostra curta lia cada ressalto da rocha como encosta íngreme
    // Inclinação de cada lado, ficando com a menor (minmod): na beira de uma ponte ou paredão um lado é o chão plano
    // e o outro o fundo lá embaixo, e a diferença centrada lia isso como encosta íngreme e puxava o boneco para fora
    // da beira a cada quadro (tremia encostado na borda). Em rampa contínua os dois lados batem e ele escorrega igual.
    // O chão de cada amostra é o topo real da rocha (climbFloor; walkFloor para em 0,3 m acima dos pés e a encosta de
    // rocha criada nunca parecia íngreme). Topo acima da cabeça é parede, não encosta: a parede de uma caverna cavada é
    // coluna da montanha com "chão" lá no topo, e com um buraco do outro lado isso arrastava o boneco de lado a 9 m/s.
    const f0 = walkFloor(level, s.x, s.z, s.y);
    // Em pé no relevo natural (fora de caverna e de rocha criada), a amostra alta é a própria encosta: um paredão de
    // inclinação acima de ~2,4 sobe mais que o corpo em 0,75 m, e trocá-la por f0 zerava a inclinação (minmod). O
    // boneco ficava parado no paredão e subia por ele andando de lado ou pulando.
    const natural = Math.abs(f0 - groundHeight(level, s.x, s.z)) < 0.3;
    const fl = (x: number, z: number) => {
      const f = climbFloor(level, x, z, s.y);
      return !natural && f > s.y + PLAYER_HEIGHT ? f0 : f;
    };
    const gx = minmod(fl(s.x + e, s.z) - f0, f0 - fl(s.x - e, s.z)) / e;
    const gz = minmod(fl(s.x, s.z + e) - f0, f0 - fl(s.x, s.z - e)) / e;
    const slope = Math.hypot(gx, gz);
    // Só no relevo natural: escadas e rampas de rocha criada leem degraus inteiros na amostra de 0,75 m.
    steep = natural && slope > MAX_WALK_SLOPE && slope < 20;
    if (steep) {
      // Encosta íngreme: o passo pedido não sobe. Tira a parte morro acima (fica o lado e a descida), senão correndo na
      // diagonal o boneco vencia o escorregão e subia o paredão.
      const up = (dx * gx + dz * gz) / slope;
      if (up > 0) {
        dx -= (gx / slope) * up;
        dz -= (gz / slope) * up;
      }
    }
    // Na beira sem apoio vale o escorregão para fora (abaixo, fora de limitClimb); o de encosta seria barrado pelo mar.
    edge = edgeSlip(s, level, f0);
    if (!edge && slope > SLIDE_SLOPE && slope < 20) {
      const v = Math.min(SLIDE_MAX_SPEED, (slope - SLIDE_SLOPE) * SLIDE_SPEED) * step;
      dx -= (gx / slope) * v;
      dz -= (gz / slope) * v;
    }
  }
  if (level.heightmap) [dx, dz] = limitClimb(s, dx, dz, level);
  s.x += dx;
  s.z += dz;
  // Quase todo o corpo fora do apoio (ponta de rocha, beira estreita): escorrega para fora, mesmo para a água funda.
  // Passa por fora de limitClimb, senão o mar fundo (parede para quem anda) segurava o boneco flutuando na ponta.
  if (edge) {
    s.x += edge[0] * EDGE_SLIP_SPEED * step;
    s.z += edge[1] * EDGE_SLIP_SPEED * step;
  }
  if (level.heightmap) pushOutOfRock(s, level);

  // Escalar borda baixa: pulo + frente encostado numa borda de até MANTLE_MAX_HEIGHT sobe para cima dela. Só no alto do
  // pulo (ou caindo): pula, agarra a beira, sobe. No chão escalava várias bordas seguidas em poucos quadros e a câmera
  // pulava quase 2 m.
  const mantled =
    input.jump &&
    forward > 0 &&
    !crouching &&
    // No chão só quando o teto barra o pulo (debaixo da saliência da própria borda).
    (s.grounded
      ? caveCeiling(level, s.x, s.z, s.y, PLAYER_RADIUS * 0.7) < s.y + bodyHeight(s) + HEAD_CLEARANCE + 0.3
      : s.vy < MANTLE_GRAB_SPEED) &&
    !!level.heightmap &&
    tryMantle(s, sin, cos, level);
  if (!mantled && input.jump && s.grounded && !crouching && !steep) {
    s.vy = JUMP_VELOCITY * (depth > WATER_JUMP_MIN_DEPTH ? WATER_JUMP_MULTIPLIER : 1);
    s.grounded = false;
  }
  s.vy += GRAVITY * (s.vy < 0 ? FALL_GRAVITY_MULTIPLIER : 1) * (depth > 0 ? WATER_GRAVITY_MULTIPLIER : 1) * step;
  if (depth > 0 && s.vy < 0) s.vy *= Math.max(0, 1 - WATER_SINK_DRAG * step);
  const prevY = s.y;
  s.y += s.vy * step;
  if (s.y > prevY) pieceCeiling(s, level, prevY);
  // Teto do túnel: o pulo para na rocha.
  const tunnel = tunnelAt(level, s.x, s.z, s.y);
  const height = bodyHeight(s);
  if (tunnel && s.y + height > tunnel.y + TUNNEL_HEIGHT) {
    s.y = tunnel.y + TUNNEL_HEIGHT - height;
    if (s.vy > 0) s.vy = 0;
  }
  // Teto de caverna cavada no editor: a cabeça bate na rocha e o pulo para (senão ela entrava no teto, a câmera via o
  // mapa por dentro e, em teto fino, o boneco passava para cima dele).
  if (s.y > prevY) {
    const ceiling = caveCeiling(level, s.x, s.z, prevY, PLAYER_RADIUS * 0.7);
    if (s.y + height + HEAD_CLEARANCE > ceiling) {
      s.y = Math.max(prevY, ceiling - height - HEAD_CLEARANCE);
      if (s.vy > 0) s.vy = 0;
    }
  }
  resolveCollisions(s, level);

  // Chão com colinas e o topo de pedras (e pilhas) em que o jogador pode pisar. Descendo, não "voa".
  const floor = standingHeight(s, level);
  if (s.y <= floor || (s.grounded && s.vy <= 0 && s.y - floor < 0.35)) {
    if (!wasGrounded && s.vy < 0) {
      s.y = floor;
      s.landed = { speed: -s.vy, water: waterDepth(s, level) };
    }
    s.y = floor;
    s.vy = 0;
    s.grounded = true;
  } else {
    // Saiu do chão sem pular (beira, escorregão de paredão): no ar. Senão seguia "no chão" caindo e pulava no ar,
    // subindo o paredão aos saltos.
    s.grounded = false;
  }
  // Depois do chão: ajustar a altura dos pés pode deixar a cabeça dentro de rocha de cima.
  if (level.heightmap) pushOutOfRock(s, level);
}

/**
 * Verdadeiro se o corpo em pé cabe onde o jogador está: sem teto de caverna, de túnel ou de peça abaixo da cabeça.
 * Agachado embaixo de algo baixo, soltar a tecla não levanta (senão a cabeça entrava na rocha).
 */
function canStand(s: MoveState, level: LevelLayout): boolean {
  const tunnel = tunnelAt(level, s.x, s.z, s.y);
  if (tunnel && s.y + PLAYER_HEIGHT > tunnel.y + TUNNEL_HEIGHT) return false;
  if (caveCeiling(level, s.x, s.z, s.y, PLAYER_RADIUS * 0.7) < s.y + PLAYER_HEIGHT) return false;
  for (const p of level.pieces ?? []) {
    for (const b of pieceBoxes(p)) {
      const bottom = p.y + b.bottom;
      if (bottom <= s.y + STEP_HEIGHT || bottom >= s.y + PLAYER_HEIGHT) continue;
      const { lx, lz } = boxLocal(p, b, s.x, s.z);
      if (Math.abs(lx) < b.halfW + PLAYER_RADIUS && Math.abs(lz) < b.halfD + PLAYER_RADIUS) return false;
    }
  }
  return true;
}

/** Quanto (m) os pés estão abaixo da superfície; 0 fora da água e em cima de ponte, peça ou túnel. */
function waterDepth(s: MoveState, level: LevelLayout): number {
  if (isUnderground(level, s.x, s.z, s.y)) return 0; // na Subterra não chega a água da ilha
  // Lava (máscara do mapa): líquida como a água, com a superfície LAVA_LIQUID_DEPTH acima do chão.
  if (level.lavaMask && lavaAt(s.x, s.z) > 0) {
    const top = groundHeight(level, s.x, s.z) + LAVA_LIQUID_DEPTH;
    if (s.y <= top) return top - s.y;
  }
  const surface = waterSurfaceAt(level, s.x, s.z);
  if (surface === undefined || s.y > surface || tunnelAt(level, s.x, s.z, s.y)) return 0;
  return surface - s.y;
}

/**
 * Em terreno de mapa de alturas, encostas íngremes são parede: corta (ou desliza ao longo de) o deslocamento
 * que subiria mais que MAX_WALK_SLOPE. Descer é sempre livre. No ar, não dá para entrar no chão.
 */
/**
 * Pontos do corpo que não podem estar dentro de rocha: logo acima do degrau, meio e cabeça. O de baixo fica acima de
 * STEP_HEIGHT, a mesma regra de limitClimb: com ele a 0,3 m, um degrau de 0,3 a 0,6 m era "andável" para limitClimb e
 * "dentro da rocha" para o empurrão, e o boneco ia e voltava no pé do degrau (o chão sobe no fim do passo).
 */
function bodyInsideRock(s: MoveState, level: LevelLayout): boolean {
  const h = bodyHeight(s);
  // A cada BODY_PROBE_STEP até a cabeça: com só três pontos (0,65, 0,9 e 1,7 m), uma laje de rocha criada entre 0,9 e
  // 1,7 m passava pelo meio deles e o corpo ficava dentro dela.
  // Nas colunas editadas, a faixa inteira (mesma conta de bodyBlocked em limitClimb): laje mais fina que o passo dos
  // pontos também conta, senão o boneco ficava preso dentro dela sem ser empurrado.
  if (rockInBody(level, s.x, s.z, s.y + STEP_HEIGHT + 0.05, s.y + h - 0.05)) return true;
  for (let dy = STEP_HEIGHT + 0.05; dy < h - 0.1; dy += BODY_PROBE_STEP)
    if (pointSolid(level, s.x, s.y + dy, s.z)) return true;
  return pointSolid(level, s.x, s.y + h - 0.1, s.z);
}

/**
 * Regra de empurrão: se o corpo ficou dentro de rocha (criada ou cavada), sai dela em vez de ficar preso. Primeiro
 * tenta empurrar na horizontal (pequenos passos em volta); se não achar espaço livre, sobe até sair por cima.
 */
function pushOutOfRock(s: MoveState, level: LevelLayout): void {
  if (!bodyInsideRock(s, level)) return;
  const ox = s.x;
  const oz = s.z;
  for (const r of [0.05, 0.1, 0.15, 0.3, 0.5, 0.8, 1.2, 1.8, 2.5, 3.5]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      s.x = ox + Math.cos(a) * r;
      s.z = oz + Math.sin(a) * r;
      if (!bodyInsideRock(s, level)) return;
    }
  }
  s.x = ox;
  s.z = oz;
  for (let up = 0.1; up <= 10; up += 0.1) {
    s.y += 0.1;
    if (!bodyInsideRock(s, level)) {
      s.vy = Math.max(0, s.vy);
      return;
    }
  }
}

/** Direções (cos, sin) dos 8 pontos em volta dos pés usados por edgeSlip. */
const EDGE_DIRS: [number, number][] = Array.from({ length: 8 }, (_, k) => [
  Math.cos((k * Math.PI) / 4),
  Math.sin((k * Math.PI) / 4),
]);

/**
 * Direção (unitária) para escorregar quando quase todo o corpo está fora do apoio: dos 8 pontos em volta dos pés (a
 * PLAYER_RADIUS do centro), pelo menos EDGE_UNSUPPORTED ficam sobre um desnível maior que STEP_HEIGHT. Na ponta de uma
 * saliência de rocha o centro ainda achava chão e o boneco ficava em pé no ar, preso. Na beira de uma ponte larga a
 * maior parte dos pontos tem apoio e nada muda. Null quando o corpo está apoiado.
 */
function edgeSlip(s: MoveState, level: LevelLayout, f0: number): [number, number] | null {
  const r = PLAYER_RADIUS;
  let n = 0;
  let sx = 0;
  let sz = 0;
  for (const [cx, sn] of EDGE_DIRS) {
    const drop = f0 - walkFloor(level, s.x + cx * r, s.z + sn * r, s.y);
    if (drop <= STEP_HEIGHT) continue;
    n++;
    sx += cx * drop;
    sz += sn * drop;
  }
  if (n < EDGE_UNSUPPORTED) return null;
  const len = Math.hypot(sx, sz);
  return len > 1e-6 ? [sx / len, sz / len] : [Math.sin(s.yaw), Math.cos(s.yaw)];
}

/**
 * Escala a borda à frente (direção sin/cos do olhar) se ela fica entre STEP_HEIGHT e MANTLE_MAX_HEIGHT acima dos pés,
 * o topo é chão andável (não um paredão que continua subindo) e o corpo cabe lá em cima. Leva o jogador direto para o
 * topo, logo depois da beira. Devolve false (e não mexe em nada) quando não há borda para escalar.
 */
function tryMantle(s: MoveState, sin: number, cos: number, level: LevelLayout): boolean {
  if (tunnelAt(level, s.x, s.z, s.y)) return false;
  const h = bodyHeight(s);
  for (let d = PLAYER_RADIUS + 0.05; d <= MANTLE_REACH + 1e-6; d += 0.15) {
    const x = s.x + sin * d;
    const z = s.z + cos * d;
    const top = climbFloor(level, x, z, s.y);
    const rise = top - s.y;
    if (rise <= STEP_HEIGHT) continue; // ainda é chão baixo: a borda está mais à frente
    if (rise > MANTLE_MAX_HEIGHT) return false; // parede alta demais
    // Topo andável: logo adiante não continua subindo (senão dava para escalar um paredão de borda em borda).
    const ahead = climbFloor(level, x + sin * 0.5, z + cos * 0.5, top);
    if (ahead - top > STEP_HEIGHT) return false;
    // O corpo cabe em cima e o chão ali não é mar fundo nem vazio.
    const probe = { ...s, x, y: top, z };
    if (rockInBody(level, x, z, top + 0.05, top + h - 0.05) || bodyInsideRock(probe, level)) return false;
    if (isBlockedGround(level, x, z, top)) return false;
    s.x = x;
    s.z = z;
    s.y = top;
    s.vy = 0;
    s.grounded = true;
    return true;
  }
  return false;
}

function limitClimb(s: MoveState, dx: number, dz: number, level: LevelLayout): [number, number] {
  const from = s.y;
  const inside = !isBlockedGround(level, s.x, s.z, s.y); // quem já está fora (empurrão, teleporte) pode voltar
  const climbs = (mx: number, mz: number) => {
    const len = Math.hypot(mx, mz);
    // Blocos cavados: a rocha na altura do corpo barra a passagem (ver bodyBlocked em terrain.ts).
    if (bodyBlocked(level, s.x, s.z, s.x + mx, s.z + mz, s.y, bodyHeight(s))) return true;
    // Paredes do túnel: só se entra e sai pelas pontas do módulo.
    const nowIn = tunnelAt(level, s.x, s.z, s.y);
    const nextIn = tunnelAt(level, s.x + mx, s.z + mz, s.y);
    if (nowIn && !nextIn && Math.abs(tunnelLocal(nowIn, s.x + mx, s.z + mz).lx) > TUNNEL_HALF_WIDTH) return true;
    if (!nowIn && nextIn && Math.abs(tunnelLocal(nextIn, s.x, s.z).lx) > TUNNEL_HALF_WIDTH) return true;
    // Na boca do túnel, um degrau pequeno entre o piso e o relevo se passa andando, para os dois lados.
    if ((nowIn || nextIn) && walkFloor(level, s.x + mx, s.z + mz, s.y) <= s.y + STEP_HEIGHT) return false;
    // Em cima de uma peça vale a peça, não o chão embaixo: é o que permite pontes sobre o vazio.
    const piece = piecesTopAt(level, s.x + mx, s.z + mz, s.y + STEP_HEIGHT);
    if (piece !== null && piece <= s.y + STEP_HEIGHT) return false;
    if (inside && isBlockedGround(level, s.x + mx, s.z + mz, s.y)) return true;
    // Degrau baixo (até STEP_HEIGHT) passa; paredão de rocha criada, não (climbFloor lê o topo verdadeiro). Só é degrau
    // se o chão logo depois dele é andável: no pé de um paredão íngreme cada passo de um quadro sobe menos que
    // STEP_HEIGHT, e o boneco subia 30 cm, escorregava, subia de novo (serra que sacudia a câmera).
    const rise = climbFloor(level, s.x + mx, s.z + mz, s.y) - from;
    // Teto baixo: o corpo tem de caber já em cima do degrau. Medido com os pés na altura de agora, a cabeça entrava no
    // teto depois de subir; o empurrão voltava o boneco uns centímetros sem baixar a altura e ele subia e descia 30 cm
    // a cada quadro (câmera sacudindo na caverna).
    if (
      rise > 0.02 &&
      rise <= STEP_HEIGHT &&
      bodyBlocked(level, s.x, s.z, s.x + mx, s.z + mz, from + rise, bodyHeight(s))
    )
      return true;
    if (rise <= STEP_HEIGHT) {
      if (rise <= STEP_TOP_FREE || len < 1e-6) return false;
      const tx = s.x + mx + (mx / len) * PLAYER_RADIUS;
      const tz = s.z + mz + (mz / len) * PLAYER_RADIUS;
      if (climbFloor(level, tx, tz, s.y) - from - rise <= PLAYER_RADIUS * MAX_WALK_SLOPE + 0.02) return false;
    }
    if (rise > len * MAX_WALK_SLOPE + 0.02) {
      // O passo de um quadro (~8 cm) lê cada ressalto da rocha como parede. Só barra se a encosta média no próximo
      // trecho de CLIMB_LOOKAHEAD também passar do limite: ressalto pequeno numa encosta andável se sobe.
      if (len < 1e-6) return true;
      const look = Math.max(len, CLIMB_LOOKAHEAD);
      const ax = s.x + (mx / len) * look;
      const az = s.z + (mz / len) * look;
      if (climbFloor(level, ax, az, s.y) - from > look * MAX_WALK_SLOPE + 0.02) return true;
    }
    // Borda do corpo: olha PLAYER_RADIUS à frente, senão o centro chega ao pé do paredão e meio corpo entra na rocha.
    // Só barra paredão de verdade (degrau maior que STEP_HEIGHT na borda): com a regra de inclinação aqui, a rocha
    // irregular bloqueava passos em encosta andável e o boneco tremia entre andar e parar.
    if (len < 1e-6) return false;
    const ex = s.x + mx + (mx / len) * PLAYER_RADIUS;
    const ez = s.z + mz + (mz / len) * PLAYER_RADIUS;
    if (piecesTopAt(level, ex, ez, s.y + STEP_HEIGHT) !== null) return false;
    return climbFloor(level, ex, ez, s.y) - from > Math.max(STEP_HEIGHT, (len + PLAYER_RADIUS) * MAX_WALK_SLOPE + 0.02);
  };
  if (!climbs(dx, dz)) return [dx, dz];
  // Desliza ao longo da parede: gira a direção aos poucos, com o comprimento projetado nela. Tentar só os eixos x e z
  // dava um zigue-zague (um quadro anda em x, o seguinte em z) que sacudia o boneco e a câmera em paredes na diagonal.
  // O lado preferido sai da inclinação da parede à frente (o que sobe menos), que muda pouco de um quadro ao outro:
  // escolher pelo chão de cada ponto trocava de lado a cada quadro.
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return [0, 0];
  const px = s.x + (dx / len) * (PLAYER_RADIUS + 0.1);
  const pz = s.z + (dz / len) * (PLAYER_RADIUS + 0.1);
  const e = 0.3;
  const gx = walkFloor(level, px + e, pz, s.y) - walkFloor(level, px - e, pz, s.y);
  const gz = walkFloor(level, px, pz + e, s.y) - walkFloor(level, px, pz - e, s.y);
  const first = -dz * gx + dx * gz <= 0 ? 1 : -1; // lado (giro positivo) cuja direção sobe menos
  for (const a of WALL_SLIDE_ANGLES) {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    for (const sign of [first, -first]) {
      const rx = (dx * c - dz * sn * sign) * c;
      const rz = (dx * sn * sign + dz * c) * c;
      if (!climbs(rx, rz)) return [rx, rz];
    }
  }
  return [0, 0];
}

/** Ângulos (rad) tentados para deslizar ao longo de uma parede, do mais perto da direção pedida ao mais longe. */
const WALL_SLIDE_ANGLES = [Math.PI / 8, Math.PI / 4, (3 * Math.PI) / 8, Math.PI * 0.47];

/** Altura absoluta do topo de um obstáculo (considera a colina embaixo dele e a elevação de itens empilhados). */
function colliderTop(c: CircleCollider, level: LevelLayout): number {
  return groundHeight(level, c.x, c.z) + (c.y ?? 0) + c.height;
}

/** Medidas do modelo da escada (m, escala 1): largura, profundidade e altura. A rampa sobe para o lado -Z do modelo. */
export const STEPS_WIDTH = 1.85;
export const STEPS_DEPTH = 1.9;
export const STEPS_HEIGHT = 0.98;

type StepsItem = NonNullable<LevelLayout['steps']>[number];

/** Posição (x,z) no sistema da escada: lx para o lado, lz para a frente (+Z do modelo, onde a rampa começa). */
function stepsLocal(c: StepsItem, x: number, z: number) {
  const dx = x - c.x;
  const dz = z - c.z;
  const sin = Math.sin(c.yaw);
  const cos = Math.cos(c.yaw);
  return { lx: dx * cos - dz * sin, lz: dx * sin + dz * cos };
}

/** Altura absoluta da superfície da escada em (x,z), ou null se está fora dela. */
function stepsSurface(c: StepsItem, level: LevelLayout, x: number, z: number): number | null {
  const hw = (STEPS_WIDTH / 2) * c.scale;
  const hd = (STEPS_DEPTH / 2) * c.scale;
  const { lx, lz } = stepsLocal(c, x, z);
  if (Math.abs(lx) > hw || Math.abs(lz) > hd) return null;
  const t = (hd - lz) / (2 * hd); // 0 na entrada (frente), 1 no topo (fundo)
  return groundHeight(level, c.x, c.z) + STEPS_HEIGHT * c.scale * t;
}

/** Caixa no tamanho da peça (escala uniforme: largura, altura e recuo). */
function scaleBox(b: PieceBox, k: number): PieceBox {
  return {
    ...b,
    halfW: b.halfW * k,
    halfD: b.halfD * k,
    offsetX: (b.offsetX ?? 0) * k,
    offsetZ: b.offsetZ * k,
    bottom: b.bottom * k,
    top: b.top * k,
    profile: b.profile?.map(([z, h]) => [z * k, h * k] as [number, number]),
  };
}

/** Caixas sólidas da peça (uma só, ou as partes dela), já no tamanho dela. */
export function pieceBoxes(p: PlacedPiece): PieceBox[] {
  const base = PIECE_SHAPES[p.kind];
  if (!base) return [];
  const boxes = base.parts ?? [base];
  const k = p.scale ?? 1;
  return k === 1 ? boxes : boxes.map((b) => scaleBox(b, k));
}

/** Posição (x,z) no sistema da caixa, já descontados o giro da peça e o deslocamento da caixa. */
function boxLocal(p: PlacedPiece, b: PieceBox, x: number, z: number) {
  const dx = x - p.x;
  const dz = z - p.z;
  const sin = Math.sin(p.yaw);
  const cos = Math.cos(p.yaw);
  return { lx: dx * cos - dz * sin - (b.offsetX ?? 0), lz: dx * sin + dz * cos - b.offsetZ };
}

/** Altura do topo da caixa (acima da base da peça) no ponto `lz` do comprimento. */
function pieceTopAt(shape: PieceBox, lz: number): number {
  const profile = shape.profile;
  if (profile) {
    if (lz <= profile[0][0]) return profile[0][1];
    for (let i = 1; i < profile.length; i++) {
      const [z1, h1] = profile[i];
      if (lz <= z1) {
        const [z0, h0] = profile[i - 1];
        return h0 + ((h1 - h0) * (lz - z0)) / (z1 - z0 || 1);
      }
    }
    return profile[profile.length - 1][1];
  }
  const t = shape.ramp ? (shape.halfD - lz) / (2 * shape.halfD) : 1;
  return shape.bottom + (shape.top - shape.bottom) * t;
}

/** Topo da peça em (x,z) até a altura `limit` (a parte mais alta abaixo dele), ou null fora dela. */
function pieceSurface(p: PlacedPiece, x: number, z: number, limit = Infinity): number | null {
  let best: number | null = null;
  for (const b of pieceBoxes(p)) {
    const { lx, lz } = boxLocal(p, b, x, z);
    if (Math.abs(lx) > b.halfW || Math.abs(lz) > b.halfD) continue;
    const top = p.y + pieceTopAt(b, lz);
    if (top <= limit && (best === null || top > best)) best = top;
  }
  return best;
}

/** Topo mais alto das peças em (x,z) até a altura `limit`, ou null se não há peça ali. */
export function piecesTopAt(level: LevelLayout, x: number, z: number, limit = Infinity): number | null {
  let best: number | null = null;
  for (const p of level.pieces ?? []) {
    const top = pieceSurface(p, x, z, limit);
    if (top !== null && (best === null || top > best)) best = top;
  }
  return best;
}

/** Peças são sólidas: quem está alto demais para subir e na mesma faixa de altura é empurrado para a borda mais próxima. */
function pushOutOfPiece(s: MoveState, p: PlacedPiece): void {
  for (const b of pieceBoxes(p)) pushOutOfBox(s, p, b);
}

function pushOutOfBox(s: MoveState, p: PlacedPiece, shape: PieceBox): void {
  if (s.y + bodyHeight(s) <= p.y + shape.bottom) return; // passa por baixo (agachado, passa por mais lugares)
  const hw = shape.halfW + PLAYER_RADIUS;
  const hd = shape.halfD + PLAYER_RADIUS;
  const { lx, lz } = boxLocal(p, shape, s.x, s.z);
  if (Math.abs(lx) >= hw || Math.abs(lz) >= hd) return;
  const clamped = Math.max(-shape.halfD, Math.min(shape.halfD, lz));
  if (s.y + STEP_HEIGHT >= p.y + pieceTopAt(shape, clamped)) return;
  const toSide = hw - Math.abs(lx);
  const toEnd = hd - Math.abs(lz);
  const nlx = (toSide < toEnd ? Math.sign(lx || 1) * hw : lx) + (shape.offsetX ?? 0);
  const nlz = (toSide < toEnd ? lz : Math.sign(lz || 1) * hd) + shape.offsetZ;
  const sin = Math.sin(p.yaw);
  const cos = Math.cos(p.yaw);
  s.x = p.x + nlx * cos + nlz * sin;
  s.z = p.z - nlx * sin + nlz * cos;
}

/**
 * Teto das peças: quem sobe (pulo) e encosta a cabeça embaixo de um piso, viga ou escada para ali.
 * Só vale para quem estava com a cabeça abaixo da peça antes do passo; quem anda de lado contra ela é empurrado.
 */
function pieceCeiling(s: MoveState, level: LevelLayout, prevY: number): void {
  for (const p of level.pieces ?? []) {
    for (const b of pieceBoxes(p)) {
      const bottom = p.y + b.bottom;
      const h = bodyHeight(s);
      if (prevY + h > bottom + 0.01 || s.y + h <= bottom) continue;
      const { lx, lz } = boxLocal(p, b, s.x, s.z);
      if (Math.abs(lx) > b.halfW || Math.abs(lz) > b.halfD) continue;
      s.y = bottom - h;
      if (s.vy > 0) s.vy = 0;
    }
  }
}

/**
 * Raio contra as peças (mira do editor): distância até a primeira caixa que ele toca, e a peça, ou null.
 * Rampas e perfis (escada, telhado, ponte) contam pela superfície de cima, não pela caixa cheia.
 */
export function raycastPieces(
  level: LevelLayout,
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  maxT: number,
): { t: number; piece: PlacedPiece } | null {
  let best: { t: number; piece: PlacedPiece } | null = null;
  for (const p of level.pieces ?? []) {
    const sin = Math.sin(p.yaw);
    const cos = Math.cos(p.yaw);
    const ox = origin.x - p.x;
    const oz = origin.z - p.z;
    // Origem e direção no sistema da peça (mesmo giro de boxLocal).
    const lox = ox * cos - oz * sin;
    const loz = ox * sin + oz * cos;
    const ldx = dir.x * cos - dir.z * sin;
    const ldz = dir.x * sin + dir.z * cos;
    const loy = origin.y - p.y;
    for (const b of pieceBoxes(p)) {
      const bx = lox - (b.offsetX ?? 0);
      const bz = loz - b.offsetZ;
      let t0 = 0;
      let t1 = Math.min(maxT, best?.t ?? Infinity);
      const slab = (o: number, d: number, lo: number, hi: number) => {
        if (Math.abs(d) < 1e-9) return o >= lo && o <= hi;
        let a = (lo - o) / d;
        let c = (hi - o) / d;
        if (a > c) [a, c] = [c, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, c);
        return t0 <= t1;
      };
      if (!slab(bx, ldx, -b.halfW, b.halfW)) continue;
      if (!slab(bz, ldz, -b.halfD, b.halfD)) continue;
      if (!slab(loy, dir.y, b.bottom, b.top)) continue;
      let hit = t0;
      if (b.ramp || b.profile) {
        // Superfície inclinada: o primeiro ponto do trecho dentro da caixa que fica abaixo do topo dela.
        const under = (t: number) => loy + dir.y * t <= pieceTopAt(b, bz + ldz * t) + 1e-4;
        if (!under(t0)) {
          const STEPS = 16;
          let free = t0;
          let found = -1;
          for (let k = 1; k <= STEPS; k++) {
            const t = t0 + ((t1 - t0) * k) / STEPS;
            if (under(t)) {
              found = t;
              break;
            }
            free = t;
          }
          if (found < 0) continue;
          for (let k = 0; k < 8; k++) {
            const mid = (free + found) / 2;
            if (under(mid)) found = mid;
            else free = mid;
          }
          hit = found;
        }
      }
      if (!best || hit < best.t) best = { t: hit, piece: p };
    }
  }
  return best;
}

/** Altura em que os pés ficam apoiados: o chão, ou o topo da pedra sob o jogador se ele já está alto o bastante. */
function standingHeight(s: MoveState, level: LevelLayout): number {
  let floor = walkFloor(level, s.x, s.z, s.y);
  // Água funda: boia com os pés a SWIM_FLOAT_DEPTH da superfície (o chão vira a "altura de nado").
  const surface = waterSurfaceAt(level, s.x, s.z);
  if (surface !== undefined && !tunnelAt(level, s.x, s.z, s.y) && !isUnderground(level, s.x, s.z, s.y))
    floor = Math.max(floor, surface - SWIM_FLOAT_DEPTH);
  for (const c of level.rocks) {
    if (Math.hypot(s.x - c.x, s.z - c.z) > c.radius) continue;
    const top = colliderTop(c, level);
    if (top > floor && s.y + STEP_HEIGHT >= top) floor = top;
  }
  for (const c of level.steps ?? []) {
    const top = stepsSurface(c, level, s.x, s.z);
    if (top !== null && top > floor && s.y + STEP_HEIGHT >= top) floor = top;
  }
  const piece = piecesTopAt(level, s.x, s.z, s.y + STEP_HEIGHT);
  if (piece !== null && piece > floor) floor = piece;
  return floor;
}

function pushOut(s: MoveState, c: CircleCollider, level: LevelLayout): void {
  if (c.height < 8 && s.y + STEP_HEIGHT >= colliderTop(c, level)) return; // sobe no degrau ou está em cima (pedras)
  if (c.height >= 8 && s.y >= colliderTop(c, level)) return;
  const dx = s.x - c.x;
  const dz = s.z - c.z;
  const minDist = c.radius + PLAYER_RADIUS;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return;
  const dist = Math.sqrt(distSq) || 0.0001;
  s.x = c.x + (dx / dist) * minDist;
  s.z = c.z + (dz / dist) * minDist;
}

/** Empurra `s` para fora de um bloco sólido (não aberto) da malha, tratado como um quadrado. */
function pushOutOfCell(s: MoveState, cx: number, cz: number): void {
  const minX = cx * GRID_CELL;
  const maxX = minX + GRID_CELL;
  const minZ = cz * GRID_CELL;
  const maxZ = minZ + GRID_CELL;
  const margin = PLAYER_RADIUS;

  const closestX = Math.max(minX, Math.min(s.x, maxX));
  const closestZ = Math.max(minZ, Math.min(s.z, maxZ));
  const dx = s.x - closestX;
  const dz = s.z - closestZ;
  const dist = Math.hypot(dx, dz);

  if (dist >= margin) return;
  if (dist > 0.0001) {
    s.x = closestX + (dx / dist) * margin;
    s.z = closestZ + (dz / dist) * margin;
    return;
  }
  // Centro bem dentro do bloco sólido (não devia acontecer com passos pequenos): empurra pelo lado mais raso.
  const toMinX = s.x - minX;
  const toMaxX = maxX - s.x;
  const toMinZ = s.z - minZ;
  const toMaxZ = maxZ - s.z;
  const min = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
  if (min === toMinX) s.x = minX - margin;
  else if (min === toMaxX) s.x = maxX + margin;
  else if (min === toMinZ) s.z = minZ - margin;
  else s.z = maxZ + margin;
}

/**
 * Mantém `s` dentro da área jogável: a malha de blocos abertos. Checa só a vizinhança 3x3 do
 * bloco atual (rápido) e empurra para fora de qualquer bloco sólido ali perto.
 */
function resolveGridBoundary(s: MoveState, level: LevelLayout): void {
  const [ccx, ccz] = worldToCell(s.x, s.z);
  for (let dcx = -1; dcx <= 1; dcx++) {
    for (let dcz = -1; dcz <= 1; dcz++) {
      const cx = ccx + dcx;
      const cz = ccz + dcz;
      if (level.openCells.has(cellKey(cx, cz))) continue;
      pushOutOfCell(s, cx, cz);
    }
  }
}

/** A escada é parede por baixo e pelos lados/fundo: só se entra pela frente ou subindo na rampa. */
function pushOutOfSteps(s: MoveState, c: StepsItem, level: LevelLayout): void {
  const hw = (STEPS_WIDTH / 2) * c.scale + PLAYER_RADIUS;
  const hd = (STEPS_DEPTH / 2) * c.scale;
  const { lx, lz } = stepsLocal(c, s.x, s.z);
  if (Math.abs(lx) >= hw || lz >= hd + PLAYER_RADIUS || lz <= -hd - PLAYER_RADIUS) return;
  // Altura da rampa no ponto mais próximo dentro do retângulo (a margem do corpo do jogador conta como rampa).
  const t = (hd - Math.max(-hd, Math.min(hd, lz))) / (2 * hd);
  const top = groundHeight(level, c.x, c.z) + STEPS_HEIGHT * c.scale * t;
  if (s.y + STEP_HEIGHT >= top) return; // em cima da rampa ou na parte baixa: livre
  // Alto demais para subir a pé: empurra para a borda mais próxima (lados ou fundo).
  const toLeft = lx + hw;
  const toRight = hw - lx;
  const toBack = lz + hd + PLAYER_RADIUS;
  const min = Math.min(toLeft, toRight, toBack);
  let nlx = lx;
  let nlz = lz;
  if (min === toLeft) nlx = -hw;
  else if (min === toRight) nlx = hw;
  else nlz = -hd - PLAYER_RADIUS;
  const sin = Math.sin(c.yaw);
  const cos = Math.cos(c.yaw);
  s.x = c.x + nlx * cos + nlz * sin;
  s.z = c.z - nlx * sin + nlz * cos;
}

/** Empurra `s` para fora de pedras, colunas e dos limites da área jogável. Exportado para uso por habilidades (ex.: Avanço). */
export function resolveCollisions(s: MoveState, level: LevelLayout): void {
  // Na Subterra, pedras, colunas e troncos da superfície ficam dezenas de metros acima: não barram ninguém.
  if (!isUnderground(level, s.x, s.z, s.y)) {
    for (const c of level.rocks) pushOut(s, c, level);
    for (const c of level.pillars) pushOut(s, c, level);
    for (const c of level.trees ?? []) pushOut(s, c, level);
    for (const c of level.solids ?? []) pushOut(s, c, level);
  }
  for (const c of level.steps ?? []) pushOutOfSteps(s, c, level);
  for (const p of level.pieces ?? []) pushOutOfPiece(s, p);
  resolveGridBoundary(s, level);
}
