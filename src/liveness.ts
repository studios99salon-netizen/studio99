export const LIVENESS_MOVES = {
  blink: 'Blink twice',
  'look-left': 'Look left with just your eyes',
  'look-right': 'Look right with just your eyes',
  'turn-left': 'Turn your head left',
  'turn-right': 'Turn your head right',
  'tilt-left': 'Tilt your head toward your left shoulder',
  'tilt-right': 'Tilt your head toward your right shoulder',
} as const;

export type LivenessMove = keyof typeof LIVENESS_MOVES;
export type LivenessStep = { id: string; nonce: string; move: LivenessMove; step: number; total: number };
export type LivenessResult = { next: LivenessStep } | { ticket: string; faceScore: number };

export const FRAME_COUNT = 36;
export const FRAME_INTERVAL_MS = 105;
export const MOVE_FRAME = 6;
export const CENTER_FRAME = 28;
export const MAX_FRAME_BYTES = 75 * 1024;
