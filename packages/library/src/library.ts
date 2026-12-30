// The ROMs that were opened in this browser, and how to get at them again. Nothing here leaves the device.
// All GaiaLabs tools on one address share it: the names of the stores below must never change, or visitors lose their ROMs.
// A page never learns the path of a file. Chrome and Edge can keep a handle of it; elsewhere the visitor can keep a copy.

/** The folder of the copies in the private file system of the page */
const COPIES = 'roms';

export interface Entry {
    sha1: string; game: string; region: string; title: string;
    /** Name of the file it was opened from; empty when only another GaiaLabs tool has seen it */
    file: string;
    /** Bytes of the ROM, without a copier header. A copy is as large */
    size: number;
    /** When it was last opened, in milliseconds; 0 when that is not known */
    opened: number;
    handle?: FileSystemFileHandle;
    copy?: boolean;
    /** The region that was looked at last, as a link names it */
    place?: string;
}
/** Where the list is kept */
export interface Shelf { all(): Promise<Entry[]>; put(entry: Entry): Promise<void>; remove(sha1?: string): Promise<void> }
/** Where the copies are kept. `read` gives nothing when the browser has cleared the copy */
export interface Copies { write(sha1: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>; read(sha1: string): Promise<File | undefined>; remove(sha1?: string): Promise<void> }
/** What the browser says about space. Both are estimates */
export interface Room { used: number; left: number }
/** moved: not where it was, refused: no permission, cleared: the browser removed the copy, none: the list has no file, read: anything else */
export type Trouble = 'moved' | 'refused' | 'cleared' | 'none' | 'read';
export type Kept = { result: 'kept' | 'failed' } | { result: 'full'; need: number; room?: Room };

const nameOf = (e: unknown) => (e as { name?: string } | undefined)?.name;
/** Not in the types of TypeScript: only Chrome and Edge have it */
type Asking = FileSystemFileHandle & Partial<Record<'queryPermission' | 'requestPermission', (how: { mode: 'read' }) => Promise<PermissionState>>>;

/** Chrome never answers about a stored handle of a file in a folder that it blocks, such as AppData. It asks nobody here, so it needs no time */
const soon = <T>(answer: Promise<T>, limit: number) => { let timer: ReturnType<typeof setTimeout>; return Promise.race([answer, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('No answer')), limit); })]).finally(() => clearTimeout(timer)); };

export class Library {
    readonly #shelf: Shelf; readonly #copies?: Copies; readonly #storage: Partial<Pick<StorageManager, 'estimate' | 'persist'>>; readonly #limit: number;

    /** @param copies nothing where the browser has no place for them */
    constructor(shelf: Shelf, copies: Copies | undefined, storage: Partial<Pick<StorageManager, 'estimate' | 'persist'>> = {}, limit = 3000) { this.#shelf = shelf; this.#copies = copies; this.#storage = storage; this.#limit = limit; }

    get canCopy() { return !!this.#copies; }
    /** The last opened first */
    async list(): Promise<Entry[]> { return (await this.#shelf.all()).sort((a, b) => b.opened - a.opened || a.title.localeCompare(b.title)); }
    async #entry(sha1: string) { return (await this.#shelf.all()).find(e => e.sha1 === sha1); }

    /** Notes that a ROM was opened. An earlier copy of it stays @param entry with the handle of the file, if the browser gave one */
    async add(entry: Omit<Entry, 'opened' | 'copy' | 'place'>): Promise<void> {
        const old = await this.#entry(entry.sha1);
        await this.#shelf.put({ ...entry, opened: Date.now(), ...old?.copy && { copy: true }, ...old?.place && { place: old.place } });
    }
    /** Notes where the visitor is in a ROM */
    async visit(sha1: string, place: string): Promise<void> { const entry = await this.#entry(sha1); if (entry) await this.#shelf.put({ ...entry, place }); }

    /** The file of an entry. Call it on a click: the browser may have to ask the visitor. The caller checks the SHA-1 */
    async file(entry: Entry): Promise<{ file: File; from: 'copy' | 'handle' } | { trouble: Trouble }> {
        let cleared = false;
        if (entry.copy) {
            try {
                const file = await this.#copies?.read(entry.sha1);
                if (file) return { file, from: 'copy' };
            } catch { return { trouble: 'read' }; }
            cleared = true;
            const { copy, ...rest } = entry;
            await this.#shelf.put(rest);
        }
        const handle = entry.handle as Asking | undefined;
        if (!handle) return { trouble: cleared ? 'cleared' : 'none' };
        try {
            const how = { mode: 'read' } as const;
            if (handle.queryPermission && await soon(handle.queryPermission(how), this.#limit) !== 'granted' && await handle.requestPermission?.(how) !== 'granted') return { trouble: 'refused' };
            return { file: await handle.getFile(), from: 'handle' };
        } catch (e) { return { trouble: nameOf(e) === 'NotFoundError' ? 'moved' : nameOf(e) === 'NotAllowedError' || nameOf(e) === 'SecurityError' ? 'refused' : 'read' }; }
    }

    async room(): Promise<Room | undefined> {
        try { const { usage, quota } = await this.#storage.estimate!(); return usage === undefined || quota === undefined ? undefined : { used: usage, left: Math.max(0, quota - usage) }; } catch { return undefined; }
    }

    /** Keeps a copy of a ROM that is in the list. When it does not fit, nothing changes and nothing is removed for it */
    async keep(sha1: string, bytes: Uint8Array<ArrayBuffer>): Promise<Kept> {
        const list = await this.#shelf.all(), entry = list.find(e => e.sha1 === sha1), need = bytes.length;
        if (!entry || !this.#copies) return { result: 'failed' };
        const room = await this.room();
        if (room && room.left < need) return { result: 'full', need, room };
        try {
            await this.#copies.write(sha1, bytes);
            await this.#shelf.put({ ...entry, size: need, copy: true });
        } catch (e) {
            await this.#copies.remove(sha1).catch(() => { /* nothing was written */ });
            if (nameOf(e) !== 'QuotaExceededError') return { result: 'failed' };
            // Chrome may still promise 10 GiB here. An estimate that is wrong helps nobody
            const now = await this.room();
            return { result: 'full', need, room: now && now.left < need ? now : undefined };
        }
        // Firefox asks the visitor, who may take their time
        if (!list.some(e => e.copy)) try { this.#storage.persist?.().catch(() => { /* the copy may be cleared */ }); } catch { /* the same */ }
        return { result: 'kept' };
    }
    /** Removes the copy; the entry stays */
    async removeCopy(sha1: string): Promise<void> {
        await this.#copies?.remove(sha1);
        const entry = await this.#entry(sha1);
        if (entry) { const { copy, ...rest } = entry; await this.#shelf.put(rest); }
    }
    /** Removes an entry and its copy; without a SHA-1 all of them */
    async forget(sha1?: string): Promise<void> { await this.#copies?.remove(sha1); await this.#shelf.remove(sha1); }
}

// ---- In a browser ----
const DB = 'gaialabs-library', STORE = 'roms';
const done = <T>(r: IDBRequest<T>) => new Promise<T>((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
/** A database of its own, so that a page that is open in another tab never holds up a change of it */
const shelf: Shelf = (() => {
    const use = async <T>(mode: IDBTransactionMode, job: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'sha1' });
        const db = await done(open);
        try {
            const change = db.transaction(STORE, mode), result = done(job(change.objectStore(STORE)));
            // A write counts when the transaction is through: storage can run out as late as that
            const [value] = await Promise.all([result, new Promise<void>((yes, no) => { change.oncomplete = () => yes(); change.onabort = () => no(change.error); })]);
            return value;
        } finally { db.close(); }
    };
    return {
        all: () => use('readonly', s => s.getAll() as IDBRequest<Entry[]>),
        put: async entry => { await use('readwrite', s => s.put(entry)); },
        remove: async sha1 => { await use<undefined>('readwrite', s => sha1 ? s.delete(sha1) : s.clear()); },
    };
})();
/** The worker that writes a copy. A page bundles the entry `@gaialabs/library/copy-worker` as copy-worker.js next to its own script, or says here where it is */
export interface LibraryOptions { copyWorker?: () => Worker }
const copiesWith = (start: () => Worker): Copies => {
    const root = () => navigator.storage.getDirectory(), file = (sha1: string) => `${sha1}.sfc`;
    const orNothing = (e: unknown) => { if (nameOf(e) !== 'NotFoundError') throw e; return undefined; };
    return {
        write: (sha1, bytes) => new Promise<void>((yes, no) => {
            const worker = start();
            worker.onmessage = ({ data }) => { worker.terminate(); if (data.error) no(new DOMException('The copy was not written', data.error)); else yes(); };
            worker.onerror = () => { worker.terminate(); no(new Error('The worker could not be loaded')); };
            worker.postMessage({ folder: COPIES, name: file(sha1), bytes });
        }),
        read: async sha1 => { try { return await (await (await (await root()).getDirectoryHandle(COPIES)).getFileHandle(file(sha1))).getFile(); } catch (e) { return orNothing(e); } },
        remove: async sha1 => {
            try { if (sha1) await (await (await root()).getDirectoryHandle(COPIES)).removeEntry(file(sha1)); else await (await root()).removeEntry(COPIES, { recursive: true }); } catch (e) { orNothing(e); }
        },
    };
};
/** The library of this browser. Private windows may have no place for copies, or for the list */
export async function openLibrary({ copyWorker = () => new Worker(new URL('./copy-worker.js', import.meta.url), { type: 'module' }) }: LibraryOptions = {}): Promise<Library> {
    const storage = navigator.storage as StorageManager | undefined, place = await storage?.getDirectory?.().then(() => true, () => false);
    return new Library(shelf, place ? copiesWith(copyWorker) : undefined, storage ? { estimate: () => storage.estimate(), persist: () => storage.persist() } : {});
}
