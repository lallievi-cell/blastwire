import { computeArcNetwork } from '../engine/DetonationResolver';
import type { Cell, GameSnapshot, WireModuleId } from '../types/game';
import { getModuleStats, MODULES } from '../data/modules';
import { watchReducedMotion } from './motion';

interface CellGeometry {
  x: number;
  y: number;
  size: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  decay: number;
  size: number;
  square: boolean;
  smoke?: boolean;
  color: string;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  lineWidth: number;
  color: string;
  relay?: boolean;
}

type BeamStyle = 'arc' | 'prism' | 'cross' | 'omega';
type BeamPoint = { x: number; y: number };

interface Beam {
  points: BeamPoint[];
  style: BeamStyle;
  life: number;
}

const BEAM_COLORS: Record<BeamStyle, [glow: string, core: string]> = {
  arc: ['#43c7e8', '#e4fcff'],
  prism: ['#b490ff', '#fbf1ff'],
  cross: ['#ff7b42', '#fff4cf'],
  omega: ['#ff4d52', '#fff1ec'],
};

interface Popup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  big: boolean;
  life: number;
  decay: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawDiamond(ctx: CanvasRenderingContext2D, { x, y }: BeamPoint, size: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
}

function drawCrossTip(
  ctx: CanvasRenderingContext2D,
  from: BeamPoint,
  to: BeamPoint,
  size: number,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return;
  const ux = dx / length;
  const uy = dy / length;
  ctx.beginPath();
  ctx.moveTo(to.x - ux * size - uy * size, to.y - uy * size + ux * size);
  ctx.lineTo(to.x, to.y);
  ctx.lineTo(to.x - ux * size + uy * size, to.y - uy * size - ux * size);
  ctx.stroke();
}

export class FxEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private wrapper: HTMLElement;
  private flashEl: HTMLElement;
  private gridEl: HTMLElement;
  private getState: () => GameSnapshot;
  private getHovered: () => { r: number; c: number } | null;

  private readonly motion = watchReducedMotion();
  private readonly listeners = new AbortController();
  private resizeObserver: ResizeObserver | null = null;
  private preview: ReturnType<FxEngine['buildPreview']> | null = null;
  private cellCache = new Map<string, CellGeometry>();
  private cssWidth = 1;
  private cssHeight = 1;
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private beams: Beam[] = [];
  private popups: Popup[] = [];
  private lastSparkTs = 0;
  private lastEmberTs = 0;
  private lastFrameTs = 0;
  private emberUntil = 0;
  private lastFlashTs = -Infinity;
  private rafId = 0;
  private shakeTimer = 0;
  private flashTimer = 0;
  private barrelTimer = 0;
  private highlightedBarrel: { r: number; c: number } | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    wrapper: HTMLElement,
    flashEl: HTMLElement,
    gridEl: HTMLElement,
    getState: () => GameSnapshot,
    getHovered: () => { r: number; c: number } | null,
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wrapper = wrapper;
    this.flashEl = flashEl;
    this.gridEl = gridEl;
    this.getState = getState;
    this.getHovered = getHovered;

    if (!this.ctx) return;
    this.syncLayout();
    const { signal } = this.listeners;
    window.addEventListener('resize', () => this.syncLayout(), { signal });
    this.motion.addEventListener('change', () => this.clearEffects(), { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearEffects();
      else this.invalidatePreviews();
    }, { signal });
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncLayout());
      this.resizeObserver.observe(this.wrapper);
      this.resizeObserver.observe(this.gridEl);
    }
  }

  /** Rebuilds canvas backing size and O(1) cell geometry cache (never called inside rAF). */
  syncLayout(): void {
    if (!this.ctx) return;
    const rect = this.wrapper.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssWidth = Math.max(1, rect.width);
    this.cssHeight = Math.max(1, rect.height);
    this.canvas.width = Math.floor(this.cssWidth * dpr);
    this.canvas.height = Math.floor(this.cssHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.cellCache.clear();
    const cRect = this.canvas.getBoundingClientRect();
    const cells = this.gridEl.querySelectorAll<HTMLElement>('.grid-cell[data-r][data-c]');
    for (const el of cells) {
      const r = el.dataset.r;
      const c = el.dataset.c;
      if (r === undefined || c === undefined) continue;
      const eRect = el.getBoundingClientRect();
      this.cellCache.set(`${r},${c}`, {
        x: eRect.left - cRect.left + eRect.width / 2,
        y: eRect.top - cRect.top + eRect.height / 2,
        size: eRect.width,
      });
    }
    this.invalidatePreviews();
  }

  isMotionReduced(): boolean {
    return this.motion.matches;
  }

  invalidatePreviews(): void {
    this.preview = null;
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.ctx && !this.rafId && !document.hidden) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  private getCenter(r: number, c: number): CellGeometry {
    return this.cellCache.get(`${r},${c}`) ?? { x: 0, y: 0, size: 32 };
  }

  spawnExplosion(r: number, c: number, color = '#e4b15a', scale = 1): void {
    if (!this.ctx || document.hidden) return;
    const { x, y, size } = this.getCenter(r, c);
    this.requestFrame();
    if (this.motion.matches) {
      this.shockwaves.push({
        x,
        y,
        radius: size * 0.36,
        maxRadius: size * 0.36,
        alpha: 0.6,
        lineWidth: 2.4,
        color,
      });
      return;
    }
    this.emberUntil = performance.now() + 2600;
    this.shockwaves.push({
      x,
      y,
      radius: size * 0.2,
      maxRadius: size * (2.1 * scale),
      alpha: 0.95,
      lineWidth: 3.4,
      color,
    });
    this.shockwaves.push({
      x,
      y,
      radius: size * 0.1,
      maxRadius: size * (1.15 * scale),
      alpha: 0.85,
      lineWidth: 2,
      color: '#fff7ed',
    });

    const count = Math.floor(18 * scale);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = (1.7 + Math.random() * 4.2) * scale;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 1,
        decay: 0.024 + Math.random() * 0.022,
        size: 2.2 + Math.random() * 3.8,
        square: Math.random() > 0.45,
        color: Math.random() > 0.28 ? color : '#fff7ed',
      });
    }
  }

  spawnBeam(
    r1: number,
    c1: number,
    r2: number,
    c2: number,
    style: BeamStyle,
  ): void {
    if (!this.ctx || document.hidden) return;
    const p1 = this.getCenter(r1, c1);
    const p2 = this.getCenter(r2, c2);
    const points: BeamPoint[] = [p1];
    if (style === 'arc') {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const distance = Math.hypot(dx, dy);
      if (distance === 0) return;
      const steps = Math.max(4, Math.min(9, Math.round(distance / 15)));
      const variation = Math.min(6, p1.size * (this.motion.matches ? 0.1 : 0.16));
      for (let s = 1; s < steps; s++) {
        const f = s / steps;
        const offset = variation * (s % 2 === 0 ? -0.72 : 1);
        points.push({
          x: p1.x + dx * f - (dy / distance) * offset,
          y: p1.y + dy * f + (dx / distance) * offset,
        });
      }
    }
    points.push(p2);
    this.beams.push({ points, style, life: 1 });
    this.requestFrame();
  }

  spawnRelayPulse(r: number, c: number): void {
    if (!this.ctx || document.hidden) return;
    const { x, y, size } = this.getCenter(r, c);
    this.shockwaves.push({
      x,
      y,
      radius: size * 0.46,
      maxRadius: size * (this.motion.matches ? 0.46 : 0.62),
      alpha: 0.95,
      lineWidth: 2.4,
      color: '#94ffd5',
      relay: true,
    });
    this.requestFrame();
  }

  spawnPopup(r: number, c: number, text: string, color = '#e4b15a', big = false): void {
    if (!this.ctx || document.hidden) return;
    const { x, y } = this.getCenter(r, c);
    const reduced = this.motion.matches;
    const nearby = this.popups.filter(
      (p) => p.life > 0.72 && Math.abs(p.x - x) < 28 && Math.abs(p.y - y) < 34,
    ).length;
    this.ctx.font = `700 ${big ? 16 : 13}px "JetBrains Mono", monospace`;
    const inset = Math.min(this.cssWidth / 2, this.ctx.measureText(text).width / 2 + 4);
    const variedX = x + (reduced ? 0 : (Math.random() - 0.5) * 6);
    this.popups.push({
      x: Math.max(inset, Math.min(this.cssWidth - inset, variedX)),
      y: Math.max(14, y - 5 - nearby * 18),
      vy: reduced ? 0 : -0.95,
      text,
      color,
      big,
      life: 1,
      decay: 0.0155,
    });
    this.requestFrame();
  }

  clearEffects(): void {
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.lastFrameTs = 0;
    this.emberUntil = 0;
    window.clearTimeout(this.barrelTimer);
    window.clearTimeout(this.flashTimer);
    window.clearTimeout(this.shakeTimer);
    this.flashEl.style.opacity = '0';
    this.wrapper.style.transform = '';
    this.particles = [];
    this.shockwaves = [];
    this.beams = [];
    this.popups = [];
    this.highlightedBarrel = null;
    this.ctx?.clearRect(0, 0, this.cssWidth, this.cssHeight);
    this.invalidatePreviews();
  }

  flashBoard(color = 'rgba(228, 177, 90, 0.22)'): void {
    const now = performance.now();
    if (this.motion.matches || document.hidden || now - this.lastFlashTs < 340) return;
    this.lastFlashTs = now;
    this.flashEl.style.background = color;
    this.flashEl.style.opacity = '1';
    window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => {
      this.flashEl.style.opacity = '0';
    }, 125);
  }

  shakeBoard(intensity = 6): void {
    if (this.motion.matches || document.hidden) return;
    const dx = (Math.random() - 0.5) * intensity * 2;
    const dy = (Math.random() - 0.5) * intensity * 2;
    this.wrapper.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    window.clearTimeout(this.shakeTimer);
    this.shakeTimer = window.setTimeout(() => {
      this.wrapper.style.transform = '';
    }, 65);
  }

  private spawnAmbientSparks(wired: Cell[]): void {
    if (wired.length === 0) return;
    const w = wired[Math.floor(Math.random() * wired.length)];
    const { x, y, size } = this.getCenter(w.r, w.c);
    const colors: Record<WireModuleId, string> = {
      c4: '#e4b15a',
      arc: '#58c4dc',
      cross: '#ff5d47',
      amp: '#f0c85c',
      prism: '#bae6fd',
      siphon: '#4ade80',
    };
    this.particles.push({
      x: x + (Math.random() - 0.5) * size * 0.52,
      y: y + (Math.random() - 0.5) * size * 0.52,
      vx: (Math.random() - 0.5) * 0.45,
      vy: -0.55 - Math.random() * 0.7,
      life: 0.85,
      decay: 0.028,
      size: 1.7 + Math.random() * 1.4,
      square: false,
      color: (w.wire && colors[w.wire]) || '#e4b15a',
    });
  }

  private spawnCraterEmbers(craters: Cell[]): void {
    if (craters.length === 0) return;
    const target = craters[Math.floor(Math.random() * craters.length)];
    const { x, y, size } = this.getCenter(target.r, target.c);
    this.particles.push({
      x: x + (Math.random() - 0.5) * size * 0.4,
      y: y + (Math.random() - 0.5) * size * 0.3,
      vx: (Math.random() - 0.5) * 0.25,
      vy: -0.35 - Math.random() * 0.4,
      life: 0.65,
      decay: 0.012,
      size: 3.5 + Math.random() * 3,
      square: false,
      smoke: true,
      color: 'rgba(180, 165, 150, 0.25)',
    });
  }

  private buildPreview(snap: GameSnapshot) {
    const wired: Cell[] = [];
    const barrels: Cell[] = [];
    const craters: Cell[] = [];
    for (const row of snap.board) {
      for (const cell of row) {
        if (cell.wire) wired.push(cell);
        if (cell.barrel) barrels.push(cell);
        if (cell.crater) craters.push(cell);
      }
    }

    const allowDiag = snap.relics.includes('arc_diag');
    const segments = computeArcNetwork(wired, allowDiag, snap.board).segments;
    const hover = this.getHovered();
    const cell = hover && snap.board[hover.r]?.[hover.c];
    const tool = snap.activeTool;
    const available = cell && !cell.revealed && !cell.armored && !cell.wall && !cell.barrel;
    const ghost =
      available && MODULES[tool].isWire && !cell.wire && snap.charges[tool as WireModuleId] > 0
        ? cell
        : null;
    const segmentKey = (s: (typeof segments)[number]) => `${s.from.r},${s.from.c}-${s.to.r},${s.to.c}`;
    const existing = new Set(segments.map(segmentKey));
    const ghostSegments = ghost
      ? computeArcNetwork(
          [...wired, { r: ghost.r, c: ghost.c, wire: tool as WireModuleId }],
          allowDiag,
          snap.board,
        ).segments.filter((s) => !existing.has(segmentKey(s)))
      : [];
    return {
      wired,
      barrels,
      craters,
      segments,
      hover,
      ghost,
      ghostSegments,
      sonar: available && tool === 'sonar' && snap.charges.sonar > 0 ? cell : null,
    };
  }

  private drawTacticalPreviews(
    ctx: CanvasRenderingContext2D,
    snap: GameSnapshot,
    preview: ReturnType<FxEngine['buildPreview']>,
    ts: number,
  ): void {
    if (!snap.board.length || snap.isDetonating) return;

    const { wired, barrels, segments, hover, ghost, ghostSegments, sonar } = preview;
    const t = this.motion.matches ? 0 : ts / 1000;
    const highContrast = document.documentElement.hasAttribute('data-high-contrast');
    const rows = snap.board.length;
    const cols = snap.board[0]?.length ?? 0;
    const ampRadius = snap.relics.includes('thermal_amp') ? 2 : 1;
    const baseCrossRange =
      getModuleStats('cross', snap.moduleLevels.cross).crossRange ?? 2;
    const crossRange = baseCrossRange + (snap.relics.includes('cross_reach') ? 2 : 0);

    const drawCrossRays = (
      r: number,
      c: number,
      stroke: string,
      width: number,
      dash: number[],
      animate: boolean,
    ) => {
      const p0 = this.getCenter(r, c);
      const dirs = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ];
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.lineDashOffset = animate ? -t * 20 : 0;
      for (const [dr, dc] of dirs) {
        let er = r;
        let ec = c;
        for (let step = 1; step <= crossRange; step++) {
          const nr = r + dr * step;
          const nc = c + dc * step;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) break;
          if (snap.board[nr][nc].wall) break;
          er = nr;
          ec = nc;
        }
        if (er === r && ec === c) continue;
        const pe = this.getCenter(er, ec);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(pe.x, pe.y);
        ctx.stroke();
        ctx.setLineDash([]);
        drawCrossTip(ctx, p0, pe, Math.min(9, pe.size * 0.24));
        ctx.setLineDash(dash);
      }
    };

    ctx.save();

    // A. Existing Amp fields
    for (const w of wired) {
      if (w.wire !== 'amp') continue;
      const center = this.getCenter(w.r, w.c);
      const span = center.size * (ampRadius * 2 + 1) + ampRadius * 8;
      ctx.strokeStyle = 'rgba(240, 200, 92, 0.62)';
      ctx.fillStyle = 'rgba(240, 200, 92, 0.08)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -t * 16;
      drawRoundedRect(ctx, center.x - span / 2, center.y - span / 2, span, span, 8);
      ctx.fill();
      ctx.stroke();
    }

    // B. Existing Cross sightlines (wall-stopped)
    for (const w of wired) {
      if (w.wire !== 'cross') continue;
      drawCrossRays(
        w.r, w.c, highContrast ? '#ffb06b' : 'rgba(255, 147, 86, 0.78)',
        highContrast ? 3 : 2.2, [5, 4], true,
      );
    }

    // C. Existing Arc + Prism 90° deflected network (wall-aware)
    for (const seg of segments) {
      const pa = this.getCenter(seg.from.r, seg.from.c);
      const pb = this.getCenter(seg.to.r, seg.to.c);
      const [glow, core] = BEAM_COLORS[seg.isDeflected ? 'prism' : 'arc'];
      ctx.strokeStyle = highContrast ? core : glow;
      ctx.shadowColor = glow;
      ctx.shadowBlur = highContrast || this.motion.matches ? 0 : 6;
      ctx.lineWidth = highContrast ? 3 : 2.4;
      ctx.setLineDash(seg.isDeflected ? [10, 4, 2, 4] : [5, 4]);
      ctx.lineDashOffset = -t * 30;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (seg.isDeflected) {
        ctx.setLineDash([]);
        drawDiamond(ctx, pa, Math.min(8, pa.size * 0.21));
        ctx.stroke();
      }
    }

    // C2. Gas Barrel 3x3 Blast Zone Preview (when chain-armed, hovered, or tapped!)
    const tapBarrel = this.highlightedBarrel;
    for (const { r, c } of barrels) {
      const isHovered = Boolean(hover && hover.r === r && hover.c === c);
      const isTapped = Boolean(tapBarrel && tapBarrel.r === r && tapBarrel.c === c);
      const isChainArmed = wired.some(
        (w) => Math.abs(w.r - r) <= 1 && Math.abs(w.c - c) <= 1,
      );
      if (!isHovered && !isTapped && !isChainArmed) continue;

      const center = this.getCenter(r, c);
      const span = center.size * 3 + 8;
      const emphasis = isHovered || isTapped;
      ctx.strokeStyle = emphasis
        ? 'rgba(255, 168, 64, 0.92)'
        : 'rgba(255, 118, 48, 0.68)';
      ctx.fillStyle = emphasis
        ? 'rgba(255, 118, 48, 0.14)'
        : 'rgba(255, 118, 48, 0.08)';
      ctx.lineWidth = emphasis ? 2.2 : 1.7;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -t * 22;
      drawRoundedRect(ctx, center.x - span / 2, center.y - span / 2, span, span, 8);
      ctx.fill();
      ctx.stroke();
    }

    // D. Ghost Hover Projection
    if (snap.firstClickDone && sonar) {
      const center = this.getCenter(sonar.r, sonar.c);
      const span = center.size * 3 + 8;
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.78)';
      ctx.fillStyle = 'rgba(74, 222, 128, 0.1)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = 0;
      drawRoundedRect(ctx, center.x - span / 2, center.y - span / 2, span, span, 8);
      ctx.fill();
      ctx.stroke();
    }
    if (snap.firstClickDone && ghost) {
      const tool = snap.activeTool;
      if (tool === 'amp') {
        const center = this.getCenter(ghost.r, ghost.c);
        const span = center.size * (ampRadius * 2 + 1) + ampRadius * 8;
        ctx.strokeStyle = 'rgba(240, 200, 92, 0.45)';
        ctx.fillStyle = 'rgba(240, 200, 92, 0.06)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 4]);
        ctx.lineDashOffset = 0;
        drawRoundedRect(ctx, center.x - span / 2, center.y - span / 2, span, span, 8);
        ctx.fill();
        ctx.stroke();
      } else if (tool === 'cross') {
        drawCrossRays(
          ghost.r, ghost.c, highContrast ? '#ffcf9f' : 'rgba(255, 147, 86, 0.58)',
          highContrast ? 2.8 : 2, [3, 4], false,
        );
      }

      for (const seg of ghostSegments) {
        const pa = this.getCenter(seg.from.r, seg.from.c);
        const pb = this.getCenter(seg.to.r, seg.to.c);
        const [glow, core] = BEAM_COLORS[seg.isDeflected ? 'prism' : 'arc'];
        ctx.strokeStyle = highContrast ? core : `${glow}aa`;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = 0;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  /** Pulses a barrel's 3x3 blast zone preview on touch/tap. */
  highlightBarrelZone(r: number, c: number, durationMs = 2400): void {
    this.highlightedBarrel = { r, c };
    this.requestFrame();
    window.clearTimeout(this.barrelTimer);
    this.barrelTimer = window.setTimeout(() => {
      this.highlightedBarrel = null;
      this.requestFrame();
    }, durationMs);
  }

  private loop = (ts: number): void => {
    this.rafId = 0;
    const ctx = this.ctx;
    if (!ctx || document.hidden) return;
    const snap = this.getState();
    const preview = this.preview ??= this.buildPreview(snap);
    const frames = this.lastFrameTs ? Math.min(3, (ts - this.lastFrameTs) / (1000 / 60)) : 1;
    this.lastFrameTs = ts;
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    const animate = !snap.isDetonating && !this.motion.matches && !snap.shopOpen && !snap.isGameOver;
    const hasEmbers = animate && ts < this.emberUntil && preview.craters.length > 0;
    if (animate && ts - this.lastSparkTs > 190) {
      this.lastSparkTs = ts;
      this.spawnAmbientSparks(preview.wired);
    }

    if (hasEmbers && ts - this.lastEmberTs > 420) {
      this.lastEmberTs = ts;
      this.spawnCraterEmbers(preview.craters);
    }

    this.drawTacticalPreviews(ctx, snap, preview, ts);

    // Beams
    const highContrast = document.documentElement.hasAttribute('data-high-contrast');
    const reduced = this.motion.matches;
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life -= 0.035 * frames;
      if (b.life <= 0) {
        this.beams.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = Math.min(1, b.life * 1.6);
      const [glow, core] = BEAM_COLORS[b.style];
      const from = b.points[0];
      const to = b.points[b.points.length - 1];
      ctx.strokeStyle = highContrast ? '#121015' : glow;
      ctx.shadowColor = glow;
      ctx.shadowBlur = reduced || highContrast ? 0 : 9;
      ctx.lineWidth = b.style === 'cross' ? 8 : 5.5;
      ctx.lineCap = b.style === 'cross' ? 'butt' : 'round';
      ctx.beginPath();
      ctx.moveTo(b.points[0].x, b.points[0].y);
      for (let j = 1; j < b.points.length; j++) {
        const point = b.points[j];
        ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();

      ctx.strokeStyle = core;
      ctx.shadowBlur = 0;
      ctx.lineWidth = highContrast ? 3 : 1.9;
      if (b.style === 'prism') ctx.setLineDash([9, 4, 2, 4]);
      ctx.stroke();

      ctx.setLineDash([]);
      if (b.style === 'prism') {
        drawDiamond(ctx, from, 6);
        ctx.stroke();
      } else if (b.style === 'cross') {
        drawCrossTip(ctx, from, to, 8);
      }

      ctx.restore();
    }

    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.radius += (s.maxRadius - s.radius) * (1 - 0.78 ** frames);
      s.alpha -= (s.relay ? 0.032 : 0.045) * frames;
      if (s.alpha <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth;
      if (s.relay) {
        drawDiamond(ctx, { x: s.x, y: s.y }, s.radius);
        ctx.setLineDash([6, 3]);
      } else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Particles & Crater smoke
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * frames;
      p.y += p.vy * frames;
      if (!p.smoke) {
        const friction = 0.94 ** frames;
        p.vx *= friction;
        p.vy *= friction;
      }
      p.life -= p.decay * frames;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      const sz = p.smoke ? p.size * (1.3 - p.life * 0.4) : p.size * p.life;
      if (p.square) {
        ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, sz), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Floating popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.y += pop.vy * frames;
      pop.life -= pop.decay * frames;
      if (pop.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = Math.min(1, pop.life * 1.5);
      ctx.font = `700 ${pop.big ? 16 : 13}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(7, 9, 14, 0.95)';
      ctx.strokeText(pop.text, pop.x, Math.max(14, pop.y));
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, Math.max(14, pop.y));
      ctx.restore();
    }

    const animatingPreview = animate && (
      preview.wired.length > 0 || this.highlightedBarrel ||
      preview.barrels.some((barrel) => barrel.r === preview.hover?.r && barrel.c === preview.hover.c)
    );
    if (
      animatingPreview || hasEmbers || this.beams.length ||
      this.shockwaves.length || this.particles.length || this.popups.length
    ) {
      this.requestFrame();
    } else {
      this.lastFrameTs = 0;
    }
  };

  destroy(): void {
    this.listeners.abort();
    this.resizeObserver?.disconnect();
    this.clearEffects();
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }
}
