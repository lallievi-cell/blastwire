import { MODULES } from '../data/modules';
import { getBastionPhase } from '../engine/Bastion';
import { getNeighbors, getNumberMarkStatus } from '../engine/MinesweeperLogic';
import { TUTORIAL_STEPS } from '../tutorial/scenarios';
import type { Cell, GameSnapshot } from '../types/game';
import { MODULE_ICONS, TILE_ICONS } from './icons';

export interface BoardCallbacks {
  onCellAction: (r: number, c: number, isSecondary: boolean) => void;
  onHoverChange: (cell: { r: number; c: number } | null) => void;
}

type CellPosition = { r: number; c: number };

export class BoardView {
  private container: HTMLElement;
  private wrapper: HTMLElement;
  private callbacks: BoardCallbacks;

  private gridRows = 0;
  private gridCols = 0;
  private cellEls: HTMLElement[][] = [];
  private prevStateKey: string[][] = [];
  private focusedNeighbors: HTMLElement[] = [];
  private lastBoardSnapshot: Cell[][] = [];
  private tabStop: HTMLElement | null = null;
  private pointedCell: CellPosition | null = null;

  // Touch long-press tracking
  private pressTimer: number | null = null;
  private pressingEl: HTMLElement | null = null;
  private longPressFired = false;

  constructor(
    container: HTMLElement,
    wrapper: HTMLElement,
    callbacks: BoardCallbacks,
  ) {
    this.container = container;
    this.wrapper = wrapper;
    this.callbacks = callbacks;
    this.container.setAttribute('aria-describedby', 'board-controls-hint');
    this.attachDelegatedEvents();
  }

  private getCellFromTarget(target: EventTarget | null): { r: number; c: number; el: HTMLElement } | null {
    if (!(target instanceof Element)) return null;
    const el = target.closest('.grid-cell') as HTMLElement | null;
    if (!el || !this.container.contains(el)) return null;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    if (Number.isNaN(r) || Number.isNaN(c)) return null;
    return { r, c, el };
  }

  private clearNeighborFocus(): void {
    for (const el of this.focusedNeighbors) {
      el.classList.remove('neighbor-focus', 'neighbor-chord-safe');
    }
    this.focusedNeighbors = [];
  }

  private highlightNeighborsIfNumber(r: number, c: number): void {
    this.clearNeighborFocus();
    const cell = this.lastBoardSnapshot[r]?.[c];
    if (!cell || !cell.revealed || cell.scrambled || cell.adjMines <= 0) return;

    const status = getNumberMarkStatus(this.lastBoardSnapshot, cell);
    const focusClass = status === 'exact' ? 'neighbor-chord-safe' : 'neighbor-focus';

    for (const n of getNeighbors(this.lastBoardSnapshot, r, c)) {
      if (!n.revealed && !n.wall && !n.barrel && !n.armored && !n.wire && !n.pinned) {
        const nel = this.cellEls[n.r]?.[n.c];
        if (nel) {
          nel.classList.add(focusClass);
          this.focusedNeighbors.push(nel);
        }
      }
    }
  }

  private cancelLongPress(): void {
    if (this.pressTimer !== null) {
      window.clearTimeout(this.pressTimer);
      this.pressTimer = null;
    }
    if (this.pressingEl) {
      this.pressingEl.classList.remove('cell-pressing');
      this.pressingEl = null;
    }
  }

  private attachDelegatedEvents(): void {
    this.container.addEventListener('click', (e) => {
      const hit = this.getCellFromTarget(e.target);
      if (!hit) return;
      e.preventDefault();
      if (this.longPressFired) {
        this.longPressFired = false;
        return;
      }
      this.callbacks.onCellAction(hit.r, hit.c, false);
    });

    this.container.addEventListener('contextmenu', (e) => {
      const hit = this.getCellFromTarget(e.target);
      if (!hit) return;
      e.preventDefault();
      this.callbacks.onCellAction(hit.r, hit.c, true);
    });

    this.container.addEventListener(
      'touchstart',
      (e) => {
        const hit = this.getCellFromTarget(e.target);
        if (!hit) return;
        this.cancelLongPress();
        this.longPressFired = false;
        this.pressingEl = hit.el;
        hit.el.classList.add('cell-pressing');
        this.pressTimer = window.setTimeout(() => {
          this.pressTimer = null;
          if (this.pressingEl) {
            this.pressingEl.classList.remove('cell-pressing');
            this.pressingEl = null;
          }
          this.longPressFired = true;
          this.callbacks.onCellAction(hit.r, hit.c, true);
        }, 300);
      },
      { passive: true },
    );

    const endTouch = () => this.cancelLongPress();
    this.container.addEventListener('touchend', endTouch);
    this.container.addEventListener('touchmove', endTouch);
    this.container.addEventListener('touchcancel', endTouch);

    this.container.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const hit = this.getCellFromTarget(e.target);
      if (!hit || this.getCellFromTarget(e.relatedTarget)?.el === hit.el) return;
      this.pointedCell = { r: hit.r, c: hit.c };
      this.inspectCell(this.pointedCell);
    });

    this.container.addEventListener('pointerleave', () => {
      this.pointedCell = null;
      const focused = this.getCellFromTarget(document.activeElement);
      this.inspectCell(focused?.el.matches(':focus-visible') ? focused : null);
    });

    this.container.addEventListener('focusin', (e) => {
      const hit = this.getCellFromTarget(e.target);
      if (!hit) return;
      this.setTabStop(hit.el);
      this.inspectCell(hit);
    });

    this.container.addEventListener('focusout', (e) => {
      if (!this.getCellFromTarget(e.relatedTarget)) this.inspectCell(this.pointedCell);
    });

    this.container.addEventListener('keydown', (e) => this.handleGridKey(e));
  }

  private inspectCell(cell: CellPosition | null): void {
    this.callbacks.onHoverChange(cell ? { r: cell.r, c: cell.c } : null);
    if (cell) this.highlightNeighborsIfNumber(cell.r, cell.c);
    else this.clearNeighborFocus();
  }

  private setTabStop(el: HTMLElement): void {
    if (this.tabStop === el) return;
    if (this.tabStop) this.tabStop.tabIndex = -1;
    this.tabStop = el;
    el.tabIndex = 0;
  }

  focusCurrentCell(): void {
    this.tabStop?.focus();
  }

  private handleGridKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.altKey || e.metaKey) return;
    const hit = this.getCellFromTarget(e.target);
    if (!hit) return;

    let { r, c } = hit;
    switch (e.key) {
      case 'ArrowUp':
        r = Math.max(0, r - 1);
        break;
      case 'ArrowDown':
        r = Math.min(this.gridRows - 1, r + 1);
        break;
      case 'ArrowLeft':
        c = Math.max(0, c - 1);
        break;
      case 'ArrowRight':
        c = Math.min(this.gridCols - 1, c + 1);
        break;
      case 'Home':
        if (e.ctrlKey) r = 0;
        c = 0;
        break;
      case 'End':
        if (e.ctrlKey) r = this.gridRows - 1;
        c = this.gridCols - 1;
        break;
      case 'Enter':
        if (e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) this.callbacks.onCellAction(r, c, e.shiftKey);
        return;
      default:
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    const next = this.cellEls[r]?.[c];
    if (next && next !== hit.el) next.focus();
  }

  private ensureGridDOM(rows: number, cols: number): boolean {
    if (this.gridRows === rows && this.gridCols === cols) return false;
    const restoreFocus = this.getCellFromTarget(document.activeElement);
    this.cancelLongPress();
    this.clearNeighborFocus();
    this.pointedCell = null;
    this.tabStop = null;
    this.gridRows = rows;
    this.gridCols = cols;
    this.container.innerHTML = '';
    this.wrapper.style.setProperty('--grid-columns', String(cols));
    this.container.classList.toggle('dense', cols >= 9);

    this.cellEls = [];
    this.prevStateKey = [];

    const frag = document.createDocumentFragment();
    for (let r = 0; r < rows; r++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'grid-row';
      rowEl.setAttribute('role', 'row');
      rowEl.setAttribute('aria-label', `Riga ${r + 1}`);
      const elRow: HTMLElement[] = [];
      const keyRow: string[] = [];
      for (let c = 0; c < cols; c++) {
        const el = document.createElement('div');
        el.className = 'grid-cell cell-hidden';
        el.setAttribute('role', 'gridcell');
        el.tabIndex = -1;
        el.dataset.r = String(r);
        el.dataset.c = String(c);
        elRow.push(el);
        keyRow.push('');
        rowEl.appendChild(el);
      }
      this.cellEls.push(elRow);
      this.prevStateKey.push(keyRow);
      frag.appendChild(rowEl);
    }
    this.container.appendChild(frag);
    const r = restoreFocus ? Math.min(restoreFocus.r, rows - 1) : Math.floor(rows / 2);
    const c = restoreFocus ? Math.min(restoreFocus.c, cols - 1) : Math.floor(cols / 2);
    const active = this.cellEls[r]?.[c];
    if (active) {
      this.setTabStop(active);
      if (restoreFocus) active.focus({ preventScroll: true });
    }
    return true;
  }

  /** Renders board via dirty-cell diffing. Returns true if grid dimensions changed. */
  render(snap: GameSnapshot, overrideBoard?: Cell[][]): boolean {
    const board = overrideBoard ?? snap.board;
    const outerIntact = getBastionPhase(snap.isDetonating ? snap.board : board) === 'outer';
    this.lastBoardSnapshot = board;
    const rows = board.length;
    const cols = board[0]?.length ?? 0;
    const rebuilt = this.ensureGridDOM(rows, cols);

    const wiredCount = board.flat().filter((c) => c.wire !== null).length;
    this.wrapper.classList.toggle('danger-low', snap.shields === 1);
    this.wrapper.classList.toggle('armed-ready', wiredCount > 0 && snap.shields > 1);

    const tutTarget = snap.tutorialMode
      ? TUTORIAL_STEPS[snap.tutorialStep]?.targetCell
      : undefined;

    const hasHotspotMaster = snap.relics.includes('hotspot_master');

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = board[r][c];
        const markStatus = getNumberMarkStatus(board, cell);
        const hasUnopened =
          cell.revealed && cell.adjMines > 0
            ? getNeighbors(board, r, c).some(
                (n) =>
                  !n.revealed &&
                  !n.wall &&
                  !n.barrel &&
                  !n.armored &&
                  !n.wire &&
                  !n.pinned,
              )
            : false;
        const isTutTarget =
          tutTarget !== undefined && tutTarget.r === r && tutTarget.c === c;

        const key = `${cell.wall ? 1 : 0}|${cell.barrel ? 1 : 0}|${
          cell.bastionTarget ? 1 : 0
        }|${cell.armored ? 1 : 0}|${cell.revealed ? 1 : 0}|${cell.crater ? 1 : 0}|${
          cell.revealed && cell.scrambled ? 1 : 0
        }|${cell.revealed && !cell.scrambled ? cell.adjMines : ''}|${cell.wire ?? ''}|${cell.wireOrder}|${
          cell.pinned ? 1 : 0
        }|${cell.sonarPing ? 1 : 0}|${cell.crystal ? 1 : 0}|${
          cell.hotspot ? (hasHotspotMaster ? 3 : 2) : 0
        }|${cell.omegaCore ? 1 : 0}|${cell.omegaShield ? 1 : 0}|${markStatus}|${
          hasUnopened ? 1 : 0
        }|${isTutTarget ? 1 : 0}|${cell.relay ? 1 : 0}|${cell.relayActivated ? 1 : 0}|${cell.relayOrder ?? ''}|${
          cell.missionTarget ? 1 : 0
        }|${cell.bastionPlate ?? ''}|${cell.bastionPlate === 'inner' && outerIntact ? 1 : 0}`;

        if (!rebuilt && this.prevStateKey[r][c] === key) continue;
        const wasRevealed = this.prevStateKey[r][c].split('|')[4] === '1';
        this.prevStateKey[r][c] = key;

        const el = this.cellEls[r][c];
        this.patchCellElement(
          el,
          cell,
          markStatus,
          hasUnopened,
          hasHotspotMaster,
          isTutTarget,
          !rebuilt && !wasRevealed && cell.revealed,
          outerIntact,
        );
      }
    }

    return rebuilt;
  }

  private patchCellElement(
    el: HTMLElement,
    cell: Cell,
    markStatus: 'under' | 'exact' | 'over',
    hasUnopened: boolean,
    hasHotspotMaster: boolean,
    isTutTarget: boolean,
    justRevealed: boolean,
    outerIntact: boolean,
  ): void {
    const classes: string[] = ['grid-cell'];
    const labels: string[] = [`Riga ${cell.r + 1}, colonna ${cell.c + 1}`];
    let html = '';

    if (cell.wall) {
      classes.push('cell-wall');
      labels.push('Pilastro d’acciaio');
      html = TILE_ICONS.wall;
    } else if (cell.barrel) {
      classes.push('cell-barrel');
      labels.push('Barile di gas, onda tre per tre');
      html = `${TILE_ICONS.barrel}<span class="tile-subtag barrel">3×3</span>`;
    } else if (cell.armored) {
      classes.push('cell-armored');
      labels.push('Piastra blindata');
      html = TILE_ICONS.armor;
    } else if (cell.revealed) {
      classes.push(cell.crater ? 'cell-crater' : 'cell-revealed');
      if (justRevealed) classes.push('cell-just-revealed');

      if (cell.scrambled) {
        labels.push('Numero criptato');
        html = `<span class="cell-emp-mark" title="Numero disturbato: fai esplodere una bomba vicina">?</span>`;
      } else if (cell.adjMines > 0) {
        labels.push(cell.adjMines === 1 ? '1 mina adiacente' : `${cell.adjMines} mine adiacenti`);
        classes.push(`num-${cell.adjMines}`, 'chordable');
        if (markStatus === 'exact' && hasUnopened) {
          classes.push('chord-ready');
          labels.push('Contrassegni pari all’indizio');
          html = `<span class="cell-num-glyph">${cell.adjMines}</span><span class="chord-check">✓</span>`;
        } else if (markStatus === 'exact') {
          classes.push('chord-done');
          html = `<span class="cell-num-glyph">${cell.adjMines}</span>`;
        } else if (markStatus === 'over') {
          classes.push('over-flagged');
          labels.push('Troppe mine contrassegnate');
          html = `<span class="cell-num-glyph">${cell.adjMines}</span><span class="chord-check chord-warning">!</span>`;
        } else {
          html = `<span class="cell-num-glyph">${cell.adjMines}</span>`;
        }
      } else if (cell.crater) {
        html = TILE_ICONS.crater;
      } else {
        labels.push('Casella scoperta, zero mine adiacenti');
        html = `<span class="cell-zero-dot"></span>`;
      }
      if (cell.crater) labels.push('Cratere');
    } else {
      // Covered tile
      const multTag = hasHotspotMaster ? '×3' : '×2';
      let badges = '';
      if (cell.hotspot) {
        badges += `<span class="tile-corner-tag gold">${multTag}</span>`;
        labels.push(`Casella d’oro, punti per ${hasHotspotMaster ? 'tre' : 'due'}`);
      }
      if (cell.crystal) {
        badges += `<span class="tile-corner-tag cyan${cell.hotspot ? ' left' : ''}">+₡</span>`;
        labels.push('Vena di cristallo');
      }
      if (cell.omegaCore) labels.push(cell.omegaShield ? 'Nucleo Omega schermato' : 'Nucleo Omega');
      if (cell.sonarPing) labels.push('Mina individuata dal Radar');

      if (cell.wire) {
        labels.push(`${MODULES[cell.wire].name}, carica numero ${cell.wireOrder}`);
        classes.push('cell-wired', `cell-wired-${cell.wire}`);
        if (cell.omegaCore) {
          classes.push('cell-omega-core');
          if (cell.omegaShield) classes.push('cell-omega-shielded');
        }
        html = `${MODULE_ICONS[cell.wire]}<span class="wire-order-badge">${cell.wireOrder}</span>${badges}`;
      } else if (cell.omegaCore) {
        classes.push('cell-omega-core');
        if (cell.omegaShield) classes.push('cell-omega-shielded');
        html = `${TILE_ICONS.omegaCore}<span class="tile-subtag omega">${cell.omegaShield ? 'SCUDO' : 'NUCLEO'}</span>`;
      } else if (cell.pinned) {
        classes.push('cell-pinned');
        labels.push('Bandiera');
        html = `${MODULE_ICONS.pin}${badges}`;
      } else {
        classes.push('cell-hidden');
        if (!cell.sonarPing) labels.push('Casella coperta');
        if (cell.sonarPing) {
          classes.push('cell-sonar-ping');
          html = `${TILE_ICONS.sonarPing}${badges}`;
        } else if (cell.crystal) {
          html = `<span class="tile-embed-icon crystal">${TILE_ICONS.crystal}</span>${badges}`;
        } else if (cell.hotspot) {
          html = `<span class="tile-embed-icon hotspot">${TILE_ICONS.hotspot}</span>${badges}`;
        } else {
          html = badges;
        }
      }

      if (cell.crystal) classes.push('cell-crystal');
      if (cell.hotspot) classes.push('cell-hotspot');
      if (cell.bastionTarget) {
        classes.push('cell-bastion-target');
        labels.push('Mirino del Bastione');
        html += `<span class="bastion-reticle-overlay">${TILE_ICONS.bastionReticle}</span>`;
      }
    }

    if (cell.relay) {
      classes.push('cell-relay');
      if (cell.relayActivated) classes.push('cell-relay-charged');
      const relayLetter = cell.relayOrder === 1 ? 'A' : cell.relayOrder === 2 ? 'B' : '';
      const relayName = relayLetter ? `Relè ${relayLetter}` : 'Relè';
      const badge = relayLetter || 'RELÈ';
      const objectiveClass = relayLetter ? 'tile-objective-badge relay-letter' : 'tile-objective-badge';
      labels.push(`${relayName} ${cell.relayActivated ? 'attivato' : 'da attivare con un’onda'}`);
      html += `<span class="${objectiveClass}">${cell.relayActivated ? '✓ ' : ''}${badge}</span>`;
    } else if (cell.bastionPlate) {
      const outer = cell.bastionPlate === 'outer';
      const name = outer ? 'Paratia esterna' : 'Paratia interna';
      const status = !cell.armored ? 'abbattuta' : outer ? 'da abbattere' : outerIntact ? 'protetta' : 'esposta';
      const badge = !cell.armored ? '✓' : outer ? '1' : outerIntact ? '2 ▪' : '2 ↗';
      classes.push('cell-bastion-plate', outer ? 'cell-bastion-outer' : 'cell-bastion-inner');
      if (cell.armored && !outer && outerIntact) classes.push('cell-bastion-sealed');
      if (!cell.armored) classes.push('cell-mission-target-complete');
      labels.push(`${name} ${status}`);
      html += `<span class="tile-objective-badge bastion-plate-badge">${badge}</span>`;
    } else if (cell.missionTarget) {
      const completed = !cell.barrel && !cell.armored;
      classes.push('cell-mission-target');
      if (completed) classes.push('cell-mission-target-complete');
      labels.push(completed ? 'Bersaglio colpito' : 'Bersaglio di missione');
      html += `<span class="tile-objective-badge">${completed ? '✓' : 'OB.'}</span>`;
    }

    if (isTutTarget) {
      classes.push('cell-tut-target');
      labels.push('Bersaglio della guida');
    }

    el.className = classes.join(' ');
    el.setAttribute('aria-label', labels.join('. '));
    el.innerHTML = html;
    for (const decoration of el.children) decoration.setAttribute('aria-hidden', 'true');
  }

  pulseDroppedNumbers(coords: { r: number; c: number }[]): void {
    for (const { r, c } of coords) {
      const el = this.cellEls[r]?.[c];
      if (!el) continue;
      el.classList.remove('cell-num-dropped');
      void el.offsetWidth;
      el.classList.add('cell-num-dropped');
    }
  }

  pulseArmorSlam(coords: { r: number; c: number }[]): void {
    for (const { r, c } of coords) {
      const el = this.cellEls[r]?.[c];
      if (!el) continue;
      el.classList.remove('cell-armor-slam');
      void el.offsetWidth;
      el.classList.add('cell-armor-slam');
    }
  }
}
