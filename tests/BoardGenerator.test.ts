import { describe, expect, it } from 'vitest';
import { getSectorConfig, rollRouteContracts } from '../src/data/sectors';
import {
  applyLayoutWalls,
  createEmptyBoard,
  executeBastionArmor,
  populateMinesAndAnomalies,
  selectBastionTargets,
} from '../src/engine/BoardGenerator';
import { resolveDetonation, type DetonationContext } from '../src/engine/DetonationResolver';
import { getNeighbors, getWiredCells } from '../src/engine/MinesweeperLogic';
import { SeededRng } from '../src/engine/prng';
import type { Cell, SectorConfig } from '../src/types/game';

function generate(cfg: SectorConfig, seed: string, r: number, c: number): Cell[][] {
  const board = createEmptyBoard(cfg.rows, cfg.cols);
  applyLayoutWalls(board, cfg.layout);
  expect(board[r][c].wall).toBe(false);
  const opener = board[r][c];
  populateMinesAndAnomalies(board, cfg, r, c, new SeededRng(seed));
  expect(board[r][c]).toBe(opener);
  expect(opener.adjMines).toBe(0);
  expect(opener.isMine).toBe(false);
  return board;
}

function getStarterCrossSources(board: Cell[][], target: Cell): Cell[] {
  return board.flat().filter((cell) => {
    if (!cell.isMine || cell.omegaCore || cell.armored) return false;
    const dr = cell.r - target.r;
    const dc = cell.c - target.c;
    if (dr !== 0 && dc !== 0) return false;
    const distance = Math.abs(dr) + Math.abs(dc);
    if (distance > 2) return false;
    const middle = board[target.r + Math.sign(dr)][target.c + Math.sign(dc)];
    return !middle.wall;
  });
}

function detonate(board: Cell[][], cfg: SectorConfig) {
  const context: DetonationContext = {
    chassisId: 'demolisher',
    relics: [],
    anomaly: cfg.anomaly,
    surgicalBonusMult: 0,
    sectorScore: 0,
    sectorTarget: cfg.target,
    shields: 3,
    maxShields: 3,
  };
  return resolveDetonation(board, getWiredCells(board), context);
}

describe('BoardGenerator mission layouts', () => {
  it.each([2, 3, 4, 5, 6, 7, 8, 9])('gives sector %i targets reachable by separate starter charges', (sector) => {
    const cfg = getSectorConfig(sector);
    for (const seed of ['BW-RELA-01', 'BW-RELA-02', 'BW-RELA-03']) {
      const board = generate(cfg, seed, 1, 1);
      const targets = board.flat().filter((cell) => cell.relay || cell.missionTarget)
        .sort((a, b) => (a.relayOrder ?? 0) - (b.relayOrder ?? 0));
      expect(targets).toHaveLength(2);
      expect(targets.every((cell) => !cell.isMine && !cell.wall)).toBe(true);

      if (cfg.bastionPhases) {
        const outer = targets.find((target) => target.bastionPlate === 'outer')!;
        const inner = targets.find((target) => target.bastionPlate === 'inner')!;
        expect(outer).toBeDefined();
        expect(inner).toBeDefined();
        const finish = getStarterCrossSources(board, outer).some((first) => {
          first.wire = 'cross';
          first.wireOrder = 1;
          const next = detonate(board, cfg).endBoardSnapshot;
          first.wire = null;
          first.wireOrder = 0;
          expect(next[outer.r][outer.c].armored).toBe(false);
          expect(next[inner.r][inner.c].armored).toBe(true);
          const second = getStarterCrossSources(next, next[inner.r][inner.c])[0];
          if (!second) return false;
          second.wire = 'cross';
          second.wireOrder = 1;
          return !detonate(next, cfg).endBoardSnapshot[inner.r][inner.c].armored;
        });
        expect(finish).toBe(true);
        continue;
      }

      const firstSources = getStarterCrossSources(board, targets[0]);
      const secondSources = getStarterCrossSources(board, targets[1]);
      const first = firstSources.find((source) => secondSources.some((other) => other !== source));
      expect(first).toBeDefined();
      const second = secondSources.find((source) => source !== first)!;
      first!.wire = 'cross';
      first!.wireOrder = 1;
      second.wire = 'cross';
      second.wireOrder = 2;

      const { endBoardSnapshot } = detonate(board, cfg);
      for (const target of targets) {
        const after = endBoardSnapshot[target.r][target.c];
        if (target.relay) {
          expect(after.relayActivated).toBe(true);
        } else {
          expect(after.armored).toBe(false);
        }
      }
    }
  });

  it('separates Bastione plates and numbers dedicated relays in marked sectors', () => {
    for (const sector of [3, 5]) {
      const cfg = getSectorConfig(sector);
      const board = generate(cfg, 'BW-SEP-01', 3, 3);
      const targets = board.flat().filter((cell) => cell.missionTarget || cell.relay);
      expect(targets).toHaveLength(2);
      const [a, b] = targets;
      expect(Math.abs(a.r - b.r) + Math.abs(a.c - b.c)).toBeGreaterThan(4);
      if (cfg.orderedRelays) {
        expect(targets.map((cell) => cell.relayOrder).sort()).toEqual([1, 2]);
      }
    }
  });

  it('builds the same linked barrel mission for the same seed and allows a single fuse', () => {
    const route = rollRouteContracts(2, new SeededRng('BW-RELA-14'))
      .find((option) => option.objectiveKind === 'barrel')!;
    const cfg = getSectorConfig(2, route);
    const board = generate(cfg, 'BW-BARR-01', 0, 0);
    expect(board).toEqual(generate(cfg, 'BW-BARR-01', 0, 0));

    const targets = board.flat().filter((cell) => cell.missionTarget);
    expect(targets).toHaveLength(2);
    expect(targets.every((cell) => cell.barrel && !cell.isMine)).toBe(true);
    expect(getNeighbors(board, targets[0].r, targets[0].c)).toContain(targets[1]);
    const trigger = targets.flatMap((cell) => getNeighbors(board, cell.r, cell.c))
      .find((cell) => cell.isMine)!;
    expect(trigger).toBeDefined();
    trigger.wire = 'c4';
    trigger.wireOrder = 1;

    const blasts = detonate(board, cfg).events.filter((event) => event.kind === 'barrel_blast'
      && targets.some((target) => target.r === event.r && target.c === event.c));
    expect(blasts).toHaveLength(2);
    expect(blasts.map((event) => event.kind === 'barrel_blast' && event.chainId)).toEqual([1, 1]);
  });

  it('can mark and armor a mine with no difference in telegraphs', () => {
    const board = createEmptyBoard(4, 4);
    const seed = 'BW-BAST-01';
    const before = selectBastionTargets(board, 2, new SeededRng(seed));
    const first = board[before[0].r][before[0].c];
    first.isMine = true;

    expect(selectBastionTargets(board, 2, new SeededRng(seed))).toEqual(before);
    expect(executeBastionArmor(board, new SeededRng(seed))).toContainEqual(before[0]);
    expect(first.armored).toBe(true);
    expect(first.isMine).toBe(true);
    expect(first.revealed).toBe(false);
  });
});
