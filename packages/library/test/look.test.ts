// The page's side of the game worker, the kept scans and the list of verified ROMs, with a worker and stores in memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Look, type WorkerLike } from '../src/look.ts';
import { Scans, type Drawer } from '../src/scans.ts';
import { forgetRoms, rememberRom, verifiedRoms, type Notebook } from '../src/verified.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
function drawer(): Drawer & { values: Map<string, unknown> } {
    const values = new Map<string, unknown>();
    return { values, keys: async () => [...values.keys()].sort(), get: async key => values.get(key), put: async (key, value) => void values.set(key, value), remove: async key => { if (key === undefined) values.clear(); else values.delete(key); } };
}
/** A worker that answers at once. `jobs` says with what; a job that is not there fails */
function fake(jobs: Record<string, (data: any) => unknown>) {
    const log: string[] = [], made: WorkerLike[] = [];
    const worker = (): WorkerLike => {
        const w: WorkerLike = {
            onmessage: null, onerror: null, terminate() { log.push('terminate'); },
            postMessage({ id, job, data }: any) { log.push(job); queueMicrotask(() => { try { if (!jobs[job]) throw new Error(`no ${job}`); w.onmessage?.({ data: { id, result: jobs[job](data) } }); } catch (e) { w.onmessage?.({ data: { id, error: (e as Error).message } }); } }); },
        };
        made.push(w);
        return w;
    };
    return { worker, log, made };
}
const start = () => ({ game: 'demo', region: 'us', stamp: '1', code: false, mapped: true, rom: new Uint8Array(4) });

test('verified ROMs: one list for all tools, which survives a browser without storage', () => {
    const items = new Map<string, string>(), book = (): Notebook => ({ getItem: k => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) });
    rememberRom(A, book); rememberRom(B, book); rememberRom(A, book);
    assert.deepEqual([...items], [['gaialabs-verified-roms', JSON.stringify([A, B])]]);
    forgetRoms(A, book);
    assert.deepEqual(verifiedRoms(book), [B]);
    forgetRoms(undefined, book);
    assert.deepEqual(verifiedRoms(book), []);
    items.set('gaialabs-verified-roms', '{"not":"a list"}');
    assert.deepEqual(verifiedRoms(book), []);
    const none = (): Notebook => { throw new DOMException('made up', 'SecurityError'); };
    rememberRom(A, none); forgetRoms(A, none);
    assert.deepEqual(verifiedRoms(none), []);
});

test('scans: the last four stay, and a ROM is forgotten by its SHA-1', async () => {
    const d = drawer(), scans = new Scans(d);
    for (const n of [1, 2, 3, 4, 5]) await scans.put(`explore 3 ${n === 5 ? A : B} ${n}`, { n });
    assert.deepEqual([...d.values.keys()].sort(), [`explore 3 ${A} 5`, `explore 3 ${B} 2`, `explore 3 ${B} 3`, `explore 3 ${B} 4`]);
    assert.deepEqual(await scans.get(`explore 3 ${A} 5`), { n: 5 });
    assert.equal(await scans.get('nothing'), undefined);
    await scans.forget(B);
    assert.deepEqual([...d.values.keys()], [`explore 3 ${A} 5`]);
    await scans.forget();
    assert.equal(d.values.size, 0);
    assert.equal(await new Scans({ ...d, get: async () => { throw new Error('no store'); } }).get('x'), undefined);
});

test('look: the worker starts with the first question, and an answer is kept', async () => {
    let decoded = 0;
    const { worker, log } = fake({ start: () => undefined, decode: ({ source }) => ({ n: ++decoded, source }) });
    const look = new Look(start, 'key', { worker, scans: new Scans(drawer()) });
    assert.deepEqual(log, [], 'no worker before something is looked at');
    const first = await look.decode({ file: 'a' }) as any;
    assert.deepEqual([log, first.n], [['start', 'decode'], 1]);
    assert.equal(await look.decode({ file: 'a' }), first, 'the same question is not asked again');
    assert.equal((await look.decode({ file: 'a' }, { codec: 'bgr555' } as any) as any).n, 2);
    await assert.rejects(look.ask('song'), /no song/);
    look.close(); await look.decode({ file: 'b' });
    assert.deepEqual(log.slice(3), ['song', 'terminate', 'start', 'decode'], 'a closed one starts again');
});

test('look: a tool adds jobs of its own', async () => {
    class Mine extends Look<number> { twice(n: number) { return this.keep(`twice ${n}`, () => this.ask<number>('twice', n)); } }
    const { worker, log } = fake({ start: () => undefined, twice: n => n * 2 }), look = new Mine(start, 'key', { worker, scans: new Scans(drawer()) });
    assert.deepEqual([await look.twice(4), await look.twice(4)], [8, 8]);
    assert.deepEqual(log, ['start', 'twice']);
});

test('look: a scan is made once and kept under its key, and an answer that fails is asked again', async () => {
    let scans = 0, fails = true;
    const d = drawer(), jobs = { start: () => undefined, scan: () => { if (fails) throw new Error('not yet'); return { made: ++scans }; } };
    const look = new Look<{ made: number }>(start, `explore 3 ${A} 1`, { worker: fake(jobs).worker, scans: new Scans(d) });
    await assert.rejects(look.scan(), /not yet/);
    fails = false;
    assert.deepEqual([await look.scan(), await look.scan()], [{ made: 1 }, { made: 1 }]);
    await new Promise(r => setTimeout(r));
    assert.deepEqual([...d.values], [[`explore 3 ${A} 1`, { made: 1 }]]);
    const again = fake(jobs), next = new Look(start, `explore 3 ${A} 1`, { worker: again.worker, scans: new Scans(d) });
    assert.deepEqual([await next.scan(), again.log], [{ made: 1 }, []], 'another page reads it without a worker');
    assert.deepEqual(await new Look(start, `explore 4 ${A} 1`, { worker: again.worker, scans: new Scans(d) }).scan(), { made: 2 }, 'another format is made again');
});

test('look: a worker that cannot be loaded fails every open question, and a start that fails closes it', async () => {
    const { worker, made, log } = fake({ start: () => undefined }), look = new Look(start, 'key', { worker: () => { const w = worker(); w.postMessage = () => { }; return w; }, scans: new Scans(drawer()) });
    const open = look.decode({ file: 'a' });
    made[0].onerror!({});
    await assert.rejects(open, /could not be loaded/);
    assert.deepEqual(log, ['terminate']);
    const bad = fake({ start: () => { throw new Error('The map could not be loaded (404)'); } }), other = new Look(start, 'key', { worker: bad.worker, scans: new Scans(drawer()) });
    await assert.rejects(other.decode({ file: 'a' }), /no decode/);
    assert.ok(bad.log.includes('terminate'));
});
