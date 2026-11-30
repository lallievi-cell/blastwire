import { describe, expect, it } from 'vitest';
import { createEmptyBoard } from '../src/engine/BoardGenerator';
import {
  computeArcNetwork,
  estimateSalvo,
  resolveDetonation,
  type DetonationContext,
} from '../src/engine/DetonationResolver';
import { getWiredCells, recalculateCounts } from '../src/engine/MinesweeperLogic';

function makeCtx(overrides: Partial<DetonationContext> = {}): DetonationContext {
  return {
    chassisId: 'demolisher',
    relics: [],
    anomaly: 'none',
    surgicalBonusMult: 0,
    sectorScore: 0,
    sectorTarget: 300,
    shields: 3,
    maxShields: 3,
    ...overrides,
  };
}

describe('DetonationResolver & Fair Estimator', () => {
  it('estimateSalvo NEVER peeks at cell.isMine (100% logic integrity)', () => {
    const boardWithMines = createEmptyBoard(5, 5);
    boardWithMines[1][1].isMine = true;
    boardWithMines[1][3].isMine = true;
    boardWithMines[1][1].wire = 'arc';
    boardWithMines[1][1].wireOrder = 1;
    boardWithMines[1][3].wire = 'c4';
    boardWithMines[1][3].wireOrder = 2;

    const boardWithoutMines = createEmptyBoard(5, 5);
    boardWithoutMines[1][1].wire = 'arc';
    boardWithoutMines[1][1].wireOrder = 1;
    boardWithoutMines[1][3].wire = 'c4';
    boardWithoutMines[1][3].wireOrder = 2;

    const estA = estimateSalvo(boardWithMines, getWiredCells(boardWithMines), makeCtx());
    const estB = estimateSalvo(
      boardWithoutMines,
      getWiredCells(boardWithoutMines),
      makeCtx(),
    );

    expect(estA).toEqual(estB);
  });

  it('does not access mine flags or covered numbers when forecasting a chain', () => {
    const board = createEmptyBoard(5, 5);
    board[2][1].wire = 'cross';
    board[2][1].wireOrder = 1;
    board[2][2].barrel = true;
    for (const cell of board.flat()) {
      Object.defineProperty(cell, 'isMine', {
        get: () => { throw new Error('Read a hidden mine flag'); },
      });
      Object.defineProperty(cell, 'adjMines', {
        get: () => { throw new Error('Read a covered number'); },
      });
    }

    const estimate = estimateSalvo(board, getWiredCells(board), makeCtx());
    expect(estimate.totalPoints).toBeGreaterThan(estimate.steps[0].points);
  });

  it('does not reward disconnected wires for being put in the same salvo', () => {
    const board = createEmptyBoard(5, 5);
    board[0][0].isMine = true;
    board[0][0].wire = 'amp';
    board[0][0].wireOrder = 1;
    board[4][4].isMine = true;
    board[4][4].wire = 'c4';
    board[4][4].wireOrder = 2;
    const wires = getWiredCells(board);
    const ctx = makeCtx({ relics: ['unstable_core', 'chain_overdrive'] });

    const estimate = estimateSalvo(board, wires, ctx);
    const result = resolveDetonation(board, wires, ctx);

    expect(estimate.steps.map((step) => step.chainMult)).toEqual([1, 1]);
    expect(estimate.steps.map((step) => step.localMult)).toEqual([1, 1]);
    expect(result.salvoPoints).toBe(57 + 69);
    expect(result.longestChain).toBe(1);
    expect(estimate.totalPoints).toBe(result.salvoPoints);
  });

  it('powers later fuses through physical impacts and forecasts the same impact scores', () => {
    const board = createEmptyBoard(5, 5);
    board[2][1].isMine = true;
    board[2][1].wire = 'cross';
    board[2][1].wireOrder = 1;
    board[2][2].barrel = true;
    board[3][3].isMine = true;
    board[3][3].wire = 'c4';
    board[3][3].wireOrder = 2;
    const wires = getWiredCells(board);

    const estimate = estimateSalvo(board, wires, makeCtx());
    const result = resolveDetonation(board, wires, makeCtx());
    const blasts = result.events.filter(
      (event) => event.kind === 'blast' || event.kind === 'barrel_blast',
    );
    expect(blasts.map((event) => event.salvoMult)).toEqual([1, 1.55, 2.1]);
    expect(estimate.totalPoints).toBe(result.salvoPoints);
    expect(estimate.steps[1].chainMult).toBe(2.1);
    expect(estimate.longestChain).toBe(result.longestChain);
  });

  it('gives physically connected barrels the same origin and independent barrels separate origins', () => {
    const board = createEmptyBoard(7, 7);
    board[0][0].isMine = true;
    board[0][0].wire = 'c4';
    board[0][0].wireOrder = 1;
    board[0][1].barrel = true;
    board[0][2].barrel = true;
    board[5][5].isMine = true;
    board[5][5].wire = 'c4';
    board[5][5].wireOrder = 2;
    board[6][6].barrel = true;

    const result = resolveDetonation(board, getWiredCells(board), makeCtx());
    const barrels = result.events.filter((event) => event.kind === 'barrel_blast');
    expect(barrels.map((event) => event.chainId)).toEqual([1, 1, 2]);
    expect(result.chainCount).toBe(5);
    expect(result.longestChain).toBe(3);
  });

  it('keeps Omega protected until a wave activates every relay', () => {
    const board = createEmptyBoard(7, 7);
    board[3][2].isMine = true;
    board[3][2].wire = 'cross';
    board[3][2].wireOrder = 1;
    board[3][1].relay = true;
    board[2][2].relay = true;
    board[3][3].isMine = true;
    board[3][3].omegaCore = true;
    board[3][3].omegaShield = true;
    board[3][3].wire = 'c4';
    board[3][3].wireOrder = 2;
    const wires = getWiredCells(board);
    const ctx = makeCtx({ anomaly: 'omega' });
    const unlockedEstimate = estimateSalvo(board, wires, ctx);
    const unlocked = resolveDetonation(board, wires, ctx);
    expect(unlockedEstimate.missionImpacts?.relayHits).toEqual([{ r: 2, c: 2 }, { r: 3, c: 1 }]);
    expect(unlocked.events.filter((event) => event.kind === 'relay_hit')).toHaveLength(2);
    expect(unlocked.events.some((event) => event.kind === 'omega_shield_break')).toBe(true);

    board[2][2].relay = false;
    board[6][6].relay = true;
    const locked = resolveDetonation(board, wires, ctx);
    expect(locked.events.some((event) => event.kind === 'omega_shield_break')).toBe(false);
    expect(locked.endBoardSnapshot[3][3].omegaShield).toBe(true);
  });

  it('activates ordered relays only when their wave arrives in order', () => {
    const board = createEmptyBoard(5, 5);
    Object.assign(board[2][2], { isMine: true, wire: 'cross', wireOrder: 1 });
    Object.assign(board[2][1], { relay: true, relayOrder: 2 });
    Object.assign(board[2][3], { relay: true, relayOrder: 1 });
    const ctx = makeCtx();
    const wires = getWiredCells(board);

    const forecast = estimateSalvo(board, wires, ctx);
    const result = resolveDetonation(board, wires, ctx);
    expect(forecast.missionImpacts?.relayHits).toEqual([{ r: 2, c: 3 }]);
    expect(result.events).toContainEqual({ kind: 'relay_wait', r: 2, c: 1, first: 1 });
    expect(result.endBoardSnapshot[2][1].relayActivated).not.toBe(true);
    expect(result.endBoardSnapshot[2][3].relayActivated).toBe(true);

    const followup = result.endBoardSnapshot;
    expect(followup[2][1].crater).toBe(true);
    Object.assign(followup[0][1], { isMine: true, wire: 'cross', wireOrder: 1 });
    const followupWires = getWiredCells(followup);
    expect(estimateSalvo(followup, followupWires, ctx).missionImpacts?.relayHits).toEqual([{ r: 2, c: 1 }]);
    expect(resolveDetonation(followup, followupWires, ctx).endBoardSnapshot[2][1].relayActivated).toBe(true);

    board[2][1].relayOrder = 1;
    board[2][3].relayOrder = 2;
    expect(estimateSalvo(board, wires, ctx).missionImpacts?.relayHits).toEqual([{ r: 2, c: 1 }, { r: 2, c: 3 }]);
    expect(resolveDetonation(board, wires, ctx).events.filter((event) => event.kind === 'relay_hit')).toHaveLength(2);
  });

  it('does not bypass Omega’s shield using three separate manual detonations', () => {
    const board = createEmptyBoard(7, 7);
    for (const [index, [r, c]] of [[0, 0], [0, 6], [6, 0], [3, 3]].entries()) {
      const cell = board[r][c];
      cell.isMine = true;
      cell.wire = 'c4';
      cell.wireOrder = index + 1;
    }
    board[3][3].omegaCore = true;
    board[3][3].omegaShield = true;

    const result = resolveDetonation(board, getWiredCells(board), makeCtx({ anomaly: 'omega' }));
    expect(result.omegaCoreDestroyed).toBe(false);
    expect(result.events.some((event) => event.kind === 'omega_shield_break')).toBe(true);
    expect(result.longestChain).toBe(1);
  });

  it('guards Bastion’s inner plate from a separate chain in the same salvo', () => {
    const board = createEmptyBoard(7, 7);
    Object.assign(board[0][0], { isMine: true, wire: 'cross', wireOrder: 1 });
    Object.assign(board[0][2], { armored: true, missionTarget: true, bastionPlate: 'outer' });
    Object.assign(board[4][1], { isMine: true, wire: 'cross', wireOrder: 2 });
    board[4][2].barrel = true;
    Object.assign(board[4][3], { armored: true, missionTarget: true, bastionPlate: 'inner' });
    const ctx = makeCtx({ anomaly: 'bastion' });
    const wires = getWiredCells(board);

    expect(estimateSalvo(board, wires, ctx).missionImpacts?.armorBreaks).toEqual([{ r: 0, c: 2 }]);
    const first = resolveDetonation(board, wires, ctx);
    expect(first.events.filter((ev) => ev.kind === 'bastion_guard')).toEqual([
      { kind: 'bastion_guard', r: 4, c: 3 },
    ]);
    expect(first.endBoardSnapshot[4][3].armored).toBe(true);

    const followup = first.endBoardSnapshot;
    Object.assign(followup[6][3], { isMine: true, wire: 'cross', wireOrder: 1 });
    const followupWires = getWiredCells(followup);
    expect(estimateSalvo(followup, followupWires, ctx).missionImpacts?.armorBreaks).toEqual([{ r: 4, c: 3 }]);
    expect(resolveDetonation(followup, followupWires, ctx).endBoardSnapshot[4][3].armored).toBe(false);
  });

  it('requires a propagated impact after the outer breach to break both Bastion plates together', () => {
    const board = createEmptyBoard(6, 6);
    Object.assign(board[2][1], { isMine: true, wire: 'cross', wireOrder: 1 });
    Object.assign(board[2][2], { armored: true, missionTarget: true, bastionPlate: 'outer' });
    Object.assign(board[2][3], { armored: true, missionTarget: true, bastionPlate: 'inner' });
    const ctx = makeCtx({ anomaly: 'bastion' });
    const wires = getWiredCells(board);

    const direct = resolveDetonation(board, wires, ctx);
    expect(direct.endBoardSnapshot[2][2].armored).toBe(false);
    expect(direct.endBoardSnapshot[2][3].armored).toBe(true);

    board[3][2].barrel = true;
    // Another charge on the same wave ignites the barrel after the outer break.
    Object.assign(board[3][1], { isMine: true, wire: 'c4', wireOrder: 2 });
    const linkedWires = getWiredCells(board);
    const estimate = estimateSalvo(board, linkedWires, ctx);
    const propagated = resolveDetonation(board, linkedWires, ctx);
    expect(estimate.missionImpacts?.armorBreaks).toEqual([{ r: 2, c: 2 }, { r: 2, c: 3 }]);
    expect(propagated.endBoardSnapshot[2][3].armored).toBe(false);
    expect(estimate.totalPoints).toBe(propagated.salvoPoints);
  });

  it('breaks Bastion armor and propagates to the mine underneath', () => {
    const board = createEmptyBoard(5, 5);
    board[2][1].isMine = true;
    board[2][1].wire = 'cross';
    board[2][1].wireOrder = 1;
    board[2][2].isMine = true;
    board[2][2].armored = true;
    const wires = getWiredCells(board);

    const estimate = estimateSalvo(board, wires, makeCtx());
    const result = resolveDetonation(board, wires, makeCtx());
    const armorHit = result.events.findIndex((event) => event.kind === 'armor_break');
    const hiddenBlast = result.events.findIndex(
      (event) => event.kind === 'blast' && event.blastType === 'secondary',
    );
    expect(armorHit).toBeGreaterThan(-1);
    expect(hiddenBlast).toBeGreaterThan(armorHit);
    expect(estimate.totalPoints).toBeLessThan(result.salvoPoints);
  });

  it('rewards intentional wire order: wiring Amp before Hotspot yields higher score', () => {
    const setup = (ampFirst: boolean) => {
      const board = createEmptyBoard(5, 5);
      board[2][2].isMine = true;
      board[2][2].wire = 'amp';
      board[2][2].wireOrder = ampFirst ? 1 : 2;

      board[2][3].isMine = true;
      board[2][3].hotspot = true;
      board[2][3].wire = 'c4';
      board[2][3].wireOrder = ampFirst ? 2 : 1;

      recalculateCounts(board, false);
      return resolveDetonation(board, getWiredCells(board), makeCtx());
    };

    const ampFirstRes = setup(true);
    const hotspotFirstRes = setup(false);

    expect(ampFirstRes.salvoPoints).toBeGreaterThan(hotspotFirstRes.salvoPoints);
  });

  it('supports 90-degree Prism deflections chaining hidden mines along an L-path', () => {
    const board = createEmptyBoard(6, 6);
    // Arc at (1,1) -> Prism at (1,4) -> C4 at (4,4)
    // Hidden mines along both legs: (1,2) and (3,4)
    board[1][1].isMine = true;
    board[1][1].wire = 'arc';
    board[1][1].wireOrder = 1;

    board[1][2].isMine = true; // hidden mine on horizontal leg

    board[1][4].isMine = true;
    board[1][4].wire = 'prism';
    board[1][4].wireOrder = 2;

    board[3][4].isMine = true; // hidden mine on vertical deflected leg

    board[4][4].isMine = true;
    board[4][4].wire = 'c4';
    board[4][4].wireOrder = 3;

    const net = computeArcNetwork(getWiredCells(board), false);
    expect(net.segments.some((s) => !s.isDeflected)).toBe(true);
    expect(net.segments.some((s) => s.isDeflected)).toBe(true);

    const res = resolveDetonation(board, getWiredCells(board), makeCtx());
    expect(res.chainCount).toBe(5);
    expect(res.events.some((e) => e.kind === 'beam' && e.beamStyle === 'prism')).toBe(true);
  });

  it('fires a Prism only when it receives a beam before its fuse', () => {
    const board = createEmptyBoard(6, 6);
    board[1][1].isMine = true;
    board[1][1].wire = 'arc';
    board[1][1].wireOrder = 2;
    board[1][4].isMine = true;
    board[1][4].wire = 'prism';
    board[1][4].wireOrder = 1;
    board[4][4].isMine = true;
    board[4][4].wire = 'c4';
    board[4][4].wireOrder = 3;
    board[3][4].isMine = true;

    const early = resolveDetonation(board, getWiredCells(board), makeCtx());
    expect(early.endBoardSnapshot[3][4].isMine).toBe(true);
    board[1][1].wireOrder = 1;
    board[1][4].wireOrder = 2;
    const powered = resolveDetonation(board, getWiredCells(board), makeCtx());
    expect(powered.endBoardSnapshot[3][4].isMine).toBe(false);
    expect(powered.longestChain).toBe(4);
  });

  it('does NOT fire an Arc beam toward a dud (wired empty cell)', () => {
    const board = createEmptyBoard(5, 5);
    board[2][0].isMine = true;
    board[2][0].wire = 'arc';
    board[2][0].wireOrder = 1;

    board[2][2].isMine = true; // hidden mine in between

    board[2][4].isMine = false; // DUD!
    board[2][4].wire = 'c4';
    board[2][4].wireOrder = 2;

    const res = resolveDetonation(board, getWiredCells(board), makeCtx());
    // Only (2,0) detonates, (2,4) is a dud, and (2,2) stays un-detonated!
    expect(res.chainCount).toBe(1);
    expect(res.endBoardSnapshot[2][2].isMine).toBe(true);
    expect(res.events.some((e) => e.kind === 'dud')).toBe(true);
  });

  it('triggers Seismic Echo when revealed numbers drop to 0 post-detonation', () => {
    const board = createEmptyBoard(5, 5);
    board[2][2].isMine = true;
    board[2][2].wire = 'c4';
    board[2][2].wireOrder = 1;
    recalculateCounts(board, false);
    board[2][1].revealed = true; // adjMines === 1
    board[2][3].revealed = true; // adjMines === 1

    const res = resolveDetonation(
      board,
      getWiredCells(board),
      makeCtx({ relics: ['seismic_echo'] }),
    );
    const summary = res.events.find((e) => e.kind === 'salvo_summary');
    expect(summary?.kind).toBe('salvo_summary');
    if (summary && summary.kind === 'salvo_summary') {
      expect(summary.echoMovesGained).toBe(2);
      expect(summary.salvoCredits).toBe(20);
    }
  });

  it('blocks direct Arc beams with indestructible Walls while Prism routes 90° around them', () => {
    const board = createEmptyBoard(5, 5);
    // Wall right between (1,1) and (1,4)
    board[1][2].wall = true;

    board[1][1].isMine = true;
    board[1][1].wire = 'arc';
    board[1][1].wireOrder = 1;

    board[1][4].isMine = true;
    board[1][4].wire = 'c4';
    board[1][4].wireOrder = 2;

    // Direct path blocked by wall!
    const blockedNet = computeArcNetwork(getWiredCells(board), false, board);
    expect(blockedNet.segments).toHaveLength(0);

    // Add a Prism at (3,1) and wire (3,4) to route cleanly around the pillar!
    board[3][1].isMine = true;
    board[3][1].wire = 'prism';
    board[3][1].wireOrder = 3;

    board[3][4].isMine = true;
    board[3][4].wire = 'c4';
    board[3][4].wireOrder = 4;

    const routedNet = computeArcNetwork(getWiredCells(board), false, board);
    expect(routedNet.segments.some((s) => !s.isDeflected)).toBe(true);
    expect(routedNet.segments.some((s) => s.isDeflected)).toBe(true);
  });

  it('triggers adjacent Gas Barrels for a 3x3 chain blast hitting hidden mines', () => {
    const board = createEmptyBoard(5, 5);
    board[2][1].isMine = true;
    board[2][1].wire = 'c4';
    board[2][1].wireOrder = 1;

    board[2][2].barrel = true; // Adjacent Gas Barrel
    board[2][3].isMine = true; // Hidden mine inside Barrel's 3x3 radius!

    const res = resolveDetonation(board, getWiredCells(board), makeCtx());
    expect(res.events.some((e) => e.kind === 'barrel_blast')).toBe(true);
    expect(res.chainCount).toBe(3); // C4 + Barrel + Hidden Mine!
    expect(res.endBoardSnapshot[2][2].barrel).toBe(false);
    expect(res.endBoardSnapshot[2][3].isMine).toBe(false);
  });

  it('scales blast points with Module Lv.2 / Lv.3 upgrades', () => {
    const setup = (lv: number) => {
      const board = createEmptyBoard(5, 5);
      board[2][2].isMine = true;
      board[2][2].wire = 'c4';
      board[2][2].wireOrder = 1;
      return resolveDetonation(
        board,
        getWiredCells(board),
        makeCtx({
          moduleLevels: { c4: lv, arc: 1, cross: 1, amp: 1, prism: 1, siphon: 1 },
        }),
      );
    };

    expect(setup(2).salvoPoints).toBeGreaterThan(setup(1).salvoPoints);
    expect(setup(3).salvoPoints).toBeGreaterThan(setup(2).salvoPoints);
  });
});
