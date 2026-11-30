import { createEmptyBoard } from '../engine/BoardGenerator';
import { recalculateCounts } from '../engine/MinesweeperLogic';
import type { Cell, ChargeBag } from '../types/game';

export interface DrillDef {
  id: string;
  title: string;
  brief: string;
  hint: string;
  kind: 'relay' | 'plate' | 'barrel' | 'chain';
  required: number;
  moves: number;
  charges: Readonly<ChargeBag>;
  board: readonly string[];
  maxSalvos: number;
  requiredBeam?: 'arc' | 'prism' | 'cross';
  minScore?: number;
}

export const DRILLS: readonly DrillDef[] = [
  {
    id: 'doppio-contatto',
    title: 'Doppio contatto',
    brief: 'Carica entrambi i relè con una sola Croce.',
    hint: 'La Croce raggiunge due caselle lungo una riga o una colonna. Usa i numeri scoperti per trovare una mina alla portata di entrambi i relè.',
    kind: 'relay',
    required: 2,
    moves: 2,
    charges: { c4: 0, arc: 0, cross: 1, amp: 0, prism: 0, siphon: 0, sonar: 0 },
    board: [
      'm....',
      '._...',
      'r.m.r',
      '.....',
      '.....',
    ],
    maxSalvos: 1,
    requiredBeam: 'cross',
  },
  {
    id: 'carica-pilota',
    title: 'Carica pilota',
    brief: 'Innesca una catena da 3 esplosioni con un Fulmine e ottieni almeno 1.200 punti nella stessa salva.',
    hint: 'Fai scoppiare il Boost prima delle esplosioni vicine. Il Fulmine può innescare anche una mina senza carica lungo il suo percorso.',
    kind: 'chain',
    required: 3,
    moves: 2,
    charges: { c4: 1, arc: 1, cross: 0, amp: 1, prism: 0, siphon: 0, sonar: 0 },
    board: [
      '......',
      '.._...',
      '.m.g.m',
      '....m.',
      '......',
      '......',
    ],
    maxSalvos: 1,
    requiredBeam: 'arc',
    minScore: 1200,
  },
  {
    id: 'dietro-il-pilastro',
    title: 'Dietro il pilastro',
    brief: 'Carica due relè con un percorso a 90°. Il Radar ha già segnato le mine.',
    hint: 'Lo Specchio deve ricevere il raggio del Fulmine prima di scoppiare. Il raggio deviato cerca una carica sulla linea perpendicolare.',
    kind: 'relay',
    required: 2,
    moves: 1,
    charges: { c4: 1, arc: 1, cross: 0, amp: 0, prism: 1, siphon: 0, sonar: 0 },
    board: [
      '.......',
      '.M.r.M.',
      '.......',
      '.#...r.',
      '.......',
      '.M...M.',
      '.......',
    ],
    maxSalvos: 1,
    requiredBeam: 'prism',
  },
  {
    id: 'onda-di-ritorno',
    title: 'Onda di ritorno',
    brief: 'Fai esplodere tutti e tre i barili contrassegnati con una sola reazione. Cerca un percorso attorno al pilastro.',
    hint: 'L’onda 3×3 di un barile può rompere una piastra e innescare la mina sotto. Leggi i numeri intorno alla piastra per capire se può proseguire la catena.',
    kind: 'barrel',
    required: 3,
    moves: 2,
    charges: { c4: 1, arc: 0, cross: 1, amp: 0, prism: 0, siphon: 0, sonar: 0 },
    board: [
      '.......',
      '....m..',
      '._..#..',
      'm.bab..',
      '.....b.',
      '.......',
    ],
    maxSalvos: 1,
    requiredBeam: 'cross',
  },
];

/** A dot is a revealed clue; _ is covered ground. m, M, g and a are covered mines
 * (plain, Radar-marked, gold and armored). #, r and b are a wall, relay and target barrel.
 */
export function createDrillBoard(def: DrillDef): Cell[][] {
  const board = createEmptyBoard(def.board.length, def.board[0].length);
  for (const row of board) {
    for (const cell of row) {
      const tile = def.board[cell.r][cell.c];
      cell.revealed = tile === '.';
      cell.wall = tile === '#';
      cell.isMine = tile === 'm' || tile === 'M' || tile === 'g' || tile === 'a';
      cell.sonarPing = tile === 'M';
      cell.hotspot = tile === 'g';
      cell.armored = tile === 'a';
      if (tile === 'r') cell.relay = true;
      if (tile === 'b') {
        cell.barrel = true;
        cell.missionTarget = true;
      }
    }
  }
  recalculateCounts(board);
  return board;
}
