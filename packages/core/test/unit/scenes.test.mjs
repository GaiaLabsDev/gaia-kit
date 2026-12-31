// The scene contract: what a game says about its scenes, and how its scripts are run. On a made-up game, no ROM.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkScenes, loadGameFolder, readScenes, runScripts, scenesOf, scenesWith, SCENES_FORMAT } from '../../dist/index.mjs';

const load = (file, kind = 'tiles') => ({ kind, file, from: 0, to: 16, dest: 0, layers: 0 });
const script = (at, ...steps) => ({ at, name: `Scene ${at}`, steps });

test('a jump goes on behind its label in another script, and does not come back', () => {
    const scenes = runScripts([script(1, load(10), { kind: 'jump', id: 7 }, load(99)), script(2, load(20), { kind: 'label', id: 7 }, load(21))]);
    assert.deepEqual(scenes.map(s => s.loads.map(l => l.file)), [[10, 21], [20, 21]]);
    assert.deepEqual(scenes[0].display, { shifted: true });
});

test('a branch gives a scene for each way that loads other files, named with its flags', () => {
    const scenes = runScripts([script(1, load(10), { kind: 'branch', flag: 0x2A, id: 3 }, load(11)), script(2, { kind: 'label', id: 3 }, load(30))]);
    assert.deepEqual(scenes.map(s => [s.name, s.loads.map(l => l.file)]), [['Scene 1', [10, 11]], ['Scene 1, with flag $2A', [10, 30]], ['Scene 2', [30]]]);
    // Two ways with the same loads are one scene
    assert.equal(runScripts([script(1, { kind: 'branch', flag: 1, id: 3 }, load(30)), script(2, { kind: 'label', id: 3 }, load(30))]).filter(s => s.at === 1).length, 1);
});

test('a display with after goes on behind that label when the script has ended, once', () => {
    const shared = script(9, { kind: 'label', id: 4 }, load(40), { kind: 'label', id: 5 }, load(50));
    // The jump is written before the loads of the scene itself, and taken after them
    const [scene] = runScripts([script(1, { kind: 'display', id: 2, after: 4 }, load(10)), shared], id => ({ shifted: id === 2 }));
    assert.deepEqual([scene.loads.map(l => l.file), scene.display], [[10, 40, 50], { shifted: true }]);
    // Without a label of that number, and without after, the script ends where it ends
    assert.deepEqual(runScripts([script(1, { kind: 'display', id: 2, after: 8 }, load(10)), shared])[0].loads.map(l => l.file), [10]);
    assert.deepEqual(runScripts([script(1, { kind: 'display', id: 2 }, load(10)), shared])[0].loads.map(l => l.file), [10]);
    // It is kept across a jump and on both ways of a branch, and a later display replaces it
    const ways = runScripts([script(1, { kind: 'display', id: 2, after: 5 }, { kind: 'branch', flag: 3, id: 6 }, load(10)), script(2, { kind: 'label', id: 6 }, load(60)), shared]).filter(s => s.at === 1);
    assert.deepEqual(ways.map(s => s.loads.map(l => l.file)), [[10, 50], [60, 50]]);
    assert.deepEqual(runScripts([script(1, { kind: 'display', id: 2, after: 4 }, { kind: 'display', id: 3, after: 5 }, load(10)), shared])[0].loads.map(l => l.file), [10, 50]);
    // A script that names itself does not go round
    assert.deepEqual(runScripts([script(1, { kind: 'label', id: 4 }, { kind: 'display', id: 2, after: 4 }, load(10))])[0].loads.map(l => l.file), [10, 10]);
});

test('a loop ends, a jump without a label ends the script, and one script gives at most 16 scenes', () => {
    assert.deepEqual(runScripts([script(1, { kind: 'label', id: 1 }, load(10), { kind: 'jump', id: 1 })]).map(s => s.loads.length), [2]);
    assert.deepEqual(runScripts([script(1, load(10), { kind: 'jump', id: 9 }, load(11))])[0].loads.map(l => l.file), [10]);
    // A set flag skips a load: six flags are 64 ways
    const many = [];
    for (let f = 0; f < 6; f++) many.push({ kind: 'branch', flag: f, id: f }, load(100 + f), { kind: 'label', id: f });
    assert.equal(runScripts([script(1, ...many)]).length, 16);
});

test('the display of a scene is the last record its script names', () => {
    const read = (id) => ({ shifted: id === 2, registers: { tm: id, ts: 0, cgwsel: 0, cgadsub: 0 } });
    const [scene, plain] = runScripts([script(1, { kind: 'display', id: 2 }, load(10), { kind: 'display', id: 5 }), script(2, load(20))], read);
    assert.deepEqual(scene.display, { shifted: false, registers: { tm: 5, ts: 0, cgwsel: 0, cgadsub: 0 } });
    assert.deepEqual(plain.display, { shifted: true });
});

/** A made-up game: `put` loads a file, `go` and `here` are a jump and its label, `look` names a display record */
const game = {
    format: 1,
    step(entry) {
        const n = entry?.parts?.filter((p) => typeof p?.value === 'number').map((p) => p.value) ?? [], file = entry?.parts?.find((p) => typeof p?.location === 'number')?.location;
        if (entry?.name === 'put' && file !== undefined) return { kind: 'tiles', file, from: n[0] ?? 0, to: n[1] ?? 0, dest: 0, layers: 0 };
        if (entry?.name === 'go') return { kind: 'jump', id: n[0] };
        if (entry?.name === 'here') return { kind: 'label', id: n[0] };
        if (entry?.name === 'look') return { kind: 'display', id: n[0] };
    },
    setup(entry, lists) { if (entry?.name === 'kit') return { at: entry.location, name: 'Kit', loads: [{ kind: 'palette', file: lists.colors [entry.parts[0].value], from: 0, to: 16, dest: 128, layers: 0 }], display: { shifted: false } }; },
    lists: ['colors'],
    display: { table: 'looks', read: (rom, at, id) => ({ shifted: !!rom[at + id] }) },
};
const command = (name, ...parts) => ({ name, parts: parts.map(p => typeof p === 'number' ? { value: p } : { location: p.file }) });
/** What an analysis of core gives, as far as the scenes need it */
const chunks = () => [
 { name: 'bank', location: 0, parts: [
 { label: 'looks', location: 0x40, objList: [] },
 { label: 'colors', location: 0x50, objList: [{ object: [{ location: 0x700 }, { location: 0x701 }] }] },
 { label: 'scene_table', location: 0x100, objList: [
 { location: 0x100, parts: [{ value: 3 }, [command('look', 1), command('put', 0, 16, { file: 0x900 }), command('other', 1), command('go', 4)]] },
 { location: 0x120, parts: [{ value: 9 }, [command('here', 4), command('put', 16, 32, { file: 0x901 })]] },
 { location: 0x130, string: 'a text', parts: [[command('put', 0, 1, { file: 0x999 })]] },
        ] },
 { label: 'kits', location: 0x200, objList: [{ object: [{ name: 'kit', location: 0x200, parts: [{ value: 1 }] }] }] },
    ] },
];

test('readScenes walks an analysis, names the scenes from the map, reads displays and collects setups', () => {
    const rom = new Uint8Array(0x100); rom[0x41] = 1;
    const scenes = readScenes(chunks(), game, id => id === 3 ? 'Harbor' : undefined, rom);
    assert.deepEqual(scenes, [
 { at: 0x100, name: 'Scene $03, Harbor', loads: [{ kind: 'tiles', file: 0x900, from: 0, to: 16, dest: 0, layers: 0 }, { kind: 'tiles', file: 0x901, from: 16, to: 32, dest: 0, layers: 0 }], display: { shifted: true } },
 { at: 0x120, name: 'Scene $09', loads: [{ kind: 'tiles', file: 0x901, from: 16, to: 32, dest: 0, layers: 0 }], display: { shifted: true } },
 { at: 0x200, name: 'Kit', loads: [{ kind: 'palette', file: 0x701, from: 0, to: 16, dest: 128, layers: 0 }], display: { shifted: false } },
    ]);
    rom[0x41] = 0;
    assert.equal(readScenes(chunks(), game, () => undefined, rom)[0].display.shifted, false);
});

test('readScenes without display and setup, and with a table the map does not have', () => {
    const plain = readScenes(chunks(), { format: 1, step: game.step }, () => undefined, new Uint8Array(0x100));
    assert.deepEqual(plain.map(s => [s.at, s.display]), [[0x100, { shifted: true }], [0x120, { shifted: true }]]);
    const lost = readScenes(chunks(), { ...game, display: { table: 'nowhere', read: () => { throw new Error('not asked'); } } }, () => undefined, new Uint8Array(0x100));
    assert.deepEqual(lost[0].display, { shifted: true });
    assert.deepEqual(readScenes([], game, () => undefined, new Uint8Array(4)), []);
});

test('the scenes export is an object or a function of the region', () => {
    assert.equal(scenesOf({ scenes: game }, 'us'), game);
    assert.equal(scenesOf({ scenes: (region) => ({ ...game, format: region === 'jp' ? 2 : 1 }) }, 'jp')?.format, 2);
    assert.equal(scenesOf({}, 'us'), undefined);
    assert.equal(scenesOf(undefined, 'us'), undefined);
    assert.equal(scenesOf({ scenes: 7 }, 'us'), undefined);
});

test('the scenes that load a file, those with the most kinds first', () => {
    const scenes = readScenes(chunks(), game, () => undefined, new Uint8Array(0x100));
    assert.deepEqual(scenesWith(scenes, 0x901).map(s => s.at), [0x100, 0x120]);
    assert.deepEqual(scenesWith(scenes, 0x5), []);
});


test('a scenes export is checked before anything calls it', () => {
    assert.equal(SCENES_FORMAT, 1);
    checkScenes(game, 'types/index.mjs');
    // A newer format is not looked into: the tool says that it cannot read it
    checkScenes({ format: 2 }, 'types/index.mjs');
    for (const [bad, why] of [
        [7, /scenes must be an object/], [{ step() {} }, /needs format: 1/], [{ format: 1 }, /needs step\(entry\)/], [{ format: 1, step() {}, setup: 1 }, /setup must be a function/],
        [{ format: 1, step() {}, lists: [1] }, /lists must be labels/], [{ format: 1, step() {}, display: { table: 'x' } }, /display must be/], [{ format: 1, step() {}, metatile: { tile: 0x1FF } }, /metatile must be/],
    ]) assert.throws(() => checkScenes(bad, 'types/index.mjs'), why);
    assert.throws(() => checkScenes({}, 'types/index.mjs'), /^Error: types\/index\.mjs: scenes/);
});

const onDisk = async (files, run) => {
    const folder = mkdtempSync(join(tmpdir(), 'scenes-'));
    try {
        for (const [path, value] of Object.entries(files)) { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), typeof value === 'string' ? value : JSON.stringify(value)); }
        await run(folder);
    } finally { rmSync(folder, { recursive: true, force: true }); }
};
const folderWith = code => ({
    'game.json': { format: 1, id: 'mini-game', title: 'Mini', version: '0.1.0', credits: [], regions: { us: { sha1: 'a'.repeat(40) }, jp: { sha1: 'b'.repeat(40), extends: 'us' } }, code: 'types/index.mjs' },
    'regions/us/config.json': { memoryMode: 'Hi', gameTitle: 'US', nativeNmi: 'UsNmi', vectorFFE0: 1, entryPoints: [] },
    'regions/us/blocks.json': { system: { boot: { start: 0, end: 4 } } },
    'regions/jp/config.json': { gameTitle: 'JP' },
    'types/index.mjs': code,
});
test('a game folder may bring scenes alone, as an object or for each region, and a wrong export is refused', async () => {
    await onDisk(folderWith("export const scenes = { format: 1, step: e => e?.name === 'here' ? { kind: 'label', id: 1 } : undefined, metatile: { tile: 0x1FF, marks: [] } };"), async folder => {
        const { module } = await loadGameFolder(folder, 'us', { allowCode: true });
        assert.deepEqual(module.scenes.step({ name: 'here' }), { kind: 'label', id: 1 });
        assert.equal(module.memberTypes, undefined);
    });
    await onDisk(folderWith("export const scenes = region => region === 'jp' ? undefined : { format: 1, step() {}, lists: [region] };"), async folder => {
        assert.deepEqual((await loadGameFolder(folder, 'us', { allowCode: true })).module.scenes.lists, ['us']);
        assert.equal((await loadGameFolder(folder, 'jp', { allowCode: true })).module.scenes, undefined);
    });
    await onDisk(folderWith('export const scenes = { format: 1 };'), async folder => {
        await assert.rejects(loadGameFolder(folder, 'us', { allowCode: true }), /types\/index\.mjs: scenes needs step\(entry\)/);
    });
});
