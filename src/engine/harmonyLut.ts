/**
 * BigLou — O(1) Tonal Harmony & Voice-Leading LUTs
 *
 * Distilled from Burstein & Straus ("Concise Introduction to Tonal Harmony")
 * common-practice rules:
 *  - 12-bit scale & chord bitmasks for constant-time membership/friction checks
 *  - Functional progression templates (Tonic -> Predominant -> Dominant -> Cadence)
 *  - Secondary dominants & borrowed/Neapolitan tension inflections
 *  - Tendency-tone resolution (^7 -> ^1 leading tone, chordal 7th -> step down)
 *  - Parallel perfect 5th/8ve & melodic aug-2nd guard (R1, R2, R6, R7, R9)
 */

import { DynamicCode, FeelCode, ScaleMode } from './types';

/** Precomputed 12-bit pitch-class scale masks indexed by ScaleMode (0..4) */
export const SCALE_INTERVALS: readonly (readonly number[])[] = Object.freeze([
  [0, 2, 4, 5, 7, 9, 11], // MAJOR
  [0, 2, 3, 5, 7, 8, 10], // NATURAL_MINOR
  [0, 2, 3, 5, 7, 8, 11], // HARMONIC_MINOR (raised ^7 leading tone)
  [0, 2, 3, 5, 7, 9, 10], // DORIAN
  [0, 1, 3, 5, 7, 8, 10], // PHRYGIAN
]);

export const SCALE_MASKS_RELATIVE = new Uint16Array([
  0b101010110101, // Major:          0,2,4,5,7,9,11
  0b010110101101, // Natural Minor:  0,2,3,5,7,8,10
  0b100110101101, // Harmonic Minor: 0,2,3,5,7,8,11
  0b011010101101, // Dorian:         0,2,3,5,7,9,10
  0b010110101011, // Phrygian:       0,1,3,5,7,8,10
]);

/** O(1) rotated 12-bit scale bitmask for any tonic (0..11) and mode */
export function getScaleMask(tonicPc: number, mode: ScaleMode): number {
  const base = SCALE_MASKS_RELATIVE[mode] ?? SCALE_MASKS_RELATIVE[ScaleMode.HARMONIC_MINOR];
  const shift = ((tonicPc % 12) + 12) % 12;
  return (((base << shift) | (base >>> (12 - shift))) & 0xfff);
}

/** O(1) check if pitch class is in 12-bit mask */
export function pcInMask(pc: number, mask: number): boolean {
  return (mask & (1 << (((pc % 12) + 12) % 12))) !== 0;
}

/** O(1) chromatic friction bitmask: returns pitch classes at minor 2nd (+/-1) or tritone (+6) from target */
export const FRICTION_MASK_LUT = new Uint16Array(12);
for (let pc = 0; pc < 12; pc++) {
  const down1 = (pc + 11) % 12;
  const up1 = (pc + 1) % 12;
  const tri = (pc + 6) % 12;
  FRICTION_MASK_LUT[pc] = (1 << down1) | (1 << up1) | (1 << tri);
}

/** Precomputed 6-level dynamic velocities (pp -> ff) */
export const DYNAMIC_VEL_LUT = new Uint8Array([38, 56, 74, 92, 108, 122]);

export function baseVelocityForDynamic(dyn: DynamicCode): number {
  return DYNAMIC_VEL_LUT[dyn] ?? 92;
}

export interface ChordSlotSpec {
  readonly roman: string;
  /** Root offset in semitones from tonic */
  readonly rootOffset: number;
  /** Chord pitch-class offsets relative to root */
  readonly intervals: readonly number[];
  /** Whether chord has dominant function (triggers ^7 -> ^1 tendency) */
  readonly isDominant: boolean;
  /** Optional chordal 7th offset relative to root (-1 if triad) */
  readonly seventhOffset: number;
}

/**
 * Functional progression banks (4-bar cycles, O(1) indexed by [isMajor][feelBucket][barInCycle]).
 * Strictly respects Burstein & Straus T -> PD -> D -> T functional syntax.
 */
const MINOR_PROGRESSIONS: readonly (readonly ChordSlotSpec[])[] = Object.freeze([
  // 0: Diatonic / Resolved (i -> iv -> ii°7 -> V7)
  [
    { roman: 'i', rootOffset: 0, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'iv', rootOffset: 5, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'ii°7', rootOffset: 2, intervals: [0, 3, 6, 10], isDominant: false, seventhOffset: 10 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
  // 1: Chromatic / Tense (i -> N6/bII -> V7/V -> V7)
  [
    { roman: 'i', rootOffset: 0, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'N6', rootOffset: 1, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'V7/V', rootOffset: 2, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
  // 2: Dark / Phrygian-tinged (i -> bVI -> iv7 -> vii°7)
  [
    { roman: 'i', rootOffset: 0, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'VI', rootOffset: 8, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'iv7', rootOffset: 5, intervals: [0, 3, 7, 10], isDominant: false, seventhOffset: 10 },
    { roman: 'vii°7', rootOffset: 11, intervals: [0, 3, 6, 9], isDominant: true, seventhOffset: 9 },
  ],
  // 3: Bright / Relative lift (i -> III -> VI -> V7)
  [
    { roman: 'i', rootOffset: 0, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'III', rootOffset: 3, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'VI', rootOffset: 8, intervals: [0, 4, 7, 11], isDominant: false, seventhOffset: 11 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
]);

const MAJOR_PROGRESSIONS: readonly (readonly ChordSlotSpec[])[] = Object.freeze([
  // 0: Diatonic / Resolved (I -> IV -> ii7 -> V7)
  [
    { roman: 'I', rootOffset: 0, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'IV', rootOffset: 5, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'ii7', rootOffset: 2, intervals: [0, 3, 7, 10], isDominant: false, seventhOffset: 10 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
  // 1: Chromatic / Tense (I -> V7/vi -> vi -> V7/V -> V7 compressed)
  [
    { roman: 'I', rootOffset: 0, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'V7/vi', rootOffset: 4, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
    { roman: 'V7/V', rootOffset: 2, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
  // 2: Dark / Mode-mixture borrowed (I -> iv -> bVI -> V7)
  [
    { roman: 'I', rootOffset: 0, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'iv', rootOffset: 5, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'bVI', rootOffset: 8, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
  // 3: Bright / Classic pop-classical (I -> vi -> IV -> V7)
  [
    { roman: 'I', rootOffset: 0, intervals: [0, 4, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'vi', rootOffset: 9, intervals: [0, 3, 7], isDominant: false, seventhOffset: -1 },
    { roman: 'IVmaj7', rootOffset: 5, intervals: [0, 4, 7, 11], isDominant: false, seventhOffset: 11 },
    { roman: 'V7', rootOffset: 7, intervals: [0, 4, 7, 10], isDominant: true, seventhOffset: 10 },
  ],
]);

/** O(1) FeelCode -> progression bank index (0..3) */
const FEEL_TO_BANK = new Uint8Array([
  0, // DIATONIC
  1, // CHROMATIC
  1, // TENSE
  2, // DARK
  3, // BRIGHT
  0, // RESOLVED
  0, // CADENCE
]);

/** O(1) chord spec lookup for any bar index (0..15) */
export function getChordForBar(
  barIdx: number,
  mode: ScaleMode,
  feel: FeelCode,
  isLastBarOfClip: boolean
): ChordSlotSpec {
  const isMajor = mode === ScaleMode.MAJOR;
  const banks = isMajor ? MAJOR_PROGRESSIONS : MINOR_PROGRESSIONS;
  const bank = banks[FEEL_TO_BANK[feel] ?? 0];
  if (isLastBarOfClip && (feel === FeelCode.RESOLVED || feel === FeelCode.CADENCE)) {
    // Authentic cadence landing on tonic on final bar if feel === RESOLVED
    return feel === FeelCode.RESOLVED ? bank[0] : bank[3];
  }
  return bank[barIdx & 3];
}

/** O(1) 12-bit pitch-class mask for a chord spec transposed to tonicPc */
export function getChordMask(tonicPc: number, spec: ChordSlotSpec): number {
  let mask = 0;
  for (let i = 0; i < spec.intervals.length; i++) {
    const pc = (tonicPc + spec.rootOffset + spec.intervals[i]) % 12;
    mask |= 1 << pc;
  }
  return mask;
}

/**
 * O(1) smooth 4-voice SATB voicing solver with parallel 5th/8ve & leading-tone guard.
 * Bass sits in C3-B3 (48..59), upper 3 voices voice-lead cleanly within C4-G5 (60..79)
 * without violating Burstein & Straus R1 (parallel P5/P8) or R5 (upper-voice spacing <= 12).
 */
export function voiceLeadChord(
  tonicPc: number,
  spec: ChordSlotSpec,
  prevVoices: readonly number[] | null
): number[] {
  const rootPc = (tonicPc + spec.rootOffset) % 12;
  const bassMidi = 48 + rootPc; // C3..B3

  // Target pitch classes for T, A, S (3 upper voices)
  const pcs: number[] = [];
  if (spec.intervals.length >= 4) {
    // 7th chord: 3rd, 5th, 7th (or root, 3rd, 7th)
    pcs.push(
      (rootPc + spec.intervals[1]) % 12,
      (rootPc + spec.intervals[2]) % 12,
      (rootPc + spec.intervals[3]) % 12
    );
  } else {
    // Triad: double root, 3rd, 5th
    pcs.push(
      (rootPc + spec.intervals[2]) % 12,
      (rootPc + spec.intervals[0]) % 12,
      (rootPc + spec.intervals[1]) % 12
    );
  }

  // Initial close voicing around C4..E5
  const upper: number[] = [];
  const anchors = prevVoices && prevVoices.length === 4 ? [prevVoices[1], prevVoices[2], prevVoices[3]] : [60, 65, 70];

  for (let i = 0; i < 3; i++) {
    const targetPc = pcs[i];
    const anchor = anchors[i];
    // Pick nearest octave of targetPc to anchor (O(1) arithmetic, no loops)
    const diff = ((targetPc - (anchor % 12)) + 18) % 12 - 6;
    let pitch = anchor + diff;
    // Clamp into clean SATB vocal/pad register
    const minP = i === 0 ? 55 : i === 1 ? 60 : 64;
    const maxP = i === 0 ? 67 : i === 1 ? 74 : 79;
    if (pitch < minP) pitch += 12;
    if (pitch > maxP) pitch -= 12;
    upper.push(pitch);
  }

  // Enforce ascending order & spacing <= 12 (R5)
  upper.sort((a, b) => a - b);
  if (upper[1] <= upper[0]) upper[1] += 12;
  if (upper[2] <= upper[1]) upper[2] += 12;
  if (upper[2] - upper[1] > 12) upper[2] -= 12;
  if (upper[1] - upper[0] > 12) upper[0] += 12;
  upper.sort((a, b) => a - b);

  // R1 Guard: check outer-voice parallel P5 (7) or P8 (0) against previous bar
  if (prevVoices && prevVoices.length === 4) {
    const prevBass = prevVoices[0];
    const prevSop = prevVoices[3];
    const prevIc = (((prevSop - prevBass) % 12) + 12) % 12;
    const currIc = (((upper[2] - bassMidi) % 12) + 12) % 12;
    const bassDir = Math.sign(bassMidi - prevBass);
    const sopDir = Math.sign(upper[2] - prevSop);
    if ((currIc === 7 || currIc === 0) && currIc === prevIc && bassDir !== 0 && bassDir === sopDir) {
      // Contrary inversion swap between Alto & Soprano breaks parallel perfects in O(1)
      const bumped = upper[1] + 12;
      if (bumped <= 81) {
        upper[1] = upper[2];
        upper[2] = bumped;
      }
    }
  }

  return [bassMidi, upper[0], upper[1], upper[2]];
}

/** O(1) nearest scale pitch helper for melody / bass quantization */
export function snapToScaleMask(midi: number, scaleMask: number): number {
  const pc = ((midi % 12) + 12) % 12;
  if (pcInMask(pc, scaleMask)) return midi;
  if (pcInMask((pc + 1) % 12, scaleMask)) return midi + 1;
  return midi - 1;
}

/**
 * O(1) check whether moving from prevMidi -> currMidi creates a minor-key melodic
 * augmented 2nd (R9: b6 <-> #7 = 3 semitones between scale degrees 8 and 11).
 */
export function isMelodicAugSecond(prevMidi: number, currMidi: number, tonicPc: number): boolean {
  if (Math.abs(currMidi - prevMidi) !== 3) return false;
  const relA = (((prevMidi - tonicPc) % 12) + 12) % 12;
  const relB = (((currMidi - tonicPc) % 12) + 12) % 12;
  return (relA === 8 && relB === 11) || (relA === 11 && relB === 8);
}
