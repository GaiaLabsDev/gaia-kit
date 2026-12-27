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
    const provider = create();
    return create === CompressionAlgorithms[name] ? provider : checkedCodec(name, provider);
}

/** A codec of the game's module that gave back something other than bytes (evermore-F3) */
export class CodecResultError extends Error {}

/** What a value is, in a few words: "an Array", "undefined", "a string", "a Buffer"... */
function describeValue(value: unknown): string {
    if (value === null || value === undefined) return String(value);
    if (Array.isArray(value)) return 'an Array';
    if (typeof value !== 'object') return `a ${typeof value}`;
    const name = (value as object).constructor?.name;
    return name ? `a${/^[AEIOU]/.test(name) ? 'n' : ''} ${name}` : 'an object';
}

/**
 * A game codec whose expand and compact are checked: each must return a Uint8Array. A codec that returns an Array
 * otherwise fails later with an error that does not name it. The codec is called as it is; what it returns is not changed.
 */
function checkedCodec(name: string, provider: ICompressionProvider): ICompressionProvider {
    const check = (fn: 'expand' | 'compact', result: unknown): Uint8Array => {
        if (result instanceof Uint8Array) return result;
        throw new CodecResultError(`${fn} of ${name} returned ${describeValue(result)}; a codec returns a Uint8Array (Uint8Array.from(list) makes one)`);
    };
    const checked = Object.create(provider) as ICompressionProvider;
    checked.expand = (...args) => check('expand', provider.expand(...args));
    checked.compact = (...args) => check('compact', provider.compact(...args));
    return checked;
}
