// The layout of every database file (lib/json-layout.ts) and `json --format` (json/json-format.ts).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATABASE_LAYOUT, layoutOf } from '../src/lib/json-layout.ts';
import { canonicalText, formatDatabase, layoutDifferences, sameJson, writeDatabase } from '../src/json/json-format.ts';
import { editText } from '../src/json/json-edit.ts';
import { inlineDepth } from '../src/lib/json-layout.ts';
import { makeProject } from './helpers.ts';

/** One value per layout, with the shapes the games have. */
const SAMPLES: Record<string, unknown> = {
    overrides: { '32768': { M: 1, X: 1 }, '32775': { M: 1, X: 0, recordX: 'actor' }, '700': { B: 126 } },
    types: { '33900': 'Byte', '34379': 'Code', '50960': '&Code$2' },
    labels: { '32893': '$1', '33888': '', '34593': '*03E1D6' },
    rewrites: { '2560': 0, '37423': 37424 },
    structs: { 'dma-channel': { types: ['Byte', 'Byte', 'Byte'], delimiter: 0 }, empty: { types: [] } },
    fileTypes: { Bitmap: { extension: 'bin', type: 'Bitmap', compressed: true, view: { codec: 'snes-planar', bpp: 4 } } },
    records: { cell: { fields: { state: 0, posX: 4 }, pointers: ['grid'] } },
    blocks: { g: { a: { movable: true, parts: { a: { start: 0, end: 4, type: 'Code' }, a2: { start: 4, end: 9 } } } } },
    files: { gfx: { title: { logo: { start: 1, end: 2, type: 'Bitmap' } } } },
    copdef: { Cop09: { id: 9, parts: ['Word', '&Code'] }, Cop0A: { id: 10, parts: ['Byte'], conditions: [{ offset: 0, value: 1, parts: ['Byte', 'Byte'] }] } },
    groups: { system: { prefix: 'sy', scenes: { title: { id: 252, description: 'Title Screen' }, map: { id: 254 } } } },
    mnemonics: { '54': 'frameCounter', '86': 'actorListFirst' },
    config: { compression: 'QuintetLZ', allowCrossBank: ['x'], vectors: [{ location: 65508, name: 'CopVector' }], memoryMode: 'Hi' },
    byteExact: { rawRanges: { a: [[34145, 34181, '&Code']], b: [[1, 2], [3, 4]] }, dropRewrites: [378169] },
    aliases: { unreleased: { Old: 'New' }, '1.0.0': { A: 'B' } },
    transforms: { bank01: { '100': { name: 'x' } } },
};

describe('the layout of each database file', () => {
    test('every file of the table has a sample here', () => {
        for (const name of Object.keys(DATABASE_LAYOUT)) if (layoutOf(name) !== 'keep') assert.ok(Object.hasOwn(SAMPLES, name), name);
    });

    for (const [name, value] of Object.entries(SAMPLES)) {
        test(`${name} (${layoutOf(name)}): parse, write, parse gives the same value; writing twice gives the same text`, () => {
            const once = writeDatabase(name, value);
            assert.ok(sameJson(JSON.parse(once), value), once);
            assert.equal(writeDatabase(name, JSON.parse(once), once), once);
            assert.equal(canonicalText(name, once), once);
            // as JSON.stringify writes it (the old writers): the same value, then the same text
            const plain = JSON.stringify(value, null, 2) + '\n';
            const fixed = canonicalText(name, plain)!;
            assert.ok(sameJson(JSON.parse(fixed), value));
            assert.equal(canonicalText(name, fixed), fixed);
            // line ends stay
            assert.equal(writeDatabase(name, value, once.replace(/\n/g, '\r\n')), once.replace(/\n/g, '\r\n'));
        });
    }

    test('entries: one line per entry, sorted by number', () => {
        assert.equal(writeDatabase('overrides', { '200': { M: 1 }, '32768': { M: 1, X: 1 }, '5': { X: 0 } }),
            '{\n  "5": { "X": 0 },\n  "200": { "M": 1 },\n  "32768": { "M": 1, "X": 1 }\n}\n');
        assert.equal(writeDatabase('structs', { a: { types: ['Byte', 'Word'], delimiter: 0 } }, '{\n    "z": {}\n}\n'),
            '{\n    "a": { "types": [ "Byte", "Word" ], "delimiter": 0 }\n}\n');
    });

    test('keys keep the order of the old text; new ones follow', () => {
        const old = '{\n  "b": { "types": [] },\n  "a": { "types": [] }\n}\n';
        assert.equal(writeDatabase('structs', { a: { types: [] }, b: { types: [] }, c: { types: [] } }, old),
            '{\n  "b": { "types": [] },\n  "a": { "types": [] },\n  "c": { "types": [] }\n}\n');
    });

    test('groups: one line per scene', () => {
        assert.equal(writeDatabase('groups', SAMPLES.groups),
            '{\n  "system": {\n    "prefix": "sy",\n    "scenes": {\n      "title": { "id": 252, "description": "Title Screen" },\n      "map": { "id": 254 }\n    }\n  }\n}\n');
    });

    test('nested: flat elements of an array on their own line', () => {
        assert.equal(writeDatabase('byteExact', SAMPLES.byteExact),
            '{\n  "rawRanges": {\n    "a": [\n      [34145, 34181, "&Code"]\n    ],\n    "b": [\n      [1, 2],\n      [3, 4]\n    ]\n  },\n  "dropRewrites": [378169]\n}\n');
    });

    test('stringTypes keeps its own layout', () => {
        assert.equal(canonicalText('stringTypes', '{"A": {"layers": [{"map": [null, "a",\n "b"]}]}}'), null);
    });

    test('json: a new struct in a file laid out one per line goes on one line', () => {
        const text = '{\n  "a": { "types": [ "Byte" ] }\n}\n';
        assert.equal(editText(text, ['b'], { set: { types: ['Word', 'Byte'] } }, inlineDepth('entries')),
            '{\n  "a": { "types": [ "Byte" ] },\n  "b": { "types": [ "Word", "Byte" ] }\n}\n');
    });
});

describe('json --format', () => {
    test('rewrites the layout only, and then nothing; a dry run writes nothing', () => {
        const p = makeProject();
        const path = join(p.project.dbDir, 'overrides.json');
        const before = JSON.stringify({ '32768': { M: 1, X: 1 }, '5': { X: 0 } }, null, 2) + '\n';
        writeFileSync(path, before);
        const log = console.log; console.log = () => {};
        try {
            assert.deepEqual(layoutDifferences(p.project.dbDir).map(r => [r.file, r.before, r.after]).filter(r => r[0] === 'overrides.json'), [['overrides.json', 9, 4]]);
            assert.equal(formatDatabase(p.project, { file: 'overrides', dryRun: true }), true);
            assert.equal(readFileSync(path, 'utf-8'), before);
            assert.equal(formatDatabase(p.project, { file: 'overrides.json' }), true);
            assert.deepEqual(JSON.parse(readFileSync(path, 'utf-8')), JSON.parse(before));
            assert.equal(readFileSync(path, 'utf-8'), '{\n  "5": { "X": 0 },\n  "32768": { "M": 1, "X": 1 }\n}\n');
            assert.equal(layoutDifferences(p.project.dbDir).some(r => r.file === 'overrides.json'), false);
        } finally { console.log = log; }
    });
});

describe('every writer of a database file goes through the layout table', () => {
    /** Files that write JSON with JSON.stringify(x, null, n), and why that is not a database file of a region */
    const ALLOWED: Record<string, string> = {
        'audit/audit.ts': 'the --json reports of audit',
        'census/census.ts': 'the spec census writes for blocks',
        'metrics/metrics.ts': 'the metrics report',
        'metrics/review.ts': 'notes/reviews.json, a record of reviews, not read by the extractor',
        'metrics/inline-tables.ts': 'notes/inlineTables.json, renamed by names and blocks, not read by the extractor',
        'metrics/trace.ts': 'the trace report',
        'metrics/bundles.ts': 'the --json report of bundles',
        'port/port.ts': 'the specs and report of port',
        'json/json-edit.ts': 'a value below the depth its layout puts on one line, in the indent of the file',
        'blocks/rebuild-errors.ts': 'the --errors report of blocks',
        'lib/json-layout.ts': 'a `keep` file (stringTypes.json) without a text to keep',
        'lib/notes-common.ts': 'the `strings` layout itself (serializeJson)',
    };
    const src = join(import.meta.dirname, '..', 'src');
    const files: string[] = [];
    const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.ts')) files.push(p); } };
    walk(src);
    test('no other file of src/ writes JSON with JSON.stringify(x, null, n)', () => {
        const found = files.filter(f => /JSON\.stringify\([^;]*?,\s*null\s*,/.test(readFileSync(f, 'utf-8')))
            .map(f => f.slice(src.length + 1).replace(/\\/g, '/'));
        assert.deepEqual(found.filter(f => !Object.hasOwn(ALLOWED, f)), [], 'write a database file with writeDatabase (json/json-format.ts)');
    });
});
