/**
 * BigLou — MAESTRO LITE O(1) Phrasing & Expression DNA
 *
 * Precomputed constant-time lookup tables distilled from expressive acoustic
 * performance statistics (velocity phrasing arcs, subtle rubato micro-timing,
 * chord roll offsets, and Vose-alias weighted melodic interval priors).
 *
 * Zero loops, zero allocations at runtime: O(1) per note.
 */

import { PhrasingCode } from './types';

export const enum ContourRole {
  NEUTRAL = 0,
  PEAK = 1,
  LEAP = 2,
  RESOLUTION = 3,
  PASSING = 4,
}

/**
 * Velocity multiplier LUT indexed by [subdiv (0..15)] (16th-note metric hierarchy).
 * Reflects natural metric emphasis: strong beat 1, secondary beat 3, buoyant offbeats.
 */
const METRIC_VEL_SCALE = new Float32Array([
  1.09, 0.78, 0.90, 0.82, // Beat 1 (strongest)
  0.96, 0.76, 0.88, 0.80, // Beat 2
  1.04, 0.79, 0.92, 0.83, // Beat 3 (secondary accent)
  0.95, 0.77, 0.89, 0.85, // Beat 4 (pickup push)
]);

/** Velocity multiplier by melodic contour role (swell into peaks/leaps, taper resolutions) */
const CONTOUR_VEL_SCALE = new Float32Array([
  1.00, // NEUTRAL
  1.14, // PEAK
  1.08, // LEAP
  0.88, // RESOLUTION
  0.84, // PASSING
]);

/**
 * Micro-timing rubato curve in milliseconds indexed by 16th-note slot (0..15).
 * Subtle human push-and-pull: slight layback on beat 2/4 backbeats, slight lean into barline.
 */
const RUBATO_MS_LUT = new Float32Array([
  -2.5, 4.0, 1.5, 5.5,
   3.5, 6.0, 2.0, 4.5,
  -1.5, 3.5, 1.0, 4.0,
   2.5, 5.0, 1.0, -3.5,
]);

/** Subtle asymmetric phrase arch swell (0..15 bars or beats) */
const PHRASE_ARCH_LUT = new Float32Array(64);
for (let i = 0; i < 64; i++) {
  const pos = i / 63;
  // Asymmetric pianist swell peaking near 70% of a 4-bar phrase
  const peak = 0.7;
  const norm = pos <= peak ? pos / peak : 1 - (pos - peak) / (1 - peak);
  PHRASE_ARCH_LUT[i] = 0.88 + 0.24 * Math.sin(norm * Math.PI * 0.5);
}

/**
 * Precomputed O(1) Vose-style flat probability bucket (16 slots) for melodic
 * interval steps (in scale degrees) so interval choice follows natural classical
 * phrasing rather than uniform randomness.
 *
 * Weighted heavily toward stepwise motion (+/-1, +/-2) with occasional tasteful leaps (+/-3, +/-4, +/-5).
 */
const INTERVAL_BUCKET_SMOOTH = new Int8Array([
  1, 1, 1, 2, -1, -1, -1, -2, 1, -1, 0, 2, -2, 3, -3, 4,
]);

const INTERVAL_BUCKET_TENSE = new Int8Array([
  1, -1, 1, -1, 3, -3, 4, -2, 5, -1, 2, -4, 1, -1, 6, -2,
]);

export interface PhrasingResult {
  readonly velocity: number;
  readonly microOffsetMs: number;
}

/** O(1) expressive velocity & micro-timing lookup */
export function applyMaestroPhrasing(
  baseVel: number,
  stepInBar: number,
  stepInPhrase64: number,
  role: ContourRole,
  phrasing: PhrasingCode,
  humanizePercent: number,
  voiceIdx = 0
): PhrasingResult {
  if (phrasing === PhrasingCode.STRICT || humanizePercent <= 0) {
    return {
      velocity: Math.max(18, Math.min(127, Math.round(baseVel))),
      microOffsetMs: 0,
    };
  }

  const amt = Math.max(0, Math.min(1, humanizePercent / 100));
  const slot = stepInBar & 15;
  const pIdx = stepInPhrase64 & 63;

  const metricScale = METRIC_VEL_SCALE[slot];
  const contourScale = CONTOUR_VEL_SCALE[role] ?? 1.0;
  const archScale = phrasing === PhrasingCode.RUBATO ? PHRASE_ARCH_LUT[pIdx] : 1.0;

  const targetScale = metricScale * contourScale * archScale;
  const blendedScale = 1 + (targetScale - 1) * amt;
  const velocity = Math.max(18, Math.min(127, Math.round(baseVel * blendedScale)));

  let microOffsetMs = RUBATO_MS_LUT[slot] * amt;
  if (phrasing === PhrasingCode.RUBATO) {
    microOffsetMs *= 1.65;
  } else if (phrasing === PhrasingCode.ROLLED) {
    // Arpeggiated pianist chord roll (~9ms per voice upward)
    microOffsetMs = voiceIdx * 9.5 * amt + RUBATO_MS_LUT[slot] * 0.4 * amt;
  }

  return {
    velocity,
    microOffsetMs: Math.round(microOffsetMs * 10) / 10,
  };
}

/** O(1) deterministic weighted interval step sample using pre-bucketed MAESTRO prior */
export function sampleMaestroInterval(seedByte: number, tense: boolean): number {
  const table = tense ? INTERVAL_BUCKET_TENSE : INTERVAL_BUCKET_SMOOTH;
  return table[seedByte & 15];
}
