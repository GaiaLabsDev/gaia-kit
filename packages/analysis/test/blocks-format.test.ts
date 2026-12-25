// The formats `blocks` reads and writes: one-part blocks, files.json layouts, type names with a bank suffix.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBlocks, planBlocks, writeBlocks, serializeBlocks, serializeFiles } from '../src/blocks/blocks-edit.ts';
import { TYPE_NAME } from '../src/blocks/database-edit.ts';
import { makeProject, writeJson } from './helpers.ts';

const known = (b: any) => new Set(Object.values<any>(b).flatMap(m => Object.keys(m)));

describe('one-part blocks', () => {
    const text = JSON.stringify({
        g: {
            a: { start: 0, end: 4, type: 'Code', scene: 's', movable: true },
            b: { movable: false, parts: { b: { start: 4, end: 8 }, b2: { start: 8, end: 9 } } },
        },
    }, null, 2) + '\n';

    test('are read as a block with one part named after it', () => {
        const { blocks, flat } = normalizeBlocks(JSON.parse(text));
        assert.deepEqual(blocks.g.a, { scene: 's', movable: true, parts: { a: { start: 0, end: 4, type: 'Code' } } });
        assert.deepEqual([...flat.keys()], ['a']);
    });

    test('are written back as they were, in the file\'s own layout', () => {
        const { blocks, flat } = normalizeBlocks(JSON.parse(text));
        assert.equal(writeBlocks(blocks, flat, known(blocks), text), text);
    });

    test('a new one-part block takes the short form where the file uses it', () => {
        const { blocks, flat } = normalizeBlocks(JSON.parse(text));
        const k = known(blocks);
        blocks.g.c = { parts: { c: { start: 9, end: 10, type: 'Binary' } } };
        assert.deepEqual(JSON.parse(writeBlocks(blocks, flat, k, text)).g.c, { start: 9, end: 10, type: 'Binary' });
    });

    test('a file in the canonical layout keeps it', () => {
        const canon = serializeBlocks({ g: { b: { movable: true, parts: { p: { start: 0, end: 2 } } } } } as any);
        const { blocks, flat } = normalizeBlocks(JSON.parse(canon));
        assert.equal(writeBlocks(blocks, flat, known(blocks), canon), canon);
    });
});

describe('files.json layout', () => {
    for (const [what, text] of [
        ['compact entries, 4 spaces', '{\n    "gfx": {\n        "": {\n            "a": {"start":1,"end":2,"type":"Bitmap"},\n            "b": {"start":2,"end":3,"type":"Bitmap"}\n        }\n    }\n}\n'],
        ['spaced entries, 2 spaces', '{\n  "gfx": {\n    "s": {\n      "a": { "start": 1, "end": 2, "type": "Bitmap" }\n    }\n  }\n}\n'],
        ['groups in different styles', '{\n    "gfx": {\n        "": {\n            "a": {"start":1,"end":2}\n        }\n    },\n    "sfx": {\n      "": {\n        "b": { "start": 3, "end": 4 }\n      }\n    }\n}\n'],
        ['multi-line entries', JSON.stringify({ gfx: { '': { a: { start: 1, end: 2 } } } }, null, 4) + '\n'],
    ] as const) {
        test(`round-trips ${what}`, () => assert.equal(serializeFiles(JSON.parse(text), text), text));
    }

    test('an edited entry keeps its place and style', () => {
        const text = '{\n    "gfx": {\n        "": {\n            "a": { "start": 1, "end": 2 },\n            "b": { "start": 2, "end": 3 }\n        }\n    }\n}\n';
        const files = JSON.parse(text);
        files.gfx[''].a.end = 5;
        assert.equal(serializeFiles(files, text), text.replace('"end": 2', '"end": 5'));
    });

    test('a new group takes the style of the first', () => {
        const text = '{\n    "gfx": {\n        "": {\n            "a": {"start":1,"end":2}\n        }\n    }\n}\n';
        const files = JSON.parse(text);
        files.unused = { '': { filler: { start: 2, end: 3 } } };
        assert.equal(serializeFiles(files, text), text.replace(/\n}\n$/, ',\n    "unused": {\n        "": {\n            "filler": {"start":2,"end":3}\n        }\n    }\n}\n'));
    });
});

describe('type names', () => {
    for (const ok of ['Code', '&Code', '&Code$2', '&anim_def$C3', '&Code$$', '~Code', 'DialogString!', 'boss-reward-range', '@Binary']) {
        test(`accepts ${ok}`, () => assert.match(ok, TYPE_NAME));
    }
    for (const bad of ['', '$2', '&', 'Code$G', 'a b']) {
        test(`rejects ${JSON.stringify(bad)}`, () => assert.doesNotMatch(bad, TYPE_NAME));
    }
});

describe('blocks: file and add-block', () => {
    const plan = async (ops: unknown[], files?: unknown) => {
        const p = makeProject();
        if (files) writeJson(p.root, 'db-us/files.json', files);
        const project = { ...p.project, fileTypes: { Bitmap: {}, Palette: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };
    const files = { gfx: { '': { a: { start: 1000, end: 2000, type: 'Bitmap' } } } };

    test('a file entry is moved, added and removed', async () => {
        const r = await plan([
            { op: 'file', name: 'a', end: 1500 },
            { op: 'file', name: 'filler', group: 'unused', scene: '', start: 1500, end: 1504, type: 'Bitmap' },
        ], files);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files.gfx[''].a, { start: 1000, end: 1500, type: 'Bitmap' });
            assert.deepEqual(r.plan!.w.files.unused[''].filler, { start: 1500, end: 1504, type: 'Bitmap' });
            assert.equal(r.plan!.bootstrapOk, true);
        } finally { r.cleanup(); }
        const gone = await plan([{ op: 'file', name: 'a', remove: true }], files);
        try { assert.deepEqual(gone.errors, []); assert.equal(gone.plan!.w.files.gfx, undefined); } finally { gone.cleanup(); }
    });

    test('a file of an unknown type, or one that is not there, is refused', async () => {
        const r = await plan([{ op: 'file', name: 'b', group: 'gfx', scene: '', start: 1, end: 2, type: 'Song' }], files);
        try { assert.match(r.errors[0], /file type/); } finally { r.cleanup(); }
    });

    test('add-block adds a block of its own parts', async () => {
        const r = await plan([{ op: 'add-block', block: 'table_new', group: 'engine', parts: { table_new: { start: 80000, end: 80010, type: '&Binary' } } }]);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.blocks.engine.table_new.parts, { table_new: { start: 80000, end: 80010, type: '&Binary' } });
        } finally { r.cleanup(); }
    });

    test('add-block refuses a name that is taken', async () => {
        const r = await plan([{ op: 'add-block', block: 'alpha_block', group: 'engine', parts: { x: { start: 80000, end: 80010 } } }]);
        try { assert.equal(r.errors.length, 1); } finally { r.cleanup(); }
    });

    test('a spec with other operations does not bootstrap', async () => {
        const r = await plan([{ op: 'set', block: 'alpha_block', movable: true }]);
        try { assert.equal(r.plan?.bootstrapOk ?? false, false); } finally { r.cleanup(); }
    });
});
