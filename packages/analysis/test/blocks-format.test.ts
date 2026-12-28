// The formats `blocks` reads and writes: one-part blocks, files.json layouts, type names with a bank suffix.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeCopdef } from '../src/lib/json-layout.ts';
import { normalizeBlocks, planBlocks, applyBlocks, writeBlocks, serializeBlocks, serializeFiles, fileOverlaps, fileRanges, chainErrors, mentionRewrites, labelRenames, renamedLabelValues } from '../src/blocks/blocks-edit.ts';
import { TYPE_NAME } from '../src/blocks/database-edit.ts';
import { goneIntoNewFiles, withRenames } from '../src/blocks/blocks-verify.ts';
import { makeProject, writeJson } from './helpers.ts';
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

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

    test('a plain JSON.stringify file is written in the canonical layout, as the same JSON (iog-R4)', () => {
        const { blocks, flat } = normalizeBlocks(JSON.parse(text));
        const out = writeBlocks(blocks, flat, known(blocks));
        assert.equal(out, serializeBlocks(JSON.parse(text)));
        assert.deepEqual(JSON.parse(out), JSON.parse(text));
    });

    test('a spec of no operations rewrites only the layout, and then nothing (iog-R4)', async () => {
        const p = makeProject();
        const path = join(p.project.dbDir, 'blocks.json');
        writeFileSync(path, text);
        const spec = writeJson(p.root, 'empty.json', []);
        const project = { ...p.project, fileTypes: {}, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const log = console.log, warn = console.warn; console.log = () => {}; console.warn = () => {};
        try {
            const dry = await applyBlocks(project, spec, { dryRun: true });
            assert.deepEqual([dry.ok, dry.filesChanged.length], [true, 1]);
            assert.equal(readFileSync(path, 'utf-8'), text);
            const run = await applyBlocks(project, spec);
            assert.deepEqual([run.ok, run.filesChanged.length], [true, 1]);
            const after = readFileSync(path, 'utf-8');
            assert.notEqual(after, text);
            assert.deepEqual(JSON.parse(after), JSON.parse(text));
            assert.deepEqual((await applyBlocks(project, spec)).filesChanged, []);
        } finally { console.log = log; console.warn = warn; p.cleanup(); }
    });

    test('a new one-part block takes the short form where the file uses it', () => {
        const { blocks, flat } = normalizeBlocks(JSON.parse(text));
        const k = known(blocks);
        blocks.g.c = { parts: { c: { start: 9, end: 10, type: 'Binary' } } };
        assert.deepEqual(JSON.parse(writeBlocks(blocks, flat, k)).g.c, { start: 9, end: 10, type: 'Binary' });
    });

    test('a file in the canonical layout keeps it', () => {
        const canon = serializeBlocks({ g: { b: { movable: true, parts: { p: { start: 0, end: 2 } } } } } as any);
        const { blocks, flat } = normalizeBlocks(JSON.parse(canon));
        assert.equal(writeBlocks(blocks, flat, known(blocks)), canon);
    });
});

describe('files.json and copdef.json layout', () => {
    const canon = '{\n    "gfx": {\n        "": {\n            "a": {"start":1,"end":2,"type":"Bitmap"},\n            "b": {"start":2,"end":3,"type":"Bitmap"}\n        }\n    }\n}\n';
    test('a file in the layout of iog us keeps it', () => assert.equal(serializeFiles(JSON.parse(canon), canon), canon));
    for (const [what, text] of [
        ['spaced entries, 2 spaces', '{\n  "gfx": {\n    "": {\n      "a": { "start": 1, "end": 2, "type": "Bitmap" },\n      "b": { "start": 2, "end": 3, "type": "Bitmap" }\n    }\n  }\n}\n'],
        ['multi-line entries', JSON.stringify(JSON.parse(canon), null, 2) + '\n'],
    ] as const) {
        test(`rewrites ${what} one line per file`, () => assert.equal(serializeFiles(JSON.parse(text), text), canon));
    }

    test('keys keep the order of the text, new ones follow', () => {
        const text = '{\n    "g": {\n        "": {\n            "13": {"start":3,"end":4},\n            "02": {"start":1,"end":2}\n        }\n    }\n}\n';
        const files = JSON.parse(text);
        files.g['']['1'] = { start: 5, end: 6 };
        assert.equal(serializeFiles(files, text), text.replace('{"start":1,"end":2}\n', '{"start":1,"end":2},\n            "1": {"start":5,"end":6}\n'));
    });

    test('copdef.json: one command per line, in the order of the file', () => {
        const text = '{\n  "13": {\n    "id": 19,\n    "parts": []\n  },\n  "Go": {\n    "id": 0,\n    "parts": [\n      "&Code"\n    ],\n    "halt": true\n  }\n}\n';
        const want = '{\n  "13": {"id":19,"parts":[]},\n  "Go": {"id":0,"parts":["&Code"],"halt":true}\n}\n';
        assert.equal(writeCopdef(JSON.parse(text), text), want);
        assert.equal(writeCopdef(JSON.parse(want), want), want);
        assert.equal(writeCopdef({}), '{}\n');
        const cond = { id: 12, parts: ['Word', '&Code'], conditions: [{ offset: 2, value: 64, parts: ['Word'] }, { offset: 1, value: 8, parts: [] }], halt: true };
        const withCond = '{\n  "If": {"id":12,"parts":["Word","&Code"],"conditions":[\n    {"offset":2,"value":64,"parts":["Word"]},\n    {"offset":1,"value":8,"parts":[]}\n  ],"halt":true}\n}\n';
        assert.equal(writeCopdef({ If: cond }), withCond);
        assert.equal(writeCopdef(JSON.parse(withCond), withCond), withCond);
    });
});

describe('type names', () => {
    for (const ok of ['Code', '&Code', '&Code$2', '&anim_def$C3', '&Code$$', '&unk21$*B', '~Code', 'DialogString!', 'boss-reward-range', '@Binary']) {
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
        } finally { r.cleanup(); }
        const gone = await plan([{ op: 'file', name: 'a', remove: true }], files);
        try { assert.deepEqual(gone.errors, []); assert.equal(gone.plan!.w.files.gfx, undefined); } finally { gone.cleanup(); }
    });

    test('to-file makes the part note the block note of the file, and keeps it through a rename (terranigma-R13)', async () => {
        const p = makeProject();
        const blocks = JSON.parse(readFileSync(join(p.root, 'db-us/blocks.json'), 'utf-8'));
        blocks.engine.blob_013880 = { start: 80000, end: 80100, type: 'Binary', scene: 'engine' };
        writeJson(p.root, 'db-us/blocks.json', blocks);
        writeJson(p.root, 'notes/partNotes/bank01.json', { blob_013880: 'Tiles of the diary.' });
        const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [], log = console.log; console.log = () => {};
        try {
            const r = await planBlocks(project, [{ op: 'to-file', part: 'blob_013880', type: 'Bitmap', group: 'gfx' }, { op: 'file', name: 'blob_013880', rename: 'diary_tiles' }], errors, warnings);
            assert.deepEqual(errors, []);
            assert.equal(r!.w.notes.get('diary_tiles'), 'Tiles of the diary.');
            assert.deepEqual([...r!.w.movedPartNotes], ['blob_013880']);
            assert.match(r!.w.log.join('\n'), /the part note of blob_013880 becomes the block note of the file/);
        } finally { console.log = log; p.cleanup(); }
    });

    test('to-file moves the block note of the block it empties to the file, or drops it when the file has one (brainlord-F11)', async () => {
        const toFile = async (partNotes: Record<string, string>) => {
            const p = makeProject();
            const blocks = JSON.parse(readFileSync(join(p.root, 'db-us/blocks.json'), 'utf-8'));
            blocks.engine.raw_013880 = { parts: { blob_013880: { start: 80000, end: 80100, type: 'Binary' } } };
            writeJson(p.root, 'db-us/blocks.json', blocks);
            writeJson(p.root, 'notes/blockNotes/bank01.json', { raw_013880: 'Raw bytes, no reader known.' });
            writeJson(p.root, 'notes/partNotes/bank01.json', partNotes);
            const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
            const errors: string[] = [], warnings: string[] = [], log = console.log; console.log = () => {};
            try {
                const r = await planBlocks(project, [{ op: 'to-file', part: 'blob_013880', type: 'Bitmap', group: 'gfx' }, { op: 'file', name: 'blob_013880', rename: 'diary_tiles' }], errors, warnings);
                assert.deepEqual(errors, []);
                return r!.w;
            } finally { console.log = log; p.cleanup(); }
        };
        const moved = await toFile({});
        assert.equal(moved.notes.has('raw_013880'), false);
        assert.equal(moved.notes.get('diary_tiles'), 'Raw bytes, no reader known.');
        assert.match(moved.log.join('\n'), /note {5}the block note of raw_013880, now empty and removed, becomes the block note of the file blob_013880/);
        const dropped = await toFile({ blob_013880: 'Tiles of the diary.' });
        assert.equal(dropped.notes.has('raw_013880'), false);
        assert.equal(dropped.notes.get('diary_tiles'), 'Tiles of the diary.');
        assert.match(dropped.log.join('\n'), /!note {4}the block note of raw_013880, now empty and removed, is dropped: the file blob_013880 has a note already\. Fold in what it still says: "Raw bytes, no reader known\."/);
    });

    test('labels of parts that became files and were renamed in the same spec do not count as lost (harvestmoon-F7)', () => {
        const before = ['binary_140000', 'binary_14026B', 'binary_140100', 'palette_lookup', 'code_008000'];
        const after = new Set(['code_008000']);
        const referenced = new Set(['binary_140000', 'binary_140100']);
        const files = { system: { '': { palette_08: { start: 0x140000, end: 0x140200 }, palette_09: { start: 0x140200, end: 0x140400 } } } };
        const toFiles = new Set(['binary_140000', 'binary_140200']), renames = new Map([['binary_140000', 'palette_08'], ['binary_140200', 'palette_09']]);
        const r = goneIntoNewFiles(before, after, referenced, new Set(['palette_08', 'palette_09']), files, toFiles, renames);
        assert.deepEqual([...r.newFiles], ['palette_08', 'palette_09']);
        assert.deepEqual([...r.becameFiles], ['binary_140000']);
        // a generated label inside a renamed file that nothing reaches goes; one that a reference reaches, or a name of its own, still counts
        assert.deepEqual(r.dropped, ['binary_14026B']);
        const unrenamed = goneIntoNewFiles(before, after, referenced, new Set(['palette_08', 'palette_09']), files, toFiles, new Map());
        assert.deepEqual([...unrenamed.becameFiles], []);
        assert.deepEqual(unrenamed.dropped, []);
    });

    test('the file op sets and removes the base of a file, and refuses a struct of one file (iog-R5)', async () => {
        const r = await plan([{ op: 'file', name: 'a', base: 0xDA00 }, { op: 'file', name: 'b', group: 'gfx', scene: '', start: 2000, end: 2100, type: 'Bitmap', base: 0x8000 }], files);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files.gfx[''], { a: { start: 1000, end: 2000, type: 'Bitmap', base: 0xDA00 }, b: { start: 2000, end: 2100, type: 'Bitmap', base: 0x8000 } });
            assert.match(r.plan!.w.log.join('\n'), /file {5}a 1000\.\.2000 Bitmap -> 1000\.\.2000 Bitmap base \$DA00/);
        } finally { r.cleanup(); }
        const off = await plan([{ op: 'file', name: 'a', base: null, struct: null }], { gfx: { '': { a: { start: 1000, end: 2000, type: 'Bitmap', base: 0xDA00, struct: '&sprite-set' } } } });
        try { assert.deepEqual(off.errors, []); assert.deepEqual(off.plan!.w.files.gfx[''].a, { start: 1000, end: 2000, type: 'Bitmap' }); } finally { off.cleanup(); }
        for (const [op, message] of [
            [{ op: 'file', name: 'a', base: -1 }, /'base' must be an address from 0 to 16777215 \(0xFFFFFF\) or null/],
            [{ op: 'file', name: 'a', base: '0xDA00' }, /'base' must be an address/],
            [{ op: 'file', name: 'a', struct: '&sprite-set' }, /'struct' goes on the file type, not on one file/],
        ] as [unknown, RegExp][]) {
            const q = await plan([op], files);
            try { assert.match(q.errors.join('\n'), message); } finally { q.cleanup(); }
        }
    });

    test('to-file gives the new file a base of its own, and refuses a struct (iog-R5)', async () => {
        const toFile = async (ops: unknown[]) => {
            const p = makeProject();
            const blocks = JSON.parse(readFileSync(join(p.root, 'db-us/blocks.json'), 'utf-8'));
            blocks.engine.spriteset_npc_props = { start: 80000, end: 80832, type: 'Binary' };
            writeJson(p.root, 'db-us/blocks.json', blocks);
            const project = { ...p.project, fileTypes: { SpritemapRaw: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
            const errors: string[] = [], warnings: string[] = [], log = console.log; console.log = () => {};
            try { return { plan: await planBlocks(project, ops, errors, warnings), errors }; } finally { console.log = log; p.cleanup(); }
        };
        const r = await toFile([{ op: 'to-file', part: 'spriteset_npc_props', type: 'SpritemapRaw', group: 'tables', base: 0xDA00 }]);
        assert.deepEqual(r.errors, []);
        assert.deepEqual(r.plan!.w.files.tables[''].spriteset_npc_props, { start: 80000, end: 80832, type: 'SpritemapRaw', base: 0xDA00 });
        assert.match(r.plan!.w.log.join('\n'), /to-file {2}spriteset_npc_props \(80000\.\.80832\) -> files\.json tables\/- SpritemapRaw base \$DA00/);
        const s = await toFile([{ op: 'to-file', part: 'spriteset_npc_props', type: 'SpritemapRaw', group: 'tables', struct: '&sprite-set' }]);
        assert.match(s.errors.join('\n'), /'struct' goes on the file type, not on one file/);
        const op = (base: number) => ({ op: 'to-file', part: 'spriteset_npc_props', type: 'SpritemapRaw', group: 'tables', base });
        const again = await toFile([op(0xDA00), op(0xDA00)]);
        assert.deepEqual(again.errors, []);
        assert.match(again.plan!.w.log.join('\n'), /=to-file {2}spriteset_npc_props SpritemapRaw base \$DA00 \(already\)/);
        const other = await toFile([op(0xDA00), op(0x8000)]);
        assert.match(other.errors.join('\n'), /already a file of type SpritemapRaw base \$DA00: change it with the file operation/);
    });

    test('a file takes a new name in its place (blazer-R4)', async () => {
        const two = { gfx: { '': { a: { start: 1000, end: 2000, type: 'Bitmap' }, b: { start: 2000, end: 2100, type: 'Bitmap' } } } };
        const r = await plan([{ op: 'file', name: 'a', rename: 'title_logo' }], two);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(Object.keys(r.plan!.w.files.gfx['']), ['title_logo', 'b']);
            assert.deepEqual([...r.plan!.w.partRenames], [['a', 'title_logo']]);
        } finally { r.cleanup(); }
        for (const [ops, message] of [
            [[{ op: 'file', name: 'a', rename: 'b' }], /already the name of a file, block or part/],
            [[{ op: 'file', name: 'a', rename: 'c', end: 1500 }], /comes alone/],
            [[{ op: 'file', name: 'x', rename: 'c' }], /does not exist/],
        ] as [unknown[], RegExp][]) {
            const q = await plan(ops, two);
            try { assert.match(q.errors.join('\n'), message); } finally { q.cleanup(); }
        }
    });

    test('a file rename gives labels.json values that name the file the new name, for the verification too (terranigma-R18)', async () => {
        const two = { gfx: { '': { a: { start: 1000, end: 2000, type: 'Bitmap' }, b: { start: 2000, end: 2100, type: 'Bitmap' } } } };
        const r = await plan([{ op: 'file', name: 'a', rename: 'title_logo' }], two);
        try {
            assert.deepEqual(r.errors, []);
            const renames = labelRenames(r.plan!.w);
            assert.deepEqual([...renames], [['a', 'title_logo']]);
            const labels = { 10: '&a+2420', 11: '^a', 12: '*a', 13: '&ab+4', 14: '&b', 15: '$C3' };
            assert.deepEqual(renamedLabelValues(labels, renames), { 10: '&title_logo+2420', 11: '^title_logo', 12: '*title_logo', 13: '&ab+4', 14: '&b', 15: '$C3' });
            assert.equal(renamedLabelValues({ 14: '&b' }, renames), null);
            assert.equal(renamedLabelValues(labels, new Map()), null);
        } finally { r.cleanup(); }
    });

    test('a comment that names a renamed file is no text change (blazer-R4)', () => {
        // the extract after the spec reads the comment from disk, where it still has the old name; the one before, with
        // the renames applied, has the new name in the operand and in the comment
        const renames = new Map([['graphics_04D000', 'shared_sprite_tiles']]);
        const before = new Map([['LoadBootGraphicsBuffers', 'LDA #$&graphics_04D000+2 ; {160244} graphics_04D000: $2000 bytes, the same way']]);
        const after = new Map([['LoadBootGraphicsBuffers', 'LDA #$&shared_sprite_tiles+2 ; {160244} graphics_04D000: $2000 bytes, the same way']]);
        const tb = withRenames(before, renames), ta = withRenames(after, renames);
        assert.equal(ta.get('LoadBootGraphicsBuffers'), tb.get('LoadBootGraphicsBuffers'));
        assert.equal(tb.get('LoadBootGraphicsBuffers'), 'LDA #$&shared_sprite_tiles+2 ; {160244} shared_sprite_tiles: $2000 bytes, the same way');
        // a label named after the old name takes the new one; another name that only contains it stays
        assert.deepEqual([...withRenames(new Map([['graphics_04D000', 'x graphics_04D000_end']]), renames)], [['shared_sprite_tiles', 'x graphics_04D000_end']]);
        // a real change of the text still differs
        const changed = withRenames(new Map([['LoadBootGraphicsBuffers', 'LDA #$&shared_sprite_tiles+4 ; {160244} graphics_04D000: $2000 bytes, the same way']]), renames);
        assert.notEqual(changed.get('LoadBootGraphicsBuffers'), tb.get('LoadBootGraphicsBuffers'));
        assert.equal(withRenames(before, new Map()), before);
    });

    test('a rename after other file operations keeps them, also in the text that is written (rs1-R19)', async () => {
        const two = { gfx: { '': { a: { start: 1000, end: 2000, type: 'Bitmap' }, b: { start: 2000, end: 2100, type: 'Bitmap' } } } };
        const r = await plan([{ op: 'file', name: 'b', remove: true }, { op: 'file', name: 'a', end: 2100 }, { op: 'file', name: 'a', rename: 'title_logo' }], two);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files, { gfx: { '': { title_logo: { start: 1000, end: 2100, type: 'Bitmap' } } } });
            // the mentions of the old name are rewritten in the text the spec writes, not in the text on disk
            const { filesJsonPath, filesText, w } = r.plan!;
            const doc = join(dirname(filesJsonPath), 'notes.md');
            writeFileSync(doc, 'a and b\n');
            const writes = new Map([[filesJsonPath, serializeFiles(w.files, filesText)]]);
            const changed = mentionRewrites([filesJsonPath, doc], new Map([['a', 'title_logo']]), writes);
            assert.deepEqual(changed, [doc]);
            assert.deepEqual(JSON.parse(writes.get(filesJsonPath)!), w.files);
            assert.equal(writes.get(doc), 'title_logo and b\n');
        } finally { r.cleanup(); }
    });

    test('a file rename is refused when names/ names its first byte with the old name (rs1-R19)', async () => {
        const p = makeProject();
        writeJson(p.root, 'db-us/files.json', files);
        writeJson(p.root, 'db-us/names/bank00.json', { 1000: 'a' });
        const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [], log = console.log; console.log = () => {};
        try {
            await planBlocks(project, [{ op: 'file', name: 'a', rename: 'title_logo' }], errors, warnings);
            assert.match(errors.join('\n'), /names\/bank00\.json names its first byte 'a' \(1000\).*rename it with names instead \(\{ "address": 1000, "old": "a", "new": "title_logo" \}\)/);
        } finally { console.log = log; p.cleanup(); }
    });

    test('a file of an unknown type, or one that is not there, is refused', async () => {
        const r = await plan([{ op: 'file', name: 'b', group: 'gfx', scene: '', start: 1, end: 2, type: 'Song' }], files);
        try { assert.match(r.errors[0], /file type/); } finally { r.cleanup(); }
    });

    test('a file type that an earlier json operation adds counts, a later one does not', async () => {
        const typeOp = { op: 'json', file: 'fileTypes', path: ['Song'], set: { extension: 'bgm', type: 'Binary' } };
        const add = { op: 'file', name: 'b', group: 'gfx', scene: '', start: 1, end: 2, type: 'Song' };
        const withTypes = async (ops: unknown[]) => {
            const p = makeProject();
            writeJson(p.root, 'db-us/files.json', files);
            writeJson(p.root, 'db-us/fileTypes.json', { Bitmap: { extension: 'bmp', type: 'Binary' } });
            const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
            const errors: string[] = [], warnings: string[] = [];
            const log = console.log; console.log = () => {};
            try { return { plan: await planBlocks(project, ops, errors, warnings), errors, cleanup: p.cleanup }; }
            finally { console.log = log; }
        };
        const r = await withTypes([typeOp, add]);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files.gfx[''].b, { start: 1, end: 2, type: 'Song' });
        } finally { r.cleanup(); }
        const late = await withTypes([add, typeOp]);
        try { assert.match(late.errors[0], /or one that an earlier json operation adds/); } finally { late.cleanup(); }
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
});

describe('chains', () => {
    // IoG JP sfx: size-prefixed records a loader walks from $C5:0000, in the lower halves of banks (sfx13 is split)
    const sfx = (extra: object = {}) => ({ sfx: { '': {
        sfx12: { start: 352000, end: 357364, type: 'Sound', ...extra },
        sfx13: { start: 357364, end: 395201, type: 'Sound', split: true, ...extra },
        sfx14: { start: 395201, end: 396000, type: 'Sound', ...extra },
    } } });
    const plan = async (ops: unknown[], files: unknown) => {
        const p = makeProject();
        writeJson(p.root, 'db-us/files.json', files);
        const project = { ...p.project, fileTypes: { Sound: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };

    test('the file op sets and removes chain and upper', async () => {
        const r = await plan([
            { op: 'file', name: 'sfx12', chain: 'sfx', upper: false },
            { op: 'file', name: 'sfx13', chain: 'sfx', upper: false },
            { op: 'file', name: 'sfx14', chain: 'sfx', upper: false },
        ], sfx());
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files.sfx[''].sfx13, { start: 357364, end: 395201, type: 'Sound', split: true, upper: false, chain: 'sfx' });
            assert.deepEqual(chainErrors(r.plan!.w.files, 16), []);
        } finally { r.cleanup(); }
        const off = await plan([{ op: 'file', name: 'sfx13', chain: null, upper: null }], sfx({ chain: 'sfx', upper: false }));
        try { assert.deepEqual(off.errors, []); assert.deepEqual(off.plan!.w.files.sfx[''].sfx13, { start: 357364, end: 395201, type: 'Sound', split: true }); } finally { off.cleanup(); }
    });

    test('the file op adds a split record across a bank, and sets and removes split (terranigma-R11)', async () => {
        const add = { op: 'file', name: 'sfx15', group: 'sfx', start: 396000, end: 460768, type: 'Sound', split: true, chain: 'sfx', upper: false };
        const r = await plan([add], sfx({ chain: 'sfx', upper: false }));
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.files.sfx[''].sfx15, { start: 396000, end: 460768, type: 'Sound', upper: false, split: true, chain: 'sfx' });
            assert.deepEqual(fileRanges(r.plan!.w.files.sfx[''].sfx15), [[396000, 425984], [458752, 460768]]);
            assert.deepEqual(chainErrors(r.plan!.w.files, 16), []);
        } finally { r.cleanup(); }
        const off = await plan([{ op: 'file', name: 'sfx13', split: null }], sfx());
        try { assert.deepEqual(off.errors, []); assert.equal('split' in off.plan!.w.files.sfx[''].sfx13, false); } finally { off.cleanup(); }
        const bad = await plan([{ op: 'file', name: 'sfx12', split: false }], sfx());
        try { assert.match(bad.errors[0], /'split' must be true or null/); } finally { bad.cleanup(); }
    });

    test('the file op sets and removes sameBank (terranigma-R12)', async () => {
        const r = await plan([{ op: 'file', name: 'sfx12', sameBank: 'sound_engine', upper: true }], sfx());
        try { assert.deepEqual(r.errors, []); assert.deepEqual(r.plan!.w.files.sfx[''].sfx12, { start: 352000, end: 357364, type: 'Sound', upper: true, sameBank: 'sound_engine' }); } finally { r.cleanup(); }
        const off = await plan([{ op: 'file', name: 'sfx12', sameBank: null }], sfx({ sameBank: 'sound_engine' }));
        try { assert.deepEqual(off.errors, []); assert.equal('sameBank' in off.plan!.w.files.sfx[''].sfx12, false); } finally { off.cleanup(); }
        const bad = await plan([{ op: 'file', name: 'sfx12', sameBank: true }], sfx());
        try { assert.match(bad.errors[0], /'sameBank' must be/); } finally { bad.cleanup(); }
    });

    test('a file already in its chain is left as it is', async () => {
        const r = await plan([{ op: 'file', name: 'sfx12', chain: 'sfx', upper: false }], sfx({ chain: 'sfx', upper: false }));
        try { assert.deepEqual(r.errors, []); assert.equal(r.plan!.w.changed, false); } finally { r.cleanup(); }
    });

    test('the file op sets, turns off and removes a view', async () => {
        const view = { codec: 'snes-planar', bpp: 2 };
        const r = await plan([{ op: 'file', name: 'sfx12', view }, { op: 'file', name: 'sfx13', view: false }], sfx());
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual([r.plan!.w.files.sfx[''].sfx12.view, r.plan!.w.files.sfx[''].sfx13.view], [view, false]);
        } finally { r.cleanup(); }
        const off = await plan([{ op: 'file', name: 'sfx12', view: null }], sfx({ view }));
        try { assert.deepEqual(off.errors, []); assert.equal('view' in off.plan!.w.files.sfx[''].sfx12, false); } finally { off.cleanup(); }
        const bad = await plan([{ op: 'file', name: 'sfx12', view: { bpp: 2 } }], sfx());
        try { assert.match(bad.errors[0], /'view' must be/); } finally { bad.cleanup(); }
    });

    test('a chain or upper of the wrong kind is refused', async () => {
        const r = await plan([{ op: 'file', name: 'sfx12', chain: 'not a name' }], sfx());
        try { assert.match(r.errors[0], /'chain' must be/); } finally { r.cleanup(); }
        const u = await plan([{ op: 'file', name: 'sfx12', upper: 1 }], sfx());
        try { assert.match(u.errors[0], /'upper' must be/); } finally { u.cleanup(); }
    });

    test('chained files lie back to back, in one half of a bank', () => {
        assert.deepEqual(chainErrors(sfx({ chain: 'sfx', upper: false }) as any, 16), []);
        const gap = sfx({ chain: 'sfx' }) as any; gap.sfx[''].sfx14.start = 395300;
        assert.match(chainErrors(gap, 16)[0], /'sfx14' .* does not start where 'sfx13'/);
        const mixed = sfx({ chain: 'sfx', upper: false }) as any; mixed.sfx[''].sfx14.upper = true;
        assert.match(chainErrors(mixed, 16).join('\n'), /do not share one 'upper'/);
        const wrongHalf = sfx({ chain: 'sfx', upper: true }) as any;
        assert.match(chainErrors(wrongHalf, 16)[0], /starts in the lower half/);
        // HiROM: a record that ends a half goes on in the same half of the next bank
        const hop = { s: { '': { a: { start: 0x10000, end: 0x18000, type: 'Sound', chain: 'c', upper: false }, b: { start: 0x20000, end: 0x20010, type: 'Sound', chain: 'c', upper: false } } } };
        assert.deepEqual(chainErrors(hop as any, 16), []);
        // files.json may group a chain's files in another order: they are checked in the order of their start (rs1-R3)
        const grouped = { a: { '': { late: { start: 0x10100, end: 0x10200, type: 'Sound', chain: 'c' } } }, b: { '': { early: { start: 0x10000, end: 0x10100, type: 'Sound', chain: 'c' } } } };
        assert.deepEqual(chainErrors(grouped as any, 15), []);
        assert.equal(chainErrors(hop as any, 15).length, 1); // LoROM runs straight on
    });
});

describe('split files', () => {
    // IoG sfx13: a sound file that holds only the halves of banks with bit 15 of its start; the parts of bank $058000 lie in the gap
    const files = { sfx: { '': { sfx13: { start: 357364, end: 395201, type: 'Sound', split: true } } } };
    const gap = { chunk_058000: { parts: { actor_def_058000: { start: 360448, end: 393144, type: 'actor-def' } } } };

    test('cover only their own half-banks', () => {
        assert.deepEqual(fileRanges(files.sfx[''].sfx13), [[357364, 360448], [393216, 395201]]);
        assert.deepEqual(fileRanges({ start: 1, end: 5 }), [[1, 5]]);
    });

    test('do not overlap the parts in their gaps', () => {
        assert.deepEqual(fileOverlaps({ g: gap } as any, files), []);
    });

    test('still overlap a part in their own range', () => {
        const inside = { b: { parts: { p: { start: 393200, end: 393220, type: 'Byte' } } } };
        assert.equal(fileOverlaps({ g: inside } as any, files).length, 1);
    });
});

describe('blocks: part', () => {
    const plan = async (ops: unknown[]) => {
        const p = makeProject();
        const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, warnings, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };

    test('changes a range and a type in place', async () => {
        const r = await plan([{ op: 'part', part: 'diary_like', start: 40010, end: 40050, type: 'actor-def' }]);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.blocks.engine.diary_like.parts.diary_like, { start: 40010, end: 40050, type: 'actor-def' });
            assert.ok(r.plan!.w.partsEdited.has('diary_like'));
        } finally { r.cleanup(); }
    });

    test('is re-appliable', async () => {
        const r = await plan([{ op: 'part', part: 'alpha_block', end: 33010 }]);
        try { assert.deepEqual(r.errors, []); assert.equal(r.plan!.w.changed, false); } finally { r.cleanup(); }
    });

    test('a cut named for another offset is flagged (terranigma-R5)', async () => {
        const r = await plan([{ op: 'split-part', part: 'diary_like', at: 40050, name: 'code_009C71' }]);
        try { assert.deepEqual(r.errors, []); assert.match(r.warnings.join('\n'), /'code_009C71' names offset 009C71 \(40049\), but 'at' is 40050 \(009C72\)/); } finally { r.cleanup(); }
        const ok = await plan([{ op: 'split-part', part: 'diary_like', at: 40050, name: 'code_009C72' }]);
        try { assert.doesNotMatch(ok.warnings.join('\n'), /names offset/); } finally { ok.cleanup(); }
    });

    test('moves a part to another block', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' },
            { op: 'part', part: 'diary_tail', end: 40060, to: 'alpha_block' },
        ]);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(Object.keys(r.plan!.w.blocks.engine.alpha_block.parts), ['alpha_block', 'diary_tail']);
            assert.deepEqual(r.plan!.w.blocks.engine.alpha_block.parts.diary_tail, { start: 40050, end: 40060, type: 'thinker-def' });
        } finally { r.cleanup(); }
    });

    test('removes a part, and the block it empties', async () => {
        const r = await plan([{ op: 'part', part: 'rename_like', remove: true }]);
        try {
            assert.deepEqual(r.errors, []);
            assert.equal(r.plan!.w.blocks.engine.rename_like, undefined);
        } finally { r.cleanup(); }
    });

    test('refuses a bad range, a bad type and an unknown part', async () => {
        for (const op of [
            { op: 'part', part: 'alpha_block', start: 33010 },
            { op: 'part', part: 'alpha_block', type: 'a b' },
            { op: 'part', part: 'nope', end: 5 },
            { op: 'part', part: 'alpha_block', remove: true, end: 3 },
        ]) {
            const r = await plan([op]);
            try { assert.equal(r.errors.length, 1, JSON.stringify(op)); } finally { r.cleanup(); }
        }
    });
});

describe('blocks: a block named like its only part', () => {
    const plan = async (ops: unknown[]) => {
        const p = makeProject();
        const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, warnings, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };
    const create = { group: 'engine', scene: 'engine' };

    test('split-part and move-part create it', async () => {
        for (const ops of [
            [{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail', to: 'diary_tail', create }],
            [{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }, { op: 'move-part', part: 'diary_tail', to: 'diary_tail', create }],
        ]) {
            const r = await plan(ops);
            try {
                assert.deepEqual(r.errors, [], JSON.stringify(ops));
                assert.deepEqual(Object.keys(r.plan!.w.blocks.engine.diary_tail.parts), ['diary_tail']);
            } finally { r.cleanup(); }
        }
    });

    test('rename gives a block the name of its only part', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail', to: 'tail_block', create },
            { op: 'rename', block: 'tail_block', to: 'diary_tail' },
        ]);
        try {
            assert.deepEqual(r.errors, []);
            assert.equal(r.plan!.w.blocks.engine.tail_block, undefined);
            assert.deepEqual(Object.keys(r.plan!.w.blocks.engine.diary_tail.parts), ['diary_tail']);
        } finally { r.cleanup(); }
    });

    test('rename takes the origin that names the block along (terranigma-R10)', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail', to: 'tail_block', create },
            { op: 'set', block: 'tail_block', origin: 'tail_block' },
            { op: 'rename', block: 'tail_block', to: 'diary_tail' },
        ]);
        try {
            assert.deepEqual(r.errors, []);
            assert.equal(r.plan!.w.blocks.engine.diary_tail.origin, 'diary_tail');
        } finally { r.cleanup(); }
    });

    test('a cut at an offset that rewrites.json rewrites warns with the operation that removes it (rs1-R17)', async () => {
        const r = await plan([{ op: 'rewrites', set: { '40050': 40000 } }, { op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }]);
        try {
            assert.deepEqual(r.errors, []);
            assert.match(r.warnings.join('\n'), /references to 'diary_tail' do not print its name: add \{ "op": "rewrites", "set": \{ "40050": null \} \}/);
        } finally { r.cleanup(); }
        const clean = await plan([{ op: 'rewrites', set: { '40052': 40000 } }, { op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }]);
        try { assert.doesNotMatch(clean.warnings.join('\n'), /rewrites/); } finally { clean.cleanup(); }
    });

    test('a type change gives a part with a generated name the generated name of its new type (terranigma-R8)', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'binary_009C72' },
            { op: 'type', part: 'binary_009C72', type: 'Code' },
            { op: 'split-part', part: 'code_009C72', at: 40060, name: 'binary_009C7C' },
            { op: 'part', part: 'binary_009C7C', type: 'Code' },
            { op: 'type', part: 'binary_009C7C', type: 'Code' },
        ]);
        try {
            assert.deepEqual(r.errors, []);
            const parts = Object.values<any>(r.plan!.w.blocks.engine).flatMap(b => Object.keys(b.parts));
            assert.ok(parts.includes('code_009C72') && !parts.includes('binary_009C72'));
            // a part already Code takes its name with a type operation of the same type
            assert.ok(parts.includes('code_009C7C') && !parts.includes('binary_009C7C'));
            assert.deepEqual([...r.plan!.w.partRenames], [['binary_009C72', 'code_009C72'], ['binary_009C7C', 'code_009C7C']]);
        } finally { r.cleanup(); }
    });

    test('a part that an earlier operation renamed is refused with that operation and its new name (iog-F4)', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'binary_009C72' },
            { op: 'type', part: 'binary_009C72', type: 'Code' },
            { op: 'split-part', part: 'binary_009C72', at: 40060, name: 'binary_009C7C' },
        ]);
        try {
            assert.deepEqual(r.errors, ["operation #3: part 'binary_009C72' does not exist: operation #2 renamed it 'code_009C72'; use 'code_009C72' after that operation"]);
        } finally { r.cleanup(); }
        const chain = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'binary_009C72' },
            { op: 'type', part: 'binary_009C72', type: 'Text' },
            { op: 'type', part: 'text_009C72', type: 'actor-header' },
            { op: 'type', part: 'binary_009C72', type: 'Code' },
        ]);
        try {
            assert.match(chain.errors.join('\n'), /part 'binary_009C72' does not exist: operation #2 renamed it 'text_009C72', then operation #3 renamed it 'actor_header_009C72'; use 'actor_header_009C72'/);
        } finally { chain.cleanup(); }
        const unknown = await plan([{ op: 'type', part: 'no_such_part', type: 'Code' }]);
        try { assert.deepEqual(unknown.errors, ["operation #1: part 'no_such_part' does not exist"]); } finally { unknown.cleanup(); }
    });

    test('every type has its generated name: a type change, and generated-names for parts typed long ago (terranigma-R14)', async () => {
        const r = await plan([
            { op: 'split-part', part: 'diary_like', at: 40050, name: 'binary_009C72' },
            { op: 'split-part', part: 'binary_009C72', at: 40060, name: 'binary_009C7C' },
            { op: 'split-part', part: 'binary_009C7C', at: 40070, name: 'loc_009C86' },
            { op: 'type', part: 'binary_009C72', type: 'Text' },
            { op: 'type', part: 'text_009C72', type: 'actor-header' },
            { op: 'generated-names' },
        ]);
        try {
            assert.deepEqual(r.errors, []);
            const parts = Object.values<any>(r.plan!.w.blocks.engine).flatMap(b => Object.keys(b.parts));
            assert.ok(parts.includes('actor_header_009C72'), 'binary_ -> text_ -> actor_header_, as the type changes');
            assert.ok(parts.includes('thinker_def_009C7C') && parts.includes('thinker_def_009C86'), 'split parts keep the type of diary_like');
            assert.ok(parts.includes('diary_like'), 'a name of its own stays');
            assert.match(r.plan!.w.log.join('\n'), /2 part\(s\) took the generated name of their type/);
        } finally { r.cleanup(); }
    });

    test('other clashes are still refused', async () => {
        for (const [ops, message] of [
            // the part is in another block
            [[{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }, { op: 'rename', block: 'beta_block', to: 'diary_tail' }], /'diary_tail' is already the name of a part$/],
            // the block has other parts too
            [[{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }, { op: 'rename', block: 'diary_like', to: 'diary_tail' }], /of 'diary_like', which has other parts too/],
            // a new block of two parts
            [[{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail' }, { op: 'split-part', part: 'diary_tail', at: 40070, name: 'diary_end' },
                { op: 'move-part', parts: ['diary_tail', 'diary_end'], to: 'diary_tail', create }], /already the name of a part or a file/],
        ] as [unknown[], RegExp][]) {
            const r = await plan(ops);
            try { assert.match(r.errors.join('\n'), message, JSON.stringify(ops)); } finally { r.cleanup(); }
        }
    });

    test('such a block may get more parts, as gaia-core reads it either way', async () => {
        const r = await plan([{ op: 'split-part', part: 'diary_like', at: 40050, name: 'diary_tail', to: 'alpha_block' }]);
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(Object.keys(r.plan!.w.blocks.engine.alpha_block.parts), ['alpha_block', 'diary_tail']);
        } finally { r.cleanup(); }
    });
});

describe('blocks: set origin', () => {
    const plan = async (ops: unknown[]) => {
        const p = makeProject();
        const project = { ...p.project, fileTypes: { Bitmap: {} }, loadDb: async () => ({ types: {}, overrides: {}, copdef: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };

    test('sets and removes the origin of a block, never together with base (rs1-R3)', async () => {
        const r = await plan([{ op: 'set', block: 'diary_like', origin: 'alpha_block' }]);
        try { assert.deepEqual(r.errors, []); assert.equal(r.plan!.w.blocks.engine.diary_like.origin, 'alpha_block'); } finally { r.cleanup(); }
        const both = await plan([{ op: 'set', block: 'diary_like', origin: 'alpha_block', base: 4 }]);
        try { assert.match(both.errors.join('\n'), /'base' or 'origin', not both/); } finally { both.cleanup(); }
        const bad = await plan([{ op: 'set', block: 'diary_like', origin: 4 }]);
        try { assert.match(bad.errors.join('\n'), /'origin' must be the name/); } finally { bad.cleanup(); }
    });
});

describe('blocks: json operations', () => {
    test('are checked like the json command', async () => {
        const p = makeProject();
        writeFileSync(join(p.project.dbDir, 'stringTypes.json'), '{\n  "S": { "layers": [ { "map": ["a", "b"] } ] }\n}\n');
        const project = { ...p.project, fileTypes: {}, loadDb: async () => ({ types: {}, overrides: {}, copdef: {}, rewrites: {}, labels: {}, strings: {} }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try {
            const ok = await planBlocks(project, [{ op: 'json', file: 'stringTypes', path: ['S', 'layers', 0, 'map', 1], set: 'c' }], errors, warnings);
            assert.deepEqual(errors, []);
            assert.equal(ok!.w.json.size, 1);
            assert.deepEqual((ok!.w.json.module({} as any) as any).strings.S.layers[0].map, ['a', 'c']);
            const dup = await planBlocks(project, [{ op: 'json', file: 'stringTypes', path: ['S', 'layers', 0, 'map', 1], set: 'a' }], errors, warnings);
            assert.equal(dup, null);
            assert.match(errors.join('\n'), /'a' is mapped to layers\[0\]\[\$00\] and layers\[0\]\[\$01\]/);
            errors.length = 0;
            assert.equal(await planBlocks(project, [{ op: 'json', file: 'types', path: ['1'], set: 'Code' }], errors, warnings), null);
            assert.match(errors.join('\n'), /op "types"/);
        } finally { console.log = log; p.cleanup(); }
    });
});

describe('blocks: rewrites and labels', () => {
    const plan = async (ops: unknown[], db: Record<string, unknown> = {}) => {
        const p = makeProject();
        const project = { ...p.project, fileTypes: {}, loadDb: async () => ({ types: {}, overrides: {}, copdef: {}, rewrites: {}, labels: {}, ...db }) as any };
        const errors: string[] = [], warnings: string[] = [];
        const log = console.log; console.log = () => {};
        try { return { plan: await planBlocks(project, ops, errors, warnings), errors, cleanup: p.cleanup }; }
        finally { console.log = log; }
    };

    test('set, change and remove entries', async () => {
        const r = await plan([
            { op: 'rewrites', set: { '575459': 575426, '100': null } },
            { op: 'labels', set: { '34587': '$3', '33888': '' } },
        ], { rewrites: { '100': 90 } });
        try {
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.plan!.w.database.after('rewrites'), { '575459': 575426 });
            assert.deepEqual(r.plan!.w.database.after('labels'), { '34587': '$3', '33888': '' });
        } finally { r.cleanup(); }
    });

    test('are re-appliable', async () => {
        const r = await plan([{ op: 'rewrites', set: { '10': 8 } }], { rewrites: { '10': 8 } });
        try { assert.deepEqual(r.errors, []); assert.equal(r.plan!.w.database.size, 0); } finally { r.cleanup(); }
    });

    test('refuse bad keys and values', async () => {
        for (const op of [
            { op: 'rewrites', set: { '10': '8' } },
            { op: 'rewrites', set: { '10': 10 } },
            { op: 'rewrites', set: { 'x': 8 } },
            { op: 'labels', set: { '10': 3 } },
        ]) {
            const r = await plan([op]);
            try { assert.equal(r.errors.length, 1, JSON.stringify(op)); } finally { r.cleanup(); }
        }
    });

    test('are written sorted, in the file\'s indent, and create a missing file', async () => {
        const r = await plan([{ op: 'rewrites', set: { '20': 10, '5': 1 } }]);
        try {
            const writes = [...r.plan!.w.database.writes()];
            assert.equal(writes.length, 1);
            assert.match(writes[0][0], /rewrites\.json$/);
            assert.equal(writes[0][1], '{\n  "5": 1,\n  "20": 10\n}\n');
        } finally { r.cleanup(); }
    });
});
