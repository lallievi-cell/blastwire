import type { ChassisDefinition, ChassisId } from '../types/game';

export interface SpecialistDefinition extends ChassisDefinition {
  portrait: string;
  tagline: string;
}

export const CHASSIS_LIST: SpecialistDefinition[] = [
  {
    id: 'demolisher',
    code: 'ARTIFICIERE',
    name: 'BRUTO',
    role: 'Esplosioni pesanti',
    tagline: 'Più esplosivo, più danni.',
    portrait: './art/bruto.webp',
    accent: 'amber',
    maxShields: 3,
    bonusMoves: 0,
    startingCharges: {
      c4: 4,
      arc: 1,
      cross: 2,
      amp: 1,
      prism: 0,
      siphon: 1,
      sonar: 1,
    },
    startingRelics: [],
    passiveTitle: 'Carica Pesante',
    passiveDesc: 'Ogni bomba detonata vale +15% punti in più.',
  },
  {
    id: 'tesla',
    code: 'ELETTRICISTA',
    name: 'VOLT',
    role: 'Fulmini e catene',
    tagline: 'Collega tutto con scosse a catena.',
    portrait: './art/volt.webp',
    accent: 'cyan',
    maxShields: 3,
    bonusMoves: 0,
    startingCharges: {
      c4: 2,
      arc: 3,
      cross: 1,
      amp: 1,
      prism: 2,
      siphon: 0,
      sonar: 1,
    },
    startingRelics: [],
    passiveTitle: 'Alta Tensione',
    passiveDesc: 'I collegamenti e i rimbalzi attivi valgono +0,2× ciascuno.',
  },
  {
    id: 'surgeon',
    code: 'ESPLORATORE',
    name: 'OMBRA',
    role: 'Veloce e ricco',
    tagline: 'Scava gratis, incassa monete.',
    portrait: './art/ombra.webp',
    accent: 'emerald',
    maxShields: 3,
    bonusMoves: 2,
    startingCharges: {
      c4: 3,
      arc: 1,
      cross: 1,
      amp: 0,
      prism: 1,
      siphon: 2,
      sonar: 2,
    },
    startingRelics: [],
    passiveTitle: 'Occhio Rapido',
    passiveDesc: 'Toccare un numero risolto apre attorno gratis. Aree ampie: +12 monete.',
  },
];

export const CHASSIS_BY_ID: Record<ChassisId, SpecialistDefinition> = Object.fromEntries(
  CHASSIS_LIST.map((c) => [c.id, c]),
) as Record<ChassisId, SpecialistDefinition>;
