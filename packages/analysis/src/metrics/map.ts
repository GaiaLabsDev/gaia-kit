/**
 * What the map says about every byte of a ROM: the `Mapped` metric. It needs the database files and the size of the ROM,
 * nothing else, so a machine without ROMs (CI, the site) computes the same number.
 *
 * A byte belongs to the most specific entry that covers it: its part in blocks.json, then an entry of types.json inside
 * that part, then a file of files.json, then the header of the cartridge. It counts once, and only when its type says
 * what it is: `Binary` and `Unknown` say "nobody has looked".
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
}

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
}

/** A type that says "nobody has looked", also as the target of a pointer table, which shares its part with what it points at */
export const isRawType = (type: string): boolean => /^[&@*^~]*(?:Binary|Unknown)(?![\w-])/.test(type);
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

    for (const [group, scenes] of Object.entries(input.files)) for (const files of Object.values(scenes)) for (const [name, f] of Object.entries<any>(files)) {
        entries.push({ name, owner: name, group, type: String(f.type), source: 'file', start: f.start, end: f.end, ranges: fileRanges(f.start, f.end, f.split === true) });
    }
    const [from, to] = headerRange(input.memoryMode, input.extendedHeader);
    if (to <= size) entries.push({ name: 'header', owner: 'header', group: '', type: 'Header', source: 'header', start: from, end: to, ranges: [[from, to]] });

    const owner = new Uint32Array(size), known = new Uint8Array(size);
    entries.forEach((e, i) => { for (const [s, t] of e.ranges) owner.fill(i + 1, Math.max(0, s), Math.min(size, t)); });
    const says = entries.map(e => !isRawType(e.type) && !(isFiller(e.type) && input.mixedFillers?.has(e.name)));
    let mapped = 0, binary = 0;
    for (let i = 0; i < size; i++) if (owner[i]) { if (says[owner[i] - 1]) { known[i] = 1; mapped++; } else binary++; }
    return { entries, owner, typed: known, mapped, binary, header: to <= size ? to - from : 0 };
}

/** Whether the map says more than the header, which comes from the ROM itself: from here on a region is `started` */
export const hasStarted = (map: Pick<RomMap, 'mapped' | 'header'>): boolean => map.mapped > map.header;

/** What `buildMap` needs, read from a game folder (`games/<id>`). No ROM, and no code of the game runs. */
export function readMapInput(gameDir: string, region: string, size: number, mixedFillers: Iterable<string> = []): MapInput {
    const read = (file: string): any => existsSync(join(gameDir, file)) ? JSON.parse(readFileSync(join(gameDir, file), 'utf-8').replace(/^\uFEFF/, '')) : {};
    const regions = read('game.json').regions as Record<string, { extends?: string; own?: string[] }>;
    if (!Object.hasOwn(regions ?? {}, region)) throw new Error(`${gameDir} has no region '${region}'`);
    // config.json is shared: a region takes over what it does not set, unless `own` lists it
    const config = (name: string): any => {
        const { extends: base, own } = regions[name], mine = read(`regions/${name}/config.json`);
        return base === undefined || own?.includes('config') ? mine : { ...config(base), ...mine };
    };
    const { memoryMode, developerId } = config(region), dir = `regions/${region}`, names: number[] = [];
    if (existsSync(join(gameDir, dir, 'names'))) for (const file of readdirSync(join(gameDir, dir, 'names'))) if (file.endsWith('.json')) {
        for (const at of Object.keys(read(`${dir}/names/${file}`))) if (/^\d+$/.test(at)) names.push(Number(at));
    }
    return {
        memoryMode, size, blocks: read(`${dir}/blocks.json`), files: read(`${dir}/files.json`), types: read(`${dir}/types.json`), names,
        extendedHeader: developerId === 51, mixedFillers: new Set(mixedFillers),
    };
}
