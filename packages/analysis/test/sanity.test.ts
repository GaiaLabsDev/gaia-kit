/** The sanity checks of `audit --sanity`, and what the census leaves out of its types. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { mapSanity, printSanity, reachesCode } from '../src/audit/sanity.ts';
import { noteAddresses, unusedAddresses } from '../src/audit/note-addresses.ts';
import type { SanityInput, SanityPart } from '../src/audit/sanity.ts';
import { DatabaseEdits } from '../src/blocks/database-edit.ts';
import { makeProject } from './helpers.ts';

const part = (name: string, start: number, end: number, type: string): SanityPart => ({ name, block: 'chunk', start, end, type });

function sanity(asm: string, parts: SanityPart[], more: Partial<SanityInput> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-sanity-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'chunk.asm'), `?BANK 00\n\n-----\n\n${asm}`);
        return mapSanity({ tree: loadAsmTree(dir), parts, types: {}, structs: {}, ownStructs: [], offsets: new Map(parts.map(p => [p.name, p.start])), explained: () => false, ...more });
    } finally { rmSync(dir, { recursive: true, force: true }); }
}
const hits = (r: ReturnType<typeof mapSanity>, id: string) => r.checks.find(c => c.id === id)!.hits.map(h => h.at);

test('code that types.json hides, and a call into hex', () => {
    const r = sanity('Main {\n    JSR $&code_000010  ; {0}\n    LDA $&binary_000020, X ; {3}\n    JMP ($&binary_000020) ; {6}\n    RTS ; {9}\n}\n\ncode_000010 #A90160\n\nbinary_000020 #0102\n',
        [part('Main', 0, 16, 'Code'), part('code_000010', 16, 32, 'Code'), part('binary_000020', 32, 34, 'Binary')], { types: { 16: 'Binary' } });
    assert.deepEqual(hits(r, 'hidden-code'), [16]);
    assert.deepEqual(hits(r, 'called-hex'), [16], 'a read and a jump through a table are no calls of it');
    assert.equal(r.binaryBytes, 2);
});

test('a typed data part with a Binary entry of types.json at its start prints as hex', () => {
    const r = sanity('Main {\n    RTS ; {0}\n}\n\ntext_000010 #48656C6C6F\n', [part('Main', 0, 16, 'Code'), part('text_000010', 16, 21, 'Text'), part('raw_000020', 32, 34, 'Binary')], { types: { 16: 'Binary', 32: 'Binary' } });
    assert.deepEqual(hits(r, 'hidden-type'), [16]);
    assert.deepEqual(hits(r, 'hidden-code'), []);
});

test('a lone $00 byte that code branches to is a BRK trap, not called hex (evermore-R6)', () => {
    const r = sanity('Main {\n    BEQ $&binary_000004  ; {0}\n    BCS $&binary_000006  ; {2}\n}\n\nbinary_000004 #00\n\nbinary_000006 #0000\n',
        [part('Main', 0, 4, 'Code'), part('binary_000004', 4, 5, 'Binary'), part('binary_000006', 6, 8, 'Binary')]);
    assert.deepEqual(hits(r, 'called-hex'), [6]);
});

test('a Binary part between Code parts is an island; a name that contradicts its type is wrong', () => {
    const r = sanity('Main {\n    RTS ; {0}\n}\n', [part('Main', 0, 4, 'Code'), part('code_000004', 4, 8, 'Binary'), part('binary_000008', 8, 12, 'Code'), part('table', 20, 24, 'Binary'), part('After', 24, 30, 'Code')]);
    assert.deepEqual(hits(r, 'islands'), [4], 'not the one behind a gap');
    assert.deepEqual(hits(r, 'name-type'), [4, 8]);
    assert.deepEqual(hits(r, 'binary'), [4, 20]);
});

test('a table that runs on into code is wrong, unless its records hold code', () => {
    const asm = 'word_000000 [\n  #$0001   ;00\n]\n\ncode_000002 {\n    RTS ; {2}\n}\n';
    assert.deepEqual(hits(sanity(asm, [part('word_000000', 0, 40, 'Word')]), 'runs-on'), [0]);
    assert.deepEqual(hits(sanity(asm, [part('word_000000', 0, 2, 'Word'), part('code_000002', 2, 40, 'Code')]), 'runs-on'), []);
    assert.deepEqual(hits(sanity(asm, [part('word_000000', 0, 40, 'actor')], { structs: { actor: { types: ['Byte', 'Code'] } } }), 'runs-on'), []);
    assert.equal(reachesCode('&list', { list: { types: ['item'] }, item: { types: ['item', 'Word'] } }), false, 'a type that holds itself ends');
    assert.equal(reachesCode('base', { base: {}, variant: { parent: 'base', types: ['&Code'] } }), true, 'a variant counts');

    // a table of pointers to code holds addresses: code after its entries is no part of it (iog-F2)
    const table = 'DialogStringCommandTable [\n  &code_000004   ;00\n  &code_000004   ;01\n]\n\ncode_000004 {\n    RTS ; {4}\n}\n';
    assert.deepEqual(hits(sanity(table, [part('DialogStringCommandTable', 0, 40, '&Code')]), 'runs-on'), [0]);
    assert.deepEqual(hits(sanity(table, [part('DialogStringCommandTable', 0, 40, '@Code')]), 'runs-on'), [0]);
    assert.deepEqual(hits(sanity(table, [part('DialogStringCommandTable', 0, 4, '&Code'), part('code_000004', 4, 40, 'Code')]), 'runs-on'), []);
});

test('types entries that do nothing: no label, or a label only they make', () => {
    // 4 is referred to; 6 is not; 8 is not either, but it ends the code before it; nothing is at 99
    const asm = 'Main {\n    LDA $@binary_000044 ; {0}\n    RTS ; {4}\n}\n\nbinary_000040 #01\n\nbinary_000044 #02\n\nbinary_000046 #03\n\ncode_000048 {\n    RTS ; {72}\n}\n\nbinary_00004A #04\n';
    const r = sanity(asm, [part('Main', 0, 8, 'Code'), part('binary_000040', 64, 80, 'Binary')], { types: { 68: 'Binary', 70: 'Binary', 74: 'Binary', 99: 'Binary' } });
    assert.deepEqual(hits(r, 'stale-types'), [99]);
    assert.deepEqual(hits(r, 'orphan-types'), [70]);
});

test('Binary entries inside a Code part that the code before runs into, with the rest of their run (evermore-R7)', () => {
    // Main runs into 8 and on through 10; 20 follows an RTS; 30 lies in a Binary part
    const asm = 'Main {\n    LDA #$0000 ; {0}\n    STA $04 ; {3}\n}\n\nbinary_000008 #A900\n\nbinary_00000A #8D04\n\ncode_000010 {\n    RTS ; {16}\n}\n\nbinary_000014 #A900\n\ncode_000018 {\n    STA $04 ; {24}\n}\n\nbinary_00001E #01\n';
    const r = sanity(asm, [part('Main', 0, 30, 'Code'), part('binary_00001E', 30, 32, 'Binary')], { types: { 8: 'Binary', 10: 'Binary', 20: 'Binary', 30: 'Binary' } });
    assert.deepEqual(hits(r, 'binary-in-code'), [8, 10]);
});

test('the report gives a reason and a remedy for each check that found something', () => {
    const out = printSanity(sanity('Main {\n    RTS ; {0}\n}\n', [part('Main', 0, 4, 'Code'), part('code_000004', 4, 8, 'Binary')])).join('\n');
    assert.match(out, /50\.0 % of the bytes/);
    assert.equal(out.match(/Why it matters:/g)?.length, out.match(/Do:/g)?.length);
    assert.match(out, /1 {2}wrong {2}name-type/);
});

test('a range that becomes a file takes its types entries along', () => {
    const p = makeProject();
    try {
        const edits = new DatabaseEdits(p.project, { types: { 9: 'Binary', 10: 'Binary', 19: 'Word', 20: 'Binary' } } as any);
        assert.equal(edits.dropTypes(10, 20), 2);
        assert.deepEqual(edits.after('types'), { 9: 'Binary', 20: 'Binary' });
        // they count as a change of types for the checks of the regroup, as a types operation that set them to null would (harvestmoon-F7)
        assert.equal(edits.size, 2);
        edits.apply({ op: 'types', set: { 20: 'Code' } }, '#1', []);
        assert.equal(edits.size, 3);
    } finally { p.cleanup(); }
});

test('a rewrite from the first byte of a part prints its references as another label plus a distance (rs1-R17)', () => {
    const r = sanity('Main {\n    RTS ; {0}\n}\n', [part('Main', 0, 16, 'Code'), part('descriptors', 16, 32, 'Word'), part('attributes', 32, 48, 'Word')],
        { rewrites: { 32: 16, 40: 32 } });
    assert.deepEqual(hits(r, 'rewrite-at-part'), [32], 'one inside a part is the usual index base, not a hit');
    assert.match(r.checks.find(c => c.id === 'rewrite-at-part')!.hits[0].text, /rewritten to descriptors\+10/);
});

test('a note that states a RAM address the code below it does not use (blazer-R12)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-note-address-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'nmi.asm'), [
            '; Uploads oam_buffer ($0486) and the palette at $7F0000; scroll_x ($033A) is read by Scroll.',
            '-----', '?BANK 00', '', '!scroll_x                       033A', '',
            '-----',
            '; Out: 544 bytes ($0220) from oam_buffer ($0486) to OAMDATA ($2104), OAMADD = 0; A = #$0483 later.',
            '; Calls $00:8342. Flag $0507 and type $1E are values. Clobbers: A, dp$16-$1C.',
            'DmaOam {',
            '    LDX #$0483            ; {0}',
            '    STX $A1T0L            ; {3}',
            '    LDX #$0220            ; {6}',
            '    STA $16               ; {9}',
            '    STA $1A               ; {11}',
            '  inner:',
            '; Reads scroll_x ($033A) and frame_counter ($0312).',
            '    LDA $scroll_x+1       ; {13}',
            '    RTS                   ; {16}',
            '}', '',
            '-----',
            '; A table that frame_counter ($0312) indexes.',
            'table_000020 [', '  #$0001   ;00', ']', '',
        ].join('\n'));
        const tree = loadAsmTree(dir);
        const known = [0x0486, 0x0312, 0x033A, 0x2104]; // $0507 and $1E name no variable here
        const found = noteAddresses(tree, () => 0, known);
        assert.deepEqual(found.map(h => h.text), [
            'block note states $0486; the code below uses none of it',
            'note states $0486, dp$1C; the code below uses none of them',
            'note of a sub-label states $0312; the code below uses none of it',
        ], 'immediates, sizes, registers, ROM addresses, values and data units are left out; $scroll_x+1 uses scroll_x');
        assert.deepEqual(unusedAddresses(['bit 9 ($0200) and flag $0200 set, $0800 bytes from $0800'], new Set(), new Set([0x0200, 0x0800])), ['$0800'], 'a bit, a flag or a count is a value');
        assert.deepEqual(unusedAddresses(['dp$16/$18 and $16/$18'], new Set([0x16]), new Set()), ['dp$18'], 'only a direct page number written as one');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
