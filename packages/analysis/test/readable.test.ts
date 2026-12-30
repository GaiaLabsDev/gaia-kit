/** blazer-R11: comments of their own and through a twin, and memory operands with a name. The asm here is made up. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAsmFile } from '../src/lib/asm-index.ts';
import type { AsmTree } from '../src/lib/asm-index.ts';
import { commentFlags, countComments, countOperands, memoryOperand, PLACEHOLDER } from '../src/metrics/readable.ts';

const treeOf = (text: string): AsmTree => {
    const file = parseAsmFile(text, 'f', 'f.asm');
    return { root: '', files: new Map([['f', file]]), labels: new Map(), refs: [], duplicates: new Map() };
};

describe('readable (blazer-R11)', () => {
    test('the asm index keeps the names a file defines for memory', () => {
        assert.deepEqual([...parseAsmFile('!player_x 0374\n!D_temp1280 1280\n\nMain {\n    NOP ; {0}\n}\n', 'f', 'f.asm').defines!.keys()], ['player_x', 'D_temp1280']);
    });

    test('a memory operand is a number or a defined name, never a jump, an immediate, the accumulator or a ROM label', () => {
        const defined = new Set(['player_x']);
        const kind = (line: string) => memoryOperand(line, defined)?.kind ?? null;
        assert.deepEqual(['    LDA $16 ; {0}', '    STA $0016, X ; {2}', '    LDA $7E2000 ; {4}', '    LDA ($16), Y ; {8}'].map(kind), ['number', 'number', 'number', 'number']);
        assert.deepEqual(memoryOperand('    LDA $player_x ; {0} the hero', defined), { kind: 'name', name: 'player_x' });
        assert.deepEqual(['    LDA #$10 ; {0}', '    JSR $8000 ; {0}', '    BRA $8000 ; {0}', '    ASL A ; {0}', '    LDA $&table ; {0}', '    LDA $other ; {0}', '    REP #$20 ; {0}', '    NOP ; {0}'].map(kind), [null, null, null, null, null, null, null, null]);
    });

    test('a placeholder is a placeholder word with a number, or a name that ends in an address', () => {
        assert.deepEqual(['D_temp1280', 'temp_12', 'unk_3A', 'buffer_7E2000', 'player_x', 'scene_variant', 'oam_work', 'S_unknown10'].map(n => PLACEHOLDER.test(n)), [true, true, true, true, false, false, false, true]);
    });

    test('operands: numbers, names and placeholder names', () => {
        const t = treeOf('!player_x 0374\n!D_temp1280 1280\n\nMain {\n    LDA $player_x ; {0}\n    STA $D_temp1280 ; {3}\n    LDA $16 ; {6}\n    LDA #$01 ; {8}\n    RTS ; {10}\n}\n');
        assert.deepEqual(countOperands(t), { of: 3, named: 1, placeholders: 1 });
    });

    test('comments of their own; the address tag alone is none', () => {
        assert.deepEqual(commentFlags(['Main {', '    LDA $16 ; {0} the slot', '    RTS ; {2}', '  loop:', '    NOP']), [true, false, false]);
        const t = treeOf('Main {\n    LDA $16 ; {0} the slot\n    STA $18 ; {2}\n    RTS ; {4}\n}\n');
        assert.deepEqual(countComments(t), { instructions: 3, own: 1 });
    });

    test('comments through a twin: an instruction without one here, with one at the same place of the same base routine', () => {
        const here = treeOf('Main {\n    LDA $16 ; {0} own\n    STA $18 ; {2}\n    RTS ; {4}\n}\n\nOther {\n    NOP ; {5}\n}\n');
        const base = treeOf('Main {\n    LDA $14 ; {0} the slot\n    STA $16 ; {2} keep it\n    RTS ; {4}\n}\n\nOther {\n    NOP ; {5} a pause\n}\n');
        // Main is the same code: its STA counts through the twin, its LDA is its own. Other is not the same, so it counts nothing
        assert.deepEqual(countComments(here, base, new Set(['Main'])), { instructions: 4, own: 1, twin: 1 });
        // with the base but no routine the same, the number is there, and 0
        assert.deepEqual(countComments(here, base, new Set()), { instructions: 4, own: 1, twin: 0 });
    });
});
