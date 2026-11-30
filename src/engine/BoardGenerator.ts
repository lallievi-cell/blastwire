import { getModuleStats } from '../data/modules';
import type { Cell, LayoutPattern, SectorConfig } from '../types/game';
import { resolveDetonation, type DetonationContext } from './DetonationResolver';
import { cloneBoard, floodReveal, getNeighbors, recalculateCounts } from './MinesweeperLogic';
import type { SeededRng } from './prng';

export function createEmptyBoard(rows: number, cols: number): Cell[][] {
  const board: Cell[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: Cell[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        r,
        c,
        wall: false,
        barrel: false,
        bastionTarget: false,
        isMine: false,
        omegaCore: false,
        omegaShield: false,
        revealed: false,
        crater: false,
        armored: false,
        crystal: false,
        hotspot: false,
        scrambled: false,
        sonarPing: false,
        pinned: false,
        wire: null,
        wireOrder: 0,
        adjMines: 0,
        prevAdjMines: null,
      });
    }
    board.push(row);
  }
  return board;
}

/**
 * Stamps recognizable architectural walls/pillars onto a board BEFORE first click
 * so the player sees the room layout immediately and chooses where to open!
 */
export function applyLayoutWalls(board: Cell[][], layout: LayoutPattern): void {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const setWall = (r: number, c: number) => {
    if (r >= 0 && r < rows && c >= 0 && c < cols) {
      board[r][c].wall = true;
    }
  };

  if (layout === 'open') return;

  if (layout === 'pillars') {
    // 4 symmetric corner-inset pillars -> rewards Specchio (Prism) routing!
    const r1 = Math.floor(rows / 3);
    const r2 = rows - 1 - r1;
    const c1 = Math.floor(cols / 3);
    const c2 = cols - 1 - c1;
    setWall(r1, c1);
    setWall(r1, c2);
    setWall(r2, c1);
    setWall(r2, c2);
    return;
  }

  if (layout === 'vault') {
    // 4 corner bastion blocks + 2 central dividers
    setWall(0, 0);
    setWall(0, cols - 1);
    setWall(rows - 1, 0);
    setWall(rows - 1, cols - 1);
    const midR = Math.floor(rows / 2);
    setWall(midR, 2);
    setWall(midR, cols - 3);
    return;
  }

  if (layout === 'corridors') {
    // Two broken horizontal steel bulkheads with gaps
    const rTop = Math.floor(rows / 3);
    const rBot = rows - 1 - rTop;
    for (let c = 1; c < cols - 1; c++) {
      if (c === Math.floor(cols / 2) || c === Math.floor(cols / 2) - 1) continue;
      if (c % 2 === 1) setWall(rTop, c);
      if (c % 2 === 0) setWall(rBot, c);
    }
    return;
  }

  if (layout === 'crossroads') {
    // 4 short inner cross walls leaving wide central intersection
    const midR = Math.floor(rows / 2);
    const midC = Math.floor(cols / 2);
    setWall(1, midC);
    setWall(rows - 2, midC);
    setWall(midR, 1);
    setWall(midR, cols - 2);
    return;
  }

  if (layout === 'reactor') {
    // Octagonal reactor chamber corners + 4 inner cooling pylons
    setWall(0, 0);
    setWall(0, cols - 1);
    setWall(rows - 1, 0);
    setWall(rows - 1, cols - 1);
    setWall(2, 2);
    setWall(2, cols - 3);
    setWall(rows - 3, 2);
    setWall(rows - 3, cols - 3);
  }
}

export function populateMinesAndAnomalies(
  board: Cell[][],
  cfg: SectorConfig,
  safeR: number,
  safeC: number,
  rng: SeededRng,
): void {
  const kind = cfg.objectiveKind;
  if (kind !== 'relay' && kind !== 'plate' && kind !== 'barrel' && kind !== 'omega') {
    populateBoard(board, cfg, safeR, safeC, rng);
    return;
  }

  let fallback: Cell[][] | undefined;
  let legacyFallback: Cell[][] | undefined;
  let draft = cloneBoard(board);
  const maxAttempts = cfg.bastionPhases ? 24 : 12;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    draft = cloneBoard(board);
    if (!populateBoard(draft, cfg, safeR, safeC, rng.fork(`objective:${attempt}`))) continue;

    if (cfg.bastionPhases) {
      legacyFallback ??= draft;
      // Two scans/digs at most, so the initial telegraph cannot armor a needed fuse.
      const sources = findVisibleMines(draft, safeR, safeC, Math.min(cfg.moves, 2));
      if (hasBastionPlan(draft, sources)) {
        fallback = draft;
        break;
      }
      fallback ??= hasBastionPlan(draft, new Set(draft.flat().filter((cell) => cell.isMine)))
        ? draft : undefined;
      continue;
    }

    fallback ??= draft;
    const sources = findVisibleMines(draft, safeR, safeC, cfg.moves);
    const targets = draft.flat().filter((cell) => cell.missionTarget || cell.relay);
    const solvable = kind === 'barrel'
      ? targets.some((target) => getNeighbors(draft, target.r, target.c).some((cell) => sources.has(cell)))
      : hasDistinctSources(targets.map((target) => findCrossSources(draft, target, sources)));
    if (solvable) {
      fallback = draft;
      break;
    }
  }

  // The engine holds the clicked cell across generation. Keep its identity intact.
  const selected = fallback ?? legacyFallback ?? draft;
  for (const row of selected) {
    for (const cell of row) {
      // A valid ordinary plate mission is the last resort if no two-phase map can be found.
      if (!fallback && legacyFallback) delete cell.bastionPlate;
      Object.assign(board[cell.r][cell.c], cell);
    }
  }
}

function populateBoard(
  board: Cell[][],
  cfg: SectorConfig,
  safeR: number,
  safeC: number,
  rng: SeededRng,
): boolean {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;

  const candidates: Cell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = board[r][c];
      if (cell.wall) continue;
      if (Math.abs(r - safeR) <= 1 && Math.abs(c - safeC) <= 1) continue;
      candidates.push(cell);
    }
  }
  rng.shuffle(candidates);

  const mineCount = Math.min(cfg.mines, candidates.length);
  for (let i = 0; i < mineCount; i++) {
    candidates[i].isMine = true;
  }

  if (cfg.anomaly === 'omega' && mineCount > 0) {
    const interiorMines = candidates
      .slice(0, mineCount)
      .filter((t) => t.r > 1 && t.r < rows - 2 && t.c > 1 && t.c < cols - 2);
    const coreCell =
      interiorMines.length > 0 ? interiorMines[0] : candidates[0];
    coreCell.omegaCore = true;
    coreCell.omegaShield = true;
  }

  const safeCells = candidates.slice(mineCount);
  const missionPlaced = placeMissionTargets(board, cfg, safeCells, safeR, safeC, rng);

  // Hotspots are independent of mine placement on eligible tiles.
  const hsPool = rng.shuffle(candidates.filter((cell) => !cell.omegaCore && !cell.relay && !cell.missionTarget));
  for (const tile of hsPool.slice(0, cfg.hotspots)) {
    tile.hotspot = true;
  }

  const barrelCount = cfg.barrels - safeCells.filter((cell) => cell.barrel).length;
  if (barrelCount > 0) {
    const barrelPool = rng.shuffle(
      safeCells.filter((cell) => (
        !cell.hotspot && !cell.relay && !cell.missionTarget
        && (Math.abs(cell.r - safeR) > 2 || Math.abs(cell.c - safeC) > 2)
      )),
    );
    for (let i = 0; i < Math.min(barrelCount, barrelPool.length); i++) {
      barrelPool[i].barrel = true;
    }
  }

  // Crystals can cover a mine or a safe tile.
  if (
    cfg.anomaly === 'crystals' ||
    cfg.anomaly === 'armor' ||
    cfg.anomaly === 'scramble' ||
    cfg.anomaly === 'omega'
  ) {
    const crysCount = cfg.anomaly === 'crystals' ? 6 : cfg.anomaly === 'omega' ? 5 : 4;
    const crysPool = rng.shuffle([...candidates]);
    let placed = 0;
    for (const tile of crysPool) {
      if (placed >= crysCount) break;
      if (!tile.omegaCore && !tile.hotspot && !tile.barrel && !tile.relay && !tile.missionTarget) {
        tile.crystal = true;
        placed++;
      }
    }
  }

  // Leave space for the opening by putting the extra plates outside its 5×5 area.
  if (cfg.anomaly === 'armor' || cfg.anomaly === 'omega' || cfg.anomaly === 'bastion') {
    const armCount =
      cfg.anomaly === 'omega' ? 5 : cfg.anomaly === 'bastion' ? 3 : 6;
    const outerSafe = safeCells.filter((cell) => (
      !cell.crystal && !cell.hotspot && !cell.barrel && !cell.relay && !cell.missionTarget
      && (Math.abs(cell.r - safeR) > 2 || Math.abs(cell.c - safeC) > 2)
    ));
    const armPool = rng.shuffle(outerSafe);
    const extraCount = Math.max(0, armCount - safeCells.filter((cell) => cell.armored).length);
    for (const tile of armPool.slice(0, extraCount)) {
      tile.armored = true;
    }
  }

  if (cfg.anomaly === 'scramble' || cfg.anomaly === 'omega') {
    const maxScr = cfg.anomaly === 'omega' ? 4 : 6;
    const scrPool = rng.shuffle(
      safeCells.filter((t) => !t.armored && !t.barrel && !t.relay),
    );
    for (let i = 0; i < Math.min(maxScr, scrPool.length); i++) {
      scrPool[i].scrambled = true;
    }
  }

  recalculateCounts(board, false);
  return missionPlaced;
}

const CROSS_DIRECTIONS = [[-1, 0], [0, 1], [1, 0], [0, -1]] as const;
const STARTER_CROSS_RANGE = getModuleStats('cross', 1).crossRange ?? 2;

function findCrossSources(board: Cell[][], target: Cell, mines: Set<Cell>): Cell[] {
  const sources: Cell[] = [];
  for (const [dr, dc] of CROSS_DIRECTIONS) {
    for (let distance = 1; distance <= STARTER_CROSS_RANGE; distance++) {
      const cell = board[target.r + dr * distance]?.[target.c + dc * distance];
      if (!cell || cell.wall) break;
      if (mines.has(cell) && !cell.omegaCore && !cell.armored) sources.push(cell);
    }
  }
  return sources;
}

const BASTION_TEST_CONTEXT: DetonationContext = {
  chassisId: 'demolisher',
  relics: [],
  anomaly: 'bastion',
  surgicalBonusMult: 0,
  sectorScore: 0,
  sectorTarget: 0,
  shields: 3,
  maxShields: 3,
};

function hasBastionPlan(board: Cell[][], sources: Set<Cell>): boolean {
  const outer = board.flat().find((cell) => cell.bastionPlate === 'outer');
  const inner = board.flat().find((cell) => cell.bastionPlate === 'inner');
  if (!outer || !inner) return false;

  const outerSources = findCrossSources(board, outer, sources);
  const innerSources = findCrossSources(board, inner, sources);
  for (const first of outerSources) {
    const next = resolveDetonation(board, [{ ...first, wire: 'cross', wireOrder: 1 }], BASTION_TEST_CONTEXT)
      .endBoardSnapshot;
    if (next[outer.r][outer.c].armored || !next[inner.r][inner.c].armored) continue;
    // These positions were deducible before firing, so the final salvo can be immediate.
    if (innerSources.some(({ r, c }) => next[r][c].isMine && !next[r][c].armored)) return true;
  }
  return false;
}

function hasDistinctSources(choices: Cell[][]): boolean {
  const claimed = new Map<Cell, number>();
  function findSource(index: number, visited: Set<Cell>): boolean {
    for (const source of choices[index]) {
      if (visited.has(source)) continue;
      visited.add(source);
      const previous = claimed.get(source);
      if (previous === undefined || findSource(previous, visited)) {
        claimed.set(source, index);
        return true;
      }
    }
    return false;
  }
  return choices.every((_, index) => findSource(index, new Set()));
}

function placeMissionTargets(
  board: Cell[][],
  cfg: SectorConfig,
  safeCells: Cell[],
  safeR: number,
  safeC: number,
  rng: SeededRng,
): boolean {
  const kind = cfg.objectiveKind;
  if (kind !== 'relay' && kind !== 'plate' && kind !== 'barrel' && kind !== 'omega') return true;

  const required = cfg.objectiveCount ?? 2;
  recalculateCounts(board);
  const visibleMines = findVisibleMines(board, safeR, safeC, cfg.moves);
  const allMines = new Set(board.flat().filter((cell) => cell.isMine && !cell.omegaCore));
  const candidates = rng.shuffle([...safeCells]);

  if (kind === 'barrel') {
    const canBeBarrel = new Set(candidates);
    function selectCluster(mines: Set<Cell>): Cell[] | undefined {
      for (const start of candidates) {
        if (!getNeighbors(board, start.r, start.c).some((center) => mines.has(center))) continue;
        const cluster = new Set([start]);
        for (const cell of cluster) {
          if (cluster.size >= required) break;
          for (const neighbor of getNeighbors(board, cell.r, cell.c)) {
            if (canBeBarrel.has(neighbor)) cluster.add(neighbor);
            if (cluster.size >= required) break;
          }
        }
        if (cluster.size >= required) return [...cluster];
      }
      return undefined;
    }

    const cluster = selectCluster(visibleMines) ?? selectCluster(allMines);
    if (!cluster) return false;
    for (const barrel of cluster) {
      barrel.barrel = true;
      barrel.missionTarget = true;
    }
    return true;
  }

  function selectTargets(mines: Set<Cell>): Cell[] | undefined {
    const offers = candidates.map((cell) => ({ cell, sources: findCrossSources(board, cell, mines) }));
    offers.sort((a, b) => b.sources.length - a.sources.length);
    const separate = (kind === 'plate' && cfg.anomaly === 'bastion') || cfg.orderedRelays;

    for (const [index, first] of offers.entries()) {
      if (first.sources.length === 0) break;
      const selected = [first];
      for (const offer of offers.slice(index + 1)) {
        if (selected.length === required) break;
        if (separate && selected.some(({ cell }) => (
          Math.abs(cell.r - offer.cell.r) + Math.abs(cell.c - offer.cell.c) <= 2 * STARTER_CROSS_RANGE
        ))) continue;
        const sourceOptions = [...selected.map(({ sources }) => sources), offer.sources];
        if (hasDistinctSources(sourceOptions)) selected.push(offer);
      }
      if (selected.length === required) return selected.map(({ cell }) => cell);
    }
    return undefined;
  }

  const selected = selectTargets(visibleMines) ?? selectTargets(allMines);
  if (!selected) return false;
  for (const [index, target] of selected.entries()) {
    if (kind === 'plate') {
      target.armored = true;
      target.missionTarget = true;
      if (cfg.bastionPhases) target.bastionPlate = index === 0 ? 'outer' : 'inner';
    } else {
      target.relay = true;
      target.relayActivated = false;
      if (cfg.orderedRelays) target.relayOrder = index + 1;
    }
  }
  return true;
}

/** Certifies that mission fuse positions can be deduced from ordinary board numbers. */
function findVisibleMines(board: Cell[][], r: number, c: number, moves: number): Set<Cell> {
  const view = cloneBoard(board);
  const cells = view.flat();
  const neighbors = new Map(cells.map((cell) => [cell, getNeighbors(view, cell.r, cell.c)]));
  const safe = new Set(cells.filter((cell) => (
    cell.wall || cell.barrel || cell.relay || (cell.armored && cell.missionTarget)
  )));
  const mines = new Set(cells.filter((cell) => cell.omegaCore));
  let digsLeft = moves - 1;
  floodReveal(view, r, c);

  let changed = true;
  function infer(unknown: Cell[], count: number): void {
    const known = count === 0 ? safe : count === unknown.length ? mines : null;
    if (!known) return;
    for (const cell of unknown) {
      if (known.has(cell)) continue;
      known.add(cell);
      changed = true;
    }
  }

  while (changed) {
    changed = false;
    const constraints = cells.flatMap((cell) => {
      if (!cell.revealed || cell.scrambled) return [];
      const adjacent = neighbors.get(cell)!;
      const unknown = adjacent.filter((tile) => !tile.revealed && !safe.has(tile) && !mines.has(tile));
      if (unknown.length === 0) return [];
      const count = cell.adjMines - adjacent.filter((tile) => mines.has(tile)).length;
      return [{ unknown, count }];
    });

    for (const { unknown, count } of constraints) infer(unknown, count);
    if (changed) continue;
    for (const larger of constraints) {
      for (const smaller of constraints) {
        if (smaller.unknown.length >= larger.unknown.length) continue;
        if (!smaller.unknown.every((cell) => larger.unknown.includes(cell))) continue;
        infer(
          larger.unknown.filter((cell) => !smaller.unknown.includes(cell)),
          larger.count - smaller.count,
        );
      }
    }
    if (changed || digsLeft <= 0) continue;

    const next = [...safe].find((cell) => !cell.revealed && !cell.wall && !cell.barrel && !cell.armored && !cell.scrambled);
    if (next) {
      floodReveal(view, next.r, next.c);
      digsLeft--;
      changed = true;
    }
  }

  return new Set([...mines].map((cell) => board[cell.r][cell.c]));
}

/**
 * Marks covered tiles independent of their contents. Players can scout a safe target
 * or wire a confirmed mine before the countdown closes its armor.
 */
export function selectBastionTargets(
  board: Cell[][],
  count: number,
  rng: SeededRng,
): { r: number; c: number }[] {
  const eligible: Cell[] = [];
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      const cell = board[r][c];
      cell.bastionTarget = false;
      if (
        !cell.revealed &&
        !cell.wall &&
        !cell.barrel &&
        !cell.armored &&
        !cell.wire &&
        !cell.omegaCore &&
        !cell.hotspot &&
        !cell.relay &&
        !cell.missionTarget
      ) {
        eligible.push(cell);
      }
    }
  }
  rng.shuffle(eligible);
  const picked = eligible.slice(0, count);
  for (const cell of picked) {
    cell.bastionTarget = true;
  }
  return picked.map((c) => ({ r: c.r, c: c.c }));
}

/**
 * Converts surviving telegraphed `bastionTarget` tiles into Armored Plates,
 * then immediately telegraphs the next wave!
 */
export function executeBastionArmor(
  board: Cell[][],
  rng: SeededRng,
): { r: number; c: number }[] {
  const armored: { r: number; c: number }[] = [];
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      const cell = board[r][c];
      if (cell.bastionTarget && !cell.revealed && !cell.wire && !cell.armored) {
        cell.bastionTarget = false;
        cell.armored = true;
        cell.pinned = false;
        armored.push({ r: cell.r, c: cell.c });
      } else {
        cell.bastionTarget = false;
      }
    }
  }
  selectBastionTargets(board, 2, rng.fork('next-targets'));
  return armored;
}
