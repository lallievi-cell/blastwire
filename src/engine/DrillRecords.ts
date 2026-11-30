import { DRILLS } from '../data/drills';

const DRILL_RECORDS_KEY = 'blastwire_drill_records_v1';

export function loadDrillRecords(): Record<string, number> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(DRILL_RECORDS_KEY) ?? '{}');
    if (!data || typeof data !== 'object') return {};
    const stored = data as Record<string, unknown>;
    const records: Record<string, number> = {};
    for (const { id } of DRILLS) {
      const score = stored[id];
      if (typeof score === 'number' && Number.isSafeInteger(score) && score >= 0) {
        records[id] = score;
      }
    }
    return records;
  } catch {
    return {};
  }
}

export function saveDrillRecords(records: Readonly<Record<string, number>>): void {
  try {
    localStorage.setItem(DRILL_RECORDS_KEY, JSON.stringify(records));
  } catch {
    // The session still keeps the recorded result.
  }
}
