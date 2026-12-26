import type { DbFile, DbFileType } from '../database/files';
import type { DbGameRomModule } from '../database/modules';
import { DbRootUtils } from '../database/root';
import type { ICompressionProvider } from '../types/compression';
import { ChunkFile } from '../types/files';
import { decodeView, encodeView, resolveViewCodec } from '../views';
import type { ViewSpec } from '../views/types';

/** What readRomFile needs to know of a game besides the file: part of a DbRoot, and little enough to send to a browser worker */
export interface RomFileOptions {
    /** The codec of files that name none (config.compression) */
    compression?: ICompressionProvider;
    /** The game's own compression codecs */
    codecs?: Record<string, () => ICompressionProvider>;
}

/** The bytes of one file as extraction writes them: unpacked, with its header; a file with a struct as bytes, not as asm. */
export function readRomFile(rom: Uint8Array, file: DbFile, type: DbFileType, { compression, codecs }: RomFileOptions = {}): Uint8Array {
    const chunk = new ChunkFile({ ...type, struct: undefined }, file.name);
    // spread would lose the getters of DbFile, such as `size`
    chunk.enrichWithRawDataFromDbFile(Object.assign(Object.create(Object.getPrototypeOf(file)), file, { struct: undefined }) as DbFile, rom, compression, codecs);
    return chunk.rawData!;
}

/** The view of a file, or else of its type. `view: false` on a file turns off that of its type. */
export const viewOf = (file: DbFile, type: DbFileType): ViewSpec | undefined => (file.view ?? type.view) || undefined;

export interface ViewCheck {
    /** Files that have a view */
    checked: number;
    /** Codecs that can only read, with the number of their files: their files cannot be checked further than that they decode */
    readOnly: Record<string, number>;
    /** One line per file whose view fails, or does not give its bytes back */
    errors: string[];
}

/** Reads every file of a region that has a view, and writes it back: `encode(decode(x))` must equal x. */
export function checkViews(module: DbGameRomModule, rom: Uint8Array): ViewCheck {
    const root = DbRootUtils.fromGameModule(module), result: ViewCheck = { checked: 0, readOnly: {}, errors: [] };
    for (const file of root.files) {
        const type = root.fileTypes[file.type], spec = type && viewOf(file, type);
        if (!spec || file.size === 0) continue;
        result.checked++;
        try {
            const data = readRomFile(rom, file, type, { compression: root.compression, codecs: module.compression });
            const view = decodeView(data, spec, module.codecs);
            if (!resolveViewCodec(spec.codec, module.codecs).encode) { result.readOnly[spec.codec] = (result.readOnly[spec.codec] ?? 0) + 1; continue; }
            const back = encodeView(view, spec, module.codecs), at = back.findIndex((b, i) => b !== data[i]);
            if (at >= 0 || back.length !== data.length) result.errors.push(`${file.name}: ${spec.codec} gives back ${back.length} bytes of ${data.length}${at >= 0 ? `, the first other one at ${at}` : ''}`);
        } catch (error) {
            result.errors.push(`${file.name}: ${(error as Error).message}`);
        }
    }
    return result;
}
