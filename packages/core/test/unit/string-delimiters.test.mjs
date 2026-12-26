// What may follow a label comes from the string types of the region, not from a fixed list (rs1-R16): a fourth type with a
// delimiter of its own is written and read like the others. A delimiter that means something else in the asm is refused.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { Assembler, ChunkFile, DbRootUtils, snes } from '../../dist/index.mjs';

const string = (delimiter, terminator) => ({ delimiter, terminator, layers: [{ map: [' ', 'A', 'B'] }], commands: {} });
const rootWith = strings => DbRootUtils.fromGameModule({
  config: {}, files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  mnemonics: {}, strings, types: {}, headers: snes.headers, addrModes: snes.addressingModes,
  fileTypes: { Patch: { extension: 'patch.asm', type: 'Patch', isPatch: true } }, copdef: {},
});

test('a label may be followed by the delimiter of any string type', () => {
  const root = rootWith({ NameString: string('`', 0xFE), StaffString: string('¦', 0xFF) });
  const file = new ChunkFile(root.fileExtLookup['patch.asm'], 'test');
  file.textData = 'staff_roll_text ¦AB A¦\nname_text `BA`\n';
  const blocks = new Assembler(root, file, []).parseAssembly().blocks.filter(b => b.label);
  assert.deepEqual(blocks.map(b => [b.label, b.size]), [['staff_roll_text', 5], ['name_text', 3]]);
});

test('a delimiter must be one character that means nothing else in the asm', () => {
  for (const d of ['@', '$', '#', '[', '{', ':', ';', 'A', '7', ' ', '``']) {
    assert.throws(() => rootWith({ StaffString: string(d, 0xFF) }), /must be one character that means nothing else/, d);
  }
  assert.throws(() => rootWith({ A: string('~', 0xFF), B: string('~', 0xFE) }), /have the same delimiter ~/);
});
