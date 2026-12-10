import type { LevelLayout } from '@ambar/shared';
import { layerLandmarks, layerMapInputs, renderLayerMap, type Landmark, type LayerMap } from './LayerMap.ts';

/** Destino da missão no mapa (ponto do mundo e nome). */
export interface QuestTarget {
  x: number;
  z: number;
  label: string;
}

export interface MinimapPlayer {
  id: string;
  x: number;
  z: number;
  /** Altura (só do próprio jogador): diz se ele está na ilha ou na Subterra. */
  y?: number;
  yaw: number;
  alive: boolean;
  isSelf: boolean;
  /** Da mesma equipe do jogador. */
  ally?: boolean;
}

/** Alcance do radar em metros (do centro até a borda). */
const RANGE = 45;
/** Tamanho de referência do canvas; os traços são desenhados nessa escala. */
const BASE_SIZE = 200;
/** Zoom máximo do mapa inteiro (1 = mapa todo visível). */
const MAX_ZOOM = 6;

/** Radar quadrado centrado no jogador e rotacionado com a visão: o topo é sempre a frente. */
export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private size: number;
  private scale: number; // pixels por metro
  private k: number; // fator de escala dos traços

  constructor(
    canvas: HTMLCanvasElement,
    private level: LevelLayout,
    private layerId: number,
  ) {
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    this.size = canvas.width;
    this.k = this.size / BASE_SIZE;
    this.scale = (this.size / 2 - 4 * this.k) / RANGE;
  }

  private map: LayerMap | null = null;
  /** Destino da missão ativa nesta camada (o próximo lugar que falta, ou o portal que leva até ele). */
  private questTarget: QuestTarget | null = null;

  setQuestTarget(t: QuestTarget | null) {
    this.questTarget = t;
  }
  private mapInputs: unknown[] = [];
  private landmarks: Landmark[] = [];

  /** Desenho da camada; só refaz quando o editor muda o mapa. */
  private layerMap(): LayerMap {
    const inputs = layerMapInputs(this.level);
    if (!this.map || inputs.some((v, i) => v !== this.mapInputs[i])) {
      this.map = renderLayerMap(this.level, this.layerId);
      this.mapInputs = inputs;
      this.landmarks = layerLandmarks(this.level, this.layerId);
      this.full = null;
    }
    return this.map;
  }

  draw(players: MinimapPlayer[]) {
    const ctx = this.ctx;
    const s = this.size;
    const k = this.k;
    const c = s / 2;
    const self = players.find((p) => p.isSelf);
    const map = this.layerMap();
    const cx0 = self?.x ?? 0;
    // No mapa inclinado (Camada 1) tudo sobe conforme a altura do chão: o centro e os marcadores vão junto.
    const cz0 = (self?.z ?? 0) + map.lift(cx0, self?.z ?? 0);
    const yaw = self?.yaw ?? 0;

    ctx.save();
    ctx.clearRect(0, 0, s, s);
    ctx.beginPath();
    // Quadrado de cantos arredondados (moldura do HUD); o alcance dos marcadores continua circular.
    ctx.roundRect(2 * k, 2 * k, s - 4 * k, s - 4 * k, 8 * k);
    ctx.clip();

    const bg = ctx.createRadialGradient(c, c, 0, c, c, c);
    bg.addColorStop(0, map.background.inner);
    bg.addColorStop(1, map.background.outer);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s, s);

    // Mundo: centra no jogador e gira para a frente ficar para cima.
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(-yaw);
    ctx.translate(-cx0 * this.scale, cz0 * this.scale);

    ctx.drawImage(
      map.canvas,
      map.minX * this.scale,
      -map.maxZ * this.scale,
      map.widthM * this.scale,
      map.heightM * this.scale,
    );
    ctx.restore();

    // Posição no radar; o que sai do alcance fica preso na borda.
    const cos = Math.cos(-yaw);
    const sin = Math.sin(-yaw);
    const maxR = c - 8 * k;
    const project = (x: number, z: number) => {
      const wx = (x - cx0) * this.scale;
      const wy = -(z + map.lift(x, z) - cz0) * this.scale;
      let dx = wx * cos - wy * sin;
      let dy = wx * sin + wy * cos;
      const d = Math.hypot(dx, dy);
      const edge = d > maxR;
      if (edge) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      return { x: c + dx, y: c + dy, edge };
    };

    for (const mark of this.landmarks) {
      const pos = project(mark.x, mark.z);
      ctx.globalAlpha = pos.edge ? 0.75 : 1;
      drawLandmark(ctx, mark, pos.x, pos.y, 4.5 * k, 1.5 * k);
      ctx.globalAlpha = 1;
    }

    // Destino da missão: losango verde pulsando; fora do alcance fica preso na borda, apontando o rumo.
    if (this.questTarget) {
      const pos = project(this.questTarget.x, this.questTarget.z);
      ctx.globalAlpha = pos.edge ? 0.85 : 1;
      drawQuestMark(ctx, pos.x, pos.y, 6 * k, 1.5 * k);
      ctx.globalAlpha = 1;
    }

    // Outros jogadores: sem rotação do ícone; os que saem do alcance ficam presos na borda.
    for (const p of players) {
      if (p.isSelf) continue;
      const { x, y, edge } = project(p.x, p.z);
      ctx.globalAlpha = edge ? 0.6 : 1;
      ctx.fillStyle = p.alive ? `hsl(${hashHue(p.id)}, 70%, 65%)` : 'rgba(255, 255, 255, 0.3)';
      ctx.strokeStyle = p.ally ? '#5fd47a' : 'rgba(0, 0, 0, 0.7)';
      ctx.lineWidth = 1.5 * k;
      ctx.beginPath();
      ctx.arc(x, y, 4 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Cone de visão e seta do jogador, sempre no centro apontando para cima.
    const cone = ctx.createRadialGradient(c, c, 0, c, c, c);
    cone.addColorStop(0, 'rgba(255, 231, 163, 0.28)');
    cone.addColorStop(1, 'rgba(255, 231, 163, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, c, -Math.PI / 2 - Math.PI / 5, -Math.PI / 2 + Math.PI / 5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffe7a3';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = 1.5 * k;
    ctx.beginPath();
    ctx.moveTo(c, c - 8 * k);
    ctx.lineTo(c + 5.5 * k, c + 6 * k);
    ctx.lineTo(c, c + 3 * k);
    ctx.lineTo(c - 5.5 * k, c + 6 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sombreado na borda e letra do Norte (+Z do mundo).
    const vignette = ctx.createRadialGradient(c, c, c * 0.7, c, c, c);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, s, s);

    const nr = c - 11 * k;
    ctx.font = `bold ${11 * k}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffc75a';
    ctx.fillText('N', c - Math.sin(yaw) * nr, c - Math.cos(yaw) * nr);
    ctx.restore();
  }

  /**
   * Converte um ponto (em pixels do canvas do mapa inteiro) para o mundo (x, z). Inverte a projeção inclinada
   * (o ponto sobe com a altura do chão), então itera. Devolve null se o mapa ainda não foi desenhado.
   */
  worldAtFull(px: number, py: number): { x: number; z: number } | null {
    if (!this.full || !this.map) return null;
    const { scale, ox, oz } = this.full;
    const map = this.map;
    const [bx, by] = this.toBase(px, py);
    const x = (bx - ox) / scale;
    const zl = (oz - by) / scale; // z + lift(x, z)
    let z = zl;
    for (let i = 0; i < 12; i++) z = zl - map.lift(x, z);
    return { x, z };
  }

  /** Mapa inteiro, norte para cima. A parte estática é desenhada uma vez e reaproveitada a cada quadro. */
  drawFull(canvas: HTMLCanvasElement, players: MinimapPlayer[]) {
    const map = this.layerMap();
    // Refaz a base quando muda o canvas ou o tamanho em que ele aparece (a janela do mapa ocupa a área toda).
    const box = displaySize(canvas);
    if (!this.full || this.full.canvas !== canvas || this.full.box !== box.key)
      this.full = this.buildFull(canvas, map, box);
    const { base, scale, ox, oz } = this.full;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const { zoom, panX, panY } = this.view;
    const cw = canvas.width / 2;
    const ch = canvas.height / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, panX + cw * (1 - zoom), panY + ch * (1 - zoom), canvas.width * zoom, canvas.height * zoom);
    const px = (x: number) => ox + x * scale;
    const pz = (z: number) => oz - z * scale;
    const t = this.questTarget;
    if (t) {
      const tx = cw + (px(t.x) - cw) * zoom + panX;
      const ty = ch + (pz(t.z + map.lift(t.x, t.z)) - ch) * zoom + panY;
      // Linha tracejada do jogador ao destino: o rumo em linha reta (os túneis podem dar volta).
      const self = players.find((p) => p.isSelf);
      if (self) {
        ctx.save();
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = 'rgba(143, 224, 176, 0.7)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(
          cw + (px(self.x) - cw) * zoom + panX,
          ch + (pz(self.z + map.lift(self.x, self.z)) - ch) * zoom + panY,
        );
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.restore();
      }
      drawQuestMark(ctx, tx, ty, 9, 2);
      ctx.save();
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.fillStyle = '#8fe0b0';
      ctx.strokeText(t.label, tx, ty - 13);
      ctx.fillText(t.label, tx, ty - 13);
      ctx.restore();
    }
    for (const p of players) {
      const hue = p.isSelf ? '#ffe7a3' : `hsl(${hashHue(p.id)}, 70%, 65%)`;
      ctx.save();
      const sx = cw + (px(p.x) - cw) * zoom + panX;
      const sy = ch + (pz(p.z + map.lift(p.x, p.z)) - ch) * zoom + panY;
      ctx.translate(sx, sy);
      ctx.fillStyle = p.alive ? hue : 'rgba(255, 255, 255, 0.35)';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.lineWidth = 2;
      if (p.isSelf) {
        ctx.rotate(p.yaw);
        ctx.beginPath();
        ctx.moveTo(0, -11);
        ctx.lineTo(7, 8);
        ctx.lineTo(0, 4);
        ctx.lineTo(-7, 8);
        ctx.closePath();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private full: {
    canvas: HTMLCanvasElement;
    base: HTMLCanvasElement;
    scale: number;
    ox: number;
    oz: number;
    box: string;
  } | null = null;

  /** Vista do mapa inteiro: zoom (1 = tudo visível) e deslocamento em pixels do canvas. */
  private view = { zoom: 1, panX: 0, panY: 0 };

  /** Zoom no mapa inteiro, mantendo o ponto (px, py) do canvas parado sob o cursor. */
  zoomAt(px: number, py: number, factor: number, canvas: HTMLCanvasElement) {
    const cw = canvas.width / 2;
    const ch = canvas.height / 2;
    const v = this.view;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * factor));
    const ux = (px - cw - v.panX) / v.zoom;
    const uy = (py - ch - v.panY) / v.zoom;
    v.zoom = zoom;
    v.panX = px - cw - ux * zoom;
    v.panY = py - ch - uy * zoom;
    this.clampView(canvas);
  }

  /** Arrasta a vista (pixels do canvas). */
  panBy(dx: number, dy: number, canvas: HTMLCanvasElement) {
    this.view.panX += dx;
    this.view.panY += dy;
    this.clampView(canvas);
  }

  /** Volta à vista inteira (mapa sem zoom). */
  resetView() {
    this.view = { zoom: 1, panX: 0, panY: 0 };
  }

  /** O mapa nunca deixa de cobrir o canvas: nada de borda vazia ao arrastar. */
  private clampView(canvas: HTMLCanvasElement) {
    const cw = canvas.width / 2;
    const ch = canvas.height / 2;
    const v = this.view;
    const lo = (c: number) => c * (1 - v.zoom);
    const hi = (c: number) => c * (v.zoom - 1);
    v.panX = Math.min(hi(cw), Math.max(lo(cw), v.panX));
    v.panY = Math.min(hi(ch), Math.max(lo(ch), v.panY));
  }

  /** Ponto do canvas (com zoom e arraste) para o ponto do mapa sem zoom. */
  private toBase(px: number, py: number): [number, number] {
    const cw = (this.full?.canvas.width ?? 0) / 2;
    const ch = (this.full?.canvas.height ?? 0) / 2;
    const { zoom, panX, panY } = this.view;
    return [(px - cw - panX) / zoom + cw, (py - ch - panY) / zoom + ch];
  }

  private buildFull(canvas: HTMLCanvasElement, map: LayerMap, box: { w: number; h: number; key: string }) {
    if (box.w > 0 && box.h > 0) {
      // Ocupa a área em que o canvas aparece; o mapa fica centrado e o resto é mar.
      canvas.width = box.w;
      canvas.height = box.h;
    } else {
      // Ainda sem tamanho na tela: segue a proporção da camada (as três têm formatos diferentes).
      const long = 900;
      const ratio = map.widthM / map.heightM;
      canvas.width = Math.round(ratio >= 1 ? long : long * ratio);
      canvas.height = Math.round(ratio >= 1 ? long / ratio : long);
    }
    const pad = 28;
    const scale = Math.min((canvas.width - pad * 2) / map.widthM, (canvas.height - pad * 2) / map.heightM);
    const ox = (canvas.width - map.widthM * scale) / 2 - map.minX * scale;
    const oz = (canvas.height - map.heightM * scale) / 2 + map.maxZ * scale;
    const base = document.createElement('canvas');
    base.width = canvas.width;
    base.height = canvas.height;
    const ctx = base.getContext('2d') as CanvasRenderingContext2D;
    ctx.fillStyle = edgeColor(map.canvas) ?? map.background.outer;
    ctx.fillRect(0, 0, base.width, base.height);
    ctx.drawImage(map.canvas, ox + map.minX * scale, oz - map.maxZ * scale, map.widthM * scale, map.heightM * scale);
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    for (const mark of this.landmarks) {
      const x = ox + mark.x * scale;
      const y = oz - (mark.z + map.lift(mark.x, mark.z)) * scale;
      drawLandmark(ctx, mark, x, y, 7, 2);
      // Fica abaixo do marcador quando não há espaço em cima, perto da beira.
      const ly = y < 34 ? y + 24 : y - 12;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.lineWidth = 3;
      ctx.strokeText(mark.label, x, ly);
      ctx.fillStyle = mark.color;
      ctx.fillText(mark.label, x, ly);
    }
    ctx.fillStyle = '#ffc75a';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('N', canvas.width / 2, 20);
    return { canvas, base, scale, ox, oz, box: box.key };
  }
}

/** Tamanho em pixels de tela (com a densidade do monitor, até 1600 px) em que o canvas aparece. */
function displaySize(canvas: HTMLCanvasElement) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let w = Math.round(canvas.clientWidth * dpr);
  let h = Math.round(canvas.clientHeight * dpr);
  const k = Math.min(1, 1600 / Math.max(w, h, 1));
  w = Math.round(w * k);
  h = Math.round(h * k);
  return { w, h, key: `${w}x${h}` };
}

/** Cor do canto do desenho da camada (o mar), para preencher em volta sem moldura de outra cor. */
function edgeColor(source: HTMLCanvasElement): string | null {
  try {
    const d = (source.getContext('2d') as CanvasRenderingContext2D).getImageData(2, 2, 1, 1).data;
    return d[3] > 0 ? `rgb(${d[0]}, ${d[1]}, ${d[2]})` : null;
  } catch {
    return null;
  }
}

/** Losango verde da missão, com um anel que pulsa para chamar a atenção. */
function drawQuestMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, line: number) {
  const pulse = (performance.now() / 1200) % 1;
  ctx.save();
  ctx.strokeStyle = `rgba(143, 224, 176, ${0.8 * (1 - pulse)})`;
  ctx.lineWidth = line;
  ctx.beginPath();
  ctx.arc(x, y, r * (1 + pulse * 1.4), 0, Math.PI * 2);
  ctx.stroke();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#8fe0b0';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowColor = '#8fe0b0';
  ctx.shadowBlur = r;
  ctx.fillRect(-r * 0.7, -r * 0.7, r * 1.4, r * 1.4);
  ctx.shadowBlur = 0;
  ctx.strokeRect(-r * 0.7, -r * 0.7, r * 1.4, r * 1.4);
  ctx.restore();
}

function drawLandmark(ctx: CanvasRenderingContext2D, mark: Landmark, x: number, y: number, r: number, line: number) {
  ctx.lineWidth = line;
  ctx.strokeStyle = mark.ring ? mark.color : 'rgba(0, 0, 0, 0.8)';
  ctx.fillStyle = mark.ring ? 'rgba(0, 0, 0, 0.45)' : mark.color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function hashHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 360;
}
