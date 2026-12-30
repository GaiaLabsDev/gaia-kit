// What a first look into a ROM found, kept on the device: a scan takes seconds, reading it back takes none.
// All GaiaLabs tools on one address share the store. Its name has a version: raise it when the way of keeping changes.
// What a scan holds is the tool's own matter, and belongs into the key (see `Look`).

/** The database of the kept scans */
export const SCANS = 'gaialabs-scans-v1';
const STORE = 'scans';

/** A place for values by name. `keys` gives them in the order of the names */
export interface Drawer {
    keys(): Promise<string[]>; get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>;
    /** Without a key all of them */
    remove(key?: string): Promise<void>;
}

/** The kept scans of all ROMs */
export class Scans {
    readonly #drawer: Drawer; readonly #keep: number;
    /** @param keep how many scans stay; a ROM of 4 MiB can have one of several MiB */
    constructor(drawer: Drawer, keep = 4) { this.#drawer = drawer; this.#keep = keep; }

    /** Nothing when it was never kept, or when the browser has no store */
    async get<T>(key: string): Promise<T | undefined> { try { return await this.#drawer.get(key) as T | undefined; } catch { return undefined; } }
    /** Keeps a scan, and makes room for it first */
    async put(key: string, value: unknown): Promise<void> {
        const keys = await this.#drawer.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - this.#keep + 1))) await this.#drawer.remove(old);
        await this.#drawer.put(key, value);
    }
    /** Removes the kept scans of a ROM, or of all. A key names its ROM by the SHA-1 */
    async forget(sha1?: string): Promise<void> {
        if (!sha1) return this.#drawer.remove();
        for (const key of await this.#drawer.keys()) if (key.includes(sha1)) await this.#drawer.remove(key);
    }
}

// ---- In a browser ----
const done = <T>(r: IDBRequest<T>) => new Promise<T>((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
async function use<T>(mode: IDBTransactionMode, job: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const open = indexedDB.open(SCANS, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    const db = await done(open);
    try { return await done(job(db.transaction(STORE, mode).objectStore(STORE))); } finally { db.close(); }
}
const drawer: Drawer = {
    keys: async () => (await use('readonly', s => s.getAllKeys())).map(String),
    get: key => use('readonly', s => s.get(key)),
    put: async (key, value) => { await use('readwrite', s => s.put(value, key)); },
    remove: async key => { await use<undefined>('readwrite', s => key === undefined ? s.clear() : s.delete(key)); },
};
/** The kept scans of this browser */
export const scans = new Scans(drawer);
/** Removes the kept scans of a ROM, or of all, in this browser */
export const forgetScans = (sha1?: string): Promise<void> => scans.forget(sha1);
