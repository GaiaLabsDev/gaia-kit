// Reads a SNES ROM in memory. No DOM here, so it runs in a worker, in Node and in the web IDE.
// Taken over from the GaiaLabs ROM check page.

/** How the cartridge maps its ROM into memory: LoROM or HiROM */
export type Layout = 'Lo' | 'Hi';

const PLACES = { lo: 0x7FC0, hi: 0xFFC0, exhi: 0x40FFC0 };
const MODES: Record<number, string> = { 0: 'LoROM', 1: 'HiROM', 2: 'LoROM with S-DD1', 3: 'LoROM with SA-1', 5: 'ExHiROM', 10: 'HiROM with SPC7110' };
const PLACE: Record<number, string> = { 0: 'lo', 1: 'hi', 2: 'lo', 3: 'lo', 5: 'exhi', 10: 'hi' };
const COUNTRIES = ['Japan', 'North America', 'Europe', 'Scandinavia', 'Finland', 'Denmark', 'France', 'Netherlands', 'Spain', 'Germany', 'Italy', 'China', 'Indonesia', 'South Korea', 'Common', 'Canada', 'Brazil', 'Australia'];
/** Offsets in the header; the emulation ones start the console, the native ones run while a game does */
const VECTORS = [
    ['Reset', 0x3C, 'Where the console starts when it is switched on'],
    ['NMI', 0x2A, 'Runs once per frame, when the screen is not being drawn'],
    ['IRQ', 0x2E, 'Runs when a timer or a chip asks for it, for example in the middle of a frame'],
    ['COP', 0x24, 'Runs on the COP instruction, which some games use for their own script commands'],
    ['BRK', 0x26, 'Runs on the BRK instruction, usually a sign of a crash'],
] as const;

export interface Header {
    at: number; title: string; mode: string; layout: Layout; fast: boolean; country: string; version: string;
    chipset: number; save: string; stored: number; computed: number; sumOk: boolean;
}
export interface Vector { name: string; address: number; about: string }
export interface RomInfo {
    name: string; size: number; copier: boolean; romSize: number; header?: Header; vectors: Vector[];
    sha1: string; crc32: string;
    /** One byte for each 256 bytes: how varied they are, 0 (blank) to 255 (random) */
    variety: Uint8Array;
}
export type Problem = 'archive' | 'small' | 'large' | 'read';

/** A size that is no power of two counts its last part as often as it takes to fill the first */
function mirroredSum(b: Uint8Array, start: number, length: number): number {
    if (!length) return 0;
    let part = 1;
    while (part * 2 <= length) part *= 2;
    let sum = 0;
    for (let i = start; i < start + part; i++) sum += b[i];
    const rest = length - part;
    if (!rest) return sum;
    let span = 1;
    while (span < rest) span *= 2;
    return sum + mirroredSum(b, start + part, rest) * (part / span);
}

export function checksumOf(b: Uint8Array, at: number): number {
    const sum = mirroredSum(b, 0, b.length);
    // The four checksum bytes count as FF FF 00 00. In a mirrored part they count more than once
    let start = 0, length = b.length, times = 1;
    for (;;) {
        let part = 1;
        while (part * 2 <= length) part *= 2;
        if (at + 0x1C < start + part) break;
        const rest = length - part;
        let span = 1;
        while (span < rest) span *= 2;
        times *= part / span; start += part; length = rest;
    }
    const now = b[at + 0x1C] + b[at + 0x1D] + b[at + 0x1E] + b[at + 0x1F];
    return (sum + (0x1FE - now) * times) & 0xFFFF;
}

export function readHeader(b: Uint8Array): Header | undefined {
    let best: { score: number; at: number; place: string } | undefined;
    const word = (at: number) => b[at] | b[at + 1] << 8;
    for (const [place, at] of Object.entries(PLACES)) {
        if (at + 0x40 > b.length) continue;
        const mode = b[at + 0x15];
        let score = 0;
        if ((word(at + 0x1E) ^ word(at + 0x1C)) === 0xFFFF) score += 4;
        if ((mode & 0xE0) === 0x20 && PLACE[mode & 15] === place) score += 3;
        score += word(at + 0x3C) >= 0x8000 ? 2 : -4;
        if (b.subarray(at, at + 21).every(c => c >= 0x20 && c !== 0x7F && c !== 0xFF)) score += 2;
        if (b[at + 0x17] >= 7 && b[at + 0x17] <= 13) score += 1;
        if (!best || score > best.score) best = { score, at, place };
    }
    if (!best || best.score < 6) return undefined;
    const { at, place } = best, titleBytes = b.slice(at, at + 21), mode = b[at + 0x15], ram = b[at + 0x18], country = b[at + 0x19];
    let title: string;
    try { title = new TextDecoder('shift_jis').decode(titleBytes); } catch { title = String.fromCharCode(...titleBytes); }
    const computed = checksumOf(b, at), stored = word(at + 0x1E);
    return {
        at, title: title.replace(/[\0-\x1f]/g, ' ').trim() || '(blank)', mode: MODES[mode & 15] ?? 'Unknown layout', layout: place === 'lo' ? 'Lo' : 'Hi', fast: !!(mode & 16),
        country: COUNTRIES[country] ?? `Other (code ${country})`, version: `1.${b[at + 0x1B]}`, chipset: b[at + 0x16], save: ram && ram < 12 ? `${1 << ram} KiB` : 'None',
        stored, computed, sumOk: computed === stored && (stored ^ word(at + 0x1C)) === 0xFFFF,
    };
}

export async function sha1(b: Uint8Array<ArrayBuffer>): Promise<string> {
    if (globalThis.crypto?.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-1', b))].map(x => x.toString(16).padStart(2, '0')).join('');
    return sha1Slow(b);
}
/** Where a browser offers no crypto.subtle: pages without HTTPS, such as a preview in the local network */
export function sha1Slow(b: Uint8Array): string {
    const n = b.length, m = new Uint8Array(((n + 72) >> 6) << 6), v = new DataView(m.buffer), w = new Int32Array(80);
    m.set(b); m[n] = 0x80;
    v.setUint32(m.length - 8, Math.floor(n / 0x20000000)); v.setUint32(m.length - 4, (n << 3) >>> 0);
    const h = [0x67452301, 0xEFCDAB89 | 0, 0x98BADCFE | 0, 0x10325476, 0xC3D2E1F0 | 0], rol = (x: number, s: number) => x << s | x >>> 32 - s;
    for (let p = 0; p < m.length; p += 64) {
        for (let i = 0; i < 16; i++) w[i] = v.getInt32(p + i * 4);
        for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        let [a, c, d, e, f] = h;
        for (let i = 0; i < 80; i++) {
            const g = i < 20 ? (c & d | ~c & e) + 0x5A827999 : i < 40 ? (c ^ d ^ e) + 0x6ED9EBA1 : i < 60 ? (c & d | c & e | d & e) + 0x8F1BBCDC : (c ^ d ^ e) + 0xCA62C1D6;
            const t = rol(a, 5) + g + f + w[i] | 0;
            f = e; e = d; d = rol(c, 30); c = a; a = t;
        }
        [a, c, d, e, f].forEach((x, i) => h[i] = h[i] + x | 0);
    }
    return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xEDB88320 : n >>> 1; return n; });
export function crc32(b: Uint8Array): string {
    let c = -1;
    for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ c >>> 8;
    return ((c ^ -1) >>> 0).toString(16).padStart(8, '0');
}

export function varietyOf(b: Uint8Array): Uint8Array {
    const out = new Uint8Array(Math.ceil(b.length / 256)), seen = new Uint16Array(256);
    // n * log2(n) for the counts of 256 bytes, so that a ROM of 4 MiB takes no logarithm per byte
    const cost = Float64Array.from({ length: 257 }, (_, n) => n ? n * Math.log2(n) : 0);
    for (let k = 0; k < out.length; k++) {
        const start = k * 256, end = Math.min(start + 256, b.length);
        seen.fill(0);
        for (let i = start; i < end; i++) seen[b[i]]++;
        let sum = 0;
        for (let i = 0; i < 256; i++) sum += cost[seen[i]];
        out[k] = Math.max(0, Math.min(255, Math.round((Math.log2(end - start) - sum / (end - start)) * 255 / 7.3)));   // 7.3 bits: what 256 random bytes reach
    }
    return out;
}

/** The ROM without a copier header, and what can be said about it */
export async function inspect(file: Uint8Array<ArrayBuffer>, name: string): Promise<{ rom: Uint8Array<ArrayBuffer>; info: RomInfo } | { problem: Problem }> {
    if ((file[0] === 0x50 && file[1] === 0x4B && file[2] < 9) || (file[0] === 0x37 && file[1] === 0x7A && file[2] === 0xBC)) return { problem: 'archive' };
    const copier = file.length % 1024 === 512, rom = copier ? file.slice(512) : file;
    if (rom.length < 0x8000) return { problem: 'small' };
    if (rom.length > 0x800000) return { problem: 'large' };
    const header = readHeader(rom), word = (at: number) => rom[at] | rom[at + 1] << 8;
    return {
        rom, info: {
            name, size: file.length, copier, romSize: rom.length, header,
            vectors: header ? VECTORS.map(([label, at, about]) => ({ name: label, address: word(header.at + at), about })) : [],
            sha1: await sha1(rom), crc32: crc32(rom), variety: varietyOf(rom),
        },
    };
}
