/**
 * Decides when someone looking at the camera has closed their eyes and opened them again, from MediaPipe's 0–1 blink
 * score for each frame (about 0–0.3 open, above 0.5 closed). Kept apart from the camera so it can be tested.
 */

export const EYES_OPEN = 0.35; // a score below this counts as open
/** Eyes count as closed once the score rises this far above the person's own open-eye score. */
export const BLINK_RISE = 0.22;
export const BLINK_MIN_CLOSED = 0.38;
/** …and open again once it falls back to within this much of it. */
const BLINK_REOPEN = 0.12;
/** How many of the latest open-eye frames say what this person's open eyes score. */
const OPEN_FRAMES = 9;

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * `open` is the open-eye score measured while the person looked straight at the camera. That is only a few frames, so
 * two things allow for a poor start. If the eyes were half shut then, the score is lowered as wider-open frames arrive.
 * If they were unusually wide, a fall as large as a real blink's also counts as opening. Closing always takes the full
 * rise, so a still picture is no closer to passing.
 */
export function blinkWatch(open: number, opensWithinMs = Infinity) {
  const recent: number[] = [];
  let closedAt: number | null = null;
  let peak = 0; // the highest score in the current closing
  let highest = 0;
  return {
    /** Takes one frame's score. True on the frame where the eyes have opened again. */
    read(score: number, now: number): boolean {
      highest = Math.max(highest, score);
      if (score > Math.max(BLINK_MIN_CLOSED, open + BLINK_RISE)) {
        peak = closedAt === null ? score : Math.max(peak, score);
        closedAt = now;
        return false;
      }
      if (closedAt !== null && now - closedAt > opensWithinMs) closedAt = null;
      if (closedAt !== null) return score < open + BLINK_REOPEN || (score < EYES_OPEN && peak - score >= BLINK_RISE);
      recent.push(score);
      if (recent.length > OPEN_FRAMES) recent.shift();
      if (recent.length === OPEN_FRAMES) open = Math.min(open, median(recent));
      return false;
    },
    /** The face was lost or someone else came into view: the blink and the photo must be one unbroken look. */
    reset() { closedAt = null; },
    get closed() { return closedAt !== null; },
    /** For the logs: this person's open-eye score and the highest score seen. */
    get reading() { return { open, highest }; },
  };
}
