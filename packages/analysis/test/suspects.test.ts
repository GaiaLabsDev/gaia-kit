import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { dataAsCode, unlikeTwins } from '../src/audit/suspects.ts';

function tree(routines: Record<string, string[]>) {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-suspects-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'code.asm'), `?BANK 01\n\n${Object.entries(routines).map(([name, ops]) => `-----\n\n${name} {\n${ops.map(o => `    ${o}`).join('\n')}\n}\n`).join('\n')}`);
        return loadAsmTree(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('code with an instruction no game runs is a suspect, unless the game uses BRK on purpose', () => {
    const t = tree({ Good: ['LDA $10', 'RTS'], Bad: ['LDA #$01', 'BRK #$00'], Worse: ['WDM #$00'] });
    assert.deepEqual(dataAsCode(t).map(s => s.label).sort(), ['Bad', 'Worse']);
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Script${i}`, ['BRK #$01', 'RTS']]));
    assert.deepEqual(dataAsCode(tree({ ...many, Worse: ['STP'] })).map(s => s.label), ['Worse']);
    assert.deepEqual(dataAsCode(tree({ Trap: ['BRK #$00'], Both: ['BRK #$00', 'WDM'] }), { brkRuns: true }).map(s => [s.label, s.reason]), [['Both', 'has a WDM']], 'a game with a handler can run it');
});

test('a routine is compared with that of the main region by its instructions', () => {
    const main = tree({ Same: ['LDA $10', 'RTS'], Cut: ['LDA $10', 'STA $12', 'RTS'], Late: ['LDA $10', 'STA $12', 'RTS'], Other: ['PHY', 'RTS'], Told: ['PHY'], Cop: ['COP [A]'], code_012345: ['PHY'] });
    const other = tree({ Same: ['LDA $20', 'RTS'], Cut: ['LDA $10'], Late: ['LDA $10', 'STA $12', 'RTL'], Other: ['LDX $099E', 'RTS'], Told: ['LDX $10'], Cop: ['COP [B]'], code_012345: ['RTS'] });
    const found = unlikeTwins(other, main, { Told: 'Reads its argument from RAM here.' });
    assert.deepEqual(found.map(s => s.label), ['Other', 'Cop', 'Late'], 'the earliest difference first');
    assert.match(found[0].reason, /instruction 1 is LDX, in the main region PHY/);
});
