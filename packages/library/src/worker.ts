// The game worker: unpacks and decodes the files of a ROM with @gaialabs/core and the codecs of its game, away from the page.
// The bytes stay on the device: the worker only fetches the public map and the game's code.
// A tool makes its own worker script from this: `serve({ scan, jobs })`. What a scan reads, and any job beyond `decode`, is the tool's.
import * as core from '@gaialabs/core';
import type { DbFile, DbFileType, DbRoot, GameScenes, ViewCodec, ViewSpec } from '@gaialabs/core';
import type { Decoded, Source, Start } from './types.ts';

/** A game as its map and its code describe it, for one region */
export interface Game {
    id: string; region: string; root: DbRoot; files: Map<string, DbFile>;
    codecs?: Record<string, ViewCodec>; compression?: any;
    /** What `maps/<game>/code.js` exports; empty for a game without code */
    code: Record<string, any>;
    /** What the game's code says about its scenes in this region, for `readScenes` of core. Nothing for a game without it, or with an export that is wrong; compare its `format` with `SCENES_FORMAT` before you use it */
    scenes?: GameScenes;
}
/** What a job of a tool can reach */
export interface Desk {
    /** The ROM of the last `start`, without a copier header */
    readonly rom: Uint8Array;
    /** The game of the last `start`. Nothing for a ROM that no map knows; it fails when the map could not be loaded */
    readonly game: Promise<Game | undefined>;
    /** The bytes of a file as the game sees them, unpacked, or any bytes of the ROM */
    bytesOf(game: Game | undefined, source: Source): { bytes: Uint8Array; file?: DbFile; type?: DbFileType };
    /** What the built-in job `decode` gives: the view of a file with the codecs of the game, or of any bytes with a view of yours */
    decode(source: Source, spec?: ViewSpec): Promise<Decoded>;
}
/** What `analyzeAndResolve` of core's BlockReader found in a ROM. Nothing for a ROM without a map */
export type Found = { chunks: any[]; game: Game; rom: Uint8Array } | undefined;
/** Where the map and the code of a game come from. Tests give made-up ones */
export interface Loader { json(url: string): Promise<any>; code(url: string): Promise<any> }

export interface Options {
    /** Reads what the analysis of a whole ROM found, for `Look.scan`. It takes seconds, so the page keeps the answer */
    scan?: (found: Found) => unknown;
    /** A view for a file whose map names none */
    view?: (game: Game, file: DbFile, type: DbFileType) => ViewSpec | undefined;
    /** Jobs of the tool, by the name the page asks with */
    jobs?: Record<string, (data: any, desk: Desk) => unknown>;
    /** The address that `maps/` is next to; that of the worker script when nothing is named */
    base?: () => string;
    loader?: Loader;
}

const fetched: Loader = {
    async json(url) { const response = await fetch(url); if (!response.ok) throw new Error(`The map could not be loaded (${response.status})`); return response.json(); },
    code: url => import(/* @vite-ignore */ url),
};

/** The jobs of a game worker, without the worker: `answer` does one. `serve` connects them to the page */
export function desk({ scan, view, jobs = {}, base = () => self.location.href, loader = fetched }: Options = {}): { answer(job: string, data?: any): Promise<unknown>; desk: Desk } {
    let rom: Uint8Array = new Uint8Array(0), ready: Promise<Game | undefined> = Promise.resolve(undefined);

    async function load({ game, region, stamp, code: hasCode, mapped }: Start): Promise<Game | undefined> {
        if (!mapped) return;
        const at = (path: string) => new URL(`./maps/${game}/${path}?v=${stamp}`, base()).href;
        const [files, code]: [any, Record<string, any>] = await Promise.all([loader.json(at(`${region}/module.json`)), hasCode ? loader.code(at('code.js')) : {}]);
        const { module } = core.gameModuleFromFiles(files, region, await code.default?.(region));
        // As loadGameFolder of core does it from a disk
        const made = async (x: any) => typeof x === 'function' ? await x(region) : x;
        if (code.compression) module.compression = await made(code.compression);
        if (code.codecs) module.codecs = await made(code.codecs);
        const root = core.DbRootUtils.fromGameModule(module);
        let scenes = core.scenesOf(code, region);
        // A wrong export must not keep a tool from opening the ROM: it only has no scenes then
        try { if (scenes) core.checkScenes(scenes, `maps/${game}/code.js`); } catch (error) { console.warn(String((error as Error).message ?? error)); scenes = undefined; }
        return { id: game, region, root, files: new Map(root.files.map(f => [f.name, f])), codecs: module.codecs, compression: module.compression, code, scenes };
    }

    const own: Desk = {
        get rom() { return rom; },
        get game() { return ready; },
        bytesOf(game, source) {
            if ('ranges' in source) {
                const bytes = new Uint8Array(source.ranges.reduce((n, [a, b]) => n + b - a, 0));
                let at = 0; for (const [a, b] of source.ranges) { bytes.set(rom.subarray(a, b), at); at += b - a; }
                return { bytes };
            }
            const file = game?.files.get(source.file), type = file && game!.root.fileTypes[file.type];
            if (!file || !type) throw new Error(`The map has no file called ${source.file}`);
            return { bytes: core.readRomFile(rom, file, type, { compression: game!.root.compression, codecs: game!.compression }).slice(), file, type };
        },
        async decode(source, spec) {
            const game = await ready, { bytes, file, type } = own.bytesOf(game, source), use = spec ?? (file && type && (core.viewOf(file, type) ?? view?.(game!, file, type)));
            if (!use) throw new Error('This region has no view');
            return { view: core.decodeView(bytes, use, game?.codecs), spec: use, bytes, packed: !!file && !!(file.compressed ?? type!.compressed) };
        },
    };

    const built: Record<string, (data: any) => unknown> = {
        async start(start: Start) { rom = start.rom; ready = load(start); await ready; },
        decode: ({ source, spec }: { source: Source; spec?: ViewSpec }) => own.decode(source, spec),
        async scan() {
            if (!scan) throw new Error('This tool reads no scan');
            const game = await ready;
            if (!game) return scan(undefined);
            const { log, warn } = console; console.log = console.warn = () => { };   // core reports its progress
            try { return scan({ chunks: new core.BlockReader(rom, game.root).analyzeAndResolve(), game, rom }); } finally { Object.assign(console, { log, warn }); }
        },
    };
    return {
        desk: own,
        async answer(job, data) {
            if (Object.hasOwn(built, job)) return built[job](data);
            if (Object.hasOwn(jobs, job)) return jobs[job](data, own);
            throw new Error(`This worker has no job called ${job}`);
        },
    };
}

/** Makes this script the game worker of a tool: it answers `start`, `decode`, `scan` and the jobs named here, as `Look` asks them */
export function serve(options: Options = {}): Desk {
    const { answer, desk: own } = desk(options);
    addEventListener('message', async (e: MessageEvent<{ id: number; job: string; data: any }>) => {
        const { id, job, data } = e.data;
        try { postMessage({ id, result: await answer(job, data) }); } catch (error) { postMessage({ id, error: String((error as Error).message ?? error) }); }
    });
    return own;
}
