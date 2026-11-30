import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPreferences, loadRecord, savePreferences } from '../src/engine/Storage';

function localPreferences(initial: unknown): void {
  const stored = new Map([
    ['blastwire_v3_prefs', JSON.stringify(initial)],
    ['blastwire_v3_records', JSON.stringify({ bestSector: 4, bestScore: 1420 })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('preferences', () => {
  it('loads the new defaults alongside preferences and records from the prior version', () => {
    localPreferences({ muted: true, animSpeed: 2, chassisId: 'tesla' });

    expect(loadPreferences()).toEqual({
      muted: true,
      animSpeed: 2,
      chassisId: 'tesla',
      effectsVolume: 1,
      ambienceVolume: 1,
      highContrast: false,
      reduceMotion: false,
    });

    savePreferences({ effectsVolume: 0.25, reduceMotion: true });
    savePreferences({ highContrast: true, ambienceVolume: 0 });
    expect(loadPreferences()).toEqual({
      muted: true,
      animSpeed: 2,
      chassisId: 'tesla',
      effectsVolume: 0.25,
      ambienceVolume: 0,
      highContrast: true,
      reduceMotion: true,
    });
    expect(loadRecord()).toMatchObject({ bestSector: 4, bestScore: 1420 });
  });

  it('clamps volumes and falls back safely for malformed values', () => {
    localPreferences({ effectsVolume: -0.4, ambienceVolume: 3, reduceMotion: 'true' });
    expect(loadPreferences()).toMatchObject({ effectsVolume: 0, ambienceVolume: 1, reduceMotion: false });

    localPreferences(null);
    expect(loadPreferences()).toMatchObject({ effectsVolume: 1, ambienceVolume: 1, chassisId: 'demolisher' });
  });
});
