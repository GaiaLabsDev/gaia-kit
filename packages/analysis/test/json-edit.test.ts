// `json`: path-addressed edits of a region's plain JSON files, in the file's own layout, and the stringTypes checks.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moduleOf } from '../src/blocks/blocks-verify.ts';
import { editText, stringSlots, applyJson, diffLines, snapshotOf, JsonEdits } from '../src/json/json-edit.ts';
import { makeProject } from './helpers.ts';

type Key = string | number;

const strings = `{
  "DialogString": {
    "delimiter": "\`",
    "layers": [
      {
        "map": [
          "a", "b", "c", "d",
          "e", " ", null, "h"
        ]
      }
    ],
    "dictionaries": {
      "kanji1": { "command": 128, "entries": ["一", "ー", "x"] }
    }
  }
}
`;

describe('json: editText', () => {
    test('replaces one value where it stands and keeps the rest of the layout', () => {
        const out = editText(strings, ['DialogString', 'dictionaries', 'kanji1', 'entries', '$1'], { set: '口' });
        assert.equal(out, strings.replace('"ー"', '"口"'));
        assert.equal(editText(strings, ['DialogString', 'layers', 0, 'map', 6], { set: 'g' }), strings.replace('null', '"g"'));
        assert.equal(editText(strings, ['DialogString', 'layers', '0', 'map', '$6'], { set: 'g' }), strings.replace('null', '"g"'));
    });

    test('adds a key at the end of its object, on its own line in a multi-line object', () => {
        const out = editText(strings, ['DialogString', 'terminator'], { set: 204 });
        assert.match(out, /"dictionaries": \{[\s\S]*?\n {4}\},\n {4}"terminator": 204\n {2}\}/);
        assert.deepEqual(JSON.parse(out).DialogString.terminator, 204);
        const one = editText(strings, ['DialogString', 'dictionaries', 'kanji1', 'base'], { set: 0 });
        assert.match(one, /"entries": \["一", "ー", "x"\], "base": 0 \}/);
    });

    test('a new key with an object value is written one key per line, in the indentation of the file (evermore-R1)', () => {
        const group = { prefix: 'po', scenes: { town: { id: 1 } } };
        assert.equal(editText('{}\n', ['podunk'], { set: group }),
            '{\n    "podunk": {\n        "prefix": "po",\n        "scenes": {\n            "town": {\n                "id": 1\n            }\n        }\n    }\n}\n');
        const two = '{\n  "a": {\n    "x": 1\n  }\n}\n';
        assert.equal(editText(two, ['b'], { set: { y: 2 } }), '{\n  "a": {\n    "x": 1\n  },\n  "b": {\n    "y": 2\n  }\n}\n');
        assert.equal(editText('{ "a": 1 }', ['b'], { set: { y: 2 } }), '{ "a": 1, "b": {"y":2} }');
    });

    test('a new key next to one-line objects is one line too (copdef.json, files.json)', () => {
        const text = '{\n  "A": {"id":0,"parts":[]},\n  "B": {"id":1,"parts":["Byte"]}\n}\n';
        assert.equal(editText(text, ['C'], { set: { id: 2, parts: ['Word'] } }), text.replace('\n}', ',\n  "C": {"id":2,"parts":["Word"]}\n}'));
    });

    test('removes a key, first, middle or last', () => {
        for (const key of ['command', 'entries']) {
            const out = editText(strings, ['DialogString', 'dictionaries', 'kanji1', key], { remove: true });
            const want = JSON.parse(strings); delete want.DialogString.dictionaries.kanji1[key];
            assert.deepEqual(JSON.parse(out), want);
        }
        const out = editText(strings, ['DialogString', 'delimiter'], { remove: true });
        assert.deepEqual(Object.keys(JSON.parse(out).DialogString), ['layers', 'dictionaries']);
    });

    test('appends at the array length, and refuses what does not fit', () => {
        assert.deepEqual(JSON.parse(editText(strings, ['DialogString', 'dictionaries', 'kanji1', 'entries', 3], { set: 'y' })).DialogString.dictionaries.kanji1.entries, ['一', 'ー', 'x', 'y']);
        assert.throws(() => editText(strings, ['DialogString', 'dictionaries', 'kanji1', 'entries', 5], { set: 'y' }), /past the end/);
        assert.throws(() => editText(strings, ['DialogString', 'dictionaries', 'kanji1', 'entries', 1], { remove: true }), /set it to null/);
        assert.throws(() => editText(strings, ['DialogString', 'nope', 'x'], { set: 1 }), /does not exist/);
        assert.throws(() => editText(strings, ['DialogString', 'layers', 'x'], { set: 1 }), /not an index/);
    });

    test('an appended element follows the rows of its array: one per line, or a new row when the last is full (rs1-R32)', () => {
        const perLine = '{\n  "m": [\n    "a",\n    "b"\n  ]\n}\n';
        assert.equal(editText(perLine, ['m', 2], { set: 'c' }), '{\n  "m": [\n    "a",\n    "b",\n    "c"\n  ]\n}\n');
        const rows = '{ "m": [\n  "a", "b",\n  "c"\n] }';
        const three = editText(rows, ['m', 3], { set: 'd' });
        assert.equal(three, '{ "m": [\n  "a", "b",\n  "c", "d"\n] }');
        assert.equal(editText(three, ['m', 4], { set: 'e' }), '{ "m": [\n  "a", "b",\n  "c", "d",\n  "e"\n] }');
        const crlf = perLine.replace(/\n/g, '\r\n');
        assert.equal(editText(crlf, ['m', 2], { set: 'c' }), '{\n  "m": [\n    "a",\n    "b",\n    "c"\n  ]\n}\n'.replace(/\n/g, '\r\n'));
    });

    test('keeps CRLF line ends', () => {
        const crlf = strings.replace(/\n/g, '\r\n');
        assert.equal(editText(crlf, ['DialogString', 'dictionaries', 'kanji1', 'entries', 1], { set: '口' }), crlf.replace('"ー"', '"口"'));
    });
});

describe('json: the scratch check', () => {
    test('a one-part block in the short form is read with its part', () => {
        const snap = snapshotOf({ blocks: { sys: { flat: { start: 10, end: 20, type: 'Code' }, long: { parts: { a: { start: 20, end: 30 } } } } }, transforms: {} } as any);
        assert.deepEqual((snap.blocks as any).sys.flat.parts, { flat: { start: 10, end: 20, type: 'Code' } });
        assert.deepEqual(Object.keys((snap.blocks as any).sys.long.parts), ['a']);
    });

    test('the scratch extract gets the short form back, so that a names file can label the first byte of the block', () => {
        const db = { blocks: { sys: { flat: { start: 10, end: 20, type: 'Code' }, long: { parts: { long: { start: 20, end: 30 } } } } }, transforms: {}, config: {} } as any;
        assert.deepEqual(moduleOf(db, snapshotOf(db)).blocks, db.blocks);
    });
});

describe('json: stringTypes', () => {
    test('slots of every character, by layer and dictionary', () => {
        const slots = stringSlots(JSON.parse(strings)).get('DialogString')!;
        assert.deepEqual(slots.get('ー'), ['kanji1[$01]']);
        assert.deepEqual(slots.get(' '), ['layers[0][$05]']);
        assert.equal(slots.has('null'), false);
    });

    const run = async (spec: unknown[], text = strings, extra: Record<string, unknown> = {}) => {
        const p = makeProject();
        writeFileSync(join(p.project.dbDir, 'stringTypes.json'), text);
        const specPath = join(p.root, 'spec.json');
        writeFileSync(specPath, JSON.stringify(spec));
        const project = { ...p.project, ...extra, loadDb: async () => ({ strings: JSON.parse(text), blocks: {}, transforms: {} }) as any };
        const saved = [console.log, console.warn, console.error];
        console.log = console.warn = console.error = () => {};
        try { return { r: await applyJson(project, specPath), text: (file = 'stringTypes') => readFileSync(join(p.project.dbDir, file + '.json'), 'utf-8'), cleanup: p.cleanup }; }
        finally { [console.log, console.warn, console.error] = saved; }
    };

    test('refuses a character mapped to two slots, and a non-string slot', async () => {
        const dup = await run([{ file: 'stringTypes', path: ['DialogString', 'dictionaries', 'kanji1', 'entries', 0], set: 'ー' }]);
        try {
            assert.equal(dup.r.ok, false);
            assert.match(dup.r.errors.join('\n'), /'ー' is mapped to kanji1\[\$00\] and kanji1\[\$01\]/);
            assert.equal(dup.text(), strings);
        } finally { dup.cleanup(); }
        const num = await run([{ file: 'stringTypes', path: ['DialogString', 'layers', 0, 'map', 0], set: 5 }]);
        try { assert.match(num.r.errors.join('\n'), /non-empty string/); } finally { num.cleanup(); }
    });

    test('refuses the files other commands own, naming the command', async () => {
        for (const [file, re] of [
            ['blocks', /npm run blocks/], ['files', /npm run blocks/], ['transforms', /npm run blocks/], ['types', /op "types"/],
            ['overrides', /op "overrides"/], ['copdef', /op "copdef"/], ['rewrites', /op "rewrites"/], ['labels', /op "labels"/],
            ['names', /npm run names/], ['aliases', /npm run names/], ['comments', /npm run merge/], ['blockNotes', /npm run merge/],
            ['config', /hand edit/], ['byteExact', /hand edit, with a reason/], ['other', /edits only stringTypes.json/],
        ] as const) {
            const t = await run([{ file, path: ['x'], set: 1 }]);
            try { assert.match(t.r.errors.join('\n'), re, file); } finally { t.cleanup(); }
        }
    });

    test('refuses a file outside the region folder', async () => {
        for (const file of ['../us/stringTypes', 'regions/us/stringTypes', '..\\stringTypes', '/etc/stringTypes', 'notes/x']) {
            const t = await run([{ file, path: ['DialogString'], set: {} }]);
            try { assert.match(t.r.errors.join('\n'), /without folder/, file); } finally { t.cleanup(); }
        }
    });

    test('refuses bad operations', async () => {
        for (const [op, re] of [
            [{ file: 'stringTypes', path: ['DialogString'], set: {}, remove: true }, /either 'set'/],
            [{ file: 'stringTypes', path: ['DialogString'] }, /either 'set'/],
            [{ file: 'stringTypes', path: ['DialogString'], remove: false }, /'remove' must be true/],
            [{ file: 'stringTypes', path: ['DialogString'], value: 1 }, /unknown key/],
            [{ file: 'stringTypes', path: [], set: 1 }, /non-empty array/],
            [{ op: 'json', file: 'stringTypes', path: ['DialogString'], set: {} }, /belongs to a blocks spec/],
        ] as const) {
            const t = await run([op]);
            try { assert.match(t.r.errors.join('\n'), re, JSON.stringify(op)); } finally { t.cleanup(); }
        }
    });

    test('a main region without the file starts one from {}; a region that extends another takes it from there', async () => {
        const op = { file: 'structs', path: ['record'], set: { types: ['Byte', 'Word'] } };
        const main = await run([op]);
        try {
            // not refused for the missing file: the check goes on to the rebuild (which this test project, without a ROM, cannot do)
            assert.doesNotMatch(main.r.errors.join('\n'), /of its own/);
            assert.match(main.r.errors.join('\n'), /does not extract yet/);
        } finally { main.cleanup(); }
        const child = await run([op], strings, { mainExtractedDir: 'main/extracted' });
        try { assert.match(child.r.errors.join('\n'), /no structs.json of its own; it takes it from the region it extends/); } finally { child.cleanup(); }
    });

    test('D2: a note on a file type is one more key, which the checks before the rebuild take', async () => {
        const p = makeProject();
        try {
            writeFileSync(join(p.project.dbDir, 'fileTypes.json'), '{\n    "Packed": { "extension": "bin", "type": "Bitmap", "compressed": true }\n}\n');
            const specPath = join(p.root, 'spec.json');
            writeFileSync(specPath, JSON.stringify([{ file: 'fileTypes', path: ['Packed', 'note'], set: 'Tiles of one room, packed with the LZ codec; the room loader unpacks them into VRAM.' }]));
            const project = { ...p.project, loadDb: async () => ({ fileTypes: {}, blocks: {}, transforms: {} }) as any };
            const saved = [console.log, console.warn, console.error];
            console.log = console.warn = console.error = () => {};
            let r;
            try { r = await applyJson(project, specPath); } finally { [console.log, console.warn, console.error] = saved; }
            // no refusal of the key: the check goes on to the rebuild, which this project without a ROM cannot do
            assert.doesNotMatch(r.errors.join('\n'), /note|shape|kind/);
            assert.match(r.errors.join('\n'), /does not extract yet/);
        } finally { p.cleanup(); }
    });

    test('refuses a slot that does not exist or a bad character', async () => {
        const slot = (k: Key, value: unknown, table: Key[] = ['dictionaries', 'kanji1', 'entries']) => ({ file: 'stringTypes', path: ['DialogString', ...table, k], set: value });
        for (const [op, re] of [
            [slot('$04', 'y'), /no such slot: the table has 3 slots \(\$00-\$2\); .*a new slot only goes at the end, index 3 \(\$03\)/],
            [slot(9, 'y', ['layers', 0, 'map']), /no such slot: the map has 8 slots/],
            [slot(8, 'a`b', ['layers', 0, 'map']), /contains the delimiter/],
            [slot('$01', ''), /non-empty string/],
            [slot('$01', 5), /non-empty string/],
            [slot('$01', 'a`b'), /contains the delimiter/],
            [{ file: 'stringTypes', path: ['DialogString', 'dictionaries', 'kanji1', 'entries', 1, 'x'], set: 'y' }, /last step of the path/],
        ] as const) {
            const t = await run([op]);
            try { assert.match(t.r.errors.join('\n'), re, JSON.stringify(op)); assert.equal(t.text(), strings); } finally { t.cleanup(); }
        }
    });

    test('appends slots at the end of a map: by index, or the whole map as a longer array (rs1-R32)', () => {
        const map = ['DialogString', 'layers', 0, 'map'];
        const edits = (spec: Record<string, unknown>[], finish = false) => {
            const p = makeProject();
            writeFileSync(join(p.project.dbDir, 'stringTypes.json'), strings);
            const e = new JsonEdits(p.project), errors: string[] = [], lines: string[] = [];
            try {
                for (const op of spec) lines.push(...e.apply(op, 'op', errors));
                if (finish) e.finish(errors, []);
                return { errors, lines, after: e.writes()[0]?.[2] };
            } finally { p.cleanup(); }
        };
        const want = strings.replace('"e", " ", null, "h"\n', '"e", " ", null, "h",\n          "\\"", "2"\n');
        const byIndex = edits([{ file: 'stringTypes', path: [...map, 8], set: '"' }, { file: 'stringTypes', path: [...map, '$09'], set: '2' }]);
        assert.deepEqual(byIndex.errors, []);
        assert.equal(byIndex.after, want);
        assert.match(byIndex.lines.join('\n'), /map\[8\]: \(none\) -> "\\""/);
        const whole = edits([{ file: 'stringTypes', path: map, set: ['a', 'b', 'c', 'd', 'e', ' ', null, 'h', '"', '2'] }]);
        assert.deepEqual(whole.errors, []);
        assert.equal(whole.after, want);
        assert.equal(whole.lines.length, 2);
        const same = edits([{ file: 'stringTypes', path: map, set: ['a', 'b', 'c', 'd', 'e', ' ', null, 'h'] }]);
        assert.deepEqual(same.errors, []);
        assert.equal(same.after, undefined);
        for (const [set, re] of [
            [['a', 'b', 'c', 'd', 'e', ' ', null], /not removed/],
            [['a', 'b', 'c', 'd', 'X', ' ', null, 'h', '"'], /slot \$04 would change from "e" to "X"/],
            [['a', 'b', 'c', 'd', 'e', ' ', 'h', '"', null], /slot \$06 would change from null to "h"/],
            [['a', 'b', 'c', 'd', 'e', ' ', null, 'h', 5], /new slot \$08: a character slot takes a non-empty string/],
            [['a', 'b', 'c', 'd', 'e', ' ', null, 'h', 'b'], /'b' is mapped to layers\[0\]\[\$01\] and layers\[0\]\[\$08\]/],
            ['x', /only set to a longer array/],
        ] as const) {
            const r = edits([{ file: 'stringTypes', path: map, set }], true);
            assert.match(r.errors.join('\n'), re, JSON.stringify(set));
        }
        assert.match(edits([{ file: 'stringTypes', path: map, remove: true }]).errors.join('\n'), /only set to a longer array/);
        assert.equal(edits([{ file: 'stringTypes', path: ['DialogString', 'dictionaries', 'kanji1', 'entries'], set: ['一', 'ー', 'x', '口'] }]).after,
            strings.replace('["一", "ー", "x"]', '["一", "ー", "x", "口"]'));
    });

    test('refuses a file type with the extension of another type: the rebuild would read its files as the new one (terranigma-R21)', () => {
        const types = '{\n  "Packed": { "extension": "lzb", "type": "Binary" },\n  "PackedTilemap": { "extension": "lzs", "type": "Tilemap" }\n}\n';
        const edits = (spec: Record<string, unknown>[], text = types) => {
            const p = makeProject();
            writeFileSync(join(p.project.dbDir, 'fileTypes.json'), text);
            const e = new JsonEdits(p.project), errors: string[] = [], warnings: string[] = [];
            try { for (const op of spec) e.apply(op, 'op', errors); e.finish(errors, warnings); return { errors, warnings }; } finally { p.cleanup(); }
        };
        const shared = edits([{ file: 'fileTypes', path: ['PackedScreenMap'], set: { extension: 'lzs', type: 'Tilemap' } }]);
        assert.match(shared.errors.join('\n'), /PackedTilemap and PackedScreenMap have the same extension 'lzs': a rebuild reads every \.lzs file as PackedScreenMap/);
        assert.deepEqual(edits([{ file: 'fileTypes', path: ['PackedScreenMap'], set: { extension: 'lzq', type: 'Tilemap' } }]), { errors: [], warnings: [] });
        const before = edits([{ file: 'fileTypes', path: ['Other'], set: { extension: 'bin', type: 'Binary' } }], types.replace('"lzb"', '"lzs"'));
        assert.deepEqual(before.errors, [], 'a pair that was there before is a warning');
        assert.match(before.warnings.join('\n'), /already so before: fileTypes: Packed and PackedTilemap/);
    });

    test('refuses a change of the top-level shape', async () => {
        for (const [op, re] of [
            [{ file: 'stringTypes', path: ['DialogString'], set: 'x' }, /would change from object to value/],
            [{ file: 'stringTypes', path: ['NewString'], set: [1] }, /must be an object/],
        ] as const) {
            const t = await run([op]);
            try { assert.match(t.r.errors.join('\n'), re, JSON.stringify(op)); } finally { t.cleanup(); }
        }
    });

    test('a change that sets what is there is nothing to change', async () => {
        const t = await run([{ file: 'stringTypes', path: ['DialogString', 'dictionaries', 'kanji1', 'entries', 1], set: 'ー' }]);
        try { assert.equal(t.r.ok, true); assert.deepEqual(t.r.filesChanged, []); } finally { t.cleanup(); }
    });
});

test('json: diffLines shows the changed lines with their numbers', () => {
    assert.deepEqual(diffLines('a\nb\nc\n', 'a\nB\nc\n'), ['-2: b', '+2: B']);
});

test('json: config.json takes binaryCallTargets alone, and the scratch check reads it (demonscrest-F6)', () => {
    const p = makeProject();
    try {
        const e = new JsonEdits(p.project), errors: string[] = [];
        const lines = e.apply({ file: 'config', path: ['binaryCallTargets'], set: 'label' }, 'op 1', errors);
        assert.deepEqual(errors, []);
        assert.match(lines[0], /json config binaryCallTargets: \(none\) -> "label"/);
        assert.equal(JSON.parse(e.writes()[0][2]).binaryCallTargets, 'label');
        assert.equal(JSON.parse(e.writes()[0][2]).memoryMode, 'Hi', 'the rest of the file stays');
        const db = { blocks: {}, config: { memoryMode: 'Hi', nativeNmi: 43382 } } as any;
        const module = e.module(db);
        assert.deepEqual((module as any).config, { memoryMode: 'Hi', nativeNmi: 43382, binaryCallTargets: 'label' }, 'the loaded config with the one key');
        const extracted = moduleOf(db, { blocks: {}, transforms: {}, blockNotes: {}, module });
        assert.equal((extracted.config as any).binaryCallTargets, 'label');
        assert.equal((extracted.config as any).emitLineTracking, true);
        for (const [op, re] of [
            [{ file: 'config', path: ['memoryMode'], set: 'Lo' }, /'path' must be \["binaryCallTargets"\]: the rest of config.json is a hand edit/],
            [{ file: 'config', path: ['binaryCallTargets'], set: 'yes' }, /binaryCallTargets is "label" or "decode"/],
        ] as const) {
            const errs: string[] = [];
            new JsonEdits(p.project).apply(op, 'op', errs);
            assert.match(errs.join('\n'), re);
        }
        const back: string[] = [];
        const r = new JsonEdits(p.project);
        r.apply({ file: 'config', path: ['binaryCallTargets'], set: 'label' }, 'op 1', back);
        r.apply({ file: 'config', path: ['binaryCallTargets'], remove: true }, 'op 2', back);
        assert.deepEqual(back, []);
        assert.equal(r.size, 0, 'set and removed again: nothing to change');
    } finally { p.cleanup(); }
});
