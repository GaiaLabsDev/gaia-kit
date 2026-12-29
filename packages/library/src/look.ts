// The page's side of the game worker: starts it when something is first looked at, and keeps what it gave.
import { scans, type Scans } from './scans.ts';
import type { Decoded, Source, Start } from './types.ts';
import type { ViewSpec } from '@gaialabs/core';

/** As much of a `Worker` as is used here */
export interface WorkerLike {
    postMessage(message: unknown): void; terminate(): void;
    onmessage: ((event: any) => void) | null; onerror: ((event: any) => void) | null;
}
export interface LookOptions {
    /** The worker of the tool: a script that calls `serve` of `@gaialabs/library/worker`. Without it, look-worker.js next to the page's script */
    worker?: () => WorkerLike;
    /** Where scans are kept; the store of the browser when nothing is named */
    scans?: Scans;
}

/**
 * Asks the game worker of a tool. A tool with jobs of its own extends it, with `ask` and `keep`.
 * @typeParam S what the scan of the tool gives
 */
export class Look<S = unknown> {
    readonly #start: () => Start; readonly #key: string; readonly #make: () => WorkerLike; readonly #scans: Scans;
    #worker?: WorkerLike; #next = 0; #scan?: Promise<S>;
    readonly #open = new Map<number, { yes(v: any): void; no(e: Error): void }>();
    readonly #kept = new Map<string, Promise<unknown>>();

    /**
     * @param start called once, when the worker is first needed
     * @param key names the scan in the store that all tools share: what kind of scan it is and its format, the SHA-1 of the ROM,
     * and the version of the map, such as `explore 3 <sha1> <stamp>`. A scan under another key is made again
     */
    constructor(start: () => Start, key: string, options: LookOptions = {}) {
        this.#start = start; this.#key = key; this.#scans = options.scans ?? scans;
        this.#make = options.worker ?? (() => new Worker(new URL('./look-worker.js', import.meta.url), { type: 'module' }));
    }

    /** Gives a job to the worker, and starts the worker first when there is none */
    ask<T>(job: string, data?: unknown): Promise<T> {
        if (!this.#worker) {
            this.#worker = this.#make();
            const fail = (text: string) => { for (const { no } of this.#open.values()) no(new Error(text)); this.#open.clear(); };
            this.#worker.onmessage = ({ data: { id, result, error } }) => { const w = this.#open.get(id); this.#open.delete(id); if (error === undefined) w?.yes(result); else w?.no(new Error(error)); };
            this.#worker.onerror = () => { fail('The decoder could not be loaded. Check your connection.'); this.close(); };
            this.ask('start', this.#start()).catch(() => this.close());   // the jobs after it fail with the same reason
        }
        return new Promise((yes, no) => { this.#open.set(++this.#next, { yes, no }); this.#worker!.postMessage({ id: this.#next, job, data }); });
    }
    /** The last 60 answers stay in memory: decoding is quicker than reading them from a store */
    keep<T>(key: string, make: () => Promise<T>): Promise<T> {
        let value = this.#kept.get(key) as Promise<T> | undefined;
        this.#kept.delete(key);
        this.#kept.set(key, value ??= make());
        value.catch(() => this.#kept.delete(key));
        if (this.#kept.size > 60) this.#kept.delete(this.#kept.keys().next().value!);
        return value;
    }
    /** A file of the map, or any bytes, as a view of core. @param spec another format than the one the map names */
    decode(source: Source, spec?: ViewSpec): Promise<Decoded> { return this.keep(JSON.stringify([source, spec]), () => this.ask('decode', { source, spec })); }

    /** What the scan of the tool finds in the whole ROM. It takes seconds, so the result is kept in the browser's own store */
    scan(): Promise<S> {
        return this.#scan ??= (async () => {
            const saved = await this.#scans.get<S>(this.#key);
            if (saved) return saved;
            const made = await this.ask<S>('scan');
            this.#scans.put(this.#key, made).catch(() => { /* no store: it is made again next time */ });
            return made;
        })().catch(e => { this.#scan = undefined; throw e; });
    }
    close() { this.#worker?.terminate(); this.#worker = undefined; }
}
