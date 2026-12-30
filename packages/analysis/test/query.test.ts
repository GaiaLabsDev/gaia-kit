/** `show` and `refs` (plans/query-commands-plan.md, User decision 2026-12-30). The asm here is made up, LoROM. */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { buildIndex, parseTarget, rawCandidates, ramUse, refsLines, showLines } from '../src/query/query.ts';
import type { QueryIndex, Target } from '../src/query/query.ts';

const dir = mkdtempSync(join(tmpdir(), 'gaia-query-'));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'engine'));
// bank 01: Fade at $018000 (file offset 0x8000), a table at 0x8020, and a caller in bank 02
writeFileSync(join(dir, 'engine/fade.asm'), [
    '; Fades the screen.',
    '---------------------------------------------',
    '',
    '?BANK 01',
    '',
    '!brightness                     0312',
    '',
    '---------------------------------------------',
    '; Fades the screen in, one step per frame.',
    '',
    'Fade {',
    '    LDA $brightness       ; {32768} the level',
    '    INC A                 ; {32771}',
    '    STA $brightness       ; {32772}',
    '  fade_done:',
    '    RTS                   ; {32775}',
    '}',
    '',
    '---------------------------------------------',
    '',
    'fade_steps [',
    '    #$01 #$02 #$04        ; {32800}',
    ']',
    '',
].join('\n'));
writeFileSync(join(dir, 'engine/main.asm'), [
    '?BANK 02',
    '',
    '!brightness                     0312',
    '',
    '---------------------------------------------',
    '',
    'Main {',
    '    JSR $&fade.Fade       ; {65536}',
    '    JSR $&fade.Fade       ; {65539}',
    '    LDA #$8020            ; {65542} not linked yet',
    '    LDX #$01              ; {65545}',
    '    INC $0312             ; {65547}',
    '    BRA $&Main.fade_back  ; {65550}',
    '  fade_back:',
    '    RTS                   ; {65552}',
    '}',
    '',
].join('\n'));

const tree = loadAsmTree(dir);
const index: QueryIndex = buildIndex(tree, {
    memoryMode: 'Lo',
    parts: [
        { name: 'Fade', block: 'fade', start: 0x8000, end: 0x8020, type: 'Code' },
        { name: 'fade_steps', block: 'fade', start: 0x8020, end: 0x8023, type: 'ByteArray' },
        { name: 'Main', block: 'main', start: 0x10000, end: 0x10012, type: 'Code' },
        { name: 'unread', block: 'main', start: 0x10100, end: 0x10200, type: 'Binary' },
    ],
    offsets: new Map([['Fade', 0x8000], ['fade_done', 0x8007], ['fade_steps', 0x8020], ['Main', 0x10000]]),
    ramNames: new Map([[0x0312, 'brightness']]),
    blockNotes: { fade: 'Fades the screen.' },
    partNotes: {},
});
const target = (text: string) => { const t = parseTarget(index, text); assert.ok(!('error' in t), JSON.stringify(t)); return t as Target; };

describe('query targets', () => {
    test('a label, a qualified label, an offset, a CPU address, a range and RAM', () => {
        assert.deepEqual(parseTarget(index, 'Fade'), { kind: 'label', text: 'Fade', label: 'Fade' });
        assert.deepEqual(parseTarget(index, 'fade.fade_done'), { kind: 'label', text: 'fade.fade_done', label: 'fade_done' });
        assert.deepEqual(parseTarget(index, '0x8004'), { kind: 'rom', text: '0x8004', start: 0x8004, end: 0x8005 });
        assert.deepEqual(parseTarget(index, '01:8004'), { kind: 'rom', text: '01:8004', start: 0x8004, end: 0x8005 });
        assert.deepEqual(parseTarget(index, '8000-8023'), { kind: 'rom', text: '8000-8023', start: 0x8000, end: 0x8023 });
        assert.deepEqual(parseTarget(index, '!brightness'), { kind: 'ram', text: '!brightness', value: 0x0312, name: 'brightness' });
        assert.deepEqual(parseTarget(index, '7E:0312'), { kind: 'ram', text: '7E:0312', value: 0x7E0312, name: null });
        assert.deepEqual(parseTarget(index, '$0312'), { kind: 'ram', text: '$0312', value: 0x0312, name: 'brightness' });
        assert.match((parseTarget(index, 'Nowhere') as { error: string }).error, /no label, offset/);
    });
});

describe('show', () => {
    test('a label prints its block, note and lines; --refs counts callers and callees', () => {
        const out = showLines(index, target('Fade'), { refs: true });
        assert.match(out[0], /^Fade \(code\) in engine\/fade\.asm, at 008000 \(\$018000\); part Fade, Code, 008000-008020$/);
        assert.equal(out[1], 'Block note: Fades the screen.');
        assert.equal(out[2], 'Part note: Fades the screen in, one step per frame.');
        assert.ok(out.includes('      STA $brightness       ; {32772}'));
        assert.equal(out.at(-2), 'Referred to from 1: Main');
    });

    test('an offset inside a part marks its line; --bare drops comments; --lines cuts', () => {
        const out = showLines(index, target('01:8004'), { bare: true });
        assert.equal(out[1], '  01:8004 is line 4 of it, marked >');
        assert.ok(out.includes('>     STA $brightness'), out.join('\n'));
        assert.match(showLines(index, target('Fade'), { lines: 3 }).at(-1)!, /more line\(s\): --lines=7/);
    });

    test('a place the extract does not show says why', () => {
        assert.match(showLines(index, target('0x10150'))[0], /lies in unread \(Binary.*nobody has looked at it yet/);
        assert.match(showLines(index, target('0x30000'))[0], /lies in no part/);
    });
});

describe('refs', () => {
    test('linked references, once per line, without those from inside the range', () => {
        const out = refsLines(index, target('Fade'));
        assert.equal(out[0], 'Fade: Fade, 2 linked reference(s) from 1 place(s)');
        assert.equal(out.length, 3);
        assert.equal(refsLines(index, target('10000-10012'))[0].endsWith('0 linked reference(s) from 0 place(s)'), true);
    });

    test('RAM: reads and writes by name and by number', () => {
        const out = refsLines(index, target('!brightness'));
        assert.match(out[0], /RAM \$0312 \(brightness\), used by 3 line\(s\)/);
        assert.deepEqual(out.slice(1).map(l => l.trim().split(/\s+/)[0]), ['read', 'write', 'read-write']);
        const names = new Set(['brightness']), defines = new Map([['brightness', 0x0312]]);
        assert.equal(ramUse('    LDA $brightness+1 ; {0}', 0x0312, names, defines), null);
        assert.equal(ramUse('    LDA $brightness+1 ; {0}', 0x0313, new Set(), defines), 'read');
        assert.equal(ramUse('    LDA #$0312 ; {0}', 0x0312, names, defines), null);
        assert.equal(ramUse('    JSR $0312 ; {0}', 0x0312, names, defines), null);
    });

    test('raw candidates: a 24-bit value in data and LDA #word, #bank in code; never one that lands on no place', () => {
        const rom = new Uint8Array(0x20000);
        rom.set([0x20, 0x80, 0x01], 0x10100);   // $018020 in the Binary part: the table
        rom.set([0x21, 0x80, 0x01], 0x10110);   // $018021: inside the table's line, no place
        rom.set([0x20, 0x80, 0x01], 0x8001);    // inside Code: skipped
        const hits = rawCandidates(index, 0x8020, 0x8023, rom);
        assert.deepEqual(hits.map(h => [h.at, h.how.split(' ')[0]]), [[0x10100, '24-bit'], [65542, 'LDA']]);
        const out = refsLines(index, target('fade_steps'), { raw: true, rom });
        assert.match(out.find(l => l.startsWith('Raw'))!, /^Raw candidates, not linked: 2\./);
    });
});
