// `?NOBANK`, and the rebuild that fails on a 2-byte reference to another bank.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChunkFile, DbRootUtils, RomWriter, snes, parseBankHint } from '../../dist/index.mjs';

const copdef = {
  near: { id: 1, parts: ['&Code'] }, fixed: { id: 2, parts: ['&Code$1'] }, follows: { id: 3, parts: ['&Code$*1'] },
  data: { id: 4, parts: ['&Code$$'] }, far: { id: 5, parts: ['Byte', 'Word'] },
  table: { id: 6, parts: ['Byte', 'Byte', { repeat: ['&Code$1'], count: '@1-@0+1' }] },
};
/** LoROM, two files; `Target` is pinned to bank 2. */
const build = async (code, { patch, config, target = '?BANK 02\nTarget {\n RTS\n}\n' } = {}) => {
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '', ...config },
    files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef,
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true }, Patch: { extension: 'patch.asm', type: 'Patch', isPatch: true } },
  });
  const file = (ext, name, textData) => Object.assign(new ChunkFile(root.fileExtLookup[ext], name), { textData });
  const files = [file('asm', 'source', `?BANK 01\nSource {\n ${code}\n RTL\n}\n`), file('asm', 'target', target)];
  if (patch) files.push(file('patch.asm', 'free', patch));
  await new RomWriter(root).repack(files);
  return Object.fromEntries(files.map(f => [f.name, f.location >> 15]));
};
const fails = (code, options, message = /to another bank/) => assert.rejects(build(code, options), message);

test('the bank of a pointer type', () => {
  assert.equal(parseBankHint('&Code'), undefined);
  assert.deepEqual(parseBankHint('&String$8'), { kind: 'fixed', bank: 8 });
  assert.deepEqual(parseBankHint('&String$*B'), { kind: 'label', bank: 11 });
  assert.deepEqual(parseBankHint('&String$$'), { kind: 'data' });
  assert.throws(() => parseBankHint('&String$x'), /Invalid bank/);
});

test('calls and COP operands into another bank fail and name both labels', async () => {
  await fails('JSR $&Target', {}, /source\.Source: JSR &target\.Target is in bank \$02, not in bank \$01/);
  await fails('JMP $&Target');
  await fails('COP [near] ( &Target )');
  // an operand of a list has the type of its list
  await fails('COP [table] ( #00, #01, &Source, &Target )', {}, /\(&Code\$1 of table\)/);
  await build('COP [table] ( #00, #00, &Source )');
  await build('JSL $@Target');
  await build('LDA #$&Target');
  await build('JSR $&Target', { config: { allowCrossBank: ['Source'] } });
});

test('a declared bank is compared with the bank of the target', async () => {
  await fails('COP [fixed] ( &Target )', {}, /not in bank \$01 \(&Code\$1 of fixed\)/);
  await build('COP [fixed] ( &Target )', { target: '?BANK 01\nTarget {\n RTS\n}\n' });
  await build('COP [follows] ( &Target )');
  await build('COP [data] ( &Target )');
  await build('COP [far] ( ^Target, &Target )');
});

test('a COP operand with the bank of the same label is the bank of its 2-byte operand', async () => {
  // terranigma-R17: CopyColors ( #^file, #$&file+430, ... ), with an offset on the address
  await build('COP [far] ( ^Target, &Target+10 )');
  await build('COP [far] ( ^Target+4, &Target+10 )');
  await build('COP [far] ( *Target, &Target+10 )');
  // the bank of another label, or of a place in another bank, is no guarantee
  await fails('COP [far] ( ^Source, &Target+10 )', {}, /COP &target\.Target is in bank \$02, not in bank \$01/);
  await fails('COP [far] ( ^Target+8000, &Target )');
  await fails('COP [far] ( #00, &Target+10 )');
});

test('?NOBANK frees a file', async () => {
  assert.equal((await build('NOP')).target, 2);
  assert.notEqual((await build('NOP', { patch: "?NOBANK 'target'\n" })).target, 2);
});

test('?NOBANK that separates two files fails', async () => {
  const near = '?BANK 01\nTarget {\n RTS\n}\n';
  await build('JSR $&Target', { target: near });
  await fails('JSR $&Target', { target: near, patch: "?NOBANK 'source'\n" }, /free removed a bank with \?NOBANK/);
  await fails('LDA $&Target, X', { target: near, patch: "?NOBANK 'source'\n" });
});

test('wrong use of ?NOBANK', async () => {
  await fails('NOP', { patch: "?NOBANK 'nothing'\n" }, /does not exist: 'nothing'/);
  await fails('NOP', { patch: '?NOBANK\n' }, /without a file name/);
  await fails('NOP', { target: "?NOBANK 'source'\nTarget {\n RTS\n}\n" }, /is for patches/);
});

/** `Data` and `Table` were in bank 2 in the original ROM; the build places them in the banks given. */
const dataBuild = async (code, dataBank, tableBank, config = {}) => {
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '', ...config },
    files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { data: { parts: { Data: { start: 0x10000, end: 0x10001, type: 'Binary' } } }, table: { parts: { Table: { start: 0x10001, end: 0x10002, type: 'Binary' } } } } },
    mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef,
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true }, Patch: { extension: 'patch.asm', type: 'Patch', isPatch: true } },
  });
  const file = (name, textData) => Object.assign(new ChunkFile(root.fileExtLookup.asm, name), { textData });
  await new RomWriter(root).repack([
    file('source', `?BANK 01\nSource {\n ${code}\n RTL\n}\n`),
    file('data', `?BANK ${dataBank}\nData {\n #00\n}\n`),
    file('table', `?BANK ${tableBank}\nTable {\n #00\n}\n`),
  ]);
};

test('a read through a data bank that no longer holds its target fails', async () => {
  const code = 'LDA #$^Data\n PHA\n PLB\n LDA $&Table, X';
  await dataBuild(code, '02', '02');
  await assert.rejects(dataBuild(code, '03', '02'),
    /source\.Source: LDA &Table is in bank \$02, but source sets the data bank to that of Data \(#\$\^Data, PHA, PLB\), now \$03; both were in bank \$02/);
  // a target read with another data bank, or never with this one
  await dataBuild('LDA $&Table, X', '03', '02');
  await dataBuild('LDA #$^Data\n PHA\n PLB\n LDA $&Data, X', '03', '02');
  await dataBuild(code, '03', '02', { allowCrossBank: ['Source'] });
});

test('files.json sameBank keeps a file in the bank of a block', async () => {
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef,
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true }, Bin: { extension: 'bin', type: 'Bin' } },
  });
  const pack = async sameBank => {
    const source = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'source'), { textData: '?BANK 03\nSource {\n LDA $&Data, X\n RTL\n}\n' });
    const data = new ChunkFile(root.fileExtLookup.bin, 'data', 0x100);
    Object.assign(data, { rawData: new Uint8Array(0x100), sameBank });
    await new RomWriter(root).repack([source, data]);
    return data.location >> 15;
  };
  assert.equal(await pack('source'), 3);
  assert.notEqual(await pack(undefined), 3);
  await assert.rejects(pack('nothing'), /sameBank names no file or block of the build: 'nothing'/);
});
