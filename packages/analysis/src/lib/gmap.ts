/**
 * GaiaMesen playthrough mapping bundles (`.gmap`): a ZIP of run evidence that a player's session (or an agent's
 * `mapping_session`) wrote. It holds offsets, flags and counts, never ROM bytes:
 *
 * - `manifest.json`: the session, the ROM (`rom.sha1`, `rom.crc32`, `rom.size`), the game, region and mapping pack
 * - `session.cdl`: a Mesen2 CDLv2 of the session alone (the code and data it reached)
 * - `segments.json`: the session cut where the pack's segment variables (a scene, a menu) changed, at a state load or a
 *   reset; each with the bytes first run (`newCode`) and first read (`newData`) in it, the routines it called, the work
 *   RAM it read and wrote, and its `taint` (`cheats`, `memoryWrite`, `debugger`, `suspect`, `logRestarted`)
 * - `events.jsonl`, `dma.jsonl`, `indirect.jsonl`, `suspects.jsonl`: one JSON object per line
 *
 * `trace` and `census` take a bundle where they take a CDL: they read its log without the bytes that segments with
 * a taint of `TAINTS` were the first to reach, so that code a cheat or a memory write led to is no evidence.
 */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

export const GMAP_KIND = 'gaiamesen-mapping';
export const GMAP_FILES = new Set(['manifest.json', 'session.cdl', 'segments.json', 'events.jsonl', 'dma.jsonl', 'indirect.jsonl', 'suspects.jsonl']);
/** Taints that make what a segment first reached no evidence. `logRestarted` is not one: the log only missed a while */
export const TAINTS = new Set(['cheats', 'memoryWrite', 'debugger', 'suspect', 'script', 'cpuState']);
const MAX_BYTES = 64 << 20;

export interface GmapManifest {
    kind: string;
    format: number;
    session: string;
    recorder?: string;
    frames?: number;
    started?: string;
    ended?: string;
    rom: { sha1: string; fileSha1?: string; crc32: string; size: number };
    game?: string;
    region?: string;
    pack?: { version: number; source: string };
    counts?: Record<string, number>;
    /** Work RAM bytes that changed rarely and mostly around loads (new code, large DMA): likely scene or mode variables */
    variableCandidates?: GmapVariableCandidate[];
    loads?: number;
    [key: string]: unknown;
}

export interface GmapVariableCandidate { ram: number; hex: string; changes: number; nearLoads: number; share: number; distinctValues: string; values?: number[] }

export interface GmapSegment {
    index: number;
    cause: string;
    startFrame: number;
    endFrame: number;
    frames: number;
    label: string;
    labels?: Record<string, string>;
    values?: number[];
    newCode: [number, number][];
    newData: [number, number][];
    routines?: [number, number][];
    wram?: { written: [number, number, number][]; read: [number, number, number][] };
    taint: string[];
    [key: string]: unknown;
}

export interface GmapIndirect { opcode: string; site: number | null; siteCpu: string; table: number | null; tableCpu: string; target: number | null; targetCpu: string; m8: boolean; x8: boolean; count: number }

export interface Gmap {
    path: string;
    manifest: GmapManifest;
    /** The flag bytes of session.cdl, one per ROM byte */
    flags: Uint8Array;
    /** The CRC32 in the head of session.cdl */
    crc: number;
    segments: GmapSegment[];
    indirect: GmapIndirect[];
    events: Record<string, unknown>[];
    dma: Record<string, unknown>[];
    suspects: Record<string, unknown>[];
}

/** A ZIP's files by name. Stored and deflated entries only, which is what .NET writes; no ZIP64 (a bundle is small) */
export function readZip(data: Buffer): Map<string, Buffer> {
    let end = -1;
    for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 0xFFFF); at--) if (data.readUInt32LE(at) === 0x06054b50) { end = at; break; }
    if (end < 0) throw new Error('not a ZIP file (no end of central directory)');
    const count = data.readUInt16LE(end + 10);
    let at = data.readUInt32LE(end + 16);
    const files = new Map<string, Buffer>();
    let total = 0;
    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(at) !== 0x02014b50) throw new Error('broken ZIP central directory');
        const method = data.readUInt16LE(at + 10), packed = data.readUInt32LE(at + 20), size = data.readUInt32LE(at + 24);
        const nameLength = data.readUInt16LE(at + 28), extra = data.readUInt16LE(at + 30), comment = data.readUInt16LE(at + 32), local = data.readUInt32LE(at + 42);
        const name = data.toString('utf-8', at + 46, at + 46 + nameLength);
        at += 46 + nameLength + extra + comment;
        if (data.readUInt32LE(local) !== 0x04034b50) throw new Error(`broken ZIP entry ${name}`);
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28), raw = data.subarray(start, start + packed);
        if ((total += size) > MAX_BYTES) throw new Error('the ZIP unpacks to more than 64 MB');
        const body = method === 0 ? raw : method === 8 ? inflateRawSync(raw, { maxOutputLength: size }) : null;
        if (body === null) throw new Error(`${name}: compression method ${method} is not supported`);
        if (body.length !== size) throw new Error(`${name}: unpacks to ${body.length} bytes, not ${size}`);
        files.set(name, Buffer.from(body));
    }
    return files;
}

/** True when the file is a ZIP (a .gmap), by its first bytes */
export function isGmap(path: string): boolean {
    const data = readFileSync(path);
    return data.length >= 4 && data.readUInt32LE(0) === 0x04034b50;
}

const lines = <T>(file: Buffer | undefined): T[] => (file?.toString('utf-8') ?? '').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as T);

/** Reads a bundle and checks that it is one: its kind, format, files and a log as long as its ROM */
export function readGmap(path: string): Gmap {
    const files = readZip(readFileSync(path));
    for (const name of files.keys()) if (!GMAP_FILES.has(name)) throw new Error(`${path}: holds ${name}, which a mapping bundle never has`);
    const manifest = JSON.parse(files.get('manifest.json')?.toString('utf-8') ?? 'null') as GmapManifest | null;
    if (manifest?.kind !== GMAP_KIND) throw new Error(`${path} is not a GaiaMesen mapping bundle`);
    if (manifest.format !== 1) throw new Error(`${path}: bundle format ${manifest.format} is not known`);
    const cdl = files.get('session.cdl');
    if (!cdl || cdl.toString('latin1', 0, 5) !== 'CDLv2') throw new Error(`${path}: has no session.cdl`);
    const flags = new Uint8Array(cdl.buffer, cdl.byteOffset + 9, cdl.length - 9);
    if (flags.length !== manifest.rom?.size) throw new Error(`${path}: the log has ${flags.length} bytes, the ROM ${manifest.rom?.size}`);
    return {
        path, manifest, flags, crc: cdl.readUInt32LE(5),
        segments: JSON.parse(files.get('segments.json')?.toString('utf-8') ?? '[]') as GmapSegment[],
        indirect: lines<GmapIndirect>(files.get('indirect.jsonl')), events: lines(files.get('events.jsonl')),
        dma: lines(files.get('dma.jsonl')), suspects: lines(files.get('suspects.jsonl')),
    };
}

/** The segments whose taint makes them no evidence */
export const taintedSegments = (gmap: Gmap): GmapSegment[] => gmap.segments.filter(s => (s.taint ?? []).some(t => TAINTS.has(t)));

/**
 * The log of the bundle without what tainted segments were the first to reach: their `newCode` loses the code bit and
 * its M/X and entry bits, their `newData` the data bit. A copy; the bundle's own flags stay.
 */
export function cleanFlags(gmap: Gmap): { flags: Uint8Array; removedCode: number; removedData: number; tainted: number } {
    const flags = Uint8Array.from(gmap.flags), tainted = taintedSegments(gmap);
    let removedCode = 0, removedData = 0;
    for (const s of tainted) {
        for (const [a, b] of s.newCode ?? []) for (let i = a; i < b && i < flags.length; i++) if (flags[i] & 0x01) { flags[i] &= ~(0x01 | 0x04 | 0x08 | 0x10 | 0x20); removedCode++; }
        for (const [a, b] of s.newData ?? []) for (let i = a; i < b && i < flags.length; i++) if (flags[i] & 0x02) { flags[i] &= ~0x02; removedData++; }
    }
    return { flags, removedCode, removedData, tainted: tainted.length };
}

/** What a bundle says in a few words, for a trace's `what` */
export function describeGmap(gmap: Gmap): string {
    const m = gmap.manifest, frames = m.frames ?? 0, minutes = Math.round(frames / 60 / 60);
    const labels = new Set(gmap.segments.map(s => s.label).filter(Boolean));
    return `playthrough mapping session ${m.session.slice(0, 8)} (${m.recorder ?? 'player'}): ${minutes} min, ${gmap.segments.length} segment(s), ${labels.size} distinct moment(s)`;
}

/**
 * Offsets of the ROM pointer tables that indirect jumps read through, which the log marks as data and not as code. An
 * entry is the pointer one jump read (for (abs,X), the table plus X): per jump site the lowest one seen stands for its
 * table, which may begin before it when X was never 0.
 */
export function jumpTables(gmap: Gmap, flags = gmap.flags): number[] {
    const lowest = new Map<string, number>();
    for (const j of gmap.indirect) {
        if (j.table === null || j.table < 0 || j.table >= flags.length || (flags[j.table] & 0x03) !== 0x02) continue;
        const site = `${j.opcode}:${j.siteCpu}`;
        lowest.set(site, Math.min(lowest.get(site) ?? Infinity, j.table));
    }
    return [...new Set(lowest.values())].sort((a, b) => a - b);
}
