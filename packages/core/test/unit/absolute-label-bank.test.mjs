// labels.json "$XX" and "" on an absolute operand (dkc-F12): the operand's own 16-bit address in bank XX (or in the
// bank of the code), not the start of that bank. The reader has already made the operand a location in the data bank it
// assumed; the entry replaces only that bank.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

// HiROM. Code at file 0x018000 ($C1:8000): LDA $A0A8,Y; LDA $A086,Y; RTS. Tables at file 0x02A080 (bank $C2) and
// 0x01A080 (bank $C1, the bank of the code), each 0x30 bytes of distinct values.
const CODE = [0xB9, 0xA8, 0xA0, 0xB9, 0x86, 0xA0, 0x60];
const le = w => [w & 0xFF, w >> 8];

const extract = async (labels, memoryMode = 'Hi') => {
  const lo = memoryMode === 'Lo';
  const codeFile = lo ? 0x000000 : 0x018000;
  const tableOther = lo ? 0x012080 : 0x02A080;   // LoROM bank $02: $02:A080 is file 0x012080
  const tableOwn = lo ? 0x002080 : 0x01A080;     // LoROM bank $00: $00:A080 is file 0x002080
  const module = {
    config: { memoryMode, cpuMode: 'Slow', compression: '', pinnedLayout: true },
    files: {}, groups: {}, structs: {}, labels, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: {
      lib: { parts: { main: { start: codeFile, end: codeFile + CODE.length, type: 'Code' } } },
      other: { parts: { other_table: { start: tableOther, end: tableOther + 0x30, type: 'Binary' } } },
      own: { parts: { own_table: { start: tableOwn, end: tableOwn + 0x30, type: 'Binary' } } },
    } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x40000);
  romData.set(CODE, codeFile);
  for (let i = 0; i < 0x30; i++) { romData[tableOther + i] = 0x40 + i; romData[tableOwn + i] = 0x80 + i; }
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const chunks = reader.analyzeAndResolve();
  const writer = new BlockWriter(reader);
  const files = chunks.filter(c => ['lib', 'other', 'own'].includes(c.name))
    .map(c => Object.assign(new ChunkFile(root.fileExtLookup.asm, c.name), { textData: writer.generateAsm(c) }));
  const text = files.find(f => f.name === 'lib').textData;
  const { romData: out } = await new RomWriter(root).repack(files);
  // the rebuild packs the blocks anew: the operand must be the 16-bit address of the table's byte where it landed now
  const at = name => files.find(f => f.name === name).location;
  const word = loc => lo ? (loc & 0x7FFF) | 0x8000 : loc & 0xFFFF;
  const code = at('lib');
  return {
    text,
    bytes: [...out.subarray(code, code + CODE.length)],
    expect: (first, second) => [0xB9, ...le(word(at(first) + 0x28)), 0xB9, ...(second ? le(word(at(second) + 0x06)) : [0x86, 0xA0]), 0x60],
  };
};

test('"$C2" on LDA $A0A8,Y reads the label at $C2:A0A8 and rebuilds its address', async () => {
  const { text, bytes, expect } = await extract({ [0x018001]: '$C2', [0x018004]: '$C2' });
  assert.match(text, /LDA \$&other\.other_table\+28, Y/);
  assert.match(text, /LDA \$&other\.other_table\+6, Y/);
  assert.doesNotMatch(text, /chunk_|binary_020000/);
  assert.deepEqual(bytes, expect('other', 'other'));
});

test('"$02" and "$82", mirrors of the same bank, read the same label', async () => {
  for (const bank of ['$02', '$82']) {
    const { text, bytes, expect } = await extract({ [0x018001]: bank });
    assert.match(text, /LDA \$&other\.other_table\+28, Y/, bank);
    assert.deepEqual(bytes, expect('other', 'own'), bank);
  }
});

test('"" reads the label in the bank of the code', async () => {
  const { text, bytes, expect } = await extract({ [0x018001]: '', [0x018004]: '' });
  assert.match(text, /LDA \$&own\.own_table\+28, Y/);
  assert.match(text, /LDA \$&own\.own_table\+6, Y/);
  assert.deepEqual(bytes, expect('own', 'own'));
});

test('LoROM: "$02" reads the label at $02:A0A8', async () => {
  const { text, bytes, expect } = await extract({ [0x000001]: '$02' }, 'Lo');
  assert.match(text, /LDA \$&other\.other_table\+28, Y/);
  assert.deepEqual(bytes, expect('other', null));
});
