/**
 * Whether the packed files of a region are what files.json says, for the accuracy of a map. A codec that throws, or whose
 * own output does not unpack to the same data, was given something else than its data: `broken`. Data that ends before the
 * range does, or needs bytes after it, makes the range wrong: `loose`. That the packer writes other bytes than the
 * original one is no finding: many orders of the same data unpack to the same file.
 */
import type { DbGameRomModule } from '@gaialabs/core';
import type { GaiaCore } from '../project.ts';

export interface FileCheck { broken: Map<string, string>; loose: Map<string, string>; checked: number }

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0;

export function checkFiles(core: GaiaCore, module: DbGameRomModule, rom: Uint8Array): FileCheck {
    const root = core.DbRootUtils.fromGameModule(module), broken = new Map<string, string>(), loose = new Map<string, string>();
    let checked = 0;
    for (const file of root.files) {
        const type = root.fileTypes[file.type];
        if (!type || (file.compressed ?? type.compressed) !== true || file.size === 0) continue;
        checked++;
        try {
            const codec = core.resolveCompression(file.compression ?? type.compression, root.compression, module.compression);
            if (!codec) continue;
            const skip = Math.abs(type.header), length = file.size - skip;
            // the packed bytes with room after them, which is filled in two ways to see whether the codec reads on
            const packed = new Uint8Array(length + 64);
            let at = -skip;
            for (const [from, to] of core.dataRanges(file.start, file.size, file.split)) for (let i = from; i < to; i++, at++) if (at >= 0) packed[at] = rom[i];
            const data = codec.expand(packed, 0, length).slice();
            packed.fill(0xFF, length);
            let reads = true;
            try { reads = !same(data, codec.expand(packed, 0, length)); } catch { /* it choked on the bytes behind its own */ }
            packed.fill(0, length);
            if (!same(data, unpackAgain(codec, data))) { broken.set(file.name, `${file.type}: packed again it does not unpack to the same data`); continue; }
            if (reads) { loose.set(file.name, `${file.type}: the packed data goes on after the end of the file`); continue; }
            const unused = unusedTail(codec, packed, length, data);
            // packers leave up to two bytes behind the last code, and games pad with one value
            const padding = packed.subarray(length - unused, length).every(b => b === packed[length - 1]);
            if (unused >= length || (unused > 2 && !padding)) loose.set(file.name, `${file.type}: the packed data ends ${unused >= length ? 'at once' : `${unused} bytes before the end of the file`}`);
        } catch (error) {
            broken.set(file.name, `${file.type}: ${(error as Error).message}`);
        }
    }
    // gaia-core has views since 1.0.20
    for (const line of core.checkViews?.(module, rom).errors ?? []) {
        const at = line.indexOf(': ');
        if (!broken.has(line.slice(0, at))) broken.set(line.slice(0, at), line.slice(at + 2));
    }
    return { broken, loose, checked };
}

/** How many bytes at the end do not matter: changed, the data still unpacks to the same */
function unusedTail(codec: { expand(b: Uint8Array, at?: number, length?: number): Uint8Array }, packed: Uint8Array, length: number, data: Uint8Array): number {
    const changed = packed.slice();
    for (let n = 1; n <= length; n++) {
        changed[length - n] ^= 0xFF;
        try { if (!same(data, codec.expand(changed, 0, length))) return n - 1; } catch { return n - 1; }
    }
    return length;
}

function unpackAgain(codec: { expand(b: Uint8Array, at?: number, length?: number): Uint8Array; compact(b: Uint8Array): Uint8Array }, data: Uint8Array): Uint8Array {
    const packed = codec.compact(data.slice());
    return codec.expand(packed, 0, packed.length);
}
