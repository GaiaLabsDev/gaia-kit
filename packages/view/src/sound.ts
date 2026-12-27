// Samples of 16 bits, as a `sample` view or decodeBrr of core gives them, for Web Audio, other players and the eye.
import type { SampleView } from '@gaialabs/core';
import { blank, type Picture } from './picture.ts';

/** Samples from -1 to 1, for an AudioBuffer */
export const toFloats = (pcm: Int16Array): Float32Array<ArrayBuffer> => Float32Array.from(pcm, v => v / 32768);

/** The lowest and the highest sample in each of `columns` equal pieces, from -1 to 1. Both reach at least to 0 */
export function waveform(pcm: Int16Array, columns: number): { low: number; high: number }[] {
    const step = pcm.length / columns;
    return Array.from({ length: columns }, (_, x) => {
        let low = 0, high = 0;
        for (let i = Math.floor(x * step); i < (x + 1) * step && i < pcm.length; i++) { low = Math.min(low, pcm[i]); high = Math.max(high, pcm[i]); }
        return { low: low / 32768, high: high / 32768 };
    });
}

/**
 * A sample made longer, for players that cannot repeat a part of it: `length` values, from the start and then the
 * repeated part again and again. Silence after a sample that stops, or whose loop is not known.
 */
export function extended(view: SampleView, length: number): Int16Array<ArrayBuffer> {
    const out = new Int16Array(length), { pcm, loopStart } = view.played ?? view;
    out.set(pcm.subarray(0, length));
    if (!view.repeats || loopStart === undefined || loopStart >= pcm.length) return out;   // a loop of nothing would not end
    for (let i = pcm.length; i < length; i++) out[i] = out[i - (pcm.length - loopStart)];
    return out;
}

/** The outline of a sample: light on dark, with a line through the middle and one where it repeats from */
export function paintSample(view: SampleView, width = 512, height = 128): Picture {
    const out = blank(width, height), middle = height / 2, dot = (x: number, y: number, color: number[]) => out.data.set(color, (y * width + x) * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) dot(x, y, y === Math.floor(middle) ? [70, 76, 92, 255] : [18, 20, 28, 255]);
    waveform(view.pcm, width).forEach(({ low, high }, x) => {
        for (let y = Math.floor(middle - high * middle); y <= Math.min(height - 1, middle - low * middle); y++) dot(x, y, [122, 205, 214, 255]);
    });
    if (view.repeats && view.loopStart !== undefined && view.pcm.length) {
        const x = Math.floor(view.loopStart / view.pcm.length * width);
        for (let y = 0; y < height; y++) dot(x, y, [240, 180, 80, 255]);
    }
    return out;
}
