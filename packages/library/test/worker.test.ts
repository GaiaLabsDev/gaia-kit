// The game worker without a worker: a made-up map, made-up bytes, and a loader in memory in place of the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, type Found, type Options } from '../src/worker.ts';

const files = {
    'game.json': { format: 1, id: 'demo', title: 'Demo', version: '1.0.0', regions: { us: { sha1: 'a'.repeat(40), title: 'Demo (USA)' } } },
    'regions/us/config.json': { memoryMode: 'Hi', cpuMode: 'Fast' },
    'regions/us/fileTypes.json': { Assembly: { extension: 'asm', type: 'Assembly', isBlock: true }, Colors: { extension: 'pal', type: 'Palette', view: { codec: 'bgr555' } }, Plain: { extension: 'bin', type: 'Binary' } },
    'regions/us/blocks.json': { system: { boot: { start: 0x8000, end: 0x8010, type: 'Binary' } } },
    'regions/us/files.json': { town: { inn: { inn_colors: { start: 0x100, end: 0x108, type: 'Colors' }, inn_bytes: { start: 0x200, end: 0x204, type: 'Plain' } } } },
};
const rom = new Uint8Array(0x10000);
rom.set([0x1F, 0, 0xE0, 3, 0, 0x7C, 0xFF, 0x7F], 0x100);   // red, green, blue, white
rom.set([1, 2, 3, 4], 0x200);

function setUp(options: Options = {}, code: Record<string, unknown> = {}) {
    const asked: string[] = [];
    const made = desk({ base: () => 'https://example.test/tool/look-worker.js', loader: { json: async url => { asked.push(url); return structuredClone(files); }, code: async url => { asked.push(url); return code; } }, ...options });
    return { ...made, asked, start: (more = {}) => made.answer('start', { game: 'demo', region: 'us', stamp: 'v7', code: false, mapped: true, rom, ...more }) };
}

test('worker: start fetches the map of the region next to the script, and the code only of a game that has some', async () => {
    const plain = setUp();
    await plain.start();
    assert.deepEqual(plain.asked, ['https://example.test/tool/maps/demo/us/module.json?v=v7']);
    assert.deepEqual([(await plain.desk.game)!.id, (await plain.desk.game)!.region, [...(await plain.desk.game)!.files.keys()].sort()], ['demo', 'us', ['inn_bytes', 'inn_colors']]);
    const coded = setUp({}, { codecs: (region: string) => ({ [`made-${region}`]: {} }), scenes: 'for later' });
    await coded.start({ code: true });
    assert.deepEqual(coded.asked.sort(), ['https://example.test/tool/maps/demo/code.js?v=v7', 'https://example.test/tool/maps/demo/us/module.json?v=v7']);
    assert.deepEqual([Object.keys((await coded.desk.game)!.codecs!), (await coded.desk.game)!.code.scenes], [['made-us'], 'for later']);
});

test('worker: a ROM without a map fetches nothing, and its bytes can still be read by their place', async () => {
    const { answer, asked, start, desk: own } = setUp();
    await start({ mapped: false });
    assert.deepEqual([asked, await own.game], [[], undefined]);
    const decoded = await answer('decode', { source: { ranges: [[0x100, 0x102], [0x106, 0x108]] }, spec: { codec: 'bgr555' } }) as any;
    assert.deepEqual([[...decoded.bytes], decoded.view.format, decoded.packed], [[0x1F, 0, 0xFF, 0x7F], 'palette', false]);
    await assert.rejects(answer('decode', { source: { file: 'inn_colors' } }), /no file called inn_colors/);
    await assert.rejects(answer('decode', { source: { ranges: [[0, 2]] } }), /no view/);
});

test('worker: a file is decoded with the view of its map, or with the one the tool knows', async () => {
    const { answer, start } = setUp({ view: (game, file) => game.id === 'demo' && file.name === 'inn_bytes' ? { codec: 'bgr555' } as any : undefined });
    await start();
    const colors = await answer('decode', { source: { file: 'inn_colors' } }) as any;
    assert.deepEqual([colors.view.format, colors.spec, colors.bytes.length, colors.packed], ['palette', { codec: 'bgr555' }, 8, false]);
    assert.equal((await answer('decode', { source: { file: 'inn_bytes' } }) as any).view.format, 'palette');
    await assert.rejects(setUp().answer('decode', { source: { file: 'inn_bytes' } }), /no file called/, 'before a start there is no map');
    const none = setUp(); await none.start();
    await assert.rejects(none.answer('decode', { source: { file: 'inn_bytes' } }), /no view/);
});

test('worker: the scan and the jobs are the tool\'s own', async () => {
    const seen: Found[] = [];
    const { answer, start } = setUp({
        scan: found => { seen.push(found); if (found) console.log('not shown'); return found ? { chunks: found.chunks.length, game: found.game.id } : 'no map'; },
        jobs: { first: ({ file }: { file: string }, own) => own.game.then(game => own.bytesOf(game, { file }).bytes[0]), size: (_: unknown, own) => own.rom.length },
    });
    await start();
    const { log } = console;
    const result = await answer('scan') as any;
    assert.equal(console.log, log, 'the console is the same again after a scan');
    assert.ok(result.chunks > 0 && result.game === 'demo' && seen[0]!.rom === rom);
    assert.deepEqual([await answer('first', { file: 'inn_bytes' }), await answer('size')], [1, 0x10000]);
    await assert.rejects(answer('music'), /no job called music/);
});

test('worker: a job decodes as the built-in decode does, and gets the scenes that the game\'s code exports', async () => {
    const scenes = { format: 1, step: () => undefined };
    const { answer, start, desk: own } = setUp({ jobs: { both: (names: string[], desk) => Promise.all(names.map(file => desk.decode({ file }))).then(all => all.map(d => d.view.format)), words: (_: unknown, desk) => desk.decode({ ranges: [[0x100, 0x102]] }, { codec: 'bgr555' }).then(d => [...d.bytes]) }, view: (_, file) => file.name === 'inn_bytes' ? { codec: 'bgr555' } : undefined }, { scenes: (region: string) => region === 'us' ? scenes : undefined });
    await start({ code: true });
    assert.deepEqual(await answer('both', ['inn_colors', 'inn_bytes']), ['palette', 'palette']);
    assert.deepEqual(await answer('words'), [0x1F, 0]);
    assert.equal((await own.game)!.scenes, scenes);
    // A wrong export leaves the game without scenes, and says why; the ROM still opens
    const { warn } = console, said: string[] = []; console.warn = (text: string) => said.push(text);
    try {
        const bad = setUp({}, { scenes: { format: 1 } });
        await bad.start({ code: true });
        assert.equal((await bad.desk.game)!.scenes, undefined);
        assert.match(said[0], /maps\/demo\/code\.js: scenes needs step/);
    } finally { console.warn = warn; }
    const { start: again, answer: ask } = setUp({ scan: found => found?.game.id ?? 'no map' });
    await again();
    await again({ mapped: false });
    assert.equal(await ask('scan'), 'no map');
    await assert.rejects(setUp().answer('scan'), /reads no scan/);
});

test('worker: a map that cannot be loaded fails the start and what follows it', async () => {
    const { answer } = setUp({ loader: { json: async () => { throw new Error('The map could not be loaded (404)'); }, code: async () => ({}) } });
    await assert.rejects(answer('start', { game: 'demo', region: 'us', stamp: '1', code: false, mapped: true, rom }), /404/);
    await assert.rejects(answer('decode', { source: { file: 'inn_colors' } }), /404/);
});
