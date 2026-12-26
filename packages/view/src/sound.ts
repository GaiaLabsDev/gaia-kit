// Samples of 16 bits, as decodeBrr of core gives them, for Web Audio and for the eye.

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
