// The voices of the SNES sound chip: eight samples at a time with their envelopes, noise and echo, 32,000 times a second. No DOM here.
// Written from public descriptions of the chip. It works a whole sample at a time, so it does not copy what happens inside of one.
const RATES = [0, 2048, 1536, 1280, 1024, 768, 640, 512, 384, 320, 256, 192, 160, 128, 96, 80, 64, 48, 40, 32, 24, 20, 16, 12, 10, 8, 6, 5, 4, 3, 2, 1];
const PHASE = RATES.map((_, i) => i === 1 || i > 29 ? 0 : [536, 0, 1040][i % 3]);
/** The curve between four samples, by the formula that gives the table of the chip */
const GAUSS = (() => {
    const t = new Float64Array(512);
    for (let n = 0; n < 512; n++) {
        const k = .5 + n, s = Math.sin(Math.PI * k * 1.28 / 1024), a = (Math.cos(Math.PI * k * 2 / 1023) - 1) * .5, b = (Math.cos(Math.PI * k * 4 / 1023) - 1) * .08;
        t[511 - n] = s * (a + b + 1) / k;
    }
    const out = new Int16Array(512);
    for (let p = 0; p < 128; p++) { const at = [p, p + 256, 511 - p, 255 - p], scale = 2048 / at.reduce((n, i) => n + t[i], 0); for (const i of at) out[i] = Math.floor(t[i] * scale + .5); }
    return out;
})();
const clamp = (v: number) => v > 32767 ? 32767 : v < -32768 ? -32768 : v;
const signed = (v: number) => v << 24 >> 24;
const ATTACK = 0, DECAY = 1, SUSTAIN = 2, RELEASE = 3;

class Voice {
    /** Three samples of the block before, then the 16 of this one */
    readonly samples = new Int16Array(19);
    at = 0; block = 0; header = 0; wait = 0; env = 0; hidden = 0; mode = RELEASE; out = 0;
}

export class SoundDsp {
    readonly regs = new Uint8Array(128);
    readonly voices = Array.from({ length: 8 }, () => new Voice());
    /** Called when a voice starts, with its pitch */
    onNote?: (voice: number, pitch: number) => void;
    #ram: Uint8Array = new Uint8Array(0x10000);
    #keyOn = 0; #tick = 0; #counter = 0; #noise = 0x4000;
    #echoAt = 0; #echoSize = 0; readonly #history = new Int32Array(16); #past = 0;
    left = 0; right = 0;

    constructor() { this.regs[0x6c] = 0xe0; }
    attach(ram: Uint8Array) { this.#ram = ram; }
    read(at: number) { return this.regs[at]; }
    write(at: number, v: number) { if (at === 0x4c) this.#keyOn = v; this.regs[at] = at === 0x7c ? 0 : v; }

    #due(rate: number) { return rate > 0 && (this.#counter + PHASE[rate]) % RATES[rate] === 0; }

    #decode(v: Voice) {
        const ram = this.#ram, s = v.samples, header = v.header = ram[v.block], shift = header >> 4, filter = header >> 2 & 3;
        s[0] = s[16]; s[1] = s[17]; s[2] = s[18];
        for (let i = 0; i < 16; i++) {
            const byte = ram[v.block + 1 + (i >> 1) & 0xffff], nibble = (i & 1 ? byte & 15 : byte >> 4) << 28 >> 28, one = s[i + 2], two = s[i + 1] >> 1;
            let n = shift < 13 ? nibble << shift >> 1 : nibble < 0 ? -2048 : 0;
            if (filter === 1) n += (one >> 1) + (-one >> 5);
            else if (filter === 2) n += one - two + (two >> 4) + (one * -3 >> 6);
            else if (filter === 3) n += one - two + (one * -13 >> 7) + (two * 3 >> 4);
            s[i + 3] = clamp(n) << 1;
        }
    }
    #entry(n: number, loop: boolean) { const at = this.regs[0x5d] * 256 + this.regs[n * 16 + 4] * 4 + (loop ? 2 : 0) & 0xffff; return this.#ram[at] | this.#ram[at + 1 & 0xffff] << 8; }

    #envelope(v: Voice, n: number) {
        let env = v.env;
        if (v.mode === RELEASE) { v.env = Math.max(0, env - 8); return; }
        const one = this.regs[n * 16 + 5]; let level = this.regs[n * 16 + 6], rate: number;
        if (one & 128) {
            if (v.mode === ATTACK) { rate = (one & 15) * 2 + 1; env += rate < 31 ? 32 : 1024; } else { env--; env -= env >> 8; rate = v.mode === DECAY ? (one >> 3 & 14) + 16 : level & 31; }
        } else {
            level = this.regs[n * 16 + 7]; const kind = level >> 5;
            if (kind < 4) { env = level * 16; rate = 31; } else {
                rate = level & 31;
                if (kind === 4) env -= 32; else if (kind === 5) { env--; env -= env >> 8; } else env += kind === 7 && v.hidden >= 0x600 ? 8 : 32;
            }
        }
        if (v.mode === DECAY && env >> 8 === level >> 5) v.mode = SUSTAIN;
        v.hidden = env;
        if (env > 2047 || env < 0) { env = env < 0 ? 0 : 2047; if (v.mode === ATTACK) v.mode = DECAY; }
        if (this.#due(rate)) v.env = env;
    }

    /** Makes the next sample, into left and right */
    step() {
        const r = this.regs, flags = r[0x6c];
        this.#counter = this.#counter ? this.#counter - 1 : 30719;
        if (this.#tick ^= 1) {
            const on = this.#keyOn, off = r[0x5c]; this.#keyOn = 0;
            for (let i = 0; i < 8; i++) {
                const v = this.voices[i];
                if (on >> i & 1) { v.wait = 5; v.mode = ATTACK; v.env = v.hidden = 0; r[0x7c] &= ~(1 << i); this.onNote?.(i, r[i * 16 + 2] | (r[i * 16 + 3] & 63) << 8); }
                if (off >> i & 1) v.mode = RELEASE;
            }
        }
        if (this.#due(flags & 31)) this.#noise = (this.#noise << 13 ^ this.#noise << 14) & 0x4000 | this.#noise >> 1;

        let left = 0, right = 0, echoLeft = 0, echoRight = 0, before = 0;
        for (let i = 0; i < 8; i++) {
            const v = this.voices[i], at = i * 16, bit = 1 << i;
            let pitch = r[at + 2] | (r[at + 3] & 63) << 8, out = 0;
            if (r[0x2d] & bit && i) pitch += (before >> 5) * pitch >> 10;
            if (v.wait) {
                if (v.wait === 5) { v.block = this.#entry(i, false); v.samples.fill(0); v.at = 0; this.#decode(v); }
                v.wait--;
            } else {
                if (v.env) {
                    if (r[0x3d] & bit) out = this.#noise * 2 << 16 >> 16;
                    else {
                        const s = v.samples, n = v.at >> 12, f = v.at >> 4 & 255;
                        out = (GAUSS[255 - f] * s[n] >> 11) + (GAUSS[511 - f] * s[n + 1] >> 11) + (GAUSS[256 + f] * s[n + 2] >> 11) << 16 >> 16;
                        out = clamp(out + (GAUSS[f] * s[n + 3] >> 11)) & ~1;
                    }
                    out = out * v.env >> 11 & ~1;
                }
                this.#envelope(v, i);
                v.at += Math.min(pitch, 0x7fff);
                while (v.at >= 0x10000) {
                    v.at -= 0x10000;
                    if (v.header & 1) { v.block = this.#entry(i, true); r[0x7c] |= bit; } else v.block = v.block + 9 & 0xffff;
                    this.#decode(v);
                }
            }
            // The last block of a sample without a loop is not heard
            if (flags & 128 || !v.wait && (v.header & 3) === 1) { v.mode = RELEASE; v.env = 0; }
            r[at + 8] = v.env >> 4; r[at + 9] = out >> 8 & 255; before = v.out = out;
            const l = out * signed(r[at]) >> 7, h = out * signed(r[at + 1]) >> 7;
            left = clamp(left + l); right = clamp(right + h);
            if (r[0x4d] & bit) { echoLeft = clamp(echoLeft + l); echoRight = clamp(echoRight + h); }
        }

        // Echo: a stretch of memory that is read, filtered and written again
        const ram = this.#ram, at = r[0x6d] * 256 + this.#echoAt & 0xffff, word = (a: number) => (ram[a & 0xffff] | ram[a + 1 & 0xffff] << 8) << 16 >> 16;
        this.#past = this.#past + 1 & 7;
        this.#history[this.#past * 2] = word(at) >> 1; this.#history[this.#past * 2 + 1] = word(at + 2) >> 1;
        let wetLeft = 0, wetRight = 0;
        for (let k = 0; k < 8; k++) {
            if (k === 7) { wetLeft = wetLeft << 16 >> 16; wetRight = wetRight << 16 >> 16; }
            const c = signed(r[k * 16 + 15]), h = (this.#past + 1 + k & 7) * 2;
            wetLeft += this.#history[h] * c >> 6; wetRight += this.#history[h + 1] * c >> 6;
        }
        wetLeft = clamp(wetLeft) & ~1; wetRight = clamp(wetRight) & ~1;
        if (!(flags & 32)) {
            const back = signed(r[0x0d]), put = (a: number, v: number) => { ram[a & 0xffff] = v & 254; ram[a + 1 & 0xffff] = v >> 8 & 255; };
            put(at, clamp(echoLeft + (wetLeft * back >> 7))); put(at + 2, clamp(echoRight + (wetRight * back >> 7)));
        }
        if (!this.#echoAt) this.#echoSize = (r[0x7d] & 15) * 2048;
        this.#echoAt += 4; if (this.#echoAt >= this.#echoSize) this.#echoAt = 0;

        if (flags & 64) { this.left = this.right = 0; return; }
        this.left = clamp((left * signed(r[0x0c]) >> 7) + (wetLeft * signed(r[0x2c]) >> 7));
        this.right = clamp((right * signed(r[0x1c]) >> 7) + (wetRight * signed(r[0x3c]) >> 7));
    }
}
