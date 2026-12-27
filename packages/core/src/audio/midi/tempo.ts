import { MIDI_PPQN, NSPC_TICKS_PER_QUARTER } from '../constants';

/**
 * N-SPC tempo byte → microseconds per quarter note.
 *
 * IoG SPC700 timing (from engine binary analysis):
 *   Timer 1 divisor = $10 (16) → fires at 8000/16 = 500 Hz
 *   Each fire: accumulator += tempoByte
 *   Sequence tick on carry (accumulator ≥ 256)
 *   Quarter note = 24 ticks (NSPC_TICKS_PER_QUARTER)
 *
 * µs/quarter = NSPC_TICKS_PER_QUARTER × 256 × 1_000_000 / (500 × tempoByte)
 *            = 12_288_000 / tempoByte
 */
export function tempoByteToMicrosecondsPerQuarter(tempoByte: number): number {
  if (tempoByte <= 0) return 500_000;
  return Math.round(
    (NSPC_TICKS_PER_QUARTER * 256 * 1_000_000) / (500 * tempoByte),
  );
}

export function nspcTicksToMidiTicks(nspcTicks: number): number {
  return Math.round(nspcTicks * (MIDI_PPQN / NSPC_TICKS_PER_QUARTER));
}

export function nspcDurationToSeconds(duration: number, tempoByte: number): number {
  const usPerQuarter = tempoByteToMicrosecondsPerQuarter(tempoByte);
  const usPerNspcTick = usPerQuarter / NSPC_TICKS_PER_QUARTER;
  return (duration * usPerNspcTick) / 1_000_000;
}

/** The engine sets the tempo ($53) to $20 = 32 (~156 BPM) when a song starts. */
export const DEFAULT_TEMPO_BYTE = 0x20;

/** A `$E7` (without `time`) or `$E8` command at a sequence tick. */
export interface TempoChange {
  tick: number;
  value: number;
  /** Ticks that a slide takes. */
  time?: number;
}

/**
 * The tempo byte at every tick where it changes, with slides worked out as the engine
 * does it ($0832, $097E): a step of `trunc((target − tempo) × 256 / time)` in 8.8 fixed
 * point on every tick, the first on the tick of the command, and the exact target with the
 * last. Only the high byte sets the speed. A `$E7` within a slide changes the tempo, and
 * the slide goes on from there.
 *
 * @param changes in time order
 * @param endTick slides that would run on after the end of the song stop here
 */
export function expandTempo(changes: TempoChange[], endTick: number): { tick: number; value: number }[] {
  const out: { tick: number; value: number }[] = [];
  let tempo = DEFAULT_TEMPO_BYTE << 8;
  let slide: { left: number; step: number; target: number; next: number } | null = null;

  const put = (tick: number): void => {
    const value = tempo >> 8;
    const last = out[out.length - 1];
    if (last?.tick === tick) last.value = value;
    else if (last?.value !== value) out.push({ tick, value });
  };
  const runSlide = (until: number): void => {
    while (slide && slide.next < until) {
      slide.left -= 1;
      tempo = slide.left > 0 ? (tempo + slide.step) & 0xffff : slide.target << 8;
      put(slide.next);
      slide.next += 1;
      if (slide.left <= 0) slide = null;
    }
  };

  put(0);
  for (const c of changes) {
    runSlide(c.tick);
    if (c.time) {
      const step = Math.trunc(((c.value - (tempo >> 8)) * 256) / c.time);
      slide = { left: c.time, step, target: c.value, next: c.tick };
    } else if (c.time === 0) {
      slide = null; // the engine's slide counter is 0: no slide
    } else {
      tempo = c.value << 8;
      put(c.tick);
    }
  }
  runSlide(endTick);
  return out;
}
