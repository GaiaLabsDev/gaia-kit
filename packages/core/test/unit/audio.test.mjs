// Audio: BRR samples as the sound chip decodes them, tempo slides, set-up patterns and loop markers. All bytes here are made up.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAN_CURVE, VELOCITY_TABLE_A, bgmToMidi, buildMidiTracks, decodeBrr, disassembleSong, disassembleTrack, expandSlides, expandTempo, instrumentSamples, nspcPanToMidi, pcmToWav, pitchCurve, tempoByteToMicrosecondsPerQuarter } from '../../dist/index.mjs';

/** A BRR block: shift, filter, flags (1 end, 2 loop) and 16 nibbles */
const block = (shift, filter, flags, nibbles) => [shift << 4 | filter << 2 | flags, ...Array.from({ length: 8 }, (_, i) => (nibbles[i * 2] & 15) << 4 | nibbles[i * 2 + 1] & 15)];
const flat = (v) => Array(16).fill(v);
const pcm = (...blocks) => [...decodeBrr(Uint8Array.from(blocks.flat())).pcm];

test('brr: filter 1 rounds as the chip does', () => {
  // first value 1 << 1 >> 1 = 1, then s = 0 + 1 + (-1 >> 4) = 0
  assert.deepEqual(pcm(block(1, 1, 1, [1, ...Array(15).fill(0)])).slice(0, 3), [2, 0, 0]);
  // -17: -17 + (17 >> 4) = -16, then -16 + 1 = -15, then -15 + 0 = -15
  const falling = pcm(block(0, 0, 0, Array(16).fill(0)), block(5, 1, 1, [-1, ...Array(15).fill(0)]));
  assert.deepEqual(falling.slice(16, 21), [-32, -30, -30, -30, -30]);
});
test('brr: the filters go on from the wrapped value', () => {
  const out = pcm(block(12, 0, 0, flat(7)), block(12, 1, 1, flat(7)));
  assert.equal(out[15], 28672);
  // 14336 + 14336 - 896 = 27776, doubled and wrapped to -9984; the next step starts from -4992, not from 27776
  assert.equal(out[16], -9984);
  assert.equal(out[17], (14336 - 4992 + 312) * 2);
});
test('brr: the lowest value and the shifts that the chip does not have', () => {
  const low = pcm(block(12, 0, 0, flat(-8)), block(12, 2, 1, flat(-8)));
  assert.equal(low[0], -32768);
  assert.ok(low.includes(0), 'a value clamped to -32768 doubles to 0');
  assert.deepEqual(pcm(block(13, 0, 1, [-1, 7, ...Array(14).fill(0)])).slice(0, 2), [-4096, 0]);
});
test('brr: the loop start comes from the sample directory', () => {
  const data = Uint8Array.from([...block(4, 0, 0, flat(1)), ...block(4, 0, 2, flat(1)), ...block(4, 0, 3, flat(1))]);
  assert.equal(decodeBrr(data).looped, true);
  assert.equal(decodeBrr(data).loopSample, undefined);
  assert.equal(decodeBrr(data, 18).loopSample, 32);
  assert.equal(decodeBrr(data, 0).loopSample, 0);
  const once = decodeBrr(Uint8Array.from(block(4, 0, 1, flat(1))), 0);
  assert.deepEqual([once.looped, once.loopSample], [false, undefined]);
  assert.equal(decodeBrr(new Uint8Array(0)).looped, false);
});

test('tempo slide: one step a tick, the target with the last', () => {
  // step trunc(-4 * 256 / 6) = -170: 1110, 1024 -> high bytes 19, 18, 18, 17, 16, then 16
  assert.deepEqual(expandTempo([{ tick: 0, value: 20 }, { tick: 10, value: 16, time: 6 }], 100),
    [{ tick: 0, value: 20 }, { tick: 10, value: 19 }, { tick: 11, value: 18 }, { tick: 13, value: 17 }, { tick: 14, value: 16 }]);
  assert.deepEqual(expandTempo([{ tick: 5, value: 34, time: 2 }], 100), [{ tick: 0, value: 32 }, { tick: 5, value: 33 }, { tick: 6, value: 34 }]);
});
test('tempo slide: ends with the song, goes on after a set tempo, and time 0 is none', () => {
  assert.deepEqual(expandTempo([{ tick: 0, value: 20 }, { tick: 10, value: 10, time: 10 }], 12).at(-1), { tick: 11, value: 18 });
  assert.deepEqual(expandTempo([{ tick: 0, value: 20 }, { tick: 0, value: 16, time: 4 }, { tick: 2, value: 40 }], 9).map((c) => c.value), [19, 18, 39, 16]);
  assert.deepEqual(expandTempo([{ tick: 0, value: 20 }, { tick: 3, value: 40, time: 0 }], 9), [{ tick: 0, value: 20 }]);
  assert.deepEqual(expandTempo([], 9), [{ tick: 0, value: 32 }]);
});

/** A song at $5532: a pattern with commands only, then one of 48 ticks that repeats (or not) */
function song(repeats) {
  const base = 0x5532, word = (v) => [v & 255, v >> 8], list = base + 2, first = list + 10, second = first + 16, setup = second + 16;
  const setupBytes = [0xe7, 0x34, 0xe5, 0x1d, 0xed, 0x80, 0x00], notes = [0xe8, 24, 0x30, 0x18, 0x7f, 0x8c, 0x8d, 0x00];
  const data = [...word(list), ...word(first), ...word(second), ...(repeats ? [...word(0xff), ...word(list + 2)] : [0, 0, 0, 0]), 0, 0,
    ...word(setup), ...Array(14).fill(0), ...word(setup + setupBytes.length), ...Array(14).fill(0), ...setupBytes, ...notes];
  return { layout: 'standard', instruments: [], driverInitScript: null, velocityTable: VELOCITY_TABLE_A, sampleDir: [], songBasePtr: base, sampleEndPtr: 0, spcSlots: [0x0e], sampleIds: [0x0f],
    song: disassembleSong(Uint8Array.from(data), base, VELOCITY_TABLE_A, 'standard') };
}
test('song: commands of a pattern without any length count', () => {
  const { introEvents, loopEvents } = song(true).song.channels[0];
  assert.deepEqual(introEvents, [{ kind: 'pattern' }, { kind: 'tempo', value: 0x34 }, { kind: 'mainVolume', value: 0x1d }, { kind: 'volume', value: 0x80 }]);
  assert.deepEqual(loopEvents.map((e) => e.kind), ['pattern', 'tempoSlide', 'note', 'note']);
});
test('song: a command within a held note keeps its place', () => {
  // note of 24, volume, tie of 24, pan, tie of 24, then a note
  const track = Uint8Array.from([24, 0x7f, 0x8c, 0xed, 0x40, 0xc8, 0xe1, 10, 0xc8, 0x8d, 0x00]);
  const { events, ticks } = disassembleTrack(track, 0x1000, 0x1000, VELOCITY_TABLE_A);
  assert.deepEqual(events.map((e) => [e.kind, e.duration ?? e.value]), [['note', 24], ['volume', 0x40], ['rest', 24], ['pan', 10], ['rest', 24], ['note', 24], ['end', undefined]]);
  assert.equal(events[0].gateTime, 48 + 22);
  assert.equal(ticks, 96);
  // without a command in between it stays one note
  const plain = disassembleTrack(Uint8Array.from([24, 0x7f, 0x8c, 0xc8, 0x00]), 0x1000, 0x1000, VELOCITY_TABLE_A).events[0];
  assert.deepEqual([plain.duration, plain.gateTime], [48, 24 + 22]);
});
test('midi: tempo changes and loop markers', () => {
  const [conductor, voice] = buildMidiTracks(song(true));
  assert.deepEqual(conductor.markers, [{ tick: 960, text: 'loopStart' }, { tick: 960 + 48 * 20, text: 'loopEnd' }]);
  const at = (value) => conductor.tempos.find((t) => t.microsecondsPerQuarter === tempoByteToMicrosecondsPerQuarter(value))?.tick;
  assert.equal(at(0x33), 960);
  assert.equal(at(0x30), 960 + 18 * 20); // 19 steps of -42 pass 3 * 256
  assert.equal(voice.controls.find((c) => c.controller === 7).value, 64);
  const text = Buffer.from(bgmToMidi(song(true))).toString('latin1');
  assert.ok(text.includes('\xff\x06\x09loopStart') && text.includes('\xff\x06\x07loopEnd'));
  assert.deepEqual(buildMidiTracks(song(false))[0].markers, []);
});

/** A decoded song with these events in its first channel */
const withEvents = (events) => ({ ...song(false), song: { ...song(false).song, channels: Array.from({ length: 8 }, (_, i) => ({ introPtr: 0, loopPtr: 0, introEvents: i ? [] : events, loopEvents: [] })) } });
const note = (duration) => ({ kind: 'note', pitch: 0x8c, midiNote: 36, duration, gateTime: duration, velocity: 100 });
const controls = (events, controller) => buildMidiTracks(withEvents(events))[1].controls.filter((c) => c.controller === controller).map((c) => [(c.tick - 960) / 20, c.value]);
const full = { kind: 'mainVolume', value: 0x1d }; // $1D - $1E = 255

test('slides: channel volume, one step a tick', () => {
  // step (0 - 255) * 256 / 4 = -16320: 191.25, 127.5, 63.75, 0
  assert.deepEqual(controls([full, { kind: 'volume', value: 255 }, note(10), { kind: 'volumeSlide', time: 4, value: 0 }, note(10)], 7), [[0, 127], [10, 95], [11, 63], [12, 31], [13, 0]]);
});
test('slides: a new pattern stops them where they are', () => {
  assert.deepEqual(controls([full, { kind: 'volume', value: 255 }, { kind: 'volumeSlide', time: 4, value: 0 }, note(2), { kind: 'pattern' }, note(10)], 7), [[0, 95], [1, 63]]);
});
test('slides: the song volume takes its target as it is, and all channels follow', () => {
  assert.deepEqual(controls([{ kind: 'mainVolume', value: 0x1e + 200 }, { kind: 'volume', value: 255 }, note(5), { kind: 'mainVolumeSlide', time: 1, value: 100 }, note(5)], 7), [[0, 100], [5, 50]]);
  assert.deepEqual(controls([note(5)], 7), [[0, 0]], 'silent until a song sets its volumes');
});
test('slides: pan, with the steps between two places of the curve', () => {
  assert.deepEqual([nspcPanToMidi(20), nspcPanToMidi(10), nspcPanToMidi(0)], [0, 64, 127]);
  const between = nspcPanToMidi(10.5);
  assert.ok(between < nspcPanToMidi(10) && between > nspcPanToMidi(11));
  assert.equal(PAN_CURVE.length, 21);
  const pan = controls([{ kind: 'pan', value: 0 }, note(4), { kind: 'panSlide', time: 10, value: 20 }, note(20)], 10);
  assert.deepEqual([pan[0], pan.at(-1)], [[0, 127], [13, 0]]);
  assert.ok(pan.every((p, i) => !i || p[1] < pan[i - 1][1]));
  assert.deepEqual(expandSlides([{ tick: 2, value: 1, time: 4 }], 4, 0), [{ tick: 0, value: 0 }, { tick: 2, value: .25 }, { tick: 3, value: .5 }]);
});

test('wav: a loop mark for samplers', () => {
  const plain = pcmToWav(new Int16Array(32), 32000), looped = Buffer.from(pcmToWav(new Int16Array(32), 32000, 16));
  assert.equal(plain.length, 44 + 64);
  assert.equal(looped.length, 44 + 64 + 68);
  assert.equal(looped.readUInt32LE(4), looped.length - 8);
  assert.equal(looped.toString('latin1', 108, 112), 'smpl');
  assert.deepEqual([looped.readUInt32LE(112), looped.readUInt32LE(108 + 16), looped.readUInt32LE(108 + 36), looped.readUInt32LE(108 + 52), looped.readUInt32LE(108 + 56)], [60, 31250, 1, 16, 31]);
});
test('instruments: from bytes, without a folder', () => {
  const [sample, ...others] = instrumentSamples((id) => id === 3 ? new Uint8Array(9 * 4) : undefined);
  assert.deepEqual([sample.id, sample.pcm.length, others.length], [3, 64, 0]);
});

const at = (curve, tick) => curve.findLast((c) => c.tick <= tick)?.value ?? 0;
test('pitch: a note that comes in from below, one step a tick', () => {
  const from = { tick: 0, kind: 'pitchEnvelope', to: false, delay: 0, length: 4, semitones: 2 };
  const curve = pitchCurve([from, { tick: 0, kind: 'note', length: 10 }]);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((t) => at(curve, t)), [-512, -384, -256, -128, 0, 0]);
  assert.equal(at(curve, 1.5), -320, 'even between two ticks');
  const later = pitchCurve([from, { tick: 0, kind: 'note', length: 10 }, { tick: 10, kind: 'pitchEnvelopeOff' }, { tick: 10, kind: 'note', length: 5 }]);
  assert.equal(at(later, 10), 0, 'off again');
});
test('pitch: a note that slides away after a delay stays there, the next one starts anew', () => {
  const to = { tick: 0, kind: 'pitchEnvelope', to: true, delay: 3, length: 2, semitones: -2 }, note = (tick) => ({ tick, kind: 'note', length: 8 });
  const curve = pitchCurve([{ tick: 0, kind: 'tuning', value: 64 }, to, note(0), note(8)]);
  assert.deepEqual([0, 3, 4, 5, 7, 8].map((t) => at(curve, t)), [64, 64, -192, -448, -448, 64]);
  assert.equal(at(pitchCurve([{ tick: 0, kind: 'tuning', value: 64 }, to, note(0)], true), 7), -512, 'the Japanese engine drops the tuning');
});
test('pitch: vibrato is a triangle, waits for its delay and stands still on a tie', () => {
  const vibrato = { tick: 0, kind: 'vibrato', delay: 2, rate: 64, depth: 128 };
  const curve = pitchCurve([vibrato, { tick: 0, kind: 'note', length: 9 }]);
  // phases 64, 128, 192, 0 from tick 3 on
  assert.deepEqual([0, 2, 3, 4, 5, 6].map((t) => at(curve, t)), [0, 0, 127, 0, -127, 0]);
  const tied = pitchCurve([vibrato, { tick: 0, kind: 'note', length: 9, ties: [3] }]);
  assert.deepEqual([3, 4].map((t) => at(tied, t)), [96, 127], 'where it was just before the tie');
  assert.deepEqual(pitchCurve([vibrato, { tick: 0, kind: 'vibratoOff' }, { tick: 0, kind: 'note', length: 9 }]), []);
});
test('midi: the bend range grows with the slides, and the Japanese engine keeps the song volume as it is', () => {
  const events = [{ kind: 'mainVolume', value: 200 }, { kind: 'volume', value: 255 }, { kind: 'pitchEnvelope', to: false, delay: 0, length: 4, semitones: 12 }, note(10)];
  const channels = Array.from({ length: 8 }, (_, i) => ({ introEvents: i ? [] : events, loopEvents: [] }));
  const decoded = { sampleIds: [15], song: { channels } };
  const track = (options) => buildMidiTracks(decoded, options).find((t) => t.channel === 0);
  assert.equal(track().bendRange, 12);
  assert.equal(track().pitchBends[0].value, 0);
  const volume = (options) => track(options).controls.find((c) => c.controller === 7).value;
  assert.deepEqual([volume(), volume({ engine: 'jp' })], [85, 100]);
});
