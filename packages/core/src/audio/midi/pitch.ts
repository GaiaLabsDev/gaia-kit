/** What moves the pitch of a channel, in the order the engine reads it, at sequence ticks. */
export type PitchChange =
  /** `length`: ticks the note sounds. `ties`: ticks after its start where a tie prolongs it. */
  | { tick: number; kind: 'note'; length: number; ties?: number[] }
  /** $F4: fraction of a semitone in 1/256, from the next note on. */
  | { tick: number; kind: 'tuning'; value: number }
  /** $F1 (`to`) and $F2: every note from here on slides to, or in from, `semitones` away. */
  | { tick: number; kind: 'pitchEnvelope'; to: boolean; delay: number; length: number; semitones: number }
  /** $F3 */
  | { tick: number; kind: 'pitchEnvelopeOff' }
  /** $E3 */
  | { tick: number; kind: 'vibrato'; delay: number; rate: number; depth: number }
  /** $E4 */
  | { tick: number; kind: 'vibratoOff' };

/** The engine moves the pitch between two ticks as well. So many places of a tick are worked out here. */
const STEPS_PER_TICK = 4;
/** Smaller moves (1/256 semitone) wait for the next place: 3 cents, which nobody hears. */
const SMALLEST_MOVE = 8;

/** Height of the vibrato at a phase, in 1/256 semitone ($0D3F): a triangle, up and down once in 256. */
function vibratoAt(phase: number, depth: number): number {
  const p = Math.floor(phase) & 0xff;
  let height = (p << 2) & 0xff;
  if (p & 0x40) height ^= 0xff;
  const offset = depth > 0xf0 ? height * (depth & 0x0f) : (height * depth) >> 8;
  return p & 0x80 ? -offset : offset;
}

/**
 * How far the pitch is from the written note, wherever that changes, in 1/256 semitone.
 *
 * As the engine does it: a note starts with the tuning and its pitch envelope ($0553), and on
 * every later tick the envelope makes a step and the vibrato moves on, each after its own delay
 * ($0CDC, $0D0F). On the tick of a tie both stand still, because the engine reads the sequence
 * instead. Between ticks they move evenly ($0D95). Not covered: $F0 and $F9, which no song that
 * sounds has, the slight stretch of very high and low notes ($057B, up to 15 cents), and that the
 * chip reaches very low notes only in steps of up to 25 cents.
 *
 * `exactEnd`: a finished slide stays on the semitone, without the tuning. The Japanese engine does so.
 */
export function pitchCurve(changes: PitchChange[], exactEnd = false): { tick: number; value: number }[] {
  const out: { tick: number; value: number }[] = [];
  let tuning = 0;
  let envelope: Extract<PitchChange, { kind: 'pitchEnvelope' }> | null = null;
  let vibrato: { delay: number; rate: number; depth: number } | null = null;

  const put = (tick: number, value: number, always: boolean): void => {
    const last = out[out.length - 1]?.value ?? 0;
    if (value === last || (!always && Math.abs(value - last) < SMALLEST_MOVE)) return;
    out.push({ tick, value });
  };
  const command = (c: PitchChange): void => {
    if (c.kind === 'tuning') tuning = c.value;
    else if (c.kind === 'pitchEnvelope') envelope = c.length > 0 ? c : null;
    else if (c.kind === 'pitchEnvelopeOff') envelope = null;
    else if (c.kind === 'vibrato') vibrato = c.depth > 0 ? c : null;
    else if (c.kind === 'vibratoOff') vibrato = null;
  };

  for (let i = 0; i < changes.length; i++) {
    const note = changes[i]!;
    if (note.kind !== 'note') {
      command(note);
      continue;
    }
    const slide = envelope as Extract<PitchChange, { kind: 'pitchEnvelope' }> | null;
    let base = tuning;
    let target = tuning;
    let step = 0;
    let left = 0;
    let wait = 0;
    if (slide) {
      if (slide.to) target += slide.semitones * 256;
      else base -= slide.semitones * 256;
      step = Math.trunc((slide.semitones * 256) / slide.length);
      left = slide.length;
      if (exactEnd) target -= tuning;
      wait = slide.delay;
    }
    let phase = 0;
    let waited = 0;
    let value = base;
    put(note.tick, value, true);

    const ties = new Set(note.ties);
    for (let k = 0; k < note.length; k++) {
      const tick = note.tick + k;
      // Commands in front of a tie work on the note that sounds.
      while (i + 1 < changes.length && changes[i + 1]!.kind !== 'note' && changes[i + 1]!.tick <= tick) command(changes[++i]!);
      const vib = vibrato as { delay: number; rate: number; depth: number } | null;
      let settled = false;
      if (k > 0 && !ties.has(k)) {
        if (left > 0) {
          if (wait > 0) wait--;
          else {
            left--;
            base = left > 0 ? base + step : target;
            settled = left === 0;
            value = base;
          }
        }
        if (vib) {
          if (waited !== vib.delay) waited++;
          else {
            phase = (phase + vib.rate) & 0xff;
            value = base + vibratoAt(phase, vib.depth);
          }
        }
      }
      put(tick, value, settled);
      const sliding = left > 0 && wait === 0;
      const swinging = vib !== null && waited === vib.delay;
      if (!sliding && !swinging) continue;
      for (let part = 1; part < STEPS_PER_TICK; part++) {
        const f = part / STEPS_PER_TICK;
        value = base + (sliding ? Math.trunc(step * f) : 0) + (swinging ? vibratoAt(phase + vib!.rate * f, vib!.depth) : 0);
        put(tick + f, value, false);
      }
    }
  }
  return out;
}
