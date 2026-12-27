/**
 * Whether the packed files of a region are what files.json says, for the accuracy of a map. A codec that throws, or whose
 * own output does not unpack to the same data, was given something else than its data: `broken`. Data that ends before the
 * range does, or needs bytes after it, makes the range wrong: `loose`. That the packer writes other bytes than the
 * original one is no finding: many orders of the same data unpack to the same file.
 *
 * A codec is handed a copy of the file's bytes. One that cannot read them alone (it throws, for example because it reads a
 * directory elsewhere in the ROM) is handed the ROM and the file's offset instead, as extraction does: `expand(rom, start,
 * length)`. That needs the file in one piece, so a split file keeps the copy.
 */
import type { DbGameRomModule } from '@gaialabs/core';
import type { GaiaCore } from '../project.ts';

export interface FileCheck { broken: Map<string, string>; loose: Map<string, string>; checked: number }

type Codec = { expand(b: Uint8Array, at?: number, length?: number): Uint8Array; compact(b: Uint8Array): Uint8Array };

/** What a codec is handed: `bytes` hold the packed data at `at`, `length` bytes, with room after it */
interface Packed { bytes: Uint8Array; at: number; length: number; rom: boolean }

/** How far the checks write after the end of the packed data, to see whether the codec reads on */
const ROOM = 64;

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0;

export function checkFiles(core: GaiaCore, module: DbGameRomModule, rom: Uint8Array): FileCheck {
    const root = core.DbRootUtils.fromGameModule(module), broken = new Map<string, string>(), loose = new Map<string, string>();
    let checked = 0, copy: Uint8Array | undefined;
    for (const file of root.files) {
        const type = root.fileTypes[file.type];
        if (!type || (file.compressed ?? type.compressed) !== true || file.size === 0) continue;
        checked++;
        try {
            const codec = core.resolveCompression(file.compression ?? type.compression, root.compression, module.compression);
            if (!codec) continue;
            const skip = Math.abs(type.header), length = file.size - skip, ranges = core.dataRanges(file.start, file.size, file.split);
            // the packed bytes with room after them, which is filled in two ways to see whether the codec reads on
            const packed = new Uint8Array(length + ROOM);
            let at = -skip;
            for (const [from, to] of ranges) for (let i = from; i < to; i++, at++) if (at >= 0) packed[at] = rom[i];
            let finding: [string, string] | undefined;
            try {
                finding = checkPacked(codec, { bytes: packed, at: 0, length, rom: false });
            } catch (error) {
                if (!(error instanceof Unread)) throw error;
                // a codec that needs more than the file's bytes, given the ROM as extraction gives it; the checks write
                // into a copy of it and put every byte back
                if (ranges.length !== 1 || ranges[0][0] !== file.start) throw error.cause;
                copy ??= rom.slice();
                finding = checkPacked(codec, { bytes: copy, at: file.start + skip, length, rom: true });
            }
            if (finding) (finding[0] === 'broken' ? broken : loose).set(file.name, `${file.type}: ${finding[1]}`);
        } catch (error) {
            broken.set(file.name, `${file.type}: ${(error instanceof Unread ? error.cause as Error : error as Error).message}`);
        }
    }
    // gaia-core has views since 1.0.20
    for (const line of core.checkViews?.(module, rom).errors ?? []) {
        const at = line.indexOf(': ');
        if (!broken.has(line.slice(0, at))) broken.set(line.slice(0, at), line.slice(at + 2));
    }
    return { broken, loose, checked };
}

/** The codec could not unpack what it was handed at all: the error it threw is the cause */
class Unread extends Error {}

/** The finding of one packed file, or none; throws what the codec throws, as an `Unread` if the first unpacking did */
function checkPacked(codec: Codec, packed: Packed): ['broken' | 'loose', string] | undefined {
    const { bytes, at, length } = packed, end = at + length, after = bytes.slice(end, end + ROOM);
    let data: Uint8Array;
    try { data = codec.expand(bytes, at, length).slice(); } catch (cause) { throw new Unread('', { cause }); }
    let reads = false;
    for (const fill of [0xFF, 0]) {
        bytes.fill(fill, end, end + ROOM);
        try { reads ||= !same(data, codec.expand(bytes, at, length)); } catch { reads = true; /* it choked on the bytes behind its own */ }
    }
    bytes.set(after, end);
    if (!same(data, unpackAgain(codec, packed, data))) return ['broken', 'packed again it does not unpack to the same data'];
    if (reads) return ['loose', 'the packed data goes on after the end of the file'];
    const unused = unusedTail(codec, packed, data);
    // packers leave up to two bytes behind the last code, and games pad with one value
    const padding = bytes.subarray(end - unused, end).every(b => b === bytes[end - 1]);
    if (unused >= length || (unused > 2 && !padding)) return ['loose', `the packed data ends ${unused >= length ? 'at once' : `${unused} bytes before the end of the file`}`];
    return undefined;
}

/** How many bytes at the end do not matter: changed, the data still unpacks to the same */
function unusedTail(codec: Codec, { bytes, at, length }: Packed, data: Uint8Array): number {
    const end = at + length;
    let n = 1;
    try {
        for (; n <= length; n++) {
            bytes[end - n] ^= 0xFF;
            try { if (!same(data, codec.expand(bytes, at, length))) return n - 1; } catch { return n - 1; }
        }
        return length;
    } finally {
        for (let i = 1; i <= Math.min(n, length); i++) bytes[end - i] ^= 0xFF;
    }
}

/** The data packed again and unpacked: alone, or for a codec that reads the ROM, in the file's place of the ROM */
function unpackAgain(codec: Codec, { bytes, at, rom }: Packed, data: Uint8Array): Uint8Array {
    const again = codec.compact(data.slice());
    if (!rom) return codec.expand(again, 0, again.length);
    const before = bytes.slice(at, at + again.length);
    bytes.set(again, at);
    try { return codec.expand(bytes, at, again.length).slice(); } finally { bytes.set(before, at); }
}
