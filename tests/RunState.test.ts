import { describe, expect, it } from 'vitest';
import { RELIC_BY_ID } from '../src/data/relics';
import {
  getActiveSectorSpecialTiles,
  inspectBoardCell,
} from '../src/data/tileGuide';
import { GameEngine } from '../src/engine/RunState';
import { createEmptyBoard } from '../src/engine/BoardGenerator';
import { getBastionInterval, getBastionPhase } from '../src/engine/Bastion';
import { recalculateCounts } from '../src/engine/MinesweeperLogic';

describe('RunState GameEngine', () => {
  it('generates identical boards for the same seed', () => {
    const a = new GameEngine('BW-TEST-01', 'demolisher');
    const b = new GameEngine('BW-TEST-01', 'demolisher');
    a.handleCellAction(3, 3, false);
    b.handleCellAction(3, 3, false);

    const minesA = a
      .getSnapshot()
      .board.flat()
      .map((c) => c.isMine);
    const minesB = b
      .getSnapshot()
      .board.flat()
      .map((c) => c.isMine);

    expect(minesA).toEqual(minesB);
  });

  it('supports undoLastWire, nudgeWireStep, and reverseWireOrder cleanly', () => {
    const engine = new GameEngine('BW-ORD-99', 'demolisher');
    engine.handleCellAction(3, 3, false);
    const snap = engine.getSnapshot();

    const mines = snap.board.flat().filter((c) => c.isMine);
    engine.setTool('c4');
    engine.handleCellAction(mines[0].r, mines[0].c, false);
    engine.setTool('amp');
    engine.handleCellAction(mines[1].r, mines[1].c, false);
    engine.setTool('arc');
    engine.handleCellAction(mines[2].r, mines[2].c, false);

    expect(engine.getWiredCells().map((c) => c.wire)).toEqual(['c4', 'amp', 'arc']);

    // Nudge index 1 ('amp') one step earlier -> becomes #1!
    engine.nudgeWireStep(1);
    expect(engine.getWiredCells().map((c) => c.wire)).toEqual(['amp', 'c4', 'arc']);

    engine.reverseWireOrder();
    expect(engine.getWiredCells().map((c) => c.wire)).toEqual(['arc', 'c4', 'amp']);

    engine.undoLastWire();
    expect(engine.getWiredCells().map((c) => c.wire)).toEqual(['arc', 'c4']);
    expect(engine.getSnapshot().charges.amp).toBe(engine.getSnapshot().baseCharges.amp);
  });

  it('telegraphs Bastion targets in Sector 3 and allows counterplay by digging them', () => {
    const engine = new GameEngine('BW-BOSS-03', 'demolisher');
    engine.startSector(3);
    // Dig a non-wall cell
    const openStart = engine
      .getSnapshot()
      .board.flat()
      .find((c) => !c.wall)!;
    engine.handleCellAction(openStart.r, openStart.c, false);

    const telegraphed = engine
      .getSnapshot()
      .board.flat()
      .filter((c) => c.bastionTarget);
    expect(telegraphed.length).toBeGreaterThan(0);

    const target = telegraphed[0];
    // A known mine can be protected by wiring it before the armor closes.
    engine.setTool(target.isMine ? 'c4' : 'dig');
    const fb = engine.handleCellAction(target.r, target.c, false);
    expect(fb.ok).toBe(true);
    expect(target.armored).toBe(false);
    expect(target.wire !== null || !target.bastionTarget).toBe(true);
  });

  it('counts a scan and an unfinished salvo towards Bastion armor', () => {
    const engine = new GameEngine('BW-B-TICK', 'demolisher');
    engine.startSector(3);
    engine.handleCellAction(3, 3);
    const snap = engine.getSnapshot();
    expect(snap.movesSinceBastion).toBe(1);

    engine.setTool('sonar');
    expect(engine.handleCellAction(3, 3).ok).toBe(true);
    expect(snap.movesSinceBastion).toBe(2);

    const mine = snap.board.flat().find((cell) => cell.isMine && !cell.armored)!;
    engine.setTool('c4');
    expect(engine.handleCellAction(mine.r, mine.c).ok).toBe(true);
    const result = engine.commitDetonation(engine.beginDetonation()!);
    expect(snap.objective.complete).toBe(false);
    expect(result.bastionFeedback).toBeDefined();
    expect(snap.movesSinceBastion).toBe(0);
  });

  it('restores the exposed Bastion phase and its shorter armor countdown', () => {
    const engine = new GameEngine('BW-PARATIA');
    engine.startSector(3);
    const state = engine.getSnapshot();
    state.board = createEmptyBoard(8, 8);
    state.firstClickDone = true;
    state.movesSinceBastion = 2;
    state.board[1][1].isMine = true;
    state.board[6][4].isMine = true;
    Object.assign(state.board[1][3], { armored: true, missionTarget: true, bastionPlate: 'outer' });
    Object.assign(state.board[6][6], { armored: true, missionTarget: true, bastionPlate: 'inner' });
    recalculateCounts(state.board);
    engine.setTool('cross');
    expect(engine.handleCellAction(1, 1).ok).toBe(true);
    engine.executeDetonationSync();
    expect(getBastionPhase(state.board)).toBe('inner');
    expect(state.movesSinceBastion).toBe(0);
    expect(state.canExtract).toBe(false);

    const resumed = new GameEngine();
    expect(resumed.restoreRun(JSON.parse(JSON.stringify(engine.exportRun())))).toBe(true);
    expect(getBastionInterval(resumed.getSnapshot())).toBe(2);
    expect(resumed.handleCellAction(6, 4).ok).toBe(true);
    resumed.executeDetonationSync();
    expect(resumed.getSnapshot().canExtract).toBe(true);
  });

  it('awards the Armory bonus for physical chained blasts', () => {
    const engine = new GameEngine('BW-CATENA');
    const state = engine.getSnapshot();
    state.firstClickDone = true;
    state.board[1][1].isMine = true;
    state.board[1][2].barrel = true;
    state.board[1][3].barrel = true;
    recalculateCounts(state.board);
    engine.setTool('c4');
    engine.handleCellAction(1, 1);
    expect(engine.executeDetonationSync()?.longestChain).toBe(3);
    const reward = engine.openShop();
    expect(reward.chainBonus).toBe(12);
    expect(reward.totalEarned).toBe(
      reward.baseReward + reward.moveBonus + reward.overkillBonus + reward.contractBonus + 12,
    );
    engine.advanceToNextSector();
    expect(engine.getSnapshot().sectorBestChain).toBe(0);
  });

  it('prevents suicide total-clear exploit when stepping on last mine', () => {
    const engine = new GameEngine('BW-FAIR-01', 'demolisher');
    engine.handleCellAction(3, 3, false);
    const board = engine.getSnapshot().board;

    const mines = board.flat().filter((c) => c.isMine);
    for (let i = 1; i < mines.length; i++) {
      mines[i].isMine = false;
    }

    engine.setTool('dig');
    engine.handleCellAction(mines[0].r, mines[0].c, false);

    expect(engine.getSnapshot().sectorScore).toBe(0);
    expect(engine.getSnapshot().isGameOver).toBe(true);
  });

  it('unlocks Push Your Luck extraction when quota is met, then opens shop with balanced draft, Lv.2 offers & 2 routes', () => {
    const engine = new GameEngine('BW-PYL-01', 'demolisher');
    engine.handleCellAction(3, 3, false);
    const snap = engine.getSnapshot();
    snap.sectorScore = snap.sectorTarget - 10;

    const mine = snap.board.flat().find((c) => c.isMine)!;
    engine.setTool('c4');
    engine.handleCellAction(mine.r, mine.c, false);
    const res = engine.beginDetonation()!;
    const out = engine.commitDetonation(res);

    expect(out.justUnlockedExtract).toBe(true);
    expect(engine.getSnapshot().canExtract).toBe(true);
    expect(engine.getSnapshot().shopOpen).toBe(false); // Player can still push their luck!

    // Extract voluntarily
    engine.extractFromSector();
    const shopSnap = engine.getSnapshot();
    expect(shopSnap.shopOpen).toBe(true);

    // Balanced relic draft: at least 1 'mult' and 1 'utility'
    const cats = shopSnap.shopRelicChoices.map((id) => RELIC_BY_ID[id].category);
    expect(cats).toContain('mult');
    expect(cats).toContain('utility');

    // 2 route contracts offered for Sector 2
    expect(shopSnap.shopRouteChoices).toHaveLength(2);
    expect(new Set(shopSnap.shopRouteChoices.map((route) => route.objectiveKind)).size).toBe(2);
    expect(shopSnap.shopLevelOffers).toHaveLength(2);

    // Buy a Module Lv.2 upgrade
    shopSnap.credits = 500;
    const offer = shopSnap.shopLevelOffers[0];
    expect(engine.buyModuleLevelUp(offer)).toBe(true);
    expect(engine.getSnapshot().moduleLevels[offer]).toBe(2);
  });

  it('uses relay progress instead of bonus points to unlock extraction', () => {
    const engine = new GameEngine('BW-RELAY', 'demolisher');
    engine.startSector(2);
    const snap = engine.getSnapshot();
    snap.board = createEmptyBoard(8, 8);
    snap.firstClickDone = true;
    snap.board[2][2].isMine = true;
    snap.board[4][3].isMine = true;
    snap.board[2][3].relay = true;
    snap.board[4][4].relay = true;
    recalculateCounts(snap.board);

    engine.setTool('cross');
    expect(engine.handleCellAction(2, 2).ok).toBe(true);
    expect(engine.executeDetonationSync()?.events).toContainEqual({ kind: 'relay_hit', r: 2, c: 3 });
    expect(snap.objective.progress).toBe(1);
    expect(snap.canExtract).toBe(false);

    expect(engine.handleCellAction(4, 3).ok).toBe(true);
    engine.executeDetonationSync();
    expect(snap.objective.complete).toBe(true);
    expect(snap.sectorScore).toBeLessThan(snap.sectorTarget);
    expect(snap.canExtract).toBe(true);
  });

  it('requires marked barrel blasts to come from a single reaction', () => {
    const engine = new GameEngine('BW-GAS', 'demolisher');
    const route = {
      id: 'gas', title: 'Deposito Gas', layout: 'open', layoutLabel: 'Arena Aperta',
      perkLabel: '', riskLabel: '', accent: 'ember', extraMines: 0, extraBarrels: 0,
      extraHotspots: 0, targetMult: 1, bonusCredits: 0, objectiveKind: 'barrel',
    } as const;
    engine.startSector(2, route);
    const snap = engine.getSnapshot();
    snap.board = createEmptyBoard(8, 8);
    snap.firstClickDone = true;
    snap.board[0][0].isMine = true;
    snap.board[7][7].isMine = true;
    snap.board[3][3].isMine = true;
    for (const barrel of [snap.board[0][1], snap.board[7][6]]) {
      barrel.barrel = true;
      barrel.missionTarget = true;
    }

    engine.setTool('c4');
    engine.handleCellAction(0, 0);
    engine.handleCellAction(7, 7);
    engine.executeDetonationSync();
    expect(snap.objective.progress).toBe(1);
    expect(snap.canExtract).toBe(false);
  });

  it('unlocks Omega after both relays, then requires its shield and core to be destroyed', () => {
    const engine = new GameEngine('BW-OMEGA-6', 'demolisher');
    engine.startSector(6);
    const snap = engine.getSnapshot();
    snap.board = createEmptyBoard(10, 10);
    snap.firstClickDone = true;
    snap.board[2][2].isMine = true;
    snap.board[4][3].isMine = true;
    snap.board[2][3].relay = true;
    snap.board[4][4].relay = true;
    const core = snap.board[8][8];
    Object.assign(core, { isMine: true, omegaCore: true, omegaShield: true });
    recalculateCounts(snap.board);

    snap.sectorScore = snap.sectorTarget + 100;
    engine.setTool('c4');
    expect(engine.handleCellAction(core.r, core.c).ok).toBe(false);
    expect(engine.handleCellAction(core.r, core.c, true).ok).toBe(false);

    engine.setTool('cross');
    engine.handleCellAction(2, 2);
    engine.handleCellAction(4, 3);
    engine.executeDetonationSync();
    expect(snap.objective.progress).toBe(2);
    expect(snap.canExtract).toBe(false);

    // Phase 1: an unboosted C4 breaks the shield and leaves the core alive.
    engine.setTool('c4');
    engine.handleCellAction(core.r, core.c, false);
    const res1 = engine.beginDetonation()!;
    const out1 = engine.commitDetonation(res1);
    expect(res1.events.some((e) => e.kind === 'omega_shield_break')).toBe(true);
    expect(engine.getSnapshot().omegaCoreAlive).toBe(true);
    expect(out1.campaignVictory).toBe(false);

    // Phase 2: second C4 destroys the unshielded Omega Core!
    engine.setTool('c4');
    engine.handleCellAction(core.r, core.c, false);
    const res2 = engine.beginDetonation()!;
    const out2 = engine.commitDetonation(res2);
    expect(engine.getSnapshot().omegaCoreAlive).toBe(false);
    expect(out2.campaignVictory).toBe(true);
  });

  it('ends the run when the locked Omega core is the only mine left', () => {
    const engine = new GameEngine('BW-OMEGA-LAST');
    engine.startSector(6);
    const snap = engine.getSnapshot();
    snap.board = createEmptyBoard(10, 10);
    snap.firstClickDone = true;
    snap.board[1][1].isMine = true;
    snap.board[2][3].relay = true;
    snap.board[4][4].relay = true;
    Object.assign(snap.board[8][8], { isMine: true, omegaCore: true, omegaShield: true });
    recalculateCounts(snap.board);

    engine.setTool('c4');
    expect(engine.handleCellAction(1, 1).ok).toBe(true);
    expect(engine.executeDetonationSync()).not.toBeNull();
    expect(snap.canExtract).toBe(false);
    expect(snap.isGameOver).toBe(true);
    expect(snap.gameOverReason).toMatch(/protette/);
  });

  it('restores wiring order and board state from a detached checkpoint', () => {
    const a = new GameEngine('BW-RESUME', 'tesla');
    a.handleCellAction(3, 3);
    const mines = a.getSnapshot().board.flat().filter((cell) => cell.isMine);
    a.setTool('c4');
    a.handleCellAction(mines[0].r, mines[0].c);
    const saved = a.exportRun()!;
    expect(saved.snapshot).not.toBe(a.getSnapshot());
    a.handleCellAction(mines[1].r, mines[1].c);

    const b = new GameEngine();
    expect(b.restoreRun(saved)).toBe(true);
    expect(b.getWiredCells()).toHaveLength(1);
    b.handleCellAction(mines[1].r, mines[1].c);
    expect(b.getWiredCells().map((cell) => cell.wireOrder)).toEqual([1, 2]);
    expect(b.beginDetonation()).not.toBeNull();
    expect(b.exportRun()).toBeNull();
  });

  it('Surgeon chassis performs Smart Chord for 0 moves', () => {
    const engine = new GameEngine('BW-SURG-1', 'surgeon');
    engine.handleCellAction(3, 3, false);
    const snap = engine.getSnapshot();
    const numbered = snap.board
      .flat()
      .find((c) => c.revealed && c.adjMines > 0 && !c.scrambled)!;

    const neighbors = snap.board
      .flat()
      .filter(
        (n) =>
          Math.abs(n.r - numbered.r) <= 1 &&
          Math.abs(n.c - numbered.c) <= 1 &&
          !(n.r === numbered.r && n.c === numbered.c),
      );
    engine.setTool('pin');
    for (const n of neighbors) {
      if (n.isMine) engine.handleCellAction(n.r, n.c, false);
    }

    const movesBefore = engine.getSnapshot().moves;
    engine.setTool('dig');
    engine.handleCellAction(numbered.r, numbered.c, false);
    expect(engine.getSnapshot().moves).toBe(movesBefore);
  });

  it('Siphon module harvests +35 credits and +2 moves on detonation', () => {
    const engine = new GameEngine('BW-SIPH-1', 'demolisher');
    engine.handleCellAction(3, 3, false);
    const mine = engine.getSnapshot().board.flat().find((c) => c.isMine)!;
    const creditsBefore = engine.getSnapshot().credits;
    const movesBefore = engine.getSnapshot().moves;

    engine.setTool('siphon');
    engine.handleCellAction(mine.r, mine.c, false);
    engine.executeDetonationSync();

    expect(engine.getSnapshot().credits).toBeGreaterThanOrEqual(creditsBefore + 35);
    expect(engine.getSnapshot().moves).toBe(movesBefore + 2);
  });

  it('inspectBoardCell explains special tiles and never leaks hidden mines', () => {
    const engine = new GameEngine('BW-GUIDE-1', 'demolisher');
    engine.startSector(2);
    const start = engine
      .getSnapshot()
      .board.flat()
      .find((c) => !c.wall && !c.barrel)!;
    engine.handleCellAction(start.r, start.c, false);

    const snap = engine.getSnapshot();
    const activeIds = getActiveSectorSpecialTiles(snap);
    expect(activeIds).toContain('hotspot');
    expect(activeIds).toContain('barrel');
    expect(activeIds).toContain('crystal');
    expect(activeIds).toContain('wall');

    const barrel = snap.board.flat().find((c) => c.barrel)!;
    expect(inspectBoardCell(snap, barrel.r, barrel.c)?.guideId).toBe('barrel');

    const wall = snap.board.flat().find((c) => c.wall)!;
    expect(inspectBoardCell(snap, wall.r, wall.c)?.guideId).toBe('wall');

    // Plain covered mine vs plain covered safe tile MUST both return null (zero leak!)
    const plainHiddenMine = snap.board
      .flat()
      .find(
        (c) =>
          !c.revealed &&
          c.isMine &&
          !c.hotspot &&
          !c.crystal &&
          !c.bastionTarget &&
          !c.omegaCore,
      );
    const plainHiddenSafe = snap.board
      .flat()
      .find(
        (c) =>
          !c.revealed &&
          !c.isMine &&
          !c.wall &&
          !c.barrel &&
          !c.hotspot &&
          !c.crystal &&
          !c.relay &&
          !c.armored &&
          !c.bastionTarget,
      );
    if (plainHiddenMine) {
      expect(inspectBoardCell(snap, plainHiddenMine.r, plainHiddenMine.c)).toBeNull();
    }
    if (plainHiddenSafe) {
      expect(inspectBoardCell(snap, plainHiddenSafe.r, plainHiddenSafe.c)).toBeNull();
    }
  });
});
