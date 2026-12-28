/** What the dry run of blocks says about a cut that takes a label away (dkc-F6) and calls that print as hex after a change (demonscrest-F6). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { cutRenamedLabels, newCalledHex } from '../src/blocks/blocks-verify.ts';

function tree(asm: string) {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-cut-names-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'chunk.asm'), `?BANK 39\n\n-----\n\n${asm}`);
        return loadAsmTree(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a split at a referenced generated label names the label, the part and what to name it', () => {
    const before = tree('Main {\n    JSR $&code_398582 ; {0}\n    JMP $&code_398582 ; {3}\n}\n\nbinary_398500 #0102\n\ncode_398582 {\n    RTS ; {3769730}\n}\n');
    const blocks = { g: { chunk: { parts: { binary_398500: { start: 0x398500, end: 0x398582, type: '&Code' }, binary_398582: { start: 0x398582, end: 0x398600, type: 'Binary' } } } } };
    const out = cutRenamedLabels(['code_398582', 'loc_123456', 'Named'], blocks, before.refs);
    assert.equal(out.length, 1, 'only a label at the start of a part that has another name');
    assert.equal(out[0], "'code_398582' disappears: the part 'binary_398582' now starts at 398582 and 2 reference(s) use 'code_398582'. A cut at a label must keep the label's name: name the new part 'code_398582' and type it Code (a part code_X typed Binary is a name-type error of audit --sanity); give it a real name afterwards with names");
    // a data label keeps its name too, without the advice to type it Code
    const data = cutRenamedLabels(['word_398582'], blocks, []);
    assert.equal(data[0], "'word_398582' disappears: the part 'binary_398582' now starts at 398582. A cut at a label must keep the label's name: name the new part 'word_398582'; give it a real name afterwards with names");
});

test('calls that print as hex after a change, and not before, with their part and caller', () => {
    const before = tree('Main {\n    JSR $&code_001010 ; {0}\n    JSL $@binary_001020 ; {3}\n    RTS ; {7}\n}\n\nbinary_001008 #01\n\ncode_001010 {\n    RTS ; {4112}\n}\n\nbinary_001020 #60\n');
    // binaryCallTargets "label": the target the extractor read as code stays hex, with its label
    const after = tree('Main {\n    JSR $&code_001010 ; {0}\n    JSL $@binary_001020 ; {3}\n    RTS ; {7}\n}\n\nbinary_001008 #01\n\ncode_001010 #60\n\nbinary_001020 #60\n');
    const blocks = { g: { chunk: { parts: { Main: { start: 0x1000, end: 0x1008, type: 'Code' }, binary_001008: { start: 0x1008, end: 0x1030, type: 'Binary' } } } } };
    assert.deepEqual(newCalledHex(before, after, blocks), ['code_001010 in binary_001008 (JSR in Main)'], 'binary_001020 was called hex before');
    assert.deepEqual(newCalledHex(after, after, blocks), []);
});
