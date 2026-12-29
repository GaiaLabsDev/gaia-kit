// The library on made-up bytes, with a list and copies in memory in place of those of a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Library, type Copies, type Entry, type Shelf } from '../src/library.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40), bytes = new Uint8Array(1000).fill(7);
const error = (name: string) => new DOMException('made up', name);
const rom = (sha1: string, handle?: unknown) => ({ sha1, game: 'demo', region: sha1[0], title: `Demo ${sha1[0]}`, file: `${sha1[0]}.sfc`, size: 1000, handle: handle as FileSystemFileHandle | undefined });

function setUp({ space = 1e6, says = true as boolean | 'wrong', copies = true } = {}) {
    const entries = new Map<string, Entry>(), files = new Map<string, Uint8Array<ArrayBuffer>>(), log: string[] = [];
    const used = () => [...files.values()].reduce((n, f) => n + f.length, 0);
    const shelf: Shelf = { all: async () => [...entries.values()].map(e => ({ ...e })), put: async e => void entries.set(e.sha1, e), remove: async sha1 => { if (sha1) entries.delete(sha1); else entries.clear(); } };
    const store: Copies = {
        async write(sha1, b) { log.push('write'); files.set(sha1, b.slice(0, 10)); if (used() - 10 + b.length > space) throw error('QuotaExceededError'); files.set(sha1, b); },
        read: async sha1 => files.has(sha1) ? new File([files.get(sha1)!], sha1) : undefined,
        remove: async sha1 => { if (sha1) files.delete(sha1); else files.clear(); },
    };
    const storage = { estimate: async () => says === 'wrong' ? { usage: 0, quota: 1e10 } : says ? { usage: used(), quota: space } : {}, persist: async () => { log.push('persist'); return true; } };
    return { library: new Library(shelf, copies ? store : undefined, storage, 20), entries, files, log };
}
const handle = (state: PermissionState, after: PermissionState, get: () => Promise<File>) => ({ queryPermission: async () => state, requestPermission: async () => after, getFile: get });

test('library: an opened ROM is listed once, the last opened first', async () => {
    const { library } = setUp();
    await library.add(rom(A)); await new Promise(r => setTimeout(r, 5)); await library.add(rom(B)); await new Promise(r => setTimeout(r, 5)); await library.add(rom(A));
    assert.deepEqual((await library.list()).map(e => e.sha1), [A, B]);
});

test('library: a handle gives the file, after permission if the browser asks for it', async () => {
    const { library } = setUp(), open = async (h: unknown) => { await library.add(rom(A, h)); return library.file((await library.list())[0]); }, file = new File([bytes], 'a.sfc');
    assert.deepEqual(await open(handle('granted', 'denied', async () => file)), { file, from: 'handle' });
    assert.deepEqual(await open(handle('prompt', 'granted', async () => file)), { file, from: 'handle' });
    assert.deepEqual(await open(handle('prompt', 'denied', async () => file)), { trouble: 'refused' });
    assert.deepEqual(await open(handle('prompt', 'prompt', async () => file)), { trouble: 'refused' });
    assert.deepEqual(await open(handle('granted', 'granted', async () => { throw error('NotFoundError'); })), { trouble: 'moved' });
    assert.deepEqual(await open(handle('granted', 'granted', async () => { throw error('NotReadableError'); })), { trouble: 'read' });
    assert.deepEqual(await open({ queryPermission: () => new Promise(() => { }) }), { trouble: 'read' }, 'a browser that never answers');
    assert.deepEqual(await open(undefined), { trouble: 'none' });
    assert.equal((await library.list()).length, 1, 'trouble removes no entry');
});

test('library: a copy opens without the file, and asks for lasting storage only once', async () => {
    const { library, log } = setUp();
    await library.add(rom(A)); await library.add(rom(B));
    assert.deepEqual(await library.keep(A, bytes), { result: 'kept' });
    assert.deepEqual(await library.keep(B, bytes), { result: 'kept' });
    assert.deepEqual(log, ['write', 'persist', 'write']);
    const entry = (await library.list()).find(e => e.sha1 === A)!, got = await library.file(entry);
    assert.ok('file' in got && got.from === 'copy');
    assert.deepEqual(new Uint8Array(await got.file.arrayBuffer()), bytes);
    await library.add(rom(A));
    assert.equal((await library.list()).find(e => e.sha1 === A)!.copy, true, 'opening it again keeps the copy');
});

test('library: a copy that does not fit removes nothing, and fits after the visitor made room', async () => {
    for (const says of [true, false, 'wrong'] as const) {   // the browser says so before, or only while writing
        const { library, files, log } = setUp({ space: 1500, says });
        await library.add(rom(A)); await library.add(rom(B)); await library.keep(A, bytes);
        const kept = await library.keep(B, bytes);
        assert.deepEqual(kept, { result: 'full', need: 1000, room: says === true ? { used: 1000, left: 500 } : undefined });
        assert.equal(log.filter(l => l === 'write').length, says === true ? 1 : 2);
        assert.deepEqual([...files.keys()], [A], 'the part that was written is gone, the other copy is not');
        assert.deepEqual((await library.list()).map(e => [e.sha1, !!e.copy]).sort(), [[A, true], [B, false]]);
        await library.removeCopy(A);
        assert.deepEqual(await library.keep(B, bytes), { result: 'kept' });
        assert.equal((await library.list()).length, 2, 'without its copy an entry stays');
    }
});

test('library: a copy that the browser has cleared leaves the entry, which asks for the file', async () => {
    const { library, files } = setUp();
    await library.add(rom(A)); await library.keep(A, bytes); files.clear();
    assert.deepEqual(await library.file((await library.list())[0]), { trouble: 'cleared' });
    assert.equal((await library.list())[0].copy, undefined);
    assert.deepEqual(await library.file((await library.list())[0]), { trouble: 'none' });
});

test('library: forget one, forget all', async () => {
    const { library, files } = setUp();
    for (const sha1 of [A, B]) { await library.add(rom(sha1)); await library.keep(sha1, bytes); }
    await library.forget(A);
    assert.deepEqual([[...files.keys()], (await library.list()).map(e => e.sha1)], [[B], [B]]);
    await library.forget();
    assert.deepEqual([files.size, (await library.list()).length], [0, 0]);
});

test('library: without a place for copies the list still works', async () => {
    const { library } = setUp({ copies: false });
    await library.add(rom(A));
    assert.equal(library.canCopy, false);
    assert.deepEqual(await library.keep(A, bytes), { result: 'failed' });
    assert.equal((await library.list()).length, 1);
});

test('library: the last place in a ROM stays when it is opened again', async () => {
    const { library } = setUp();
    await library.add(rom(A)); await library.visit(A, 'some_table'); await library.visit(B, 'nowhere'); await library.add(rom(A));
    assert.deepEqual((await library.list()).map(e => [e.sha1, e.place]), [[A, 'some_table']]);
});
