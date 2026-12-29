import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DbConfig } from '../database/config';
import type { DbGameRomModule } from '../database/modules';
import { DbRootUtils } from '../database/root';
import type { DbRoot } from '../database/root';
import { BlockReader } from '../rom/extraction/blocks';
import { BlockWriter } from '../rom/extraction/writer';
import { RomWriter } from '../rom/rebuild/writer';
import type { MovedBlock } from '../rom/rebuild/layout';
import type { AsmBlock } from '../types/assembly';
import { ChunkFile } from '../types/files';
import { saveFileAsBinary } from '../utils/file';
import { assertExtractComplete } from './extract-state';
import { span } from '../utils/timing';
import { quietRepeats } from '../utils/log';

/** File type given to files that the copy of the mapping takes with their header */
const RAW_FILE_TYPE = 'ByteExactRaw';

/** [start, end) in the ROM, and the type of what follows it where that is not the type of the block without its `&` */
export type RawRange = [start: number, end: number, next?: string];

export interface ByteExactOptions {
    /** Config values that differ from the normal build, such as header vectors the game does not use */
    config?: Partial<DbConfig>;
    /** Per block: ranges the asm cannot express (records that share a tail, 3-byte records in a word list), kept as bytes */
    rawRanges?: Record<string, RawRange[]>;
    /** Rewrites that send a reference to another place than the original does; the others only name an address */
    dropRewrites?: number[];
}

export interface ByteExactTestOptions {
    /** The original ROM */
    romPath: string | undefined;
    /** Environment variable that holds `romPath`, named in the message when the ROM is missing */
    romVariable?: string;
    /** The extract to test. Default `./extracted` */
    extractedPath?: string;
    /** Command named in the message when the extract is missing or incomplete. Default `npm run extract` */
    extractCommand?: string;
    /** Where the rebuilt ROM goes. Default `./rebuilt/pinned-test.smc` */
    outPath?: string;
    /**
     * For a ROM whose asm in `extractedPath` is not exact (see `byteExactModule`): only the other files are taken from
     * there, and the asm is read from the ROM again, in memory, with these exceptions. `{}` for no exceptions.
     */
    mapping?: ByteExactOptions;
}

export interface ByteExactResult {
    passed: boolean;
    sha1: string;
    expectedSha1: string;
    /** Bytes that differ, with those one ROM has more than the other */
    differing: number;
    /** Where they differ: one line per range, with the block and label there, or that nothing covers it */
    differences: string[];
    outPath: string;
}

/**
 * Byte-exact test, for automated tests only: rebuilds an extract alone, without baserom patches or modules, with
 * `pinnedLayout` on, and compares the result with the original ROM. All settings are made in memory: the normal rebuild
 * keeps those of config.json, and nothing is written but the ROM.
 */
export async function testByteExact(module: DbGameRomModule, options: ByteExactTestOptions): Promise<ByteExactResult> {
    return span('pinned rebuild', () => testByteExactSpans(module, options));
}

async function testByteExactSpans(module: DbGameRomModule, options: ByteExactTestOptions): Promise<ByteExactResult> {
    const { romPath, outPath = './rebuilt/pinned-test.smc' } = options;
    const { original, root, sources } = await span('read sources', () => pinnedSources(module, options, { pinnedLayout: true }));

    const { romData, files, masterLookup } = await span('repack', () => new RomWriter(root).repack(sources));
    await span('write ROM', () => saveFileAsBinary(outPath, romData));

    const { sha1, expectedSha1, differing } = span('SHA-1 compare', () => {
        const sha1 = createHash('sha1').update(romData).digest('hex');
        const expectedSha1 = createHash('sha1').update(original).digest('hex');
        let differing = Math.abs(original.length - romData.length);
        for (let i = 0; i < Math.min(original.length, romData.length); i++) if (original[i] !== romData[i]) differing++;
        return { sha1, expectedSha1, differing };
    });

    const passed = sha1 === expectedSha1;
    const differences = passed ? [] : describeDifferences(original, romData, files, masterLookup);
    console.log(`ROM: ${resolve(outPath)}`);
    console.log(`SHA-1: ${sha1}`);
    console.log(`Original: ${expectedSha1} (${resolve(romPath!)})`);
    console.log(passed ? 'PASS: byte-identical to the original ROM'
        : `FAIL: ${differing} bytes differ from the original ROM (size ${romData.length}, original ${original.length})`);
    for (const line of differences.slice(0, 20)) console.log(`  ${line}`);
    if (differences.length > 20) console.log(`  ... and ${differences.length - 20} more`);
    return { passed, sha1, expectedSha1, differing, differences, outPath };
}

/**
 * Move test (brainlord-R2, iog-R3): the build of the byte-exact test, in which every file keeps its original size and
 * place, except the blocks that `moveTest` moves (DbConfig.moveTest): they go into the room left, and their old ranges
 * hold only the filler. Since nothing else moves or changes size, a read of an old range in an emulator is a fixed
 * address of a moved block that the map does not know of. Writes the ROM to `outPath`.
 */
export async function buildMoveTest(module: DbGameRomModule, options: ByteExactTestOptions & { moveTest: NonNullable<DbConfig['moveTest']> })
: Promise<{ romData: Uint8Array; moved: MovedBlock[]; root: DbRoot }> {
    const { outPath = './rebuilt/move-test.smc', moveTest } = options;
    const { root, sources } = await pinnedSources(module, options, { moveTest });
    const { romData, moved } = await new RomWriter(root).repack(sources);
    await saveFileAsBinary(outPath, romData);
    return { romData, moved, root };
}

/** The sources of the byte-exact test, with `config` set in memory (pinnedLayout, or a move test) */
async function pinnedSources(module: DbGameRomModule, options: ByteExactTestOptions, extra: Partial<DbConfig>) {
    const { romPath, romVariable = 'ROM_PATH', extractedPath = './extracted', extractCommand = 'npm run extract', mapping } = options;
    if (!romPath || !existsSync(romPath)) throw new Error(`Original ROM not found: ${romPath ?? ''} (set ${romVariable} in .env.local)`);
    if (!existsSync(extractedPath)) throw new Error(`${extractedPath} not found; run ${extractCommand}`);
    assertExtractComplete(extractedPath, extractCommand);

    const exactModule = mapping ? byteExactModule(module, mapping) : module;
    const pinnedRoot = () => {
        const config = { ...exactModule.config, ...extra };
        if (mapping) Object.assign(config, { keepPacked: true, uncompress: false });
        return DbRootUtils.fromGameModule({ ...exactModule, config });
    };

    const original = new Uint8Array(readFileSync(romPath));
    const root = pinnedRoot();
    let sources = await DbRootUtils.applyFolder(root, extractedPath);
    if (mapping) {
        console.log('Byte-exact test: reads the asm from the ROM a second time, in memory. The extracted asm is made for reading, and leaves out what byteExact.json lists');
        // the same ROM and map as the extraction before it: a warning it printed is not printed again
        const fromRom = span('extract again in memory', () => quietRepeats(() => readExactSources(original, pinnedRoot(), root)));
        const names = new Set(fromRom.map(file => file.name));
        sources = [...sources.filter(file => !file.textData && !names.has(file.name)), ...fromRom];
    }
    assertAssets(root, sources, extractedPath, extractCommand);
    return { original, root, sources };
}

/** The files that left their original place, then the ranges that differ; ranges less than 16 bytes apart in one label are one */
function describeDifferences(original: Uint8Array, built: Uint8Array, files: ChunkFile[], labels: Record<string, AsmBlock>): string[] {
    const hex = (at: number) => at.toString(16).toUpperCase().padStart(6, '0');
    const lines: string[] = [];
    for (const file of files) {
        if (file.originalLocation !== undefined && file.originalLocation !== file.location) {
            lines.push(`${file.name} was built at ${hex(file.location)}, not at its original ${hex(file.originalLocation)} (${file.size} bytes, originally ${file.originalSize ?? '?'})`);
        }
    }
    const placed = files.filter(file => file.size > 0).sort((a, b) => a.location - b.location);
    const named = Object.entries(labels).map(([name, part]) => ({ name: part.label ?? name, at: part.location })).sort((a, b) => a.at - b.at);
    const last = <T>(list: T[], at: number, key: (item: T) => number): T | undefined => {
        let low = 0, high = list.length;
        while (low < high) { const mid = (low + high) >> 1; if (key(list[mid]) <= at) low = mid + 1; else high = mid; }
        return list[low - 1];
    };
    const where = (at: number): string => {
        const file = last(placed, at, item => item.location);
        if (!file || at >= file.location + file.size) return at < 0x10000 && (at & 0x7FFC) === 0x7FDC ? 'the checksum in the header, which follows the rest' : 'no block or file covers it';
        const label = last(named, at, item => item.at);
        return label && label.at >= file.location && label.name !== file.name ? `${file.name}, ${label.name}` : file.name;
    };
    let range: { start: number; end: number; where: string; bytes: number } | undefined;
    const close = () => { if (range) lines.push(`${hex(range.start)}-${hex(range.end)}: ${range.bytes} byte(s) differ, ${range.where}`); };
    for (let at = 0; at < Math.min(original.length, built.length); at++) {
        if (original[at] === built[at]) continue;
        const here = where(at);
        if (range && range.where === here && at - range.end < 16) { range.end = at + 1; range.bytes++; continue; }
        close();
        range = { start: at, end: at + 1, where: here, bytes: 1 };
    }
    close();
    return lines;
}

/** The files an extract does not have in exact form: all asm, and the files `byteExactModule` takes with their header */
function readExactSources(rom: Uint8Array, reading: DbRoot, root: DbRoot): ChunkFile[] {
    const reader = new BlockReader(rom, reading);
    const chunks = reader.analyzeAndResolve();
    const writer = new BlockWriter(reader);
    const sources: ChunkFile[] = [];
    for (const chunk of chunks) {
        if (!chunk.parts?.length && chunk.type.name !== RAW_FILE_TYPE) continue;
        const source = new ChunkFile(root.fileTypes[chunk.type.name], chunk.name);
        if (chunk.parts?.length) source.textData = writer.generateAsm(chunk);
        else source.rawData = chunk.rawData;
        source.size = source.textData?.length ?? source.rawData?.length ?? 0;
        DbRootUtils.placeSource(root, source);
        source.packedData = chunk.packedData;
        sources.push(source);
    }
    return sources;
}

/** An older extract can lack filler or packed files. The ROM would then differ without a hint at the cause. */
function assertAssets(root: DbRoot, sources: ChunkFile[], extractedPath: string, extractCommand: string): void {
    const byName = new Map(sources.map(file => [file.name, file]));
    const missing: string[] = [];
    for (const file of root.files) {
        const source = byName.get(file.name);
        if (!source) missing.push(file.name);
        else if (root.config.keepPacked && !root.config.uncompress && source.compressed && !source.packedData) missing.push(`${file.name} (packed)`);
    }
    if (!missing.length) return;
    const more = missing.length > 5 ? ` and ${missing.length - 5} more` : '';
    throw new Error(`${extractedPath} lacks ${missing.slice(0, 5).join(', ')}${more}; run ${extractCommand}`);
}

/**
 * A copy of the mapping for the byte-exact test only. `extracted/` is written for reading and editing, and some of what
 * makes it readable cannot give the original bytes back: dictionary words in text are expanded, transforms
 * change code, shared bytes are written once per owner. The copy leaves those steps out, so the test checks where
 * everything is and how it is encoded. The mapping itself and `extracted/` stay as they are.
 */
export function byteExactModule(source: DbGameRomModule, options: ByteExactOptions = {}): DbGameRomModule {
    const module: any = { ...source, transforms: {} };
    module.rewrites = Object.fromEntries(Object.entries(source.rewrites ?? {}).filter(([from]) => !options.dropRewrites?.includes(Number(from))));

    // Labels that stand for a changed value (`#$8000`), not for a name
    module.labels = Object.fromEntries(Object.entries(source.labels).filter(([, name]) => !String(name).startsWith('#')));

    module.config = { ...source.config, ...options.config };
    module.strings = exactStrings(source.strings);
    module.files = exactFiles(source.files);
    module.fileTypes = { ...source.fileTypes, [RAW_FILE_TYPE]: { extension: 'exact', type: 'Binary' } };
    module.blocks = exactBlocks(source.blocks, options.rawRanges ?? {}, source.names ?? {});
    return module;
}

/** Keeps dictionary commands, terminators and each glyph's own code visible in the text */
function exactStrings(strings: any): any {
    return Object.fromEntries(Object.entries<any>(strings).map(([name, type]) => {
        const { dictionaries, terminator, greedyTerminator, ...rest } = type;
        const commands = { ...type.commands };
        const hasCommand = (id: number) => Object.values<any>(commands).some(command => command.id === id);
        for (const dictionary of Object.values<any>(dictionaries ?? {})) {
            if (dictionary.command !== undefined && !hasCommand(dictionary.command)) {
                commands[dictionary.commandName ?? `DICT${dictionary.command}`] = { id: dictionary.command, types: ['Byte'] };
            }
        }
        if (terminator !== undefined && !hasCommand(terminator)) commands.EOS = { id: terminator, types: [], halt: true };

        // A character that several codes share gets a private one for each code after the first
        const seen = new Set<string>();
        let spare = 0xE000;
        const layers = (type.layers ?? []).map((layer: any) => ({
            ...layer,
            map: layer.map.map((char: string | null) => {
                if (char == null) return char;
                if (seen.has(char)) return String.fromCharCode(spare++);
                seen.add(char);
                return char;
            }),
        }));
        return [name, { ...rest, layers, commands }];
    }));
}

/** `compressed: false` files get a new size header on rebuild: take them with the header they have */
function exactFiles(files: any): any {
    return mapScenes(files, (file: any) => {
        if (file.compressed !== false) return file;
        const { compressed, ...rest } = file;
        return { ...rest, type: RAW_FILE_TYPE };
    });
}

function exactBlocks(source: any, rawRanges: Record<string, RawRange[]>, names: Record<number, string>): any {
    const blocks = mapGroup(source, (block: any, name: string) => {
        const { postProcess, ...copy } = block;
        if (rawRanges[name]) return splitRaw(name, copy, rawRanges[name], names);
        return copy.parts ? { ...copy, parts: { ...copy.parts } } : copy;
    });

    // Bytes that belong to several blocks are written once, by the block that holds them first
    const parts: { group: string; block: string; part?: string; start: number; end: number }[] = [];
    for (const [group, members] of Object.entries<any>(blocks)) {
        for (const [block, data] of Object.entries<any>(members)) {
            if (!data.parts) parts.push({ group, block, start: data.start, end: data.end });
            else for (const [part, range] of Object.entries<any>(data.parts)) parts.push({ group, block, part, start: range.start, end: range.end });
        }
    }
    parts.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0;
    for (const item of parts) {
        if (item.end <= end) {
            const members = blocks[item.group];
            if (item.part !== undefined) delete members[item.block].parts[item.part];
            if (item.part === undefined || !Object.keys(members[item.block].parts).length) delete members[item.block];
        }
        end = Math.max(end, item.end);
    }
    return blocks;
}

/**
 * Splits a one-part block around ranges kept as bytes. Only the first part has the pointer table of an `&` type.
 * The block may be written in the one-part form or with `parts` holding a single part; the first piece keeps that part's name.
 */
function splitRaw(name: string, block: any, ranges: RawRange[], names: Record<number, string>): any {
    let first = name;
    if (block.parts) {
        const entries = Object.entries<any>(block.parts);
        if (entries.length !== 1) throw new Error(`rawRanges: ${name} has to be a block of one part`);
        const { parts: _, ...props } = block;
        [first] = entries[0];
        block = { ...props, ...entries[0][1] };
    }
    const { start, end, type, ...rest } = block;
    if (start === undefined) throw new Error(`rawRanges: ${name} has to be a block of one part`);
    const label = (at: number) => names[at] ?? (at === start ? first : `${name}_${at.toString(16).toUpperCase().padStart(6, '0')}`);
    const parts: Record<string, unknown> = {};
    let next: string = type;
    const typed = (from: number, to: number) => {
        if (to > from) parts[label(from)] = { start: from, end: to, type: next };
    };
    let at = start;
    for (const [from, to, after] of ranges) {
        typed(at, from);
        parts[label(from)] = { start: from, end: to, type: 'Byte' };
        at = to;
        next = after ?? type.replace(/^&/, '');
    }
    typed(at, end);
    return { ...rest, parts };
}

function mapGroup(groups: any, change: (item: any, name: string) => any): any {
    return Object.fromEntries(Object.entries<any>(groups).map(([group, items]) =>
        [group, Object.fromEntries(Object.entries<any>(items).map(([name, item]) => [name, change(item, name)]))]));
}

function mapScenes(groups: any, change: (item: any, name: string) => any): any {
    return Object.fromEntries(Object.entries<any>(groups).map(([group, scenes]) => [group, mapGroup(scenes, change)]));
}
