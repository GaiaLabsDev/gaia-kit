// The mix of the layers as the console does it (src/compose.ts), on made-up planes, colors and registers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKDROP, BG1, BG2, BG3, OBJ, DID, NOTHING, colorMath, colorWord, compose, mathPixel, windowCovers, type Plane, type Registers } from '../src/index.ts';

/** A plane of one color number; `holes` are pixels that show nothing */
const plane = (color: number, { width = 16, height = 8, priority = 0, holes = [] as number[], once = false } = {}): Plane => {
    const colors = new Uint16Array(width * height).fill(color); holes.forEach(i => colors[i] = NOTHING);
    return { width, height, colors, priority: new Uint8Array(width * height).fill(priority), once };
};
/** Color 0 grey, 33 red (BG1), 49 green (BG2), 65 blue (BG3) */
const cgram = () => { const c = new Uint16Array(256); c[0] = colorWord(5, 5, 5); c[33] = colorWord(20, 0, 0); c[49] = colorWord(0, 21, 0); c[65] = colorWord(0, 0, 9); return c; };
const parts = (word: number) => [word & 31, word >> 5 & 31, word >> 10 & 31];
const two = [plane(33), plane(49)];
/** BG1 on the main screen, BG2 on the sub screen, math on everything with the sub screen */
const MIX: Registers = { tm: 1, ts: 2, cgwsel: 2, cgadsub: 0x3F };
const px = (registers: Registers, planes: (Plane | undefined)[] = two, o = 0, colors = cgram()) => { const c = compose(planes, colors, registers); return { out: parts(c.words[o]), did: c.did[o], main: c.main[o], sub: c.sub[o], rgba: [...c.picture.data.subarray(o * 4, o * 4 + 4)] }; };

test('add, subtract and halve with the sub screen', () => {
    assert.deepEqual(px(MIX).out, [20, 21, 0]);
    assert.deepEqual(px({ ...MIX, cgadsub: 0x7F }).out, [10, 10, 0]);
    assert.deepEqual(px({ ...MIX, cgadsub: 0xBF }).out, [20, 0, 0]);
    assert.deepEqual(px(MIX).rgba, [165, 173, 0, 255]);
    assert.equal(px(MIX).did, DID.math);
});

test('halving keeps the carry: 31 + 31 halved is 31, not 15', () => {
    assert.equal(colorMath(0x7FFF, 0x7FFF, false, true), 0x7FFF);
    assert.equal(colorMath(colorWord(3, 0, 31), colorWord(4, 9, 31), true, false), 0);
    assert.deepEqual(parts(mathPixel({ cgwsel: 2, cgadsub: 0x41 }, 0x7FFF, 0x7FFF, 0, true, false).word), [31, 31, 31]);
});

test('an empty sub screen gives the fixed color, without halving', () => {
    const p = px({ ...MIX, ts: 0, cgadsub: 0x7F, coldata: colorWord(4, 4, 4) });
    assert.deepEqual(p.out, [24, 4, 4]); assert.ok(p.did & DID.kept && p.did & DID.fixed);
    assert.deepEqual(px({ ...MIX, cgwsel: 0, cgadsub: 0x7F, coldata: colorWord(4, 4, 4) }).out, [12, 2, 2]);
});

test('a fixed color that is not known is left out of the math', () => {
    assert.deepEqual(px({ ...MIX, cgwsel: 0, cgadsub: 0x7F }).out, [20, 0, 0]);
    assert.deepEqual(px({ ...MIX, ts: 0 }).out, [20, 0, 0]);
    assert.equal(px({ ...MIX, cgwsel: 0 }).did, DID.fixed);
});

/** Window 1 covers the pixels 8 to 15, and is the color window */
const WINDOW: Registers = { wobjsel: 0x20, wh0: 8, wh1: 15 };
test('black from the window comes before the math and switches halving off', () => {
    const r = { ...MIX, ...WINDOW, cgwsel: 0x42, cgadsub: 0x7F };
    assert.deepEqual(px(r, two, 0).out, [0, 21, 0]); assert.deepEqual(px(r, two, 8).out, [10, 10, 0]);
    assert.deepEqual(px({ ...r, cgwsel: 0xC2 }, two, 8).out, [0, 21, 0]);
    assert.ok(px(r, two, 0).did & DID.black); assert.ok(px(r, two, 8).did & DID.window);
});

test('no math inside the window, or outside it', () => {
    assert.deepEqual(px({ ...MIX, ...WINDOW, cgwsel: 0x22 }, two, 0).out, [20, 21, 0]);
    assert.deepEqual(px({ ...MIX, ...WINDOW, cgwsel: 0x22 }, two, 8).out, [20, 0, 0]);
    assert.deepEqual(px({ ...MIX, ...WINDOW, cgwsel: 0x12 }, two, 0).out, [20, 0, 0]);
    // Without a window everything is outside
    assert.deepEqual(px({ ...MIX, cgwsel: 0x12 }).out, [20, 0, 0]);
    assert.deepEqual(px({ ...MIX, cgwsel: 0x32 }).out, [20, 0, 0]);
});

test('sprites take part with the palettes 4 to 7 only', () => {
    for (const row of [0, 3, 4, 7]) {
        const colors = cgram(), color = 128 + row * 16 + 1; colors[color] = colorWord(9, 0, 0);
        assert.deepEqual(px({ ...MIX, tm: 0x10 }, [undefined, plane(49), undefined, undefined, plane(color)], 0, colors).out, row > 3 ? [9, 21, 0] : [9, 0, 0]);
    }
});

test('mode 1 order, front to back, and BG3 in front with bit 3', () => {
    const order: [number, number][] = [[OBJ, 3], [BG1, 1], [BG2, 1], [OBJ, 2], [BG1, 0], [BG2, 0], [OBJ, 1], [BG3, 1], [OBJ, 0], [BG3, 0]];
    for (let i = 1; i < order.length; i++) {
        const [a, b] = [order[i - 1], order[i]]; if (a[0] === b[0]) continue;
        const planes: Plane[] = []; planes[a[0]] = plane(33, { priority: a[1] }); planes[b[0]] = plane(49, { priority: b[1] });
        assert.equal(px({ tm: 0x1F }, planes).main, a[0], `${a} before ${b}`);
    }
    const planes: Plane[] = []; planes[BG3] = plane(65, { priority: 1 }); planes[OBJ] = plane(200, { priority: 3 });
    assert.equal(px({ bgmode: 9 }, planes).main, BG3);
    assert.equal(px({ bgmode: 1 }, planes).main, OBJ);
    // Mode 0 has four backgrounds, and BG1 without priority is still in front of BG3 with it
    planes.length = 0; planes[BG1] = plane(33); planes[BG3] = plane(65, { priority: 1 });
    assert.equal(px({ bgmode: 0 }, planes).main, BG1);
    assert.equal(px({ bgmode: 1 }, planes).main, BG1);
    // A mode shows only its backgrounds: mode 3 has no BG3
    assert.equal(px({ bgmode: 3, tm: 4 }, planes).main, BACKDROP);
});

test('windows: logic, one window alone, its outside, and an empty one', () => {
    const want = [[0, 1, 1, 1], [0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 0, 1]];
    want.forEach((row, logic) => row.forEach((v, i) => assert.equal(windowCovers(0b1010, logic, !!(i & 1), !!(i & 2)), !!v)));
    assert.equal(windowCovers(0b0011, 3, false, true), true);
    assert.equal(windowCovers(0b0101, 3, false, false), false, 'outside of two windows that are both off');
    assert.equal(windowCovers(0, 3, true, true), false);
    // A left edge behind the right one: nothing is inside
    assert.equal(px({ ...MIX, wobjsel: 0x20, wh0: 9, wh1: 8, cgwsel: 0x22 }, two, 8).did & DID.window, 0);
});

test('a layer window hides on the chosen screen only', () => {
    const r: Registers = { tm: 1, ts: 1, w12sel: 2, wh0: 0, wh1: 7, tmw: 1 };
    assert.equal(px(r, two, 0).main, BACKDROP); assert.equal(px(r, two, 8).main, BG1); assert.equal(px(r, two, 0).sub, BG1);
    assert.equal(px({ ...r, tmw: 0 }, two, 0).main, BG1);
    assert.equal(px({ ...r, tmw: 0, tsw: 1 }, two, 0).sub, BACKDROP);
});

test('registers may change from line to line', () => {
    const c = compose(two, cgram(), MIX, { line: y => y >= 4 ? { cgadsub: 0xBF } : undefined });
    assert.deepEqual([parts(c.words[0]), parts(c.words[4 * 16])], [[20, 21, 0], [20, 0, 0]]);
});

test('planes: a background repeats, a plane may show once, start anywhere and be smaller than the picture', () => {
    const small = plane(49, { width: 8, height: 8, holes: [1] }), wide = plane(33, { width: 32, height: 8, holes: [9, 18] });
    const c = compose([wide, small], cgram(), { tm: 3 });
    assert.deepEqual([c.picture.width, c.picture.height], [32, 8]);
    assert.deepEqual([c.main[9], c.main[18]], [BACKDROP, BG2], 'pixel 9 is a hole of both, pixel 18 shows the repeated plane');
    assert.equal(compose([wide, { ...small, once: true }], cgram(), { tm: 3 }).main[18], BACKDROP);
    assert.equal(compose([wide, { ...small, x: 1 }], cgram(), { tm: 3 }).main[9], BG2);
    assert.deepEqual([compose([small], cgram(), {}, { width: 4, height: 2 }).picture.data.length, compose([], cgram()).picture.width], [32, 256]);
});

test('the backdrop is color 0, takes part in math with bit 5, and may stay clear for a tool', () => {
    const holes = [plane(33, { holes: [1] }), plane(49)];
    assert.deepEqual(px({ tm: 1 }, holes, 1).rgba, [41, 41, 41, 255]);
    assert.deepEqual(compose(holes, cgram(), { tm: 1 }, { clear: true }).picture.data[1 * 4 + 3], 0);
    assert.deepEqual(px({ tm: 1, ts: 2, cgwsel: 2, cgadsub: 0x20 }, holes, 1).out, [5, 26, 5]);
    const clear = compose(holes, cgram(), { tm: 1, ts: 2, cgwsel: 2, cgadsub: 0x20 }, { clear: true });
    assert.equal(clear.picture.data[1 * 4 + 3], 255, 'math changed the backdrop: it is drawn');
    assert.deepEqual(parts(clear.words[0]), [20, 0, 0], 'no math on BG1');
});

test('without registers all layers are on the main screen, in the order of mode 1', () => {
    assert.equal(px({}, [plane(33), plane(49)]).main, BG1);
    assert.equal(px({}, [plane(33), plane(49, { priority: 1 })]).main, BG2);
    assert.equal(px({}, [plane(33, { priority: 1 }), plane(49, { priority: 1 })]).main, BG1);
});

// What is left out, so that nobody takes it for done
test.todo('direct color: 256-color backgrounds whose pixels are colors (CGWSEL bit 0)');
test.todo('modes 5 and 6 and pseudo high resolution: main and sub screen side by side');
test.todo('mosaic, the rotation of mode 7 and EXTBG, offset per tile');
test.todo('brightness and forced blank (INIDISP)');
