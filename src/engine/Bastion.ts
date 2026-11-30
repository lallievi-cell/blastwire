import type { Cell, GameSnapshot } from '../types/game';

export function getBastionPhase(board: Cell[][]): 'outer' | 'inner' | 'cleared' | null {
  const cells = board.flat();
  const outer = cells.find((cell) => cell.bastionPlate === 'outer');
  const inner = cells.find((cell) => cell.bastionPlate === 'inner');
  if (!outer || !inner) return null;
  if (outer.armored) return 'outer';
  return inner.armored ? 'inner' : 'cleared';
}

export function getBastionInterval(snap: GameSnapshot): number | undefined {
  if (snap.config.anomaly !== 'bastion') return undefined;
  return getBastionPhase(snap.board) === 'inner' ? 2 : snap.config.bastionInterval;
}
