import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/engine/RunState';
import { clearSavedRun, loadSavedRun, saveRun } from '../src/engine/Storage';

describe('local campaign checkpoints', () => {
  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('preserves a newer checkpoint when a stale tab saves or finishes', () => {
    const first = new GameEngine('BW-FIRST-01').exportRun()!;
    const second = new GameEngine('BW-NEXT-02').exportRun()!;
    expect(saveRun(first, null)).toBe('saved');
    const stale = loadSavedRun();
    expect(stale).toEqual(first);

    expect(saveRun(second, first)).toBe('saved');
    expect(saveRun(first, stale)).toBe('conflict');
    clearSavedRun(stale);
    expect(loadSavedRun()).toEqual(second);

    clearSavedRun(second);
    expect(loadSavedRun()).toBeNull();
    expect(saveRun(second, stale)).toBe('conflict');
  });

  it('allows an unreadable old checkpoint to be replaced but preserves a newer format', () => {
    const checkpoint = new GameEngine('BW-FRESH-01').exportRun()!;
    localStorage.setItem('blastwire_saved_run', '{broken');
    expect(saveRun(checkpoint, null)).toBe('saved');
    expect(loadSavedRun()).toEqual(checkpoint);

    const newer = '{"version":2}';
    localStorage.setItem('blastwire_saved_run', newer);
    expect(loadSavedRun()).toBeNull();
    expect(saveRun(checkpoint, null)).toBe('conflict');
    expect(localStorage.getItem('blastwire_saved_run')).toBe(newer);
  });

  it('resumes a victory into the endless armory across refreshes', () => {
    const engine = new GameEngine('BW-FINALE-01');
    engine.startSector(6);
    engine.handleCellAction(4, 4);
    const snap = engine.getSnapshot();
    const relays = snap.board.flat().filter((cell) => cell.relay);
    for (const relay of relays) relay.relayActivated = true;
    snap.objective.progress = relays.length;
    const core = snap.board.flat().find((cell) => cell.omegaCore)!;
    engine.setTool('c4');
    engine.handleCellAction(core.r, core.c);
    engine.executeDetonationSync();
    engine.handleCellAction(core.r, core.c);
    engine.executeDetonationSync();
    expect(engine.getSnapshot().victoryPending).toBe(true);

    const victory = engine.exportRun()!;
    expect(saveRun(victory, null)).toBe('saved');
    const resumed = new GameEngine();
    expect(resumed.restoreRun(loadSavedRun()!)).toBe(true);
    resumed.openShop();
    const armory = resumed.exportRun()!;
    expect(saveRun(armory, victory)).toBe('saved');

    const reloaded = new GameEngine();
    expect(reloaded.restoreRun(loadSavedRun()!)).toBe(true);
    expect(reloaded.getSnapshot().shopOpen).toBe(true);
    reloaded.advanceToNextSector();
    expect(reloaded.getSnapshot().sector).toBe(7);
  });

  it('restores the contract selected in the armory', () => {
    const engine = new GameEngine('BW-ROUTES-01');
    engine.openShop();
    const route = engine.getSnapshot().shopRouteChoices[1];
    expect(engine.selectRoute(route.id)).toBe(true);
    expect(saveRun(engine.exportRun()!, null)).toBe('saved');

    const resumed = new GameEngine();
    expect(resumed.restoreRun(loadSavedRun()!)).toBe(true);
    expect(resumed.getSnapshot().selectedRouteId).toBe(route.id);
    resumed.advanceToNextSector();
    expect(resumed.getSnapshot().config.layout).toBe(route.layout);
  });
});
