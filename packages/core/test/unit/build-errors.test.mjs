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

test('past 50 errors the text stops, and `errors` holds every message (mariokart-F3)', async () => {
  const sources = Object.fromEntries(Array.from({ length: 62 }, (_, i) => [`f${i}`, `U${i} {\n JSR $&missing_${i}\n RTS\n}\n`]));
  const error = await build(sources).then(() => assert.fail('the build passed'), e => e);
  assert.match(error.message, /^62 errors:\n[\s\S]*\.\.\. and 12 more$/);
  assert.equal(error.errors.length, 62);
  assert.ok(error.errors.some(m => /Invalid operand 'missing_61'.* in U61: there is no such label/.test(m)));
});

test('an offset from the origin of a block that does not fit in 2 bytes fails the build (rs1-R3)', async () => {
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  });
  const make = (props) => [
    Object.assign(new ChunkFile(root.fileExtLookup.asm, 'tbl'), { textData: 'tbl [\n  &Target\n]\n' }, props),
    Object.assign(new ChunkFile(root.fileExtLookup.asm, 'code'), { textData: 'Target {\n RTS\n}\n' }),
  ];
  const message = await new RomWriter(root).repack(make({ base: 0x30000 })).then(() => assert.fail('the build passed'), (error) => error.message);
  assert.match(message, /Offset out of range in tbl: 'Target' is \d+ bytes from the origin of the block, which does not fit in 2 bytes/);
  // an origin counts from where that file is placed now
  await new RomWriter(root).repack(make({ origin: 'code' }));
});

test('a block origin gives the block its base, and names a file or block (rs1-R3)', () => {
  const root = { files: [{ name: 'stream', start: 0xB0000 }], blocks: [{ name: 'records', location: 0xC0000, origin: 'stream' }, { name: 'pool', location: 0xD0000, origin: 'records' }] };
  DbRootUtils.resolveOrigins(root);
  assert.deepEqual(root.blocks.map((b) => b.base), [0x10000, 0x10000]);
  assert.throws(() => DbRootUtils.resolveOrigins({ files: [], blocks: [{ name: 'b', location: 0, origin: 'nothing' }] }), /origin 'nothing' is not the name of a file or block/);
  assert.throws(() => DbRootUtils.resolveOrigins({ files: [], blocks: [{ name: 'b', location: 0, origin: 'b', base: 4 }] }), /both 'base' and 'origin'/);
});
