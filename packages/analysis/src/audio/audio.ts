/**
 * `audio`: the sounds of a game as files other programs open.
 *
 *   audio                    every sample as WAV; for Illusion of Gaia also every song as MIDI and one SoundFont for them
 *   audio <file>...          only these samples and songs
 *   --out=<folder>           else local/<game>/reports/audio/<region>/
 *
 * Read-only for the map: it writes WAV, MIDI and SF2 files and nothing else. What it writes is made from the ROM, so it
 * belongs in local/, never in a repository.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { DbFile, SampleView } from '@gaialabs/core';
import type { GaiaCore, Project } from '../project.ts';

export interface AudioOptions { out?: string }

/**
 * The blocks of a BRR sample in the bytes of a file, without the size word that some games keep in front, or the byte
 * that others fill up an odd size with; null when the
 * file holds something else, such as a sound effect or several samples. A sample ends at its first block with the end mark.
 */
export function brrOf(bytes: Uint8Array): Uint8Array | null {
    const head = bytes.length % 9;
    if (head > 1 && !(head === 2 && (bytes[0] | bytes[1] << 8) === bytes.length - 2)) return null;
    const brr = head === 1 ? bytes.subarray(0, -1) : bytes.subarray(head);
    if (brr.length < 18) return null;   // one block of 16 values is no sound; other data of that size can look like it
    for (let at = 0; at < brr.length; at += 9) if (((brr[at] & 1) === 1) !== (at + 9 === brr.length)) return null;
    return brr;
}

/** Whether the samples are those core has names, loop starts and envelopes for: files sfx00 to sfx3B of the same sizes */
export function hasSampleTable(core: GaiaCore, samples: Map<string, Uint8Array>): boolean {
    return core.SAMPLE_TABLE.every(s => samples.get(sampleFile(s.id))?.length === s.sampleLength);
}
const sampleFile = (id: number) => `sfx${id.toString(16).toUpperCase().padStart(2, '0')}`;

export async function runAudio(project: Project, names: string[], o: AudioOptions): Promise<boolean> {
    const core = project.core, module = await project.loadDb(), root = core.DbRootUtils.fromGameModule(module);
    const rom = new Uint8Array(readFileSync(project.romPath()));
    const bytesOf = (file: DbFile) => core.readRomFile(rom, file, root.fileTypes[file.type], { compression: root.compression, codecs: module.compression });
    const kind = (file: DbFile) => root.fileTypes[file.type]?.type as string | undefined;
    const all = new Map(root.files.map(f => [f.name, f] as [string, DbFile]));
    for (const name of names) {
        const file = all.get(name);
        if (!file) { console.error(`${name}: no file of that name in files.json`); return false; }
        if (kind(file) !== 'Sound' && kind(file) !== 'Music') { console.error(`${name}: its file type is ${kind(file)}, not Sound or Music`); return false; }
    }
    const wanted = (file: DbFile) => !names.length || names.includes(file.name);

    const samples = new Map<string, Uint8Array>(), views = new Map<string, SampleView>(), songs: DbFile[] = [], other: string[] = [];
    for (const file of all.values()) {
        if (kind(file) === 'Music') songs.push(file);
        if (kind(file) !== 'Sound') continue;
        // The view of a file knows its layout, and may know its rate and loop. Without one, the bytes have to look like a sample
        const spec = core.viewOf(file, root.fileTypes[file.type]);
        if (spec) {
            const view = core.decodeView(bytesOf(file), spec, module.codecs);
            if (view.format === 'sample') {
                views.set(file.name, view);
                if (view.blocks) samples.set(file.name, view.blocks);
                continue;
            }
        }
        const brr = brrOf(bytesOf(file));
        if (brr) samples.set(file.name, brr); else if (wanted(file)) other.push(file.name);
    }
    const table = hasSampleTable(core, samples);
    const folder = o.out ?? join(dirname(dirname(project.extractedDir)), 'reports', 'audio', project.region);
    const write = (path: string, bytes: Uint8Array) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), bytes); };
    // local/<game> may be a Git repository of its own: nothing made from the ROM may get into it
    if (o.out === undefined) write('.gitignore', new TextEncoder().encode('*\n'));
    let ok = true, wavs = 0, unknownLoops = 0;

    for (const name of new Set([...samples.keys(), ...views.keys()])) {
        if (!wanted(all.get(name)!)) continue;
        const known = table ? core.SAMPLE_TABLE.find(s => sampleFile(s.id) === name) : undefined;
        const view = views.get(name) ?? core.decodeView(samples.get(name)!, { codec: 'snes-brr' }) as SampleView, { repeats } = view;
        // With a loop, the passes are written out until they come again, so that the WAV repeats as the console does
        const played = view.played ?? (repeats && known ? core.decodeBrrLooped(samples.get(name)!, known.loopStartOffset) : undefined);
        const pcm = played?.pcm ?? view.pcm, loop = played?.loopStart ?? (repeats ? view.loopStart : undefined);
        if (repeats && loop === undefined) unknownLoops++;
        const label = known ? `_${known.name.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').toLowerCase()}` : '';
        write(join('samples', `${name}${label}.wav`), core.pcmToWav(pcm, view.rate, loop));
        wavs++;
    }
    if (wavs) console.log(`${wavs} samples as WAV, ${core.BRR_SAMPLE_RATE} Hz${unknownLoops ? `; ${unknownLoops} of them repeat in the game, but where is not in the sample, so the WAV has no loop mark` : ''}`);
    if (other.length) console.log(`${other.length} Sound files are not single BRR samples and were left out: ${other.slice(0, 5).join(', ')}${other.length > 5 ? ', ...' : ''}`);

    const chosen = songs.filter(wanted);
    if (chosen.length && !table) {
        console.log(`${chosen.length} songs left out: core reads only the songs of Illusion of Gaia so far`);
        if (names.length) ok = false;
    } else if (chosen.length) {
        let midis = 0; const silent: string[] = [];
        for (const file of chosen) {
            try {
                const song = core.decodeBgm(core.parseBgm(bytesOf(file)), file.name);
                if (core.countNoteEvents(song.song) === 0) { silent.push(file.name); continue; }
                write(join('midi', `${file.name}.mid`), core.bgmToMidi(song, file.name, { engine: project.region === 'jp' ? 'jp' : 'us' }));
                midis++;
            } catch (error) { console.error(`${file.name}: ${(error as Error).message}`); ok = false; }
        }
        console.log(`${midis} songs as MIDI${silent.length ? `; without notes, left out: ${silent.join(', ')}` : ''}`);
        if (midis) {
            write(core.SF2_FILENAME, core.buildSoundFont(core.instrumentSamples(id => samples.get(sampleFile(id)))));
            console.log(`${core.SF2_FILENAME}: the instruments of the MIDI files. Load it in the MIDI player, else they sound wrong`);
        }
    }
    if (!wavs && !chosen.length && !other.length) { console.error('No files of the types Sound and Music in files.json'); return false; }
    console.log(`-> ${relative(process.cwd(), folder) || folder}`);
    return ok;
}
