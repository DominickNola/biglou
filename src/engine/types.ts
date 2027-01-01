/**
 * BigLou — Core Numeric Types & Pure Structs
 *
 * All engine hot paths operate strictly on numeric enums / Uint8 codes
 * (zero string comparisons during scheduling or O(1) harmonic lookup).
 */

export const TOTAL_BARS = 16;
export const STEPS_PER_BAR = 16;
export const TOTAL_STEPS = TOTAL_BARS * STEPS_PER_BAR; // 256 sixteenth-note steps

export const enum TrackId {
  CHORDS = 0,
  MELODY = 1,
  BASS = 2,
  DRUMS = 3,
}

export const TRACK_COUNT = 4;

export const enum DrumLane {
  FULL_KIT = 0,
  KICK = 1,
  SNARE = 2,
  HATS = 3,
  PERC = 4,
}

export const enum ScaleMode {
  MAJOR = 0,
  NATURAL_MINOR = 1,
  HARMONIC_MINOR = 2,
  DORIAN = 3,
  PHRYGIAN = 4,
}

export const enum VerbCode {
  NONE = 0,
  PLAY = 1,
  STOP = 2,
  LOOP = 3,
  TEMPO = 4,
  KEY = 5,
  PUT = 6,
  REPLACE = 7,
  REROLL = 8,
  COPY = 9,
  ERASE = 10,
  SHIFT = 11,
  MOVE = 12,
  TWEAK = 13,
  HUMANIZE = 14,
  QUANTIZE = 15,
  MUTE = 16,
  UNMUTE = 17,
  SOLO = 18,
  UNSOLO = 19,
  LEVEL = 20,
  UNDO = 21,
  REDO = 22,
  EXPORT = 23,
  VIEW = 24,
  WRITE_CUSTOM = 25,
}

export type LouPersona = 'co-producer' | 'technical';
export type EngineMode = 'local' | 'gemini';
export type RightDockTab = 'convo' | 'mixer' | 'log';

export interface CustomNoteSpec {
  /** 1-based bar (1..16) */
  readonly bar: number;
  /** 0-based 16th-note step inside bar (0..15) */
  readonly stepInBar: number;
  /** MIDI pitch 24..108 (for DRUMS: 36=Kick, 38=Snare, 42=CHat, 46=OHat, 39=Perc) */
  readonly midi: number;
  /** Duration in 16th-note steps (0.25..16) */
  readonly durSteps: number;
  /** Optional MIDI velocity 1..127 */
  readonly velocity?: number;
}

export interface ConvoMessage {
  readonly id: string;
  readonly role: 'user' | 'lou';
  readonly timestamp: string;
  readonly text: string;
  readonly chips?: readonly ActionChip[];
  readonly engine: EngineMode;
  readonly latencyMs?: number;
}

export const enum FeelCode {
  DIATONIC = 0,
  CHROMATIC = 1,
  TENSE = 2,
  DARK = 3,
  BRIGHT = 4,
  RESOLVED = 5,
  CADENCE = 6,
}

export const enum DensityCode {
  SPARSE = 0,
  MEDIUM = 1,
  BUSY = 2,
  RUNNING = 3,
}

export const enum MotionCode {
  STEPWISE = 0,
  ARCH = 1,
  CONTRARY = 2,
  OBLIQUE = 3,
  WEAVE = 4,
  LEAP = 5,
}

export const enum RateCode {
  WHOLE = 0,
  HALF = 1,
  QUARTER = 2,
  EIGHTH = 3,
  SIXTEENTH = 4,
  SYNCOPATED = 5,
  SWUNG = 6,
}

export const enum DynamicCode {
  PP = 0,
  P = 1,
  MP = 2,
  MF = 3,
  F = 4,
  FF = 5,
}

export const enum PhrasingCode {
  STRICT = 0,
  HUMAN = 1,
  RUBATO = 2,
  ROLLED = 3,
}

export const enum RuleTagCode {
  NONE = 0,
  CHORD_TONE = 1,
  M2_FRICTION = 2,
  LEAP_RESOLVED = 3,
  LEADING_TONE = 4,
  TENSION = 5,
  CADENCE = 6,
  PASSING = 7,
  ROOT_ANCHOR = 8,
  SEVENTH_RES = 9,
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const SCALE_MODE_LABELS: readonly string[] = Object.freeze([
  'MAJOR',
  'MINOR',
  'HARM MINOR',
  'DORIAN',
  'PHRYGIAN',
]);

export const FEEL_LABELS: readonly string[] = Object.freeze([
  'DIATONIC',
  'CHROMATIC',
  'TENSE',
  'DARK',
  'BRIGHT',
  'RESOLVED',
  'CADENCE',
]);

export const DENSITY_LABELS: readonly string[] = Object.freeze([
  'SPARSE',
  'MEDIUM',
  'BUSY',
  'RUNNING',
]);

export const MOTION_LABELS: readonly string[] = Object.freeze([
  'STEPWISE',
  'ARCH',
  'CONTRARY',
  'OBLIQUE',
  'WEAVE',
  'LEAP',
]);

export const RATE_LABELS: readonly string[] = Object.freeze([
  'WHOLE',
  'HALF',
  '1/4',
  '1/8',
  '1/16',
  'SYNCOPATED',
  'SWUNG',
]);

export const DYNAMIC_LABELS: readonly string[] = Object.freeze(['pp', 'p', 'mp', 'mf', 'f', 'ff']);

export const PHRASING_LABELS: readonly string[] = Object.freeze([
  'STRICT',
  'HUMAN',
  'RUBATO',
  'ROLLED',
]);

export const RULE_TAG_LABELS: readonly string[] = Object.freeze([
  '',
  'chord tone',
  'm2 friction',
  'leap resolved',
  '^7→^1 LT',
  'tension',
  'cadence',
  'passing',
  'root anchor',
  '7th↓ res',
]);

export interface TrackMeta {
  readonly id: TrackId;
  readonly name: string;
  readonly subtitle: string;
  readonly midiChannel: number; // 1-based MIDI channel (1, 2, 3, 10)
  readonly colorToken: 'chords' | 'melody' | 'bass' | 'drums';
}

export const TRACK_META: readonly TrackMeta[] = Object.freeze([
  { id: TrackId.CHORDS, name: 'CHORDS', subtitle: 'Poly Pad / CH 1', midiChannel: 1, colorToken: 'chords' },
  { id: TrackId.MELODY, name: 'MELODY', subtitle: 'Lead Synth / CH 2', midiChannel: 2, colorToken: 'melody' },
  { id: TrackId.BASS, name: 'BASS', subtitle: '303 Synth / CH 3', midiChannel: 3, colorToken: 'bass' },
  { id: TrackId.DRUMS, name: 'DRUMS / HATS', subtitle: 'Drum Synth / CH 10', midiChannel: 10, colorToken: 'drums' },
]);

export interface MidiNoteEvent {
  readonly id: string;
  /** 0-based step within the global 16-bar timeline (0..255) */
  readonly step: number;
  /** Duration in 16th-note steps (can be fractional) */
  readonly durSteps: number;
  /** MIDI pitch 0..127 (for DRUMS: 36=Kick, 38=Snare, 42=CHat, 46=OHat, 39=Perc) */
  readonly midi: number;
  /** MIDI velocity 1..127 */
  readonly velocity: number;
  /** MAESTRO LITE micro-timing offset in milliseconds (-25..+25) */
  readonly microOffsetMs: number;
  /** Theory textbook rule tag for Piano Roll inspector */
  readonly ruleTag: RuleTagCode;
  /** Optional Roman numeral chord label (for CHORDS track) */
  readonly chordLabel?: string;
}

export interface ClipParams {
  readonly feel: FeelCode;
  readonly density: DensityCode;
  readonly motion: MotionCode;
  readonly rate: RateCode;
  readonly dynamics: DynamicCode;
  readonly phrasing: PhrasingCode;
  readonly humanizeAmount: number; // 0..100
  readonly drumLane: DrumLane;
  readonly seed: number;
}

export interface MidiClip {
  readonly id: string;
  readonly trackId: TrackId;
  readonly name: string;
  /** 1-based inclusive start bar (1..16) */
  readonly startBar: number;
  /** 1-based inclusive end bar (1..16) */
  readonly endBar: number;
  readonly params: ClipParams;
  readonly notes: readonly MidiNoteEvent[];
  readonly solveTimeMs: number;
  readonly rulesetSummary: string;
}

export interface TrackMixerState {
  readonly volume: number; // 0..1 (0.8 ≈ -2 dB)
  readonly pan: number; // -1..+1
  readonly muted: boolean;
  readonly solo: boolean;
  readonly activeLabel: string;
}

export interface ActionChip {
  readonly verbLabel: string;
  readonly targetLabel: string;
  readonly rangeLabel?: string;
  readonly modLabel?: string;
  readonly colorToken: 'chords' | 'melody' | 'bass' | 'drums' | 'system';
}

export interface ParsedCommand {
  readonly verb: VerbCode;
  readonly trackId?: TrackId;
  readonly drumLane?: DrumLane;
  readonly startBar?: number; // 1-based inclusive
  readonly endBar?: number;   // 1-based inclusive
  readonly destBar?: number;  // 1-based destination for COPY / MOVE
  readonly bpm?: number;
  readonly keyTonic?: number; // 0..11
  readonly keyMode?: ScaleMode;
  readonly feel?: FeelCode;
  readonly density?: DensityCode;
  readonly motion?: MotionCode;
  readonly rate?: RateCode;
  readonly dynamics?: DynamicCode;
  readonly phrasing?: PhrasingCode;
  readonly humanizeAmount?: number; // 0..100
  readonly semitoneShift?: number;
  readonly levelValue?: number; // 0..100 or relative delta
  readonly levelDelta?: number;
  readonly loopEnabled?: boolean;
  readonly viewTarget?: RightDockTab;
  readonly customNotes?: readonly CustomNoteSpec[];
  readonly customClipName?: string;
  readonly rawClause: string;
  readonly chip: ActionChip;
}

export interface LogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly text: string;
  readonly detail: string;
  readonly solveMs: number;
  readonly colorToken: 'chords' | 'melody' | 'bass' | 'drums' | 'system';
}

export interface ArrangementState {
  readonly bpm: number;
  readonly keyTonic: number; // 0..11
  readonly keyMode: ScaleMode;
  readonly loopStartBar: number; // 1..16
  readonly loopEndBar: number;   // 1..16
  readonly loopEnabled: boolean;
  readonly clips: readonly MidiClip[];
  readonly mixer: readonly [TrackMixerState, TrackMixerState, TrackMixerState, TrackMixerState];
  readonly masterVolume: number; // 0..1
  readonly masterMuted: boolean;
  /** Independent volume fader & mute for Big Lou's spoken voice (zero auto-ducking) */
  readonly louVoxVolume: number; // 0..1
  readonly louVoxMuted: boolean;
  readonly selectedClipId: string | null;
  /** Clips queued/written ahead of the live playhead for subtle INCOMING indicator */
  readonly incomingClipIds: readonly string[];
}
