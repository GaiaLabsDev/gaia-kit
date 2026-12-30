// audit --counts, --sample and --port (blazer-R13): the extract read as text. Made-up extracts in a temporary folder.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { countExtract, noteShape, printCounts } from '../src/audit/counts.ts';
import { comparePort, normaliseLine, printPortCompare } from '../src/audit/port-compare.ts';
import { drawSample, printSample, sampleSheet } from '../src/audit/sample.ts';

function tree(t: { after(fn: () => void): void }, files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'gaia-reading-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [rel, text] of Object.entries(files)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); }
    return root;
}

const US = [
    '!hero_x                        0300',
    '!temp_1A                       001A',
    '---------------------------------------------',
    '; Moves the hero one step to the right and plays the step sound.',
    'StepRight {',
    '    LDA $hero_x ; {1000}',
    '    CLC ; {1003} carry off',
    '    ADC #$0001 ; {1004}',
    '    STA $hero_x ; {1007}',
    '    LDA $temp_1A ; {1010}',
    '    STA $0016, X ; {1013}',
    '    JSR code_008100 ; {1016}',
    '    RTS ; {1019}',
    '}',
    '---------------------------------------------',
    'StepLeft {',
    '    LDA $hero_x',
    '    SEC',
    '    SBC #$0001',
    '    STA $hero_x',
    '    RTS',
    '}',
    '---------------------------------------------',
    'code_008100 {',
    '    LDA $12',
    '    STA $7E2000',
    '    RTS',
    '}',
    '---------------------------------------------',
    'Greeting `[N]Hello`',
    '',
].join('\n');

// jp: the hero moved to 0302; StepLeft does something else; StepRight carries its jp address; a routine without twin
const JP = US.replace('0300', '0302').replace('StepRight {', 'StepRight_009000 {').replace('    SEC\n', '    CLC\n')
    + ['---------------------------------------------', 'OnlyInJp {', '    RTS', '}', ''].join('\n');

test('--counts sorts memory operands by kind and counts notes and comments', t => {
    const root = tree(t, { 'system/hero.asm': US });
    const r = countExtract(root);
    assert.deepEqual([r.units, r.byKind, r.noNote, r.instructions, r.commented], [4, { code: 3, text: 1 }, 3, 16, 1]);
    // $hero_x x4 real, $temp_1A placeholder, $0016,X raw indexed, $12 direct page, $7E2000 long; JSR is flow, #$0001 a value
    assert.deepEqual([r.named.operands, r.placeholder.operands, r.raw.absIndexed00, r.raw.dp, r.raw.long, r.memoryOperands], [4, 1, 1, 1, 1, 8]);
    const out = printCounts(r, 'us').join('\n');
    assert.match(out, /^# Counts of us\n\nUnits: 4 \(code 3, text 1\); without a note: 3/);
    assert.match(out, /real name: 4 \(50\.0 %\), 1 names/);
    assert.equal(noteShape('Reads $0300 and hero_x 3 times, then StepRight'), 'Reads # and @ # times, then @');
});

test('--counts lists a note shape that five units share', t => {
    const unit = (n: number) => [`; Entry ${n} of the hero_${n} table.`, `T${n} [`, '  $01', ']', '---'].join('\n');
    const root = tree(t, { 'data/t.asm': [1, 2, 3, 4, 5, 6].map(unit).join('\n') });
    const r = countExtract(root);
    assert.deepEqual(r.shapes.map(s => [s.shape, s.labels.length]), [['data: Entry # of the @ table.', 6]]);
});

test('--sample draws the same units for the same seed, by strata, and writes their text', t => {
    const root = tree(t, { 'system/hero.asm': US, 'system/more.asm': US.replaceAll('Step', 'Walk').replace('code_008100', 'code_008200').replace('Greeting', 'Bye') });
    const a = drawSample(root, 7), b = drawSample(root, 7);
    assert.deepEqual(a, b);
    assert.equal(a.units, 8);
    assert.deepEqual(a.strata.map(s => [s.name, s.pool, s.drawn.length]), [['code, own name', 4, 4], ['code, generated name', 2, 2], ['data, own name', 0, 0], ['data, generated name', 0, 0], ['text', 2, 2]]);
    assert.deepEqual(a.coldRead.sort(), ['system/hero.asm', 'system/more.asm']);
    assert.match(printSample(a, 'us').join('\n'), /^# Sample of us, seed 7\n\n8 units in the extract\.\n\n## code, own name: 4 of 4 \(2 with a note\)/);
    const sheet = sampleSheet(a, root).join('\n');
    assert.match(sheet, /######## \[code, own name\] StepRight  system\/hero\.asm:4\n; Moves the hero/);
});

test('--port pairs by name or stem, compares without addresses, and lists moved variables', t => {
    const us = tree(t, { 'system/hero.asm': US }), jp = tree(t, { 'system/hero.asm': JP });
    assert.equal(normaliseLine('    LDA $hero_x ; {1000}'), 'LDA L');
    assert.equal(normaliseLine('    JSR code_008100'), 'JSR L');
    const r = comparePort(jp, us, 'jp', 'us', { StepLeft: 'jp adds the carry' });
    assert.deepEqual([r.units, r.generated, r.suffixed, r.plain, r.same, r.text, r.ambiguous], [5, 1, 1, 3, 1, 1, 0]);
    assert.deepEqual(r.differs.map(d => [d.name, d.twin, d.ownNote, d.first]), [['StepLeft', 'StepLeft', true, 'line 2: CLC  |  us: SEC']]);
    assert.deepEqual(r.missing.map(m => m.name), ['OnlyInJp']);
    assert.deepEqual(r.moves['OTHER ADDRESS, SAME NAME (right)'], [{ baseAddress: '0300', baseName: 'hero_x', address: '0302', name: 'hero_x', operands: 2 }]);
    const out = printPortCompare(r).join('\n');
    assert.match(out, /Twin in us by name or stem: same after normalising 1, differs 1, text \(not compared\) 1, more than one candidate 0, no twin 1\nDiffering code twins without a part note of jp: 0 of 1/);
    assert.match(out, /## Memory operands in 1 code twins of the same shape \(us -> jp/);
    assert.equal(comparePort(jp, us, 'jp', 'us').differs[0].ownNote, false);
});

test('P1 (blazer-R13): a differing code twin counts as explained by a note here, or by its name in the plans or docs', async t => {
    const { unexplainedTwins } = await import('../src/metrics/twin-notes.ts');
    const us = tree(t, { 'system/hero.asm': US }), jp = tree(t, { 'system/hero.asm': JP });
    const local = tree(t, { 'plans/audit/2026-12-30-jp/report.md': 'StepLeft differs', 'plans/archive/old.md': 'StepLeft' });
    const docs = tree(t, { 'readme.md': 'nothing here' });
    assert.deepEqual(unexplainedTwins(jp, us, 'jp', 'us', {}, join(local, 'plans'), [docs]),
        { count: 1, list: [{ name: 'StepLeft', why: 'differs from StepLeft of us at line 2: CLC  |  us: SEC' }] }, 'the audit and archive folders do not count');
    assert.equal(unexplainedTwins(jp, us, 'jp', 'us', { StepLeft: 'jp adds the carry' }, join(local, 'plans'), [docs]).count, 0, 'a part note of jp');
    writeFileSync(join(local, 'plans', 'differences.md'), '- `StepLeft` clears the carry in jp');
    assert.equal(unexplainedTwins(jp, us, 'jp', 'us', {}, join(local, 'plans'), [docs]).count, 0, 'a mention in the plans');
    rmSync(join(local, 'plans', 'differences.md'));
    writeFileSync(join(docs, 'differences.md'), 'StepLeftover is another word');
    assert.equal(unexplainedTwins(jp, us, 'jp', 'us', {}, join(local, 'plans'), [docs]).count, 1, 'a whole word only');
    writeFileSync(join(docs, 'differences.md'), 'StepLeft: jp clears the carry');
    assert.equal(unexplainedTwins(jp, us, 'jp', 'us', {}, join(local, 'plans'), [docs]).count, 0, 'a mention in the docs');
    assert.deepEqual(unexplainedTwins(jp, us, 'jp', 'us', {}, join(local, 'missing'), [docs]), { count: null, list: [] }, 'no plans folder: not checked');
    assert.deepEqual(unexplainedTwins(jp, us, 'jp', 'us', {}, null, [docs]), { count: null, list: [] });
});
