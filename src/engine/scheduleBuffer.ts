/**
 * BigLou — Lock-Free Atomic Double-Buffer Schedule & O(1) Cross-Track Step Grids
 *
 * Mirrors Inessa's zero-allocation double-buffer architecture:
 *  - Two pre-allocated ScheduleSlots (Slot 0 & Slot 1)
 *  - Control/UI thread writes strictly to inactive slot (`activeSlot ^ 1`), then atomically flips
 *  - Web Audio / Web MIDI lookahead scheduler reads ONLY the active slot in O(1) per 16th step
 *  - Cross-track harmonic context (`chordMaskGrid[step]`, `bassPitchGrid[step]`, `kickHitGrid[step]`)
 *    is indexed directly by step (0..255) for strict O(1) cross-track awareness during composition.
 */

import {
  ArrangementState,
  MidiNoteEvent,
  TOTAL_STEPS,
  TRACK_COUNT,
  TrackId,
} from './types';

export const enum ParamF32 {
  BPM = 0,
  MASTER_VOL = 1,
  VOL_CHORDS = 2,
  VOL_MELODY = 3,
  VOL_BASS = 4,
  VOL_DRUMS = 5,
  PAN_CHORDS = 6,
  PAN_MELODY = 7,
  PAN_BASS = 8,
  PAN_DRUMS = 9,
}

export const enum FlagU8 {
  LOOP_ENABLED = 0,
  LOOP_START_BAR = 1, // 1..16
  LOOP_END_BAR = 2,   // 1..16
  KEY_TONIC = 3,      // 0..11
  KEY_MODE = 4,       // ScaleMode
  MASTER_MUTED = 5,
  MUTE_MASK = 6,      // bit i = track i muted
  SOLO_MASK = 7,      // bit i = track i soloed
}

export interface BinaryScheduleSlot {
  readonly paramsF32: Float32Array; // 10 scalars
  readonly flagsU8: Uint8Array;     // 8 flags
  /** O(1) step-indexed event table: stepGrid[trackId][step (0..255)] -> notes starting at step */
  readonly stepGrid: readonly (MidiNoteEvent[] | null)[][];
  /** O(1) cross-track chord pitch-class bitmask active at every step (0..255) */
  readonly chordMaskGrid: Uint16Array;
  /** O(1) cross-track bass MIDI pitch active at every step (0 = none) */
  readonly bassPitchGrid: Uint8Array;
  /** O(1) cross-track kick/drum onset mask at every step */
  readonly drumHitGrid: Uint8Array;
  version: number;
}

function createEmptySlot(): BinaryScheduleSlot {
  const stepGrid: (MidiNoteEvent[] | null)[][] = [];
  for (let t = 0; t < TRACK_COUNT; t++) {
    stepGrid.push(new Array<MidiNoteEvent[] | null>(TOTAL_STEPS).fill(null));
  }
  return {
    paramsF32: new Float32Array(10),
    flagsU8: new Uint8Array(8),
    stepGrid,
    chordMaskGrid: new Uint16Array(TOTAL_STEPS),
    bassPitchGrid: new Uint8Array(TOTAL_STEPS),
    drumHitGrid: new Uint8Array(TOTAL_STEPS),
    version: 0,
  };
}

export class DoubleBufferSchedule {
  private readonly slots: readonly [BinaryScheduleSlot, BinaryScheduleSlot] = [
    createEmptySlot(),
    createEmptySlot(),
  ];
  private activeIndex = 0;
  private versionCounter = 0;

  /** O(1) read of currently published schedule slot (used by audio/MIDI scheduler) */
  public getActiveSlot(): BinaryScheduleSlot {
    return this.slots[this.activeIndex];
  }

  /**
   * Compiles an ArrangementState into the INACTIVE slot and atomically flips activeIndex.
   * Audio thread never sees a torn or half-written buffer.
   */
  public commit(state: ArrangementState): BinaryScheduleSlot {
    const nextIdx = this.activeIndex ^ 1;
    const slot = this.slots[nextIdx];

    // 1. Write scalar Float32 parameters
    slot.paramsF32[ParamF32.BPM] = state.bpm;
    slot.paramsF32[ParamF32.MASTER_VOL] = state.masterVolume;
    slot.paramsF32[ParamF32.VOL_CHORDS] = state.mixer[TrackId.CHORDS].volume;
    slot.paramsF32[ParamF32.VOL_MELODY] = state.mixer[TrackId.MELODY].volume;
    slot.paramsF32[ParamF32.VOL_BASS] = state.mixer[TrackId.BASS].volume;
    slot.paramsF32[ParamF32.VOL_DRUMS] = state.mixer[TrackId.DRUMS].volume;
    slot.paramsF32[ParamF32.PAN_CHORDS] = state.mixer[TrackId.CHORDS].pan;
    slot.paramsF32[ParamF32.PAN_MELODY] = state.mixer[TrackId.MELODY].pan;
    slot.paramsF32[ParamF32.PAN_BASS] = state.mixer[TrackId.BASS].pan;
    slot.paramsF32[ParamF32.PAN_DRUMS] = state.mixer[TrackId.DRUMS].pan;

    // 2. Write packed Uint8 control flags
    slot.flagsU8[FlagU8.LOOP_ENABLED] = state.loopEnabled ? 1 : 0;
    slot.flagsU8[FlagU8.LOOP_START_BAR] = state.loopStartBar;
    slot.flagsU8[FlagU8.LOOP_END_BAR] = state.loopEndBar;
    slot.flagsU8[FlagU8.KEY_TONIC] = state.keyTonic;
    slot.flagsU8[FlagU8.KEY_MODE] = state.keyMode;
    slot.flagsU8[FlagU8.MASTER_MUTED] = state.masterMuted ? 1 : 0;

    let muteMask = 0;
    let soloMask = 0;
    for (let t = 0; t < TRACK_COUNT; t++) {
      if (state.mixer[t].muted) muteMask |= 1 << t;
      if (state.mixer[t].solo) soloMask |= 1 << t;
    }
    slot.flagsU8[FlagU8.MUTE_MASK] = muteMask;
    slot.flagsU8[FlagU8.SOLO_MASK] = soloMask;

    // 3. Clear flat O(1) grids
    for (let t = 0; t < TRACK_COUNT; t++) {
      slot.stepGrid[t].fill(null);
    }
    slot.chordMaskGrid.fill(0);
    slot.bassPitchGrid.fill(0);
    slot.drumHitGrid.fill(0);

    // 4. Populate O(1) step grids & cross-track context buffers
    for (let c = 0; c < state.clips.length; c++) {
      const clip = state.clips[c];
      const trackGrid = slot.stepGrid[clip.trackId];
      for (let n = 0; n < clip.notes.length; n++) {
        const ev = clip.notes[n];
        if (ev.step < 0 || ev.step >= TOTAL_STEPS) continue;
        let bucket = trackGrid[ev.step];
        if (!bucket) {
          bucket = [];
          trackGrid[ev.step] = bucket;
        }
        bucket.push(ev);

        // Populate cross-track harmonic/pocket grids across note duration
        const spanEnd = Math.min(TOTAL_STEPS, Math.ceil(ev.step + Math.max(1, ev.durSteps)));
        if (clip.trackId === TrackId.CHORDS) {
          const bit = 1 << (((ev.midi % 12) + 12) % 12);
          for (let s = ev.step; s < spanEnd; s++) {
            slot.chordMaskGrid[s] |= bit;
          }
        } else if (clip.trackId === TrackId.BASS) {
          for (let s = ev.step; s < spanEnd; s++) {
            slot.bassPitchGrid[s] = ev.midi;
          }
        } else if (clip.trackId === TrackId.DRUMS) {
          slot.drumHitGrid[ev.step] |= ev.midi === 36 ? 1 : ev.midi === 38 ? 2 : 4;
        }
      }
    }

    slot.version = ++this.versionCounter;
    this.activeIndex = nextIdx;
    return slot;
  }

  /** O(1) helper: is track audible given current mute/solo bitmasks? */
  public static isTrackAudible(slot: BinaryScheduleSlot, trackId: TrackId): boolean {
    if (slot.flagsU8[FlagU8.MASTER_MUTED]) return false;
    const soloMask = slot.flagsU8[FlagU8.SOLO_MASK];
    if (soloMask !== 0) {
      return (soloMask & (1 << trackId)) !== 0;
    }
    const muteMask = slot.flagsU8[FlagU8.MUTE_MASK];
    return (muteMask & (1 << trackId)) === 0;
  }
}
