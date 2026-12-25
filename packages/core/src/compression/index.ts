import { ICompressionProvider } from '../types/compression';
import { QuintetLZ } from './QuintetLZ';
import { WordRLE } from './WordRLE';
import { PlaneRLE } from './PlaneRLE';

export * from './QuintetLZ';
export * from './WordRLE';
export * from './PlaneRLE';

export const CompressionAlgorithms = {
    'QuintetLZ': () => new QuintetLZ(),
    'WordRLE': () => new WordRLE(),
    'PlaneRLE': () => new PlaneRLE(),
} as Record<string, () => ICompressionProvider>;

/**
 * The provider of a file: its own algorithm (files.json or fileTypes.json `compression`), or else the ROM's default.
 */
export function resolveCompression(name: string | undefined, fallback?: ICompressionProvider, codecs?: Record<string, () => ICompressionProvider>): ICompressionProvider | undefined {
    if (!name) return fallback;
    // a codec of the game itself (its code module, `compression`) before the built-in ones
    const create = (codecs && Object.hasOwn(codecs, name) ? codecs[name] : undefined) ?? CompressionAlgorithms[name];
    if (!create) throw new Error(`Unknown compression: ${name} (known: ${[...new Set([...Object.keys(codecs ?? {}), ...Object.keys(CompressionAlgorithms)])].join(', ')})`);
    return create();
}
