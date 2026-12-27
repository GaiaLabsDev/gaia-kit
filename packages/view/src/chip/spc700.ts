// The processor of the SNES sound chip: runs the sound program of a game as the console does. No DOM here.
// Written from the public description of the instruction set. Timing is exact to the instruction, which is all that music needs.
const CYCLES = Uint8Array.from([
    2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 4, 6, 8, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 6, 5, 2, 2, 4, 6,
    2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 4, 5, 2, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 6, 5, 2, 2, 3, 8,
    2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 4, 6, 6, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 4, 5, 2, 2, 4, 3,
    2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 4, 5, 5, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 3, 6,
    2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 2, 4, 5, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 12, 5,
    3, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 2, 4, 4, 2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 3, 4,
    3, 8, 4, 5, 4, 5, 4, 7, 2, 5, 6, 4, 5, 2, 4, 9, 2, 8, 4, 5, 5, 6, 6, 7, 4, 5, 5, 5, 2, 2, 6, 3,
    2, 8, 4, 5, 3, 4, 3, 6, 2, 4, 5, 3, 4, 3, 4, 3, 2, 8, 4, 5, 4, 5, 5, 6, 3, 4, 5, 4, 2, 2, 4, 3,
]);
const N = 0x80, V = 0x40, P = 0x20, B = 0x10, H = 8, I = 4, Z = 2, C = 1;

export interface Dsp { read(at: number): number; write(at: number, value: number): void }

export class Spc700 {
    readonly ram = new Uint8Array(0x10000);
    /** What the console writes for the sound chip to read, and the answers */
    readonly toChip = new Uint8Array(4); readonly fromChip = new Uint8Array(4);
    pc = 0; a = 0; x = 0; y = 0; sp = 0xef; psw = 0; stopped = false;
    readonly #dsp: Dsp; #dspAt = 0; #control = 0;
    readonly #timers = [0, 1, 2].map(n => ({ every: n < 2 ? 128 : 16, wait: 0, target: 0, count: 0, out: 0 }));
    constructor(dsp: Dsp) { this.#dsp = dsp; }

    /** Runs about this many cycles and says how many it was */
    run(cycles: number): number {
        let done = 0;
        while (done < cycles) {
            if (this.stopped) return cycles;
            const n = this.#step(); done += n;
            for (let i = 0; i < 3; i++) {
                const t = this.#timers[i];
                t.wait += n;
                while (t.wait >= t.every) { t.wait -= t.every; if (this.#control >> i & 1 && (t.count = t.count + 1 & 255) === t.target) { t.count = 0; t.out = t.out + 1 & 15; } }
            }
        }
        return done;
    }

    // ---- Memory ----
    #get(at: number): number {
        if (at < 0xf0 || at > 0xff) return this.ram[at];
        if (at === 0xf2) return this.#dspAt;
        if (at === 0xf3) return this.#dsp.read(this.#dspAt & 127);
        if (at >= 0xf4 && at < 0xf8) return this.toChip[at - 0xf4];
        if (at >= 0xfd) { const t = this.#timers[at - 0xfd], v = t.out; t.out = 0; return v; }
        return at === 0xf8 || at === 0xf9 ? this.ram[at] : 0;
    }
    #set(at: number, v: number) {
        this.ram[at] = v;
        if (at < 0xf0 || at > 0xff) return;
        if (at === 0xf1) {
            this.#timers.forEach((t, i) => { if (v >> i & 1 && !(this.#control >> i & 1)) t.count = t.out = 0; });
            if (v & 0x10) this.toChip.fill(0, 0, 2);
            if (v & 0x20) this.toChip.fill(0, 2, 4);
            this.#control = v;
        } else if (at === 0xf2) this.#dspAt = v;
        else if (at === 0xf3) { if (this.#dspAt < 128) this.#dsp.write(this.#dspAt, v); }
        else if (at >= 0xf4 && at < 0xf8) this.fromChip[at - 0xf4] = v;
        else if (at >= 0xfa && at < 0xfd) this.#timers[at - 0xfa].target = v;
    }
    #next() { const v = this.ram[this.pc]; this.pc = this.pc + 1 & 0xffff; return v; }
    #next16() { return this.#next() | this.#next() << 8; }
    #page() { return (this.psw & P) << 3; }
    #dp(plus = 0) { return this.#next() + plus & 255 | this.#page(); }
    #word(at: number) { return this.#get(at) | this.#get(at & 0xff00 | at + 1 & 255) << 8; }
    #push(v: number) { this.ram[0x100 | this.sp] = v; this.sp = this.sp - 1 & 255; }
    #pop() { this.sp = this.sp + 1 & 255; return this.ram[0x100 | this.sp]; }
    #call(to: number) { this.#push(this.pc >> 8); this.#push(this.pc & 255); this.pc = to; }

    // ---- Arithmetic ----
    #flag(bit: number, on: boolean | number) { this.psw = on ? this.psw | bit : this.psw & ~bit; }
    #nz(v: number) { this.psw = this.psw & ~(N | Z) | v & N | (v ? 0 : Z); return v; }
    #nz16(v: number) { this.psw = this.psw & ~(N | Z) | v >> 8 & N | (v ? 0 : Z); return v; }
    #add(a: number, b: number) {
        const r = a + b + (this.psw & C);
        this.#flag(H, (a ^ b ^ r) & 16); this.#flag(V, ~(a ^ b) & (a ^ r) & 128); this.#flag(C, r > 255);
        return this.#nz(r & 255);
    }
    #compare(a: number, b: number) { this.#flag(C, a >= b); this.#nz(a - b & 255); }
    /** OR, AND, EOR, CMP, ADC, SBC by the upper three bits of the opcode. CMP gives back what was there */
    #alu(kind: number, a: number, b: number): number {
        switch (kind) {
            case 0: return this.#nz(a | b);
            case 1: return this.#nz(a & b);
            case 2: return this.#nz(a ^ b);
            case 3: this.#compare(a, b); return a;
            case 4: return this.#add(a, b);
            default: return this.#add(a, b ^ 255);
        }
    }
    /** ASL, ROL, LSR, ROR, DEC, INC */
    #shift(kind: number, v: number): number {
        const carry = this.psw & C;
        if (kind < 2) { this.#flag(C, v & 128); return this.#nz(v << 1 & 255 | (kind ? carry : 0)); }
        if (kind < 4) { this.#flag(C, v & 1); return this.#nz(v >> 1 | (kind === 3 ? carry << 7 : 0)); }
        return this.#nz(v + (kind === 4 ? -1 : 1) & 255);
    }
    /** Where the operand of columns 4 to 7 is */
    #operand(op: number): number {
        switch (op & 0x1f) {
            case 0x04: return this.#dp();
            case 0x05: return this.#next16();
            case 0x06: return this.x | this.#page();
            case 0x07: return this.#word(this.#dp(this.x));
            case 0x14: return this.#dp(this.x);
            case 0x15: return this.#next16() + this.x & 0xffff;
            case 0x16: return this.#next16() + this.y & 0xffff;
            default: return this.#word(this.#dp()) + this.y & 0xffff;
        }
    }
    #branch(on: boolean | number): number { const by = this.#next() << 24 >> 24; if (!on) return 0; this.pc = this.pc + by & 0xffff; return 2; }

    #step(): number {
        const op = this.#next(), low = op & 15, high = op >> 4, n = CYCLES[op];
        if (low === 0 && op & 0x10) return n + this.#branch((this.psw & [N, V, C, Z][op >> 6] ? 1 : 0) === (op >> 5 & 1));
        if (low === 1) { this.#call(this.ram[0xffde - high * 2] | this.ram[0xffdf - high * 2] << 8); return n; }
        if (low === 2) { const at = this.#dp(), bit = 1 << (op >> 5), v = this.#get(at); this.#set(at, op & 16 ? v & ~bit : v | bit); return n; }
        if (low === 3) { const v = this.#get(this.#dp()) >> (op >> 5) & 1; return n + this.#branch(v === (op & 16 ? 0 : 1)); }
        if (low >= 4 && low <= 7) {
            const at = this.#operand(op);
            if (high < 12) this.a = this.#alu(op >> 5, this.a, this.#get(at)); else if (high < 14) this.#set(at, this.a); else this.a = this.#nz(this.#get(at));
            return n;
        }
        if (high < 12 && low === 8) {
            const b = this.#next();
            if (op & 16) { const at = this.#dp(), v = this.#alu(op >> 5, this.#get(at), b); if (high !== 7) this.#set(at, v); } else this.a = this.#alu(op >> 5, this.a, b);
            return n;
        }
        if (high < 12 && low === 9) {
            const b = this.#get(op & 16 ? this.y | this.#page() : this.#dp()), at = op & 16 ? this.x | this.#page() : this.#dp(), v = this.#alu(op >> 5, this.#get(at), b);
            if (high >> 1 !== 3) this.#set(at, v);
            return n;
        }
        if (high < 12 && (low === 11 || low === 12)) {
            if (low === 12 && op & 16) this.a = this.#shift(op >> 5, this.a);
            else { const at = low === 12 ? this.#next16() : this.#dp(op & 16 ? this.x : 0); this.#set(at, this.#shift(op >> 5, this.#get(at))); }
            return n;
        }
        return n + this.#other(op);
    }
    #other(op: number): number {
        const word = () => { const at = this.#dp(); return [at, this.#word(at)]; }, put = (at: number, v: number) => { this.#set(at, v & 255); this.#set(at & 0xff00 | at + 1 & 255, v >> 8 & 255); };
        const bit = () => { const w = this.#next16(); return this.#get(w & 0x1fff) >> (w >> 13) & 1; };
        switch (op) {
            case 0x00: break;
            case 0x20: this.#flag(P, 0); break;
            case 0x40: this.#flag(P, 1); break;
            case 0x60: this.#flag(C, 0); break;
            case 0x80: this.#flag(C, 1); break;
            case 0xa0: this.#flag(I, 1); break;
            case 0xc0: this.#flag(I, 0); break;
            case 0xe0: this.psw &= ~(V | H); break;
            case 0xed: this.psw ^= C; break;
            // Moves
            case 0xc8: this.#compare(this.x, this.#next()); break;
            case 0xad: this.#compare(this.y, this.#next()); break;
            case 0x1e: this.#compare(this.x, this.#get(this.#next16())); break;
            case 0x3e: this.#compare(this.x, this.#get(this.#dp())); break;
            case 0x5e: this.#compare(this.y, this.#get(this.#next16())); break;
            case 0x7e: this.#compare(this.y, this.#get(this.#dp())); break;
            case 0xc9: this.#set(this.#next16(), this.x); break;
            case 0xcb: this.#set(this.#dp(), this.y); break;
            case 0xcc: this.#set(this.#next16(), this.y); break;
            case 0xd8: this.#set(this.#dp(), this.x); break;
            case 0xd9: this.#set(this.#dp(this.y), this.x); break;
            case 0xdb: this.#set(this.#dp(this.x), this.y); break;
            case 0xe8: this.a = this.#nz(this.#next()); break;
            case 0xcd: this.x = this.#nz(this.#next()); break;
            case 0x8d: this.y = this.#nz(this.#next()); break;
            case 0xe9: this.x = this.#nz(this.#get(this.#next16())); break;
            case 0xeb: this.y = this.#nz(this.#get(this.#dp())); break;
            case 0xec: this.y = this.#nz(this.#get(this.#next16())); break;
            case 0xf8: this.x = this.#nz(this.#get(this.#dp())); break;
            case 0xf9: this.x = this.#nz(this.#get(this.#dp(this.y))); break;
            case 0xfb: this.y = this.#nz(this.#get(this.#dp(this.x))); break;
            case 0x5d: this.x = this.#nz(this.a); break;
            case 0x7d: this.a = this.#nz(this.x); break;
            case 0x9d: this.x = this.#nz(this.sp); break;
            case 0xbd: this.sp = this.x; break;
            case 0xdd: this.a = this.#nz(this.y); break;
            case 0xfd: this.y = this.#nz(this.a); break;
            case 0xaf: this.#set(this.x | this.#page(), this.a); this.x = this.x + 1 & 255; break;
            case 0xbf: this.a = this.#nz(this.#get(this.x | this.#page())); this.x = this.x + 1 & 255; break;
            case 0x8f: { const v = this.#next(); this.#set(this.#dp(), v); break; }
            case 0xfa: { const v = this.#get(this.#dp()); this.#set(this.#dp(), v); break; }
            // Counting
            case 0x1d: this.x = this.#nz(this.x - 1 & 255); break;
            case 0x3d: this.x = this.#nz(this.x + 1 & 255); break;
            case 0xdc: this.y = this.#nz(this.y - 1 & 255); break;
            case 0xfc: this.y = this.#nz(this.y + 1 & 255); break;
            case 0x1a: { const [at, v] = word(); put(at, this.#nz16(v - 1 & 0xffff)); break; }
            case 0x3a: { const [at, v] = word(); put(at, this.#nz16(v + 1 & 0xffff)); break; }
            // Two bytes at once
            case 0xba: { const v = this.#nz16(word()[1]); this.a = v & 255; this.y = v >> 8; break; }
            case 0xda: put(this.#dp(), this.y << 8 | this.a); break;
            case 0x5a: { const v = word()[1], ya = this.y << 8 | this.a; this.#flag(C, ya >= v); this.#nz16(ya - v & 0xffff); break; }
            case 0x7a: case 0x9a: {
                const v = word()[1], turn = op === 0x9a ? 255 : 0; this.#flag(C, turn);
                this.a = this.#add(this.a, v & 255 ^ turn); this.y = this.#add(this.y, v >> 8 ^ turn); this.#nz16(this.y << 8 | this.a); break;
            }
            case 0xcf: { const v = this.y * this.a; this.a = v & 255; this.y = this.#nz(v >> 8); break; }
            case 0x9e: {
                const ya = this.y << 8 | this.a, x = this.x;
                this.#flag(V, this.y >= x); this.#flag(H, (this.y & 15) >= (x & 15));
                if (this.y < x * 2) { this.a = Math.floor(ya / x) & 255; this.y = ya % x; } else { this.a = 255 - Math.floor((ya - x * 512) / (256 - x)) & 255; this.y = x + (ya - x * 512) % (256 - x) & 255; }
                this.#nz(this.a); break;
            }
            case 0xdf: if (this.a > 0x99 || this.psw & C) { this.a = this.a + 0x60 & 255; this.#flag(C, 1); } if (this.psw & H || (this.a & 15) > 9) this.a = this.a + 6 & 255; this.#nz(this.a); break;
            case 0xbe: if (this.a > 0x99 || !(this.psw & C)) { this.a = this.a - 0x60 & 255; this.#flag(C, 0); } if (!(this.psw & H) || (this.a & 15) > 9) this.a = this.a - 6 & 255; this.#nz(this.a); break;
            case 0x9f: this.a = this.#nz(this.a >> 4 | this.a << 4 & 255); break;
            // Bits
            case 0x0e: case 0x4e: { const at = this.#next16(), v = this.#get(at); this.#nz(this.a - v & 255); this.#set(at, op === 0x0e ? v | this.a : v & ~this.a); break; }
            case 0x0a: this.#flag(C, this.psw & C | bit()); break;
            case 0x2a: this.#flag(C, this.psw & C | bit() ^ 1); break;
            case 0x4a: this.#flag(C, this.psw & C & bit()); break;
            case 0x6a: this.#flag(C, this.psw & C & (bit() ^ 1)); break;
            case 0x8a: this.#flag(C, this.psw & C ^ bit()); break;
            case 0xaa: this.#flag(C, bit()); break;
            case 0xca: { const w = this.#next16(), at = w & 0x1fff, b = w >> 13; this.#set(at, this.#get(at) & ~(1 << b) | (this.psw & C) << b); break; }
            case 0xea: { const w = this.#next16(), at = w & 0x1fff; this.#set(at, this.#get(at) ^ 1 << (w >> 13)); break; }
            // Stack
            case 0x0d: this.#push(this.psw); break;
            case 0x2d: this.#push(this.a); break;
            case 0x4d: this.#push(this.x); break;
            case 0x6d: this.#push(this.y); break;
            case 0x8e: this.psw = this.#pop(); break;
            case 0xae: this.a = this.#pop(); break;
            case 0xce: this.x = this.#pop(); break;
            case 0xee: this.y = this.#pop(); break;
            // Jumps
            case 0x2f: return this.#branch(1);
            case 0x2e: case 0xde: { const v = this.#get(this.#dp(op === 0xde ? this.x : 0)); return this.#branch(v !== this.a); }
            case 0x6e: { const at = this.#dp(), v = this.#get(at) - 1 & 255; this.#set(at, v); return this.#branch(v); }
            case 0xfe: this.y = this.y - 1 & 255; return this.#branch(this.y);
            case 0x5f: this.pc = this.#next16(); break;
            case 0x1f: { const at = this.#next16() + this.x & 0xffff; this.pc = this.#get(at) | this.#get(at + 1 & 0xffff) << 8; break; }
            case 0x3f: { const to = this.#next16(); this.#call(to); break; }
            case 0x4f: { const to = 0xff00 | this.#next(); this.#call(to); break; }
            case 0x0f: this.#call(this.ram[0xffde] | this.ram[0xffdf] << 8); this.#push(this.psw); this.psw = this.psw & ~I | B; break;
            case 0x7f: this.psw = this.#pop(); // falls through
            case 0x6f: { const l = this.#pop(); this.pc = l | this.#pop() << 8; break; }
            case 0xef: case 0xff: this.stopped = true; break;
        }
        return 0;
    }
}
