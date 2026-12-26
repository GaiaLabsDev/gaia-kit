// Writes a Picture as a PNG file. CompressionStream packs it, so this runs in a browser, a worker and Node alike.
import type { Picture } from './picture.ts';

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(bytes: Uint8Array): number {
    let c = 0xFFFFFFFF;
    for (const b of bytes) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Each pixel as a square of `scale` pixels, for tiles too small to read */
export function scaled(picture: Picture, scale: number): Picture {
    if (!Number.isInteger(scale) || scale < 1) throw new Error(`scale must be a whole number from 1, not ${scale}`);
    if (scale === 1) return picture;
    const width = picture.width * scale, height = picture.height * scale, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const from = (Math.floor(y / scale) * picture.width + Math.floor(x / scale)) * 4;
        data.set(picture.data.subarray(from, from + 4), (y * width + x) * 4);
    }
    return { width, height, data };
}

/** The bytes of a PNG file (RGBA, 8 bits) of a Picture. Pixels never drawn stay see-through. */
export async function encodePng(picture: Picture): Promise<Uint8Array> {
    const { width, height, data } = picture;
    if (!width || !height) throw new Error(`a PNG needs at least one pixel, not ${width} x ${height}`);
    const head = new Uint8Array(13), v = new DataView(head.buffer);
    v.setUint32(0, width); v.setUint32(4, height);
    head.set([8, 6, 0, 0, 0], 8);
    const raw = new Uint8Array(height * (width * 4 + 1));
    for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
    const parts = [new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', head), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}
