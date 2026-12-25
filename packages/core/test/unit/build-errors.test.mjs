// A failed build lists everything wrong with a map, not the first thing only.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const build = async sources => {
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  });
  const files = Object.entries(sources).map(([name, textData]) => Object.assign(new ChunkFile(root.fileExtLookup.asm, name), { textData }));
  return new RomWriter(root).repack(files);
};
const failure = async sources => (await build(sources).then(() => assert.fail('the build passed'), error => error)).message;

test('one error keeps its own message', async () => {
  assert.match(await failure({ a: 'A {\n COP [none]\n RTS\n}\n' }), /^Error processing a at line \d+: Unknown COP command/);
});

test('every file that does not assemble is listed', async () => {
  const message = await failure({ a: 'A {\n COP [none]\n RTS\n}\n', good: 'Good {\n RTS\n}\n', b: 'B {\n COP [other]\n RTS\n}\n' });
  assert.match(message, /^2 errors:\n  Error processing a .*\n  Error processing b /);
});

test('every duplicate label is listed with both files', async () => {
  const message = await failure({ a: 'A {\n RTS\n}\nB {\n RTS\n}\n', b: 'A {\n RTS\n}\nB {\n RTS\n}\n' });
  assert.match(message, /^2 errors:\n  Duplicate label in b: A \(also in a\)\n  Duplicate label in b: B \(also in a\)$/);
});

test('every label with a reference to nothing is listed, across files', async () => {
  const message = await failure({ a: 'A {\n JSR $&missing_one\n RTS\n}\nA2 {\n JSR $&missing_two\n RTS\n}\n', b: 'B {\n JSL $@missing_three\n RTL\n}\n' });
  assert.match(message, /^3 errors:\n/);
  for (const [name, label] of [['missing_one', 'A'], ['missing_two', 'A2'], ['missing_three', 'B']]) {
    assert.match(message, new RegExp(`Invalid operand '${name}'.* in ${label}: there is no such label`));
  }
});
