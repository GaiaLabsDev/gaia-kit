// The sound chip of the SNES as a whole: takes a sound program with its songs and samples, and gives what the console would play.
// It knows no game. Where a game keeps its program, and what it sends to it, comes from the caller.
import { SoundDsp } from './dsp.ts';
import { Spc700 } from './spc700.ts';

/** Samples in a second, of each channel */
export const CHIP_RATE = 32000;
const CYCLES = 32;   // of the processor for each sample

/** Bytes for the memory of the chip */
export interface Upload { to: number; data: Uint8Array }
/** Two channels, from -1 to 1, as Web Audio takes them */
export interface Stereo { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }

export class SoundChip {
    readonly dsp = new SoundDsp(); readonly cpu = new Spc700(this.dsp);
    #owed = 0; #frames = 0;

    /** @param program what the chip holds when it starts, @param start address of its first instruction */
    constructor(program: Upload[], start: number) {
        this.dsp.attach(this.cpu.ram); this.cpu.pc = start;
        for (const { to, data } of program) this.cpu.ram.set(data, to);
        this.skip(CHIP_RATE / 10);   // the program sets itself up
    }
    /** Samples made since the chip started */
    get frames() { return this.#frames; }

    #step() { this.#owed += CYCLES; if (this.#owed > 0) this.#owed -= this.cpu.run(this.#owed); this.dsp.step(); this.#frames++; }
    /** Lets time pass without keeping the sound */
    skip(frames: number) { for (let i = 0; i < frames; i++) this.#step(); }
    /** The next stretch of sound */
    render(frames: number): Stereo {
        const left = new Float32Array(frames), right = new Float32Array(frames);
        for (let i = 0; i < frames; i++) { this.#step(); left[i] = this.dsp.left / 32768; right[i] = this.dsp.right / 32768; }
        return { left, right };
    }

    /** Writes one of the four ports, as the game does to start a song or a sound. The numbers are those of the sound program */
    port(n: 0 | 1 | 2 | 3, value: number) { this.cpu.toChip[n] = value; }

    /** Waits for an answer, and a little longer: a program may answer before it reads the byte, and the console is slower than this */
    #until(what: string, done: () => boolean) { for (let i = 0; i < CHIP_RATE; i++) { const there = done(); this.#step(); if (there) return; } throw new Error(`The sound program does not answer (${what})`); }

    /**
     * Sends memory to a running program that has the loader of the chip's own boot ROM built in, as many games do.
     * @param end address in the closing record
     * @param call what makes the program enter its loader, written to port 0
     */
    send(uploads: Upload[], end: number, call = 0xff) {
        const { toChip: out, fromChip: back } = this.cpu;
        out[0] = call;
        this.#until('start', () => back[0] === 0xaa && back[1] === 0xbb);
        let count = 0xcc;
        for (const { to, data } of [...uploads, { to: end, data: new Uint8Array(0) }]) {
            out[2] = to & 255; out[3] = to >> 8; out[1] = data.length ? 1 : 0; out[0] = count;
            this.#until('record', () => back[0] === count);
            for (let i = 0; i < data.length; i++) { out[1] = data[i]; out[0] = i; this.#until('byte', () => back[0] === (i & 255)); }
            count = data.length + 2 & 255 || 2;
        }
        out.fill(0);
        this.skip(CHIP_RATE / 20);
    }
}
