import { CHASSIS_BY_ID } from '../data/chassis';
import { LAYOUT_LABELS } from '../data/sectors';
import { TOOL_ORDER, WIRE_MODULE_IDS } from '../data/modules';
import { RELIC_BY_ID } from '../data/relics';
import { SHOP_UPGRADES } from '../data/shop';
import type { ChassisId, RunRecord, SavedRun } from '../types/game';

const RECORD_KEY = 'blastwire_v3_records';
const PREFS_KEY = 'blastwire_v3_prefs';
const SAVED_RUN_KEY = 'blastwire_saved_run';

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown): value is number =>
  isNumber(value) && Number.isSafeInteger(value) && value >= 0;
const isLabel = (value: unknown): value is string =>
  typeof value === 'string' && !value.includes('<');
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

function hasValues(
  value: unknown,
  keys: readonly string[],
  validate: (item: unknown) => boolean,
): value is Record<string, unknown> {
  return isObject(value) && keys.every((key) => validate(value[key]));
}

function includesValue(values: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && values.includes(value);
}

function isSavedRun(value: unknown): value is SavedRun {
  if (!isObject(value) || value.version !== 1 || !isCount(value.wireOrderCounter) ||
      !isBoolean(value.autoWireUsedThisSector) || !isObject(value.snapshot)) return false;

  const snap = value.snapshot;
  const counterKeys = [
    'sector', 'shields', 'maxShields', 'credits', 'bonusMoves', 'moves', 'movesSinceBastion',
    'sectorScore', 'sectorTarget', 'totalScore', 'totalMinesDetonated', 'maxChain',
    'tutorialStep', 'shopRerollsUsed',
  ];
  const stateFlags = [
    'firstClickDone', 'canExtract', 'victoryPending', 'victoryShown', 'omegaCoreAlive',
    'shopOpen', 'relicDraftTaken',
  ];
  if (snap.isGameOver !== false || snap.isDetonating !== false || snap.tutorialMode !== false || snap.drill !== undefined ||
      typeof snap.seed !== 'string' || !/^[A-Z0-9-]{1,16}$/.test(snap.seed) ||
      !includesValue(Object.keys(CHASSIS_BY_ID), snap.chassisId) ||
      !includesValue(TOOL_ORDER, snap.activeTool) || !includesValue(WIRE_MODULE_IDS, snap.lastWireTool) ||
      !hasValues(snap, counterKeys, isCount) || !hasValues(snap, stateFlags, isBoolean) ||
      !isNumber(snap.surgicalBonusMult) || !isLabel(snap.gameOverReason)) return false;

  const config = snap.config;
  const objective = snap.objective;
  if (!isObject(config) || config.sector !== snap.sector ||
      !isCount(config.rows) || !isCount(config.cols) || config.rows === 0 || config.cols === 0 ||
      !hasValues(config, ['mines', 'barrels', 'target', 'moves', 'hotspots'], isCount) ||
      !hasValues(config, ['title', 'biomeLabel', 'anomalyText'], isLabel) ||
      !includesValue(Object.keys(LAYOUT_LABELS), config.layout) ||
      !includesValue(['industrial', 'quartz', 'forge', 'bunker', 'emp', 'omega'], config.biome) ||
      !includesValue(['none', 'crystals', 'bastion', 'armor', 'scramble', 'omega'], config.anomaly) ||
      !isBoolean(config.isBoss) || !isObject(objective) ||
      !includesValue(['quota', 'relay', 'plate', 'barrel', 'omega', 'chain'], objective.kind) ||
      !hasValues(objective, ['title', 'description'], isLabel) ||
      !hasValues(objective, ['progress', 'required'], isCount) || !isBoolean(objective.complete)) return false;

  const chargeIds = [...WIRE_MODULE_IDS, 'sonar'];
  if (!hasValues(snap.charges, chargeIds, isCount) || !hasValues(snap.baseCharges, chargeIds, isCount) ||
      !hasValues(snap.moduleLevels, WIRE_MODULE_IDS, isCount) ||
      !hasValues(snap.upgradeCounts, SHOP_UPGRADES.map(({ id }) => id), isCount)) return false;

  const relicIds = Object.keys(RELIC_BY_ID);
  for (const field of ['relics', 'shopRelicChoices', 'shopLevelOffers', 'shopLevelBought']) {
    const entries = snap[field];
    const ids = field.startsWith('shopLevel') ? WIRE_MODULE_IDS : relicIds;
    if (!Array.isArray(entries) || !entries.every((entry) => includesValue(ids, entry))) return false;
  }

  if (!Array.isArray(snap.shopRouteChoices) || !snap.shopRouteChoices.every(isSavedRoute) ||
      (snap.selectedRouteId !== null && !isLabel(snap.selectedRouteId)) ||
      (snap.shopSummary !== null && !hasValues(snap.shopSummary,
        ['baseReward', 'moveBonus', 'overkillBonus', 'contractBonus', 'totalEarned'], isCount))) return false;

  const cellFlags = [
    'wall', 'barrel', 'bastionTarget', 'isMine', 'omegaCore', 'omegaShield', 'revealed',
    'crater', 'armored', 'crystal', 'hotspot', 'scrambled', 'sonarPing', 'pinned',
  ];
  return Array.isArray(snap.board) && snap.board.length === config.rows && snap.board.every(
    (row, r) => Array.isArray(row) && row.length === config.cols && row.every(
      (cell, c) => hasValues(cell, cellFlags, isBoolean) && cell.r === r && cell.c === c &&
        isCount(cell.wireOrder) && isCount(cell.adjMines) &&
        (cell.wire === null || includesValue(WIRE_MODULE_IDS, cell.wire)) &&
        (cell.prevAdjMines === null || isCount(cell.prevAdjMines)),
    ),
  );
}

function isSavedRoute(value: unknown): boolean {
  return hasValues(value, ['id', 'title', 'layoutLabel', 'perkLabel', 'riskLabel'], isLabel) &&
    hasValues(value, ['extraMines', 'extraBarrels', 'extraHotspots', 'targetMult', 'bonusCredits'], isNumber) &&
    includesValue(Object.keys(LAYOUT_LABELS), value.layout) &&
    includesValue(['amber', 'cyan', 'ember', 'emerald'], value.accent) &&
    (value.objectiveTitle === undefined || isLabel(value.objectiveTitle)) &&
    (value.objectiveDescription === undefined || isLabel(value.objectiveDescription));
}

export function loadSavedRun(): SavedRun | null {
  try {
    const raw = localStorage.getItem(SAVED_RUN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSavedRun(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function matchesCheckpoint(raw: string | null, expected: SavedRun | null): boolean {
  if (expected) return raw === JSON.stringify(expected);
  if (raw === null) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isObject(parsed) && typeof parsed.version === 'number' && parsed.version !== 1) return false;
    return !isSavedRun(parsed);
  } catch {
    return true;
  }
}

export function saveRun(save: SavedRun, expected: SavedRun | null): 'saved' | 'conflict' | 'unavailable' {
  try {
    if (!matchesCheckpoint(localStorage.getItem(SAVED_RUN_KEY), expected)) return 'conflict';
    localStorage.setItem(SAVED_RUN_KEY, JSON.stringify(save));
    return 'saved';
  } catch {
    return 'unavailable';
  }
}

export function clearSavedRun(expected: SavedRun | null): void {
  if (!expected) return;
  try {
    if (matchesCheckpoint(localStorage.getItem(SAVED_RUN_KEY), expected)) {
      localStorage.removeItem(SAVED_RUN_KEY);
    }
  } catch {
    // Storage unavailable.
  }
}

export interface UserPreferences {
  muted: boolean;
  animSpeed: 1 | 2;
  chassisId: ChassisId;
  effectsVolume: number;
  ambienceVolume: number;
  highContrast: boolean;
  reduceMotion: boolean;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  muted: false,
  animSpeed: 1,
  chassisId: 'demolisher',
  effectsVolume: 1,
  ambienceVolume: 1,
  highContrast: false,
  reduceMotion: false,
};

function normalizeVolume(value: unknown): number {
  return isNumber(value) ? Math.max(0, Math.min(1, value)) : 1;
}

function normalizePreferences(value: unknown): UserPreferences {
  if (!isObject(value)) return { ...DEFAULT_PREFERENCES };
  return {
    muted: value.muted === true,
    animSpeed: value.animSpeed === 2 ? 2 : 1,
    chassisId: value.chassisId === 'tesla' || value.chassisId === 'surgeon'
      ? value.chassisId
      : 'demolisher',
    effectsVolume: normalizeVolume(value.effectsVolume),
    ambienceVolume: normalizeVolume(value.ambienceVolume),
    highContrast: value.highContrast === true,
    reduceMotion: value.reduceMotion === true,
  };
}

export function loadRecord(): RunRecord {
  try {
    const raw = localStorage.getItem(RECORD_KEY);
    if (!raw) return { bestSector: 0, bestScore: 0, bestChain: 0, runsCompleted: 0 };
    const parsed = JSON.parse(raw) as Partial<RunRecord>;
    return {
      bestSector: parsed.bestSector ?? 0,
      bestScore: parsed.bestScore ?? 0,
      bestChain: parsed.bestChain ?? 0,
      runsCompleted: parsed.runsCompleted ?? 0,
    };
  } catch {
    return { bestSector: 0, bestScore: 0, bestChain: 0, runsCompleted: 0 };
  }
}

export function saveRecord(
  sector: number,
  score: number,
  chain: number,
  campaignCleared = false,
): RunRecord {
  const prev = loadRecord();
  const next: RunRecord = {
    bestSector: Math.max(prev.bestSector, sector),
    bestScore: Math.max(prev.bestScore, score),
    bestChain: Math.max(prev.bestChain, chain),
    runsCompleted: prev.runsCompleted + (campaignCleared ? 1 : 0),
  };
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable
  }
  return next;
}

export function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return normalizePreferences(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: Partial<UserPreferences>): UserPreferences {
  const merged = normalizePreferences({ ...loadPreferences(), ...prefs });
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch {
    // storage unavailable
  }
  return merged;
}
