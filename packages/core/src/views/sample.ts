import type { ViewCodec } from './types';
import { BRR_SAMPLE_RATE } from '../audio/constants';
import { decodeBrr, decodeBrrLooped } from '../audio/brr/decode';
import { readParams, restOf, whole } from './params';

/** A block: a byte with its range, filter, loop and end mark, then 16 values of 4 bits */
const BLOCK = 9, VALUES = 16;
const BRR = { rate: BRR_SAMPLE_RATE as unknown, loop: undefined as unknown };

function parameters(params: Record<string, unknown>) {
  const p = readParams('snes-brr', params, BRR);
  return { rate: whole('snes-brr', 'rate', p.rate, 1000, 200000), loop: p.loop };
}

/**
 * A sample of the sound chip (BRR). Parameters: `rate`, values a second at which it sounds natural (32000), and `loop`,
 * bytes from the start of the sample to the block where it repeats: second word minus first word of its entry in the
 * sample directory. The sample only says that it repeats, not from where.
 *
 * A sample has its end mark in the last block and in no other. Other data is refused: it is the wrong `skip`, or no sample.
 *
 * Several values of 4 bits can give the same sound, so the encoder writes `blocks` and not `pcm`. It cannot turn a
 * changed sound into blocks yet, and says so.
 */
export const snesBrr: ViewCodec = {
  decode(data, params) {
    const { rate, loop } = parameters(params), size = data.length - data.length % BLOCK, blocks = data.slice(0, size);
    if (loop !== undefined && whole('snes-brr', 'loop', loop, 0, Math.max(0, size - BLOCK)) % BLOCK) throw new Error(`snes-brr: loop must be the start of a block, a multiple of ${BLOCK}, not ${loop}`);
    let end = 0;
    while (end < size && !(blocks[end] & 1)) end += BLOCK;
    if (end !== size - BLOCK) throw new Error(`snes-brr: not one sample: ${end < size ? `it ends at ${end}, before the last block at ${size - BLOCK}` : 'no block has the end mark'}. Is "skip" right? A size word in front needs 2, unless extraction takes it off ("header": -2)`);
    const { pcm, looped } = decodeBrr(blocks);
    if (loop !== undefined && !looped) throw new Error('snes-brr: loop is given, but the last block does not repeat');
    return { format: 'sample', pcm, rate, repeats: looped, loopStart: loop === undefined ? undefined : (loop as number) / BLOCK * VALUES, played: loop === undefined ? undefined : decodeBrrLooped(blocks, loop as number), blocks, rest: restOf(data, size) };
  },
  encode(view, params) {
    parameters(params);
    if (view.format !== 'sample') throw new Error(`snes-brr writes a sample, but the view is: ${view.format}`);
    if (!view.blocks) throw new Error('snes-brr: the view has no blocks, and core cannot make them from a sound yet');
    const { pcm } = decodeBrr(view.blocks);
    if (pcm.length !== view.pcm.length || pcm.some((v, i) => v !== view.pcm[i])) throw new Error('snes-brr: the sound was changed, and core cannot make blocks from a sound yet');
    const out = new Uint8Array(view.blocks.length + (view.rest?.length ?? 0));
    out.set(view.blocks);
    if (view.rest) out.set(view.rest, view.blocks.length);
    return out;
  },
};
