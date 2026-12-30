// How the console makes one picture of its layers: main screen and sub screen, priorities, windows and color math.
// All of it is the console's, none of it a game's: a game gives the planes and the values of the registers.
//
// Register facts: SNESdev Wiki. The order of the layers, the window rules and the exceptions for halving follow
// Mesen (SnesPpu.cpp).
//
// Left out: modes 5 and 6 and high resolution, mosaic, the rotation of mode 7 and EXTBG, offset per tile, direct color,
// and the brightness of INIDISP.
import type { Picture } from './picture.ts';

/** A pixel of a plane that shows nothing */
export const NOTHING = 0xFFFF;
/** The planes of `compose`, in this order */
export const BG1 = 0, BG2 = 1, BG3 = 2, BG4 = 3, OBJ = 4, BACKDROP = 5;

/** A layer, drawn: for each pixel the number of its color in the 256, and its priority */
export interface Plane {
    width: number; height: number;
    /** Number of the color, 0 to 255, or `NOTHING` */
    colors: Uint16Array;
    /** For each pixel: 0 or 1 for a background, 0 to 3 for sprites. Without it, 0 everywhere */
    priority?: Uint8Array;
    /** Where the plane starts in the picture; a background repeats in both directions */
    x?: number; y?: number;
    /** A plane that does not repeat: sprites, or a background that a tool shows once */
    once?: boolean;
}

/**
 * The registers that decide the mix, by their names in the manuals. Any that is left out is 0, but:
 * `bgmode` is 1, `tm` is all layers, and without `coldata` the fixed color is not known.
 */
export interface Registers {
    /** $2105: bits 0-2 the mode, bit 3 puts BG3 in front in mode 1 */
    bgmode?: number;
    /** $212C, $212D: the layers on the main screen and on the sub screen. Bit 0 BG1 … bit 3 BG4, bit 4 sprites */
    tm?: number; ts?: number;
    /** $212E, $212F: the layers that their windows hide on the main screen, on the sub screen */
    tmw?: number; tsw?: number;
    /** $2130: bit 1 the sub screen is added, else the fixed color; bits 4-5 where no math is done; bits 6-7 where the main screen is black. 0 nowhere, 1 outside the color window, 2 inside it, 3 everywhere */
    cgwsel?: number;
    /** $2131: bits 0-3 math on BG1 to BG4, bit 4 on sprites, bit 5 on the backdrop, bit 6 half, bit 7 subtract */
    cgadsub?: number;
    /** The fixed color that the writes to $2132 make, as a color word. Left out: not known, and math with it is skipped */
    coldata?: number;
    /** $2123-$2125: for each layer two bits for each window, bit 0 its outside, bit 1 on. BG1 and BG2, BG3 and BG4, sprites and the color window */
    w12sel?: number; w34sel?: number; wobjsel?: number;
    /** $2126-$2129: left and right edge of window 1, of window 2. A left edge behind the right one is an empty window */
    wh0?: number; wh1?: number; wh2?: number; wh3?: number;
    /** $212A, $212B: how two windows of one layer are joined: 0 or, 1 and, 2 xor, 3 xnor. Two bits for each of BG1 to BG4; sprites, color window */
    wbglog?: number; wobjlog?: number;
}

export interface ComposeOptions {
    /** Size of the picture. Without it, that of the first plane there is */
    width?: number; height?: number;
    /** Where the picture starts on the screen: for a part of a larger picture, which then is the same as that part of the whole */
    left?: number; top?: number;
    /** Registers that change from line to line, as with HDMA: what differs on line `y` */
    line?(y: number): Partial<Registers> | undefined;
    /** Leave a pixel see-through where the main screen shows the backdrop and no math changes it. For a tool that shows a map on its own background */
    clear?: boolean;
}

/** What happened to a pixel, as bits of `Composed.did` */
export const DID = { math: 1, half: 2, black: 4, fixed: 8, window: 16, kept: 32 } as const;
export interface Composed {
    picture: Picture;
    /** For each pixel the color word that the console shows */
    words: Uint16Array;
    /** For each pixel the layer that the main screen and the sub screen show, `BACKDROP` for none */
    main: Uint8Array; sub: Uint8Array;
    /** For each pixel what happened: bits of `DID`. `kept`: halving was asked for and did not happen */
    did: Uint8Array;
}

/** For each mode: the rank of sprites by priority, and of each background without and with priority. The higher rank is in front */
const TWO = { obj: [2, 4, 6, 8], bg: [[3, 7], [1, 5]] };
const MODES: Record<number, { obj: number[]; bg: number[][] }> = {
    0: { obj: [3, 6, 9, 12], bg: [[8, 11], [7, 10], [2, 5], [1, 4]] },
    1: { obj: [2, 4, 7, 10], bg: [[6, 9], [5, 8], [1, 3]] },
    2: TWO, 3: TWO, 4: TWO,
    7: { obj: [2, 4, 6, 7], bg: [[3, 3]] },
};
/** In mode 1 with bit 3 of BGMODE, BG3 with priority is in front of everything */
const BG3_IN_FRONT = 11;

/** A color word: 0bbbbbgggggrrrrr */
export const colorWord = (red: number, green: number, blue: number): number => red | green << 5 | blue << 10;
const to8 = (v: number) => v << 3 | v >> 2;

/**
 * Color math for two color words. The half is taken from the full sum, before it is held at 31: 31 + 31 halved is 31.
 */
export function colorMath(main: number, other: number, subtract: boolean, half: boolean): number {
    let out = 0;
    for (let shift = 0; shift < 15; shift += 5) {
        const a = main >> shift & 31, b = other >> shift & 31, n = Math.max(0, subtract ? a - b : a + b);
        out |= Math.min(31, half ? n >> 1 : n) << shift;
    }
    return out;
}

/**
 * Whether the windows of a layer cover a place. @param select the two bits for each window (bit 0 its outside, bit 1 on),
 * @param logic 0 or, 1 and, 2 xor, 3 xnor: used only when both windows are on
 */
export function windowCovers(select: number, logic: number, in1: boolean, in2: boolean): boolean {
    const on1 = !!(select & 2), on2 = !!(select & 8), p = select & 1 ? !in1 : in1, q = select & 4 ? !in2 : in2;
    if (!on1 || !on2) return on1 ? p : on2 ? q : false;
    return logic === 0 ? p || q : logic === 1 ? p && q : logic === 2 ? p !== q : p === q;
}

/** 0 nowhere, 1 outside the color window, 2 inside it, 3 everywhere */
const region = (value: number, inside: boolean) => value === 3 || value === (inside ? 2 : 1);

/**
 * Color math for one pixel of the main screen.
 * @param sub the pixel of the sub screen, undefined where it shows no layer
 * @param fixed the fixed color, undefined when it is not known: math with it is then skipped
 * @param allowed the layer of the main screen takes part in math
 * @param inside the place is inside the color window
 */
export function mathPixel(registers: Pick<Registers, 'cgwsel' | 'cgadsub'>, main: number, sub: number | undefined, fixed: number | undefined, allowed: boolean, inside: boolean): { word: number; did: number } {
    const cgwsel = registers.cgwsel ?? 0, cgadsub = registers.cgadsub ?? 0, asked = !!(cgadsub & 0x40);
    let did = inside ? DID.window : 0, word = main, half = asked;
    // Black comes before the math, and switches halving off
    if (region(cgwsel >> 6 & 3, inside)) { word = 0; half = false; did |= DID.black; }
    if (!allowed || region(cgwsel >> 4 & 3, inside)) return { word, did };
    let other = fixed;
    if (!(cgwsel & 2)) did |= DID.fixed;
    // An empty sub screen gives the fixed color, without halving
    else if (sub === undefined) { half = false; did |= DID.fixed; }
    else other = sub;
    if (other === undefined) return { word, did };
    did |= DID.math | (half ? DID.half : asked ? DID.kept : 0);
    return { word: colorMath(word, other, !!(cgadsub & 0x80), half), did };
}

/**
 * One picture of the layers, as the console shows it.
 * @param planes BG1, BG2, BG3, BG4 and sprites, in this order; leave out or pass undefined what is not there
 * @param cgram the 256 color words. Color 0 is the backdrop
 */
export function compose(planes: readonly (Plane | undefined)[], cgram: ArrayLike<number>, registers: Registers = {}, options: ComposeOptions = {}): Composed {
    const first = planes.find(p => p), width = options.width ?? first?.width ?? 256, height = options.height ?? first?.height ?? 224, n = width * height;
    const out: Composed = { picture: { width, height, data: new Uint8ClampedArray(n * 4) }, words: new Uint16Array(n), main: new Uint8Array(n).fill(BACKDROP), sub: new Uint8Array(n).fill(BACKDROP), did: new Uint8Array(n) };
    const covered = Array<boolean>(6).fill(false), data = out.picture.data, left = options.left ?? 0, top = options.top ?? 0;
    for (let row = 0; row < height; row++) {
        const y = row + top, r = options.line ? { ...registers, ...options.line(y) } : registers;
        const mode = MODES[(r.bgmode ?? 1) & 7] ?? MODES[1], bg3 = ((r.bgmode ?? 1) & 15) === 9;
        const tm = r.tm ?? 0x1F, ts = r.ts ?? 0, tmw = r.tmw ?? 0, tsw = r.tsw ?? 0, cgadsub = r.cgadsub ?? 0;
        const selects = [(r.w12sel ?? 0) & 15, (r.w12sel ?? 0) >> 4, (r.w34sel ?? 0) & 15, (r.w34sel ?? 0) >> 4, (r.wobjsel ?? 0) & 15, (r.wobjsel ?? 0) >> 4];
        const logics = [0, 1, 2, 3].map(l => (r.wbglog ?? 0) >> l * 2 & 3).concat((r.wobjlog ?? 0) & 3, (r.wobjlog ?? 0) >> 2 & 3);
        const windows = selects.some(s => s & 10), l1 = r.wh0 ?? 0, r1 = r.wh1 ?? 0, l2 = r.wh2 ?? 0, r2 = r.wh3 ?? 0;
        // The pixel of each plane on this line, and its rank
        const at = (plane: Plane, x: number): number => {
            let u = x - (plane.x ?? 0), v = y - (plane.y ?? 0);
            if (plane.once) { if (u < 0 || v < 0 || u >= plane.width || v >= plane.height) return -1; }
            else { u = (u % plane.width + plane.width) % plane.width; v = (v % plane.height + plane.height) % plane.height; }
            return v * plane.width + u;
        };
        for (let x = left, o = row * width; x < left + width; x++, o++) {
            if (windows) { const in1 = x >= l1 && x <= r1, in2 = x >= l2 && x <= r2; for (let l = 0; l < 6; l++) covered[l] = windowCovers(selects[l], logics[l], in1, in2); }
            let mainLayer = BACKDROP, mainRank = 0, mainColor = 0, subLayer = BACKDROP, subRank = 0, subColor = 0;
            for (let l = 0; l < 5; l++) {
                const plane = planes[l];
                if (!plane || !((tm | ts) >> l & 1) || (l < OBJ && !mode.bg[l])) continue;
                const i = at(plane, x), color = i < 0 ? NOTHING : plane.colors[i];
                if (color === NOTHING) continue;
                const priority = plane.priority?.[i] ?? 0, rank = l === OBJ ? mode.obj[priority & 3] : l === BG3 && bg3 && priority ? BG3_IN_FRONT : mode.bg[l][priority ? 1 : 0];
                if (tm >> l & 1 && rank > mainRank && !(tmw >> l & 1 && covered[l])) { mainLayer = l; mainRank = rank; mainColor = color; }
                if (ts >> l & 1 && rank > subRank && !(tsw >> l & 1 && covered[l])) { subLayer = l; subRank = rank; subColor = color; }
            }
            // Sprites with the palettes 0 to 3, which are the colors 128 to 191, never take part
            const allowed = !!(cgadsub >> mainLayer & 1) && (mainLayer !== OBJ || mainColor >= 192);
            const { word, did } = mathPixel(r, cgram[mainLayer === BACKDROP ? 0 : mainColor] & 0x7FFF, subLayer === BACKDROP ? undefined : cgram[subColor] & 0x7FFF, r.coldata, allowed, covered[BACKDROP]);
            out.main[o] = mainLayer; out.sub[o] = subLayer; out.did[o] = did; out.words[o] = word;
            if (options.clear && mainLayer === BACKDROP && !(did & (DID.math | DID.black))) continue;
            data[o * 4] = to8(word & 31); data[o * 4 + 1] = to8(word >> 5 & 31); data[o * 4 + 2] = to8(word >> 10 & 31); data[o * 4 + 3] = 255;
        }
    }
    return out;
}
