/**
 * What the map says about every byte of a ROM: the `Mapped` metric. It needs the database files and the size of the ROM,
 * nothing else, so a machine without ROMs (CI, the site) computes the same number.
 *
 * A byte belongs to the most specific entry that covers it: its part in blocks.json, then an entry of types.json inside
 * that part, then a file of files.json, then the header of the cartridge. It counts once, and only when its type says
 * what it is: `Binary` and `Unknown` say "nobody has looked".
 *
 * Two more say no more than that, and count the same (the standard of "mapped", 2026-12-27): a file whose file type
 * reads as `Binary` (`PackedResource`, `Packed`: the codec is known, what it unpacks to is not), and a part or entry of
 * types.json that is a bare `Byte` or `Word` array of `RAW_ARRAY_MIN` bytes or more: hex with a count, not a struct.
 * Such an array counts all the same when it is explained (`explainedArrays`, metrics.ts): a name of its own, a note above
 * the floor, and no reference into it after its start, which would show records.
 *
 * Where the extract reads a range with another type than blocks.json and types.json give (`extractTypes`, extract-types.ts),
 * that range counts by the type the extract reads, as an entry of types.json would: a routine that starts inside a data entry
 * of types.json (the extract ends the entry at the routine's label), and the target of a member type inside Binary.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export type MemoryModeName = 'Lo' | 'Hi';

/** A range of the ROM with one type, and what names it */
export interface MapEntry {
    name: string;
    /** The block of a part or types entry; the file itself for a file */
    owner: string;
    group: string;
    type: string;
    source: 'part' | 'types' | 'file' | 'header';
    start: number;
    /** Exclusive */
    end: number;
    /** The ranges it covers: more than one for a file that keeps to one half of each bank */
    ranges: [number, number][];
}

export interface MapInput {
    memoryMode: MemoryModeName;
    size: number;
    blocks: Record<string, Record<string, any>>;
    files: Record<string, Record<string, Record<string, any>>>;
    types: Record<string, string>;
    /** File offsets that have a name (names files): a label starts there, so an entry of types.json ends there */
    names: Iterable<number>;
    /** The cartridge has the extended header ($FFB0), as developer id $33 says */
    extendedHeader: boolean;
    /** Filler files and parts that hold more than one byte value: what is in them is not known. Only the ROM shows this */
    mixedFillers?: ReadonlySet<string>;
    /** fileTypes.json: the type each file type reads as. A file whose type reads as `Binary` or `Unknown` is opaque */
    fileTypes?: Record<string, { type?: string }>;
    /** Bare arrays of RAW_ARRAY_MIN bytes or more that count as mapped, by entry name: only the extract shows them, so a report keeps the list */
    explainedArrays?: ReadonlySet<string>;
    /** Ranges the extract reads with another type than the map gives (extract-types.ts): only the extract shows them, so a report keeps the list */
    extractTypes?: readonly ExtractType[];
}

/** A range that the extract reads with `type`, from the label `name` to the next label: it counts as an entry of types.json */
export interface ExtractType { name: string; at: number; end: number; type: string }

export interface RomMap {
    entries: MapEntry[];
    /** For each byte the entry it belongs to, as its index + 1; 0 where the map has nothing */
    owner: Uint32Array;
    /** For each byte 1 when its type says what it is */
    typed: Uint8Array;
    /** Bytes with a type that says what they are, bytes that are Binary or Unknown, bytes of the header */
    mapped: number;
    binary: number;
    header: number;
    /** Bytes of files whose type reads as Binary, and of bare Byte or Word arrays of RAW_ARRAY_MIN bytes or more. Not in `mapped`, not in `binary` */
    opaque: number;
    arrays: number;
    /** The raw entries of RAW_ARRAY_MIN bytes or more, by their own bytes: what the gate counts and the report lists */
    rawBlocks: RawBlock[];
}

/** `file`: no raw block of the map, a stored file that lumps.ts looks into */
export interface RawBlock { name: string; at: number; bytes: number; type: string; kind: 'binary' | 'opaque' | 'array' | 'file' }

/** From this many bytes of its own an entry of raw bytes is a block: a bare Byte or Word array no longer counts as mapped, and the gate counts it */
export const RAW_ARRAY_MIN = 64;

/** A type that says "nobody has looked", also as the target of a pointer table, which shares its part with what it points at */
export const isRawType = (type: string): boolean => /^[&@*^~]*(?:Binary|Unknown)(?![\w-])/.test(type);
/** A bare array of numbers, without a pointer sign or a struct: `Byte`, `Word`, also with a bank or a count */
export const isBareArray = (type: string): boolean => /^(?:Byte|Word)(?![\w-])/.test(type);
export const isFiller = (type: string): boolean => /^[&@*^~]*Filler(?![\w-])/.test(type);

/** The header and the vectors: $FFB0 or $FFC0 to $FFFF in bank 0 of the CPU */
export function headerRange(memoryMode: MemoryModeName, extended: boolean): [number, number] {
    const end = memoryMode === 'Lo' ? 0x8000 : 0x10000;
    return [end - (extended ? 0x50 : 0x40), end];
}

/** The ranges of a file: gaia-core's `dataRanges`, for a file given by its start and end */
function fileRanges(start: number, end: number, split: boolean): [number, number][] {
    if (!split) return [[start, end]];
    const ranges: [number, number][] = [];
    for (let half = start & ~0x7FFF; half < end; half += 0x10000) ranges.push([Math.max(start, half), Math.min(end, half + 0x8000)]);
    return ranges;
}

export function buildMap(input: MapInput): RomMap {
    const { size } = input, entries: MapEntry[] = [];
    const parts: MapEntry[] = [];
    for (const [group, members] of Object.entries(input.blocks)) for (const [block, b] of Object.entries<any>(members)) {
        const list: [string, any][] = Array.isArray(b.parts)
            ? b.parts.map(([start, end]: number[], i: number) => [`${block}_${i}`, { start, end, type: b.type ?? 'Code' }])
            : Object.entries(b.parts ?? { [block]: b });
        for (const [name, p] of list) parts.push({ name, owner: block, group, type: String(p.type ?? 'Binary'), source: 'part', start: p.start, end: p.end, ranges: [[p.start, p.end]] });
    }
    parts.sort((a, b) => a.start - b.start);
    entries.push(...parts);

    const typed = Object.entries(input.types).map(([at, type]) => ({ at: Number(at), type })).filter(t => Number.isInteger(t.at)).sort((a, b) => a.at - b.at);
    const stops = [...new Set([...typed.map(t => t.at), ...input.names])].sort((a, b) => a - b);
    let part = 0, stop = 0;
    for (const { at, type } of typed) {
        while (part < parts.length && parts[part].end <= at) part++;
        const p = parts[part];
        if (!p || at < p.start) continue;   // an entry outside every part does nothing
        while (stop < stops.length && stops[stop] <= at) stop++;
        const end = Math.min(p.end, stops[stop] ?? p.end);
        entries.push({ name: at === p.start ? p.name : at.toString(16).toUpperCase().padStart(6, '0'), owner: p.owner, group: p.group, type, source: 'types', start: at, end, ranges: [[at, end]] });
    }
    // after the entries of types.json, so that each takes over only its own range: the rest of the entry it starts in stays that entry's
    for (const x of [...input.extractTypes ?? []].sort((a, b) => a.at - b.at)) {
        const p = parts.find(q => q.start <= x.at && x.at < q.end);
        if (!p) continue;
        const end = Math.min(p.end, x.end);
        if (end > x.at) entries.push({ name: x.name, owner: p.owner, group: p.group, type: x.type, source: 'types', start: x.at, end, ranges: [[x.at, end]] });
    }

    for (const [group, scenes] of Object.entries(input.files)) for (const files of Object.values(scenes)) for (const [name, f] of Object.entries<any>(files)) {
        entries.push({ name, owner: name, group, type: String(f.type), source: 'file', start: f.start, end: f.end, ranges: fileRanges(f.start, f.end, f.split === true) });
    }
    const [from, to] = headerRange(input.memoryMode, input.extendedHeader);
    if (to <= size) entries.push({ name: 'header', owner: 'header', group: '', type: 'Header', source: 'header', start: from, end: to, ranges: [[from, to]] });

    const owner = new Uint32Array(size), known = new Uint8Array(size);
    entries.forEach((e, i) => { for (const [s, t] of e.ranges) owner.fill(i + 1, Math.max(0, s), Math.min(size, t)); });
    const own = new Uint32Array(entries.length);
    for (let i = 0; i < size; i++) if (owner[i]) own[owner[i] - 1]++;
    const opaqueFile = (e: MapEntry) => e.source === 'file' && isRawType(String(input.fileTypes?.[e.type]?.type ?? ''));
    // 0 says what it is, 1 Binary, 2 an opaque file, 3 a bare array
    const kind = entries.map((e, i) => isRawType(e.type) || (isFiller(e.type) && input.mixedFillers?.has(e.name)) ? 1
        : opaqueFile(e) ? 2 : e.source !== 'file' && isBareArray(e.type) && own[i] >= RAW_ARRAY_MIN && !input.explainedArrays?.has(e.name) ? 3 : 0);
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < size; i++) if (owner[i]) { const k = kind[owner[i] - 1]; counts[k]++; if (!k) known[i] = 1; }
    const rawBlocks: RawBlock[] = [];
    entries.forEach((e, i) => { if (kind[i] && own[i] >= RAW_ARRAY_MIN) rawBlocks.push({ name: e.name, at: e.start, bytes: own[i], type: e.type, kind: (['binary', 'binary', 'opaque', 'array'] as const)[kind[i]] }); });
    rawBlocks.sort((a, b) => b.bytes - a.bytes || a.at - b.at);
    return { entries, owner, typed: known, mapped: counts[0], binary: counts[1], opaque: counts[2], arrays: counts[3], rawBlocks, header: to <= size ? to - from : 0 };
}

/** Whether the map says more than the header, which comes from the ROM itself: from here on a region is `started` */
export const hasStarted = (map: Pick<RomMap, 'mapped' | 'header'>): boolean => map.mapped > map.header;

/** What `buildMap` needs, read from a game folder (`games/<id>`). No ROM, and no code of the game runs. */
export function readMapInput(gameDir: string, region: string, size: number, mixedFillers: Iterable<string> = [], explainedArrays: Iterable<string> = [], extractTypes: readonly ExtractType[] = []): MapInput {
    const read = (file: string): any => existsSync(join(gameDir, file)) ? JSON.parse(readFileSync(join(gameDir, file), 'utf-8').replace(/^\uFEFF/, '')) : {};
    const regions = read('game.json').regions as Record<string, { extends?: string; own?: string[] }>;
    if (!Object.hasOwn(regions ?? {}, region)) throw new Error(`${gameDir} has no region '${region}'`);
    // config.json is shared: a region takes over what it does not set, unless `own` lists it
    const config = (name: string): any => {
        const { extends: base, own } = regions[name], mine = read(`regions/${name}/config.json`);
        return base === undefined || own?.includes('config') ? mine : { ...config(base), ...mine };
    };
    // a region takes the file types of the one it extends, its own win
    const fileTypes = (name: string): Record<string, { type?: string }> => {
        const { extends: base, own } = regions[name], mine = read(`regions/${name}/fileTypes.json`);
        return base === undefined || own?.includes('fileTypes') ? mine : { ...fileTypes(base), ...mine };
    };
    const { memoryMode, developerId } = config(region), dir = `regions/${region}`, names: number[] = [];
    if (existsSync(join(gameDir, dir, 'names'))) for (const file of readdirSync(join(gameDir, dir, 'names'))) if (file.endsWith('.json')) {
        for (const at of Object.keys(read(`${dir}/names/${file}`))) if (/^\d+$/.test(at)) names.push(Number(at));
    }
    return {
        memoryMode, size, blocks: read(`${dir}/blocks.json`), files: read(`${dir}/files.json`), types: read(`${dir}/types.json`), names, fileTypes: fileTypes(region),
        extendedHeader: developerId === 51, mixedFillers: new Set(mixedFillers), explainedArrays: new Set(explainedArrays), extractTypes,
    };
}
