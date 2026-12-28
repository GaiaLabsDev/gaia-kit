/** What the dry run of blocks says about a cut that takes a label away (dkc-F6). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { cutRenamedLabels } from '../src/blocks/blocks-verify.ts';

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

