import type {
  DecodedBgm,
  MidiControlEvent,
  MidiNoteEvent,
  MidiPitchBendEvent,
  MidiProgramEvent,
  MidiTempoEvent,
  MidiTrackData,
  NspcEvent,
} from '../types';
import {
  getSampleName,
  nspcPanToMidi,
  sampleIdToMidiProgram,
  SPC_SLOT_BASE,
} from '../constants';
import { slotToSampleId } from '../parse/sfx-parser';
import {
  expandTempo,
  nspcTicksToMidiTicks,
  tempoByteToMicrosecondsPerQuarter,
  type TempoChange,
} from './tempo';
import { pitchCurve, type PitchChange } from './pitch';
import { expandSlides, type ValueChange } from './slides';

/**
 * Lead-in silence (in MIDI ticks) prepended before musical content.
 * Gives FluidSynth / VLC time to initialise the SF2 before the first note.
 * 960 ticks = 2 quarter notes = 1.5 s at the tempo of the lead-in.
 */
const LEAD_IN_TICKS = 960;
const LEAD_IN_TEMPO_BYTE = 0x10;

export interface MidiOptions {
  /**
   * Sound program the song runs on. `jp` differs from `us` (the default) in two things: $E5 sets
   * the song volume as it is, and a finished pitch slide loses the fine tuning.
   */
  engine?: 'us' | 'jp';
}

interface ChannelState {
  program: number;
  sampleId: number;
  currentSlot: number;
}

/** Volume and pan of a channel, and the song volume, when a song starts ($0707). */
const DEFAULT_CHANNEL_VOLUME = 0;
const DEFAULT_SONG_VOLUME = 0;
const DEFAULT_PAN = 10;

/** A change to the song-wide echo state ($F5 / $F6). */
interface EchoChange {
  tick: number;
  /** EON voice bitmask (0 when echo is switched off). */
  voiceMask: number;
  /** Echo send level, 0–127. */
  level: number;
}

/** Song-wide state that every channel shares in the engine. */
interface GlobalTimeline {
  /** What $E5 takes off its value. */
  songVolumeOffset: number;
  /** `$E7` and `$E8`, at sequence ticks (not MIDI ticks). */
  tempos: TempoChange[];
  /** `$E5` and `$E6`, as the engine keeps the song volume (`$59`), at sequence ticks. */
  songVolume: ValueChange[];
  echo: EchoChange[];
}

interface ChannelOutput {
  notes: MidiNoteEvent[];
  controls: MidiControlEvent[];
  programs: MidiProgramEvent[];
  /** Notes and all that moves their pitch, at sequence ticks. */
  pitch: PitchChange[];
  /** `$ED` and `$EE`, at sequence ticks. */
  channelVolume: ValueChange[];
  /** `$E1` and `$E2`, at sequence ticks. */
  pan: ValueChange[];
}

/**
 * Combined CC7 for a channel: channel volume × song volume.
 *
 * The DSP voice amplitude is `(trem × songVol × velocity × channelVol)²`, with
 * every factor normalised to 0..1. General MIDI synths apply
 * `(velocity/127)² × (CC7/127)²`, so the engine's linear factors map linearly
 * onto MIDI values.
 */
function combinedVolumeToCc7(channelVolume: number, songFactor: number): number {
  return Math.max(0, Math.min(127, Math.round(((127 * channelVolume) / 255) * songFactor)));
}

/** EVOL (signed ±127) pair → CC91 send level (0–127). */
function echoLevel(left: number, right: number): number {
  return Math.max(0, Math.min(127, Math.round((Math.abs(left) + Math.abs(right)) / 2)));
}

function processEvents(
  events: NspcEvent[],
  channelIndex: number,
  state: ChannelState,
  decoded: DecodedBgm,
  out: ChannelOutput,
  globals: GlobalTimeline,
  startTick: number,
): number {
  let tick = startTick;

  for (const ev of events) {
    if (ev.kind === 'end') break;

    const midiTick = nspcTicksToMidiTicks(tick);

    switch (ev.kind) {
      case 'pattern':
        // $07A9: the counters of both slides are set to 0; the values stay.
        out.channelVolume.push({ tick, value: 0, time: 0 });
        out.pan.push({ tick, value: 0, time: 0 });
        break;

      case 'tempo':
        globals.tempos.push({ tick, value: ev.value });
        break;

      case 'tempoSlide':
        globals.tempos.push({ tick, value: ev.value, time: ev.time });
        break;

      case 'mainVolume':
        // The engine stores `param − $1E`, the Japanese one `param`.
        globals.songVolume.push({ tick, value: (ev.value - globals.songVolumeOffset) & 0xff });
        break;

      case 'mainVolumeSlide':
        globals.songVolume.push({ tick, value: ev.value, time: ev.time });
        break;

      case 'volume':
        out.channelVolume.push({ tick, value: ev.value });
        break;

      case 'volumeSlide':
        out.channelVolume.push({ tick, value: ev.value, time: ev.time });
        break;

      case 'pan':
        out.pan.push({ tick, value: ev.value });
        break;

      case 'panSlide':
        out.pan.push({ tick, value: ev.value, time: ev.time });
        break;

      case 'tuning':
      case 'pitchEnvelope':
      case 'pitchEnvelopeOff':
      case 'vibrato':
      case 'vibratoOff':
        out.pitch.push({ ...ev, tick });
        break;

      case 'echo':
        globals.echo.push({
          tick: midiTick,
          voiceMask: ev.voiceMask,
          level: echoLevel(ev.volumeLeft, ev.volumeRight),
        });
        break;

      case 'echoOff':
        globals.echo.push({ tick: midiTick, voiceMask: 0, level: 0 });
        break;

      case 'setInstrument': {
        state.currentSlot = ev.slot;
        const sampleId = slotToSampleId(ev.slot, decoded.spcSlots, decoded.sampleIds);
        if (sampleId !== undefined) {
          state.sampleId = sampleId;
          state.program = sampleIdToMidiProgram(sampleId);
          out.programs.push({
            tick: midiTick,
            channel: channelIndex,
            program: state.program,
          });
        }
        break;
      }

      case 'note':
        out.notes.push({
          tick: midiTick,
          midiNote: ev.midiNote,
          velocity: ev.velocity,
          duration: nspcTicksToMidiTicks(ev.gateTime),
          channel: channelIndex,
        });
        out.pitch.push({ kind: 'note', tick, length: ev.gateTime, ties: ev.ties });
        tick += ev.duration;
        break;

      case 'rest':
        tick += ev.duration;
        break;
    }
  }

  return tick;
}

function sortedByTick<T extends { tick: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.tick - b.item.tick || a.index - b.index)
    .map((x) => x.item);
}

/** Emit CC7 whenever the channel volume or the song volume changes, within slides too. */
function buildVolumeControls(
  channel: number,
  channelVolume: ValueChange[],
  songVolume: { tick: number; value: number }[],
  endTick: number,
): MidiControlEvent[] {
  const chVol = expandSlides(channelVolume, endTick, DEFAULT_CHANNEL_VOLUME);
  const ticks = [...new Set([...chVol, ...songVolume].map((c) => c.tick))].sort((a, b) => a - b);
  const controls: MidiControlEvent[] = [];
  let atCh = 0;
  let atSong = 0;
  let last = -1;
  for (const tick of ticks) {
    while (chVol[atCh + 1] && chVol[atCh + 1]!.tick <= tick) atCh++;
    while (songVolume[atSong + 1] && songVolume[atSong + 1]!.tick <= tick) atSong++;
    // The engine multiplies the whole parts only.
    const value = combinedVolumeToCc7(Math.floor(chVol[atCh]!.value), Math.floor(songVolume[atSong]!.value) / 255);
    if (value === last) continue;
    last = value;
    controls.push({ tick: nspcTicksToMidiTicks(tick), channel, controller: 7, value });
  }
  return controls;
}

/** Emit CC10 whenever the pan changes. */
function buildPanControls(channel: number, pan: ValueChange[], endTick: number): MidiControlEvent[] {
  const controls: MidiControlEvent[] = [];
  let last = -1;
  for (const { tick, value: raw } of expandSlides(pan, endTick, DEFAULT_PAN)) {
    const value = nspcPanToMidi(raw);
    if (value === last) continue;
    last = value;
    controls.push({ tick: nspcTicksToMidiTicks(tick), channel, controller: 10, value });
  }
  return controls;
}

/**
 * Tuning, pitch envelopes and vibrato as pitch bends. The range is 2 semitones, as players have it
 * from the start, or as much more as the channel needs.
 */
function buildPitchBends(channel: number, changes: PitchChange[], exactEnd: boolean): { pitchBends: MidiPitchBendEvent[]; bendRange: number } {
  const curve = pitchCurve(changes, exactEnd);
  const furthest = curve.reduce((most, c) => Math.max(most, Math.abs(c.value)), 0) / 256;
  const bendRange = Math.max(2, Math.ceil(furthest));
  const pitchBends = curve.map((c) => ({
    tick: nspcTicksToMidiTicks(c.tick) + LEAD_IN_TICKS,
    channel,
    value: Math.max(0, Math.min(16383, 8192 + Math.round((c.value / 256 / bendRange) * 8192))),
  }));
  return { pitchBends, bendRange };
}

/** Emit CC91 (reverb send) for a channel from the song-wide echo state. */
function buildEchoControls(channel: number, echo: EchoChange[]): MidiControlEvent[] {
  const controls: MidiControlEvent[] = [];
  let last = -1;
  for (const change of sortedByTick(echo)) {
    const enabled = ((change.voiceMask >> channel) & 1) === 1;
    const value = enabled ? change.level : 0;
    if (value === last) continue;
    last = value;
    controls.push({ tick: change.tick, channel, controller: 91, value });
  }
  return controls;
}

/**
 * Markers around the part of the song that repeats. Players that know these two names
 * repeat the song there; others ignore them.
 */
export const LOOP_START_MARKER = 'loopStart';
export const LOOP_END_MARKER = 'loopEnd';

export function buildMidiTracks(decoded: DecodedBgm, options: MidiOptions = {}): MidiTrackData[] {
  const japanese = options.engine === 'jp';
  const tracks: MidiTrackData[] = [];
  const globals: GlobalTimeline = { tempos: [], songVolume: [], songVolumeOffset: japanese ? 0 : 0x1e, echo: [] };
  let introTicks = 0;
  let songTicks = 0;
  let songLoops = false;
  const outputs = new Map<number, { out: ChannelOutput; state: ChannelState }>();

  for (let ch = 0; ch < 8; ch++) {
    const track = decoded.song.channels[ch]!;
    const hasIntro = track.introEvents.length > 0;
    const hasLoop = track.loopEvents.length > 0;
    if (!hasIntro && !hasLoop) continue;


    const out: ChannelOutput = {
      notes: [],
      controls: [],
      programs: [],
      pitch: [],
      channelVolume: [],
      pan: [],
    };

    const defaultSampleId = decoded.sampleIds[0] ?? 0x0f;
    const state: ChannelState = {
      program: sampleIdToMidiProgram(defaultSampleId),
      sampleId: defaultSampleId,
      currentSlot: SPC_SLOT_BASE,
    };

    let endTick = 0;
    if (hasIntro) {
      endTick = processEvents(track.introEvents, ch, state, decoded, out, globals, 0);
    }
    introTicks = Math.max(introTicks, endTick);
    if (hasLoop) {
      songLoops = true;
      endTick = processEvents(track.loopEvents, ch, state, decoded, out, globals, endTick);
    }
    songTicks = Math.max(songTicks, endTick);

    // Ensure every channel has at least one program change.
    if (out.programs.length === 0) {
      out.programs.unshift({ tick: 0, channel: ch, program: state.program });
    }

    outputs.set(ch, { out, state });
  }

  const songVolume = expandSlides(sortedByTick(globals.songVolume), songTicks, DEFAULT_SONG_VOLUME);
  for (const [ch, { out, state }] of outputs) {
    const controls = [
      ...out.controls,
      ...buildVolumeControls(ch, out.channelVolume, songVolume, songTicks),
      ...buildPanControls(ch, out.pan, songTicks),
      ...buildEchoControls(ch, globals.echo),
    ];

    const notes = out.notes;
    for (const n of notes) n.tick += LEAD_IN_TICKS;
    for (const c of controls) c.tick += LEAD_IN_TICKS;
    for (const p of out.programs) p.tick += LEAD_IN_TICKS;
    const { pitchBends, bendRange } = buildPitchBends(ch, out.pitch, japanese);

    tracks.push({
      channel: ch,
      name: `Ch ${ch + 1}: ${getSampleName(state.sampleId)}`,
      notes,
      controls,
      programs: out.programs,
      tempos: [],
      pitchBends,
      bendRange,
    });
  }

  const globalTempos: MidiTempoEvent[] = [
    {
      tick: 0,
      microsecondsPerQuarter: tempoByteToMicrosecondsPerQuarter(LEAD_IN_TEMPO_BYTE),
    },
    ...expandTempo(sortedByTick(globals.tempos), songTicks).map((t) => ({
      tick: nspcTicksToMidiTicks(t.tick) + LEAD_IN_TICKS,
      microsecondsPerQuarter: tempoByteToMicrosecondsPerQuarter(t.value),
    })),
  ];
  globalTempos.sort((a, b) => a.tick - b.tick);
  const dedupedTempos: MidiTempoEvent[] = [];
  for (const t of globalTempos) {
    if (dedupedTempos.length > 0 && dedupedTempos[dedupedTempos.length - 1]!.tick === t.tick) {
      dedupedTempos[dedupedTempos.length - 1] = t;
    } else {
      dedupedTempos.push(t);
    }
  }

  tracks.unshift({
    channel: -1,
    name: 'Conductor',
    notes: [],
    controls: [],
    programs: [],
    tempos: dedupedTempos,
    pitchBends: [],
    markers: songLoops && songTicks > introTicks
      ? [
          { tick: nspcTicksToMidiTicks(introTicks) + LEAD_IN_TICKS, text: LOOP_START_MARKER },
          { tick: nspcTicksToMidiTicks(songTicks) + LEAD_IN_TICKS, text: LOOP_END_MARKER },
        ]
      : [],
  });

  return tracks;
}

export function getSongDurationTicks(tracks: MidiTrackData[]): number {
  let max = 0;
  for (const track of tracks) {
    for (const note of track.notes) {
      max = Math.max(max, note.tick + note.duration);
    }
  }
  return max;
}
