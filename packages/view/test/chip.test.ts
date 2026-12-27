// The sound chip, on a few made-up instructions and a made-up sample.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHIP_RATE, SoundChip, SoundDsp, Spc700 } from '../src/index.ts';

/** Runs a few bytes of code from $0400 until it stops */
function run(code: number[], before?: (c: Spc700) => void) { const c = new Spc700(new SoundDsp()); c.ram.set([...code, 0xff], 0x400); c.pc = 0x400; before?.(c); c.run(5000); assert.ok(c.stopped); return c; }

test('sound chip: the processor calculates', () => {
    let c = run([0xe8, 0x7f, 0x60, 0x88, 0x01]);   // MOV A,#$7F  CLRC  ADC A,#1
    assert.equal(c.a, 0x80); assert.equal(c.psw & 0xcb, 0xc8, 'negative, overflow and half carry, no carry');
    c = run([0xe8, 0x10, 0x80, 0xa8, 0x20]); assert.equal(c.a, 0xf0); assert.equal(c.psw & 1, 0, 'SBC borrows');
    c = run([0xe8, 0x12, 0x8d, 0x34, 0xcf]); assert.equal(c.y << 8 | c.a, 0x12 * 0x34);
    c = run([0xe8, 0x39, 0x8d, 0x05, 0xcd, 0x10, 0x9e]); assert.deepEqual([c.a, c.y], [0x53, 0x09], '$0539 / $10');
    c = run([0xe8, 0xff, 0x8d, 0x00, 0x60, 0x7a, 0x10], c => c.ram.set([2, 1], 0x10)); assert.equal(c.y << 8 | c.a, 0x0201);
});
test('sound chip: the processor loops, calls and reads through pointers', () => {
    let c = run([0x8d, 5, 0xe8, 0, 0xbc, 0xfe, 0xfd]); assert.deepEqual([c.a, c.y], [5, 0], 'INC A, DBNZ Y');
    c = run([0x3f, 0x10, 0x04, 0xfd], c => c.ram.set([0xe8, 0x42, 0x6f], 0x410)); assert.deepEqual([c.a, c.y, c.sp], [0x42, 0x42, 0xef]);
    c = run([0x8d, 3, 0xf7, 0x20], c => { c.ram.set([0x00, 0x05], 0x20); c.ram[0x503] = 0x99; }); assert.equal(c.a, 0x99);
    c = run([0xe2, 0x30, 0xf2, 0x31, 0xaa, 0x30, 0xe0], c => { c.ram[0x31] = 0xff; }); assert.deepEqual([c.ram[0x30], c.ram[0x31], c.psw & 1], [0x80, 0x7f, 1]);
});

test('sound chip: a voice plays a sample with its pitch, and stops on key off', () => {
    const d = new SoundDsp(), ram = new Uint8Array(0x10000); d.attach(ram);
    ram.set([0, 3, 0, 3], 0x200); ram.set([0xb3, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, 0x99], 0x300);   // 16 samples: high, then low, for ever
    for (const [at, v] of [[0x6c, 0x20], [0x5d, 2], [0x0c, 127], [0x1c, 127], [0, 127], [1, 64], [2, 0], [3, 0x10], [4, 0], [5, 0], [7, 127], [0x4c, 1]]) d.write(at, v);
    const left: number[] = [], right: number[] = []; for (let i = 0; i < 3200; i++) { d.step(); left.push(d.left); right.push(d.right); }
    let ups = 0; for (let i = 1601; i < 3200; i++) if (left[i - 1] < 0 && left[i] >= 0) ups++;
    assert.ok(Math.abs(ups - 100) <= 1, `2,000 Hz give 100 waves in 1,600 samples, not ${ups}`);
    const loud = Math.max(...left), quiet = Math.max(...right); assert.ok(loud > 8000); assert.ok(Math.abs(loud / quiet - 2) < .1);
    d.write(0x5c, 1); for (let i = 0; i < 600; i++) d.step(); assert.equal(d.left, 0);
});

/** A program with the loader of the boot ROM. It waits for $FF, loads, and goes back to waiting; on 1 it starts voice 0 */
const LOADER = [
    0xe4, 0xf4, 0x68, 0xff, 0xf0, 0x0e, 0x68, 0x01, 0xd0, 0xf6,              // 400 MOV A,$F4; CMP #$FF; BEQ 414; CMP #1; BNE 400
    0x8f, 0x4c, 0xf2, 0x8f, 0x01, 0xf3, 0x2f, 0xfe, 0x00, 0x00,              // 40A key on through $F2 and $F3; BRA here
    0x8f, 0xaa, 0xf4, 0x8f, 0xbb, 0xf5, 0x78, 0xcc, 0xf4, 0xd0, 0xfb,        // 414 say $BBAA; wait for $CC
    0x2f, 0x19,                                                              // 41F BRA 43A
    0xeb, 0xf4, 0xd0, 0xfc,                                                  // 421 MOV Y,$F4; BNE 421
    0x7e, 0xf4, 0xd0, 0x0b, 0xe4, 0xf5, 0xcb, 0xf4, 0xd7, 0x00, 0xfc, 0xd0, 0xf3, 0xab, 0x01,   // 425 the bytes
    0x10, 0xef, 0x7e, 0xf4, 0x10, 0xeb,                                      // 434 BPL 425; CMP Y,$F4; BPL 425
    0xba, 0xf6, 0xda, 0x00, 0xba, 0xf4, 0xc4, 0xf4, 0xdd, 0xd0, 0xdc, 0x2f, 0xb9,   // 43A address; answer; more: 421, else 400
];
const program = [{ to: 0x400, data: Uint8Array.from(LOADER) }];

test('sound chip: takes uploads of any length, and plays after the start number', () => {
    const chip = new SoundChip(program, 0x400), long = Uint8Array.from({ length: 700 }, (_, i) => i * 7 & 255);
    const sample = Uint8Array.from([0xb3, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, 0x99]);
    for (const size of [1, 254, 255, 256, 257, 700]) { chip.send([{ to: 0x1000, data: long.subarray(0, size) }, { to: 0x2000, data: sample }], 0); assert.deepEqual(chip.cpu.ram.slice(0x1000, 0x1000 + size), long.slice(0, size), `${size} bytes`); }
    chip.send([{ to: 0x200, data: Uint8Array.from([0, 0x20, 0, 0x20]) }], 0); assert.deepEqual(chip.cpu.ram.slice(0x2000, 0x2009), sample);
    for (const [at, v] of [[0x6c, 0x20], [0x5d, 2], [0x0c, 127], [0x1c, 127], [0, 127], [1, 127], [3, 0x10], [7, 127]]) chip.dsp.write(at, v);
    let notes = 0; chip.dsp.onNote = () => notes++;
    assert.equal(Math.max(...chip.render(320).left), 0); const before = chip.frames;
    chip.port(0, 1); const { left, right } = chip.render(CHIP_RATE / 10);
    assert.equal(notes, 1); assert.ok(Math.max(...left) > .2); assert.deepEqual(left, right); assert.equal(chip.frames - before, 3200);
});
test('sound chip: a program that does not answer is an error, not a wait without end', () => {
    assert.throws(() => new SoundChip([{ to: 0x400, data: Uint8Array.from([0x2f, 0xfe]) }], 0x400).send([], 0), /does not answer/);
});
