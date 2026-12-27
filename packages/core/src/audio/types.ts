export interface BgmBlock {
  payloadSize: number;
  spcRamTargetAddr: number;
  payload: Uint8Array;
}

export interface BgmFile {
  blocks: BgmBlock[];
  instrumentCount: number;
  instrumentIds: number[];
  spcRamSampleAddr: number;
}

export interface InstrumentDefinition {
  slot: number;
  definitionBytes: Uint8Array;
}

export interface SampleDirEntry {
  start: number;
  loop: number;
}

export type NspcEvent =
  /**
   * `duration` is the time until the next event, `gateTime` how long the note sounds. A note
   * that is held across commands sounds on past them: its `gateTime` is then the longer one.
   */
  | {
      kind: 'note';
      pitch: number;
      midiNote: number;
      duration: number;
      gateTime: number;
      velocity: number;
      /** Ticks after the start where a tie ($C8) prolongs the note, if any does. */
      ties?: number[];
    }
  | { kind: 'rest'; duration: number }
  | { kind: 'setInstrument'; slot: number }
  | { kind: 'tempo'; value: number }
  /** $E8: the tempo goes to `value` in `time` ticks, one step per tick. */
  | { kind: 'tempoSlide'; time: number; value: number }
  | { kind: 'mainVolume'; value: number }
  /** $E6: the song volume goes to `value` in `time` ticks. Unlike $E5, no engine takes $1E off here. */
  | { kind: 'mainVolumeSlide'; time: number; value: number }
  | { kind: 'volume'; value: number }
  /** $EE */
  | { kind: 'volumeSlide'; time: number; value: number }
  | { kind: 'pan'; value: number }
  /** $E2 */
  | { kind: 'panSlide'; time: number; value: number }
  | { kind: 'tuning'; value: number }
  | { kind: 'vibrato'; delay: number; rate: number; depth: number }
  | { kind: 'vibratoOff' }
  /** $F1 (`to`): notes slide `semitones` away from their pitch. $F2: they come in from there. */
  | { kind: 'pitchEnvelope'; to: boolean; delay: number; length: number; semitones: number }
  /** $F3 */
  | { kind: 'pitchEnvelopeOff' }
  /** $F5: voice bitmask (EON) plus echo volume left/right (EVOL). Applies to the whole song. */
  | { kind: 'echo'; voiceMask: number; volumeLeft: number; volumeRight: number }
  /** $F6: echo output off (EVOL = 0). */
  | { kind: 'echoOff' }
  /** A pattern starts. The engine stops volume and pan slides here, wherever they are. */
  | { kind: 'pattern' }
  | { kind: 'end' };

export interface NspcTrack {
  introEvents: NspcEvent[];
  loopEvents: NspcEvent[];
  introPtr: number;
  loopPtr: number;
}

export interface NspcSong {
  baseAddr: number;
  headerType: 'standard' | 'minimal' | 'extended';
  channels: NspcTrack[];
  loopJumpAddr: number;
  sequenceData: Uint8Array;
}

export interface DecodedBgm {
  layout: 'standard' | 'extended' | 'minimal' | 'restart';
  instruments: InstrumentDefinition[];
  driverInitScript: Uint8Array | null;
  velocityTable: Uint8Array;
  song: NspcSong;
  sampleDir: SampleDirEntry[];
  songBasePtr: number;
  sampleEndPtr: number;
  spcSlots: number[];
  sampleIds: number[];
}

export interface SampleMeta {
  id: number;
  name: string;
  definitionBytes: Uint8Array;
  sampleLength: number;
  loopStartOffset: number;
  gmProgram: number;
  isPercussion: boolean;
  brrData?: Uint8Array;
}

export interface MidiNoteEvent {
  tick: number;
  midiNote: number;
  velocity: number;
  duration: number;
  channel: number;
}

export interface MidiControlEvent {
  tick: number;
  channel: number;
  controller: number;
  value: number;
}

export interface MidiProgramEvent {
  tick: number;
  channel: number;
  program: number;
}

export interface MidiTempoEvent {
  tick: number;
  microsecondsPerQuarter: number;
}

/** A marker meta event (FF 06). */
export interface MidiMarkerEvent {
  tick: number;
  text: string;
}

export interface MidiTrackData {
  channel: number;
  name: string;
  notes: MidiNoteEvent[];
  controls: MidiControlEvent[];
  programs: MidiProgramEvent[];
  tempos: MidiTempoEvent[];
  pitchBends: MidiPitchBendEvent[];
  /** Semitones that the pitch bend reaches up and down (2 when not given). */
  bendRange?: number;
  markers?: MidiMarkerEvent[];
}

export interface MidiPitchBendEvent {
  tick: number;
  channel: number;
  value: number;
}
