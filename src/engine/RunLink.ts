import { CHASSIS_BY_ID } from '../data/chassis';
import type { ChassisId } from '../types/game';

export interface RunLink {
  seed: string;
  chassisId?: ChassisId;
}

export function readRunLink(href: string): RunLink | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const seeds = url.searchParams.getAll('seed');
  const seed = seeds[0];
  if (seeds.length !== 1 || !/^[a-z0-9-]{1,16}$/i.test(seed)) return null;

  const chassisValues = url.searchParams.getAll('chassis');
  const chassis = chassisValues[0];
  if (chassisValues.length === 1 && Object.hasOwn(CHASSIS_BY_ID, chassis)) {
    return { seed: seed.toUpperCase(), chassisId: chassis as ChassisId };
  }
  return { seed: seed.toUpperCase() };
}

export function createRunLink(href: string, run: RunLink): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('seed', run.seed);
  if (run.chassisId) url.searchParams.set('chassis', run.chassisId);
  return url.href;
}
