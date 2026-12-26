// Options of audit that go in the next release warn and name what to use instead.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retiredAuditOptions } from '../src/audit/audit.ts';

test('--matrix and --group warn, other options do not', () => {
    assert.deepEqual(retiredAuditOptions({}), []);
    const [matrix, group] = retiredAuditOptions({ matrix: true, group: 'system' });
    assert.match(matrix, /--matrix goes in the next release.*--block=<name>/);
    assert.match(group, /--group goes in the next release.*--blocks/);
});

test('--unnamed lists referenced automatic names, most references first, with the start of their body', async () => {
    const { unnamedLabels, printUnnamed } = await import('../src/audit/audit.ts');
    const unit = (label: string, body: string[], subLabels: string[] = []) => ({ label, kind: 'code', fileName: 'a', leading: [], body, subLabels, instructions: 0, commented: 0 });
    const files = new Map([['a', { units: [unit('Main', ['Main {', '  JSR code_008010', '}']), unit('code_008000', ['code_008000 {', '  LDA #$01 ; {32768}', '  loc_008004:', '  RTS', '}'], ['loc_008004'])] }]]);
    const labels = new Map([['Main', { file: 'a', top: 'Main', sub: false, kind: 'code' }], ['code_008000', { file: 'a', top: 'code_008000', sub: false, kind: 'code' }], ['loc_008004', { file: 'b', top: 'code_008000', sub: true, kind: 'code' }]]);
    const ref = (fileName: string, fromLabel: string, to: string) => ({ fileName, fromLabel, to, toFile: 'a', form: 'long', qualifier: null });
    const tree = { root: '', files, labels, refs: [ref('a', 'Main', 'code_008000'), ref('b', 'X', 'loc_008004'), ref('c', 'Y', 'loc_008004'), ref('a', 'Main', 'Main'), ref('a', 'code_008000', 'code_008000')], duplicates: new Map() } as never;
    const list = unnamedLabels(tree);
    assert.deepEqual(list.map(u => [u.label, u.refs, u.files, u.first]), [['loc_008004', 2, 2, 'RTS | }'], ['code_008000', 1, 1, '{ | LDA #$01 | loc_008004: | RTS | }']]);
    assert.deepEqual(unnamedLabels(tree, 'code').map(u => u.label), ['code_008000']);
    assert.match(printUnnamed(list, 1).join('\n'), /^2 referenced label\(s\) with an automatic name[\s\S]*loc_008004  2 ref\(s\) from 2 file\(s\), in b \(sub-label\)/);
});
