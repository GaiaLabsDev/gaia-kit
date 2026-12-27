/** A command that sets a value, or (with `time`) slides to it, at a sequence tick. */
export interface ValueChange {
  tick: number;
  value: number;
  /** Ticks that a slide takes. */
  time?: number;
}

/**
 * The value at every tick where it changes, with slides worked out as the engine does it for
 * tempo, song volume, channel volume and pan ($0832–$086A, divide at $0B2D): a step of
 * `trunc((target − value) × 256 / time)` in 8.8 fixed point on every tick, the first on the
 * tick of the command, and the exact target with the last. A value set within a slide changes
 * the value, and the slide goes on from there.
 *
 * @param changes in time order
 * @param endTick slides that would run on after the end of the song stop here
 * @returns values with their fraction, in 1/256
 */
export function expandSlides(changes: ValueChange[], endTick: number, initial: number): { tick: number; value: number }[] {
  const out: { tick: number; value: number }[] = [];
  let current = initial << 8;
  let slide: { left: number; step: number; target: number; next: number } | null = null;

  const put = (tick: number): void => {
    const value = current / 256;
    const last = out[out.length - 1];
    if (last?.tick === tick) last.value = value;
    else if (last?.value !== value) out.push({ tick, value });
  };
  const runSlide = (until: number): void => {
    while (slide && slide.next < until) {
      slide.left -= 1;
      current = slide.left > 0 ? (current + slide.step) & 0xffff : slide.target << 8;
      put(slide.next);
      slide.next += 1;
      if (slide.left <= 0) slide = null;
    }
  };

  put(0);
  for (const c of changes) {
    runSlide(c.tick);
    if (c.time) {
      const step = Math.trunc(((c.value - (current >> 8)) * 256) / c.time);
      slide = { left: c.time, step, target: c.value, next: c.tick };
    } else if (c.time === 0) {
      slide = null; // the engine's slide counter is 0: no slide
    } else {
      current = c.value << 8;
      put(c.tick);
    }
  }
  runSlide(endTick);
  return out;
}
