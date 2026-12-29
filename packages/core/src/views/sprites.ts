import type { SpriteDrawing, SpritePiece, ViewCodec } from './types';
import { readParams, whole } from './params';

const FRAMES = { base: 0 as unknown, step: 4 as unknown, head: 12 as unknown, count: 1 as unknown, piece: 7 as unknown, frames: 0 as unknown };
/** The PPU shows 128 sprites at once */
const MOST = 128;

/**
 * Sprite frames as the Quintet games store them, all offsets from the start of the file plus `base`:
 * a table of words, one for each animation; animations, steps of `step` bytes that start with a time and end with the
 * offset of a frame, up to the word $FFFF; and frames: `head` bytes (box and hit boxes), the number of pieces in `count`
 * bytes, then the pieces. A piece of 7 bytes: size (0: 8 x 8, else 16 x 16), x, x when mirrored, y, y when upside down,
 * and the tile word of the PPU (vhoopppc tttttttt). A piece of 5 bytes has no size (8 x 8) and no y when upside down.
 *
 * The last `frames` words of the table may lead to frames instead of animations (Terranigma: one, a frame no step shows).
 * They come after the frames of the animations in `drawings`.
 *
 * It only reads: the header bytes and the rest of a step are not in the view.
 */
export const spriteFrames: ViewCodec = {
  decode(data, params) {
    const p = readParams('sprite-frames', params, FRAMES), number = (name: keyof typeof FRAMES, min: number, max: number) => whole('sprite-frames', name, p[name], min, max);
    const base = number('base', 0, 0xFFFF), step = number('step', 4, 32), head = number('head', 0, 64), count = number('count', 1, 2), piece = number('piece', 5, 7), frames = number('frames', 0, 16);
    if (piece === 6) throw new Error('sprite-frames: piece must be 5 or 7 bytes, not 6');
    const fail = (what: string): never => { throw new Error(`sprite-frames: ${what}. Are "base" and "step" right?`); };
    const word = (at: number) => at + 1 < data.length ? data[at] | data[at + 1] << 8 : fail(`the file ends at ${data.length}, inside of a word at ${at}`);
    /** An offset always points behind the place where it stands */
    const pointer = (at: number, what: string) => {
      const to = word(at) - base;
      return to > at && to < data.length ? to : fail(`${what} at ${at} leads to ${to}, in a file of ${data.length} bytes`);
    };

    const words: number[] = [];
    for (let at = 0, end = data.length; at < end; at += 2) { const to = pointer(at, 'the animation'); words.push(to); end = Math.min(end, to); }
    if (frames >= words.length) fail(`the table has ${words.length} words, so ${frames} of them cannot lead to frames`);
    const table = words.slice(0, words.length - frames), tableFrames = words.slice(words.length - frames);

    const drawings: SpriteDrawing[] = [], known = new Map<number, number>();
    const drawing = (at: number): number => {
      const found = known.get(at);
      if (found !== undefined) return found;
      const first = at + head + count, n = first > data.length ? fail(`the frame at ${at} reaches past the end`) : count === 2 ? word(at + head) : data[at + head];
      if (n > MOST || first + n * piece > data.length) fail(`the frame at ${at} has ${n} pieces`);
      const pieces: SpritePiece[] = Array.from({ length: n }, (_, i) => {
        const b = data.subarray(first + i * piece, first + (i + 1) * piece), tile = b[piece - 2] | b[piece - 1] << 8;
        return {
          ...(piece === 7 ? { size: b[0] ? 16 : 8, x: b[1], mirroredX: b[2], y: b[3], mirroredY: b[4] } : { size: 8, x: b[0], mirroredX: b[1], y: b[2] }),
          tile: tile & 0x1FF, palette: tile >> 9 & 7, priority: tile >> 12 & 3, flags: tile >> 14,
        };
      });
      known.set(at, drawings.length);
      return drawings.push({ at, pieces }) - 1;
    };
    // The table may end with the place where the animations end. It is the first frame, so no animation
    const read = new Map<number, { time: number; drawing: number }[]>();
    let firstFrame = Math.min(data.length, ...tableFrames);
    for (const at of [...new Set(table)].sort((a, b) => a - b)) {
      if (at >= firstFrame) continue;
      const steps: { time: number; drawing: number }[] = [];
      for (let s = at; word(s) !== 0xFFFF; s += step) { const to = pointer(s + step - 2, 'the frame'); firstFrame = Math.min(firstFrame, to); steps.push({ time: word(s), drawing: drawing(to) }); }
      read.set(at, steps);
    }
    for (const to of tableFrames) drawing(to);
    return { format: 'sprites', drawings, animations: table.flatMap(at => { const steps = read.get(at); return steps ? [steps] : []; }) };
  },
};
