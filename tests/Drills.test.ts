import { describe, expect, it } from 'vitest';
import { DRILLS, createDrillBoard } from '../src/data/drills';
import { GameEngine } from '../src/engine/RunState';
import type { WireModuleId } from '../src/types/game';

type Placement = readonly [row: number, column: number, tool: WireModuleId];

const SOLUTIONS = [
  { id: 'doppio-contatto', fuses: [[2, 2, 'cross']] },
  { id: 'carica-pilota', fuses: [[3, 4, 'amp'], [2, 1, 'arc'], [2, 5, 'c4']] },
  { id: 'dietro-il-pilastro', fuses: [[1, 1, 'arc'], [1, 5, 'prism'], [5, 5, 'c4']] },
  { id: 'onda-di-ritorno', fuses: [[3, 0, 'cross']] },
] as const satisfies readonly { id: string; fuses: readonly Placement[] }[];

function arm(engine: GameEngine, fuses: readonly Placement[]): void {
  for (const [row, column, tool] of fuses) {
    engine.setTool(tool);
    expect(engine.handleCellAction(row, column).ok).toBe(true);
  }
}

describe('Prove di detonazione', () => {
  it.each(SOLUTIONS)('passes $id through the game engine in one salvo', ({ id, fuses }) => {
    const engine = new GameEngine('BW-DRILL-01', 'tesla');
    expect(engine.startDrill(id)).toBe(true);
    expect(engine.getSnapshot().chassisId).toBe('demolisher');
    expect(engine.getSnapshot().shields).toBe(1);

    arm(engine, fuses);
    expect(engine.executeDetonationSync()).not.toBeNull();
    expect(engine.getSnapshot().drill).toMatchObject({ id, outcome: 'passed', salvosUsed: 1, beamMet: true });
    expect(engine.getSnapshot().objective.complete).toBe(true);
    expect(engine.getSnapshot().shields).toBe(1);
  });

  it('requires Boost before the secondary blast in Carica pilota', () => {
    const engine = new GameEngine();
    expect(engine.startDrill('carica-pilota')).toBe(true);
    arm(engine, [[2, 1, 'arc'], [3, 4, 'amp'], [2, 5, 'c4']]);

    const late = engine.executeDetonationSync()!;
    expect(late.longestChain).toBe(3);
    expect(late.salvoPoints).toBeLessThan(engine.getSnapshot().sectorTarget);
    expect(engine.getSnapshot().drill?.outcome).toBe('retry');

    expect(engine.startDrill('carica-pilota')).toBe(true);
    arm(engine, SOLUTIONS[1].fuses);
    expect(engine.executeDetonationSync()!.salvoPoints).toBeGreaterThanOrEqual(engine.getSnapshot().sectorTarget);
    expect(engine.getSnapshot().drill?.outcome).toBe('passed');
  });

  it('fails a straight path into the pillar or an unpowered mirror', () => {
    const engine = new GameEngine();
    expect(engine.startDrill('dietro-il-pilastro')).toBe(true);
    arm(engine, [[1, 1, 'arc'], [5, 1, 'prism'], [5, 5, 'c4']]);

    const blocked = engine.executeDetonationSync()!;
    expect(blocked.events.some((event) => event.kind === 'beam')).toBe(false);
    expect(engine.getSnapshot().drill?.outcome).toBe('retry');

    expect(engine.startDrill('dietro-il-pilastro')).toBe(true);
    arm(engine, [[1, 5, 'prism'], [1, 1, 'arc'], [5, 5, 'c4']]);

    const misordered = engine.executeDetonationSync()!;
    expect(misordered.events.some((event) => event.kind === 'beam' && event.beamStyle === 'prism')).toBe(false);
    expect(engine.getSnapshot().drill?.outcome).toBe('retry');
  });

  it('gives each authored clue the true adjacent mine count', () => {
    for (const drill of DRILLS) {
      const board = createDrillBoard(drill);
      const cells = board.flat();
      expect(board).toHaveLength(drill.board.length);
      expect(drill.board.every((row) => row.length === board[0].length)).toBe(true);
      expect(cells.some((cell) => cell.revealed)).toBe(true);

      for (const clue of cells.filter((cell) => cell.revealed)) {
        expect(clue.isMine).toBe(false);
        const adjacent = cells.filter((cell) => (
          cell.isMine && Math.abs(cell.r - clue.r) <= 1 && Math.abs(cell.c - clue.c) <= 1
        ));
        expect(clue.adjMines).toBe(adjacent.length);
      }
    }
  });
});
