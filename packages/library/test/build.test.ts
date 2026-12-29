// The build step, on a made-up game folder in a temporary place.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { buildMaps, gameFiles, gameFolders, moduleFiles } from '../src/build.ts';

const root = mkdtempSync(join(tmpdir(), 'gaia-library-')), games = join(root, 'games'), dist = join(root, 'dist');
after(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, value: unknown) => { mkdirSync(dirname(join(games, path)), { recursive: true }); writeFileSync(join(games, path), typeof value === 'string' ? value : JSON.stringify(value)); };

write('demo/game.json', '\uFEFF' + JSON.stringify({ format: 1, id: 'demo', title: 'Demo', version: '1.0.0', code: 'types/index.mjs', regions: { us: { sha1: 'a'.repeat(40) }, jp: { sha1: 'b'.repeat(40), extends: 'us' } } }));
write('demo/regions/us/config.json', { memoryMode: 'Hi' });
write('demo/regions/us/names/bank00.json', { 32768: 'boot' });
write('demo/regions/jp/config.json', { memoryMode: 'Hi', cpuMode: 'Fast' });
write('demo/notes/us/blockNotes/bank00.json', { boot: 'Starts the game.' });
write('demo/notes/us/comments/bank00.json', { 32768: 'a comment' });
write('demo/notes/jp/partNotes/bank00.json', { boot: 'The same.' });
write('demo/regions/us/readme.txt', 'not JSON');
write('demo/types/index.mjs', "import { join } from 'node:path';\nimport { twice } from './more.mjs';\nexport const codecs = { 'made-up': { decode: bytes => ({ format: 'raw', size: twice(bytes.length) }) } };\nexport const where = () => join('a', 'b');\n");
write('demo/types/more.mjs', 'export const twice = n => n * 2;\n');
write('plain/game.json', { format: 1, id: 'plain', title: 'Plain', version: '0.1.0', regions: { us: { sha1: 'c'.repeat(40) } } });
write('plain/regions/us/config.json', { memoryMode: 'Lo' });
write('notes.txt', 'no game');

test('build: the files of a region, with those of the region it extends', () => {
    assert.deepEqual(Object.keys(gameFiles(join(games, 'demo'), 'us')).sort(), ['game.json', 'notes/us/blockNotes/bank00.json', 'regions/us/config.json', 'regions/us/names/bank00.json']);
    assert.deepEqual(Object.keys(gameFiles(join(games, 'demo'), 'jp')).sort(), ['game.json', 'notes/jp/partNotes/bank00.json', 'notes/us/blockNotes/bank00.json', 'regions/jp/config.json', 'regions/us/config.json', 'regions/us/names/bank00.json']);
    assert.ok('notes/us/comments/bank00.json' in gameFiles(join(games, 'demo'), 'us', { comments: true }));
    assert.deepEqual(Object.keys(moduleFiles(join(games, 'demo'), 'jp')).sort(), ['game.json', 'regions/jp/config.json', 'regions/us/config.json', 'regions/us/names/bank00.json'], 'decoding needs no notes');
});

test('build: every folder with a game.json is a game', () => {
    assert.deepEqual(gameFolders(games).map(g => [g.id, g.regions, g.code && g.code.slice(games.length + 1).replaceAll('\\', '/')]), [['demo', ['us', 'jp'], 'demo/types/index.mjs'], ['plain', ['us'], undefined]]);
});

test('build: module.json for each region, and the code of a game as one script for a browser', async () => {
    const lines: string[] = [], folders = await buildMaps(games, dist, { cwd: root, log: line => lines.push(line) });
    assert.equal(folders.length, 2);
    for (const path of ['maps/demo/us/module.json', 'maps/demo/jp/module.json', 'maps/plain/us/module.json', 'maps/demo/code.js']) assert.ok(existsSync(join(dist, path)), path);
    assert.ok(!existsSync(join(dist, 'maps/plain/code.js')));
    assert.deepEqual(JSON.parse(readFileSync(join(dist, 'maps/demo/jp/module.json'), 'utf-8'))['regions/jp/config.json'], { memoryMode: 'Hi', cpuMode: 'Fast' });
    assert.match(lines.join('\n'), /^maps\/demo\/code\.js: \d+\.\d KiB compressed$/m);
    const code = readFileSync(join(dist, 'maps/demo/code.js'), 'utf-8');
    assert.doesNotMatch(code, /from\s*["']node:/, 'a browser has no Node modules');
    const made = await import(pathToFileURL(join(dist, 'maps/demo/code.js')).href);
    assert.deepEqual(made.codecs['made-up'].decode(new Uint8Array(3)), { format: 'raw', size: 6 });
    assert.throws(() => made.where(), /join of node:path does not exist in a browser/);
});
