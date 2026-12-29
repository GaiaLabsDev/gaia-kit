// Reading a ROM, on made-up bytes with a valid header.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 as zlibCrc } from 'node:zlib';
import { checksumOf, crc32, inspect, readHeader, sha1Slow, varietyOf } from '../src/rom.ts';

/** A HiROM of 128 KiB with a title, vectors and the right checksum */
function madeUp(): Uint8Array<ArrayBuffer> {
    const rom = new Uint8Array(0x20000);
    let seed = 7;
    for (let i = 0; i < rom.length; i++) rom[i] = (seed = Math.imul(seed, 1103515245) + 12345 | 0) >>> 16 & 255;
    rom.set([...'MADE UP ROM          '].map(c => c.charCodeAt(0)), 0xFFC0);
    rom.set([0x31, 0, 10, 0, 1, 0x33, 0, 255, 255, 0, 0], 0xFFD5);
    for (const at of [0x24, 0x26, 0x2A, 0x2E, 0x3C]) rom.set([0x10, 0x80], 0xFFC0 + at);
    const sum = checksumOf(rom, 0xFFC0);
    rom.set([~sum & 255, ~sum >> 8 & 255, sum & 255, sum >> 8], 0xFFDC);
    return rom;
}

test('ROM: header, checksum and hashes', async () => {
    const rom = madeUp(), result = await inspect(rom, 'x.sfc');
    assert.ok('info' in result);
    const { info } = result;
    assert.deepEqual([info.header?.title, info.header?.layout, info.header?.mode, info.header?.fast, info.header?.country, info.header?.sumOk], ['MADE UP ROM', 'Hi', 'HiROM', true, 'North America', true]);
    assert.deepEqual([info.name, info.size, info.copier, info.romSize], ['x.sfc', 0x20000, false, 0x20000]);
    assert.deepEqual(info.vectors.map(v => [v.name, v.address]), [['Reset', 0x8010], ['NMI', 0x8010], ['IRQ', 0x8010], ['COP', 0x8010], ['BRK', 0x8010]]);
    assert.equal(info.sha1, createHash('sha1').update(rom).digest('hex'));
    assert.equal(sha1Slow(rom), info.sha1);
    assert.equal(info.crc32, zlibCrc(rom).toString(16).padStart(8, '0'));
    assert.equal(crc32(new Uint8Array(0)), '00000000');
    assert.equal(info.variety.length, 0x200);
});

test('ROM: a changed byte is a wrong checksum, and bytes without a header have none', () => {
    const rom = madeUp();
    rom[0x100] ^= 1;
    assert.equal(readHeader(rom)?.sumOk, false);
    assert.equal(readHeader(new Uint8Array(0x10000)), undefined);
});

test('ROM: a checksum counts the rest of an odd size as often as it takes', () => {
    const rom = new Uint8Array(0x180000).fill(1);   // 1 MiB and a half: the half counts twice
    assert.equal(checksumOf(rom, 0xFFC0), (0x200000 - 4 + 0x1FE) & 0xFFFF);
});

test('ROM: a copier header is left out, other files are refused', async () => {
    const rom = madeUp(), file = new Uint8Array(rom.length + 512);
    file.set(rom, 512);
    const result = await inspect(file, 'x');
    assert.ok('info' in result && result.info.copier);
    assert.deepEqual(result.rom, rom);
    assert.deepEqual(await inspect(Uint8Array.of(0x50, 0x4B, 3, 4), 'x'), { problem: 'archive' });
    assert.deepEqual(await inspect(Uint8Array.of(0x37, 0x7A, 0xBC, 0xAF), 'x'), { problem: 'archive' });
    assert.deepEqual(await inspect(new Uint8Array(1024), 'x'), { problem: 'small' });
    assert.deepEqual(await inspect(new Uint8Array(0x800400), 'x'), { problem: 'large' });
});

test('variety: blank is 0, random is near the top', () => {
    const bytes = new Uint8Array(512);
    crypto.getRandomValues(bytes.subarray(256));
    const [blank, random] = varietyOf(bytes);
    assert.equal(blank, 0);
    assert.ok(random > 230);
});
