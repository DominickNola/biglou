/**
 * BigLou — O(1)-Per-Step Cross-Track Harmonic MIDI Composer
 *
 * Uses Burstein & Straus LUTs + MAESTRO LITE phrasing + live O(1) cross-track
 * context (`chordMaskGrid[step]`, `bassPitchGrid[step]`) so every generated
 * track is harmonically and rhythmically aware of what is already playing.
 */

import {
  baseVelocityForDynamic,
  FRICTION_MASK_LUT,
  getChordForBar,
  getChordMask,
  getScaleMask,
  isMelodicAugSecond,
  pcInMask,
  snapToScaleMask,
  voiceLeadChord,
} from './harmonyLut';
import { applyMaestroPhrasing, ContourRole, sampleMaestroInterval } from './maestroLite';
import { BinaryScheduleSlot } from './scheduleBuffer';
import {
  ClipParams,
  CustomNoteSpec,
  DENSITY_LABELS,
  DensityCode,
  DrumLane,
  DynamicCode,
  FEEL_LABELS,
  FeelCode,
  MidiClip,
  MidiNoteEvent,
  MotionCode,
  PhrasingCode,
  RATE_LABELS,
  RateCode,
  RuleTagCode,
  ScaleMode,
  STEPS_PER_BAR,
  TrackId,
} from './types';

/** Fast deterministic O(1) PRNG (Mulberry32 step) */
function nextRand(seedRef: { s: number }): number {
  let t = (seedRef.s += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Precomputed bass rhythmic pattern masks (16 bits = 16 sixteenth-note slots) */
const BASS_RHYTHM_MASKS: readonly number[] = Object.freeze([
  0b0000010000000001, // SPARSE: beat 1 + syncopated & of 3 (classic sparse pocket)
  0b0001000101000001, // MEDIUM: beat 1, & of 2, beat 3, beat 4
  0b0101010001010001, // BUSY: driving 303 pattern
  0b0101010101010101, // RUNNING: steady 8th pulse
]);

const BASS_SYNCOPATED_MASK = 0b0010010010010001; // 3-3-3-3-4 Euclidean groove

/** Precomputed melody onset masks indexed by DensityCode (0..3) */
const MELODY_RHYTHM_MASKS: readonly number[] = Object.freeze([
  0b0001000000010001, // SPARSE
  0b0010010100010101, // MEDIUM
  0b0101011001010101, // BUSY
  0b1111111111111111, // RUNNING 16ths
]);

export function defaultClipParams(trackId: TrackId, seed = 101): ClipParams {
  if (trackId === TrackId.CHORDS) {
    return {
      feel: FeelCode.DIATONIC,
      density: DensityCode.SPARSE,
      motion: MotionCode.STEPWISE,
      rate: RateCode.WHOLE,
      dynamics: DynamicCode.MP,
      phrasing: PhrasingCode.ROLLED,
      humanizeAmount: 55,
      drumLane: DrumLane.FULL_KIT,
      seed,
    };
  }
  if (trackId === TrackId.BASS) {
    return {
      feel: FeelCode.DIATONIC,
      density: DensityCode.SPARSE,
      motion: MotionCode.STEPWISE,
      rate: RateCode.SYNCOPATED,
      dynamics: DynamicCode.F,
      phrasing: PhrasingCode.HUMAN,
      humanizeAmount: 35,
      drumLane: DrumLane.FULL_KIT,
      seed,
    };
  }
  if (trackId === TrackId.MELODY) {
    return {
      feel: FeelCode.TENSE,
      density: DensityCode.MEDIUM,
      motion: MotionCode.CONTRARY,
      rate: RateCode.EIGHTH,
      dynamics: DynamicCode.MF,
      phrasing: PhrasingCode.HUMAN,
      humanizeAmount: 60,
      drumLane: DrumLane.FULL_KIT,
      seed,
    };
  }
  return {
    feel: FeelCode.DIATONIC,
    density: DensityCode.RUNNING,
    motion: MotionCode.STEPWISE,
    rate: RateCode.SIXTEENTH,
    dynamics: DynamicCode.MF,
    phrasing: PhrasingCode.HUMAN,
    humanizeAmount: 30,
    drumLane: DrumLane.HATS,
    seed,
  };
}

export function generateClip(
  trackId: TrackId,
  startBar: number,
  endBar: number,
  tonicPc: number,
  mode: ScaleMode,
  params: ClipParams,
  contextSlot: BinaryScheduleSlot | null,
  clipIndex = 1
): MidiClip {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const clampedStart = Math.max(1, Math.min(16, Math.round(startBar)));
  const clampedEnd = Math.max(clampedStart, Math.min(16, Math.round(endBar)));
  const numBars = clampedEnd - clampedStart + 1;

  const scaleMask = getScaleMask(tonicPc, mode);
  const baseVel = baseVelocityForDynamic(params.dynamics);
  const rng = { s: (params.seed * 7919 + trackId * 313 + clampedStart * 17) | 0 };
  const notes: MidiNoteEvent[] = [];

  if (trackId === TrackId.CHORDS) {
    let prevVoices: number[] | null = null;
    const subdivsPerChord =
      params.rate === RateCode.HALF ? 8 : params.rate === RateCode.QUARTER ? 4 : 16;

    for (let b = 0; b < numBars; b++) {
      const barNum = clampedStart + b;
      const barZero = barNum - 1;
      const spec = getChordForBar(barZero, mode, params.feel, b === numBars - 1);
      const voices = voiceLeadChord(tonicPc, spec, prevVoices);
      prevVoices = voices;

      for (let sub = 0; sub < STEPS_PER_BAR; sub += subdivsPerChord) {
        const globalStep = barZero * STEPS_PER_BAR + sub;
        for (let v = 0; v < voices.length; v++) {
          const phrasing = applyMaestroPhrasing(
            baseVel - (v === 0 ? 0 : 4),
            sub,
            globalStep & 63,
            v === 3 ? ContourRole.PEAK : ContourRole.NEUTRAL,
            params.phrasing,
            params.humanizeAmount,
            v
          );
          const tag =
            v === 0
              ? RuleTagCode.ROOT_ANCHOR
              : spec.isDominant && v === 3
                ? RuleTagCode.LEADING_TONE
                : b === numBars - 1 && (params.feel === FeelCode.CADENCE || params.feel === FeelCode.RESOLVED)
                  ? RuleTagCode.CADENCE
                  : RuleTagCode.CHORD_TONE;

          notes.push({
            id: `c_${barNum}_${sub}_${v}`,
            step: globalStep,
            durSteps: subdivsPerChord - 0.15,
            midi: voices[v],
            velocity: phrasing.velocity,
            microOffsetMs: phrasing.microOffsetMs,
            ruleTag: tag,
            chordLabel: v === 0 ? spec.roman : undefined,
          });
        }
      }
    }
  } else if (trackId === TrackId.BASS) {
    const mask =
      params.rate === RateCode.SYNCOPATED
        ? BASS_SYNCOPATED_MASK
        : BASS_RHYTHM_MASKS[params.density] ?? BASS_RHYTHM_MASKS[0];

    for (let b = 0; b < numBars; b++) {
      const barNum = clampedStart + b;
      const barZero = barNum - 1;
      const spec = getChordForBar(barZero, mode, params.feel, b === numBars - 1);
      const rootPc = (tonicPc + spec.rootOffset) % 12;
      const fifthPc = (rootPc + 7) % 12;
      const thirdPc = (rootPc + spec.intervals[1]) % 12;

      for (let sub = 0; sub < STEPS_PER_BAR; sub++) {
        if ((mask & (1 << sub)) === 0) continue;
        const globalStep = barZero * STEPS_PER_BAR + sub;

        // O(1) read of active chord mask if chords are already on the timeline
        const activeChordMask = contextSlot ? contextSlot.chordMaskGrid[globalStep] : 0;

        let targetPc = rootPc;
        let tag = RuleTagCode.ROOT_ANCHOR;
        let role = ContourRole.NEUTRAL;

        if (sub === 0) {
          targetPc = rootPc;
          tag = RuleTagCode.ROOT_ANCHOR;
          role = ContourRole.PEAK;
        } else {
          const r = nextRand(rng);
          if (params.feel === FeelCode.CHROMATIC || params.feel === FeelCode.TENSE) {
            if (sub >= 12 && r < 0.65) {
              // Chromatic approach into next bar's root
              const nextSpec = getChordForBar(barZero + 1, mode, params.feel, false);
              const nextRoot = (tonicPc + nextSpec.rootOffset) % 12;
              targetPc = (nextRoot + (r < 0.35 ? 11 : 1)) % 12;
              tag = RuleTagCode.M2_FRICTION;
              role = ContourRole.LEAP;
            } else {
              targetPc = r < 0.5 ? fifthPc : thirdPc;
              tag = RuleTagCode.CHORD_TONE;
            }
          } else {
            if (r < 0.45) {
              targetPc = rootPc;
              tag = RuleTagCode.ROOT_ANCHOR;
            } else if (r < 0.8) {
              targetPc = fifthPc;
              tag = RuleTagCode.CHORD_TONE;
            } else {
              targetPc = thirdPc;
              tag = RuleTagCode.PASSING;
            }
          }
        }

        // If chords are present and not intentionally chromatic, nudge to active chord mask in O(1)
        if (
          activeChordMask !== 0 &&
          tag !== RuleTagCode.M2_FRICTION &&
          !pcInMask(targetPc, activeChordMask)
        ) {
          targetPc = rootPc;
        }

        const octaveBoost = sub === 10 && nextRand(rng) < 0.35 ? 12 : 0;
        const midi = 36 + targetPc + octaveBoost; // C2..C3 punchy bass range

        const dur =
          params.density === DensityCode.SPARSE
            ? sub === 0
              ? 4
              : 2.5
            : params.density === DensityCode.RUNNING
              ? 1.5
              : 2;

        const phrasing = applyMaestroPhrasing(
          baseVel,
          sub,
          globalStep & 63,
          role,
          params.phrasing,
          params.humanizeAmount
        );

        notes.push({
          id: `b_${barNum}_${sub}`,
          step: globalStep,
          durSteps: Math.min(dur, STEPS_PER_BAR - sub),
          midi,
          velocity: phrasing.velocity,
          microOffsetMs: phrasing.microOffsetMs,
          ruleTag: tag,
        });
      }
    }
  } else if (trackId === TrackId.MELODY) {
    const isChromaticFeel =
      params.feel === FeelCode.CHROMATIC || params.feel === FeelCode.TENSE || params.feel === FeelCode.DARK;
    const baseMask = MELODY_RHYTHM_MASKS[params.density] ?? MELODY_RHYTHM_MASKS[1];

    // Start cleanly on a chord tone in the sweet spot (C4..G5 -> 60..79)
    const firstSpec = getChordForBar(clampedStart - 1, mode, params.feel, false);
    let prevMidi = 60 + ((tonicPc + firstSpec.rootOffset + firstSpec.intervals[1]) % 12);
    let pendingLeapDir = 0; // Tracks Burstein & Straus Leap-Recovery!

    for (let b = 0; b < numBars; b++) {
      const barNum = clampedStart + b;
      const barZero = barNum - 1;
      const spec = getChordForBar(barZero, mode, params.feel, b === numBars - 1);
      const fallbackChordMask = getChordMask(tonicPc, spec);

      for (let sub = 0; sub < STEPS_PER_BAR; sub++) {
        // Rate override or density mask
        let trigger = (baseMask & (1 << sub)) !== 0;
        if (params.rate === RateCode.SIXTEENTH) trigger = true;
        else if (params.rate === RateCode.EIGHTH) trigger = (sub & 1) === 0;
        else if (params.rate === RateCode.QUARTER) trigger = (sub & 3) === 0;
        else if (params.rate === RateCode.HALF) trigger = (sub & 7) === 0;

        if (!trigger) continue;
        // Leave organic breathing rests on weak subdivisions unless RUNNING
        if (params.density !== DensityCode.RUNNING && sub !== 0 && nextRand(rng) < 0.22) {
          continue;
        }

        const globalStep = barZero * STEPS_PER_BAR + sub;
        // Strict O(1) cross-track harmonic reads!
        const activeChordMask =
          contextSlot && contextSlot.chordMaskGrid[globalStep] !== 0
            ? contextSlot.chordMaskGrid[globalStep]
            : fallbackChordMask;
        const activeBassMidi = contextSlot ? contextSlot.bassPitchGrid[globalStep] : 0;
        const activeBassPc = activeBassMidi > 0 ? activeBassMidi % 12 : (tonicPc + spec.rootOffset) % 12;

        let nextMidi = prevMidi;
        let tag = RuleTagCode.CHORD_TONE;
        let role = ContourRole.NEUTRAL;

        // 1. Burstein & Straus Leap-Recovery Rule: if previous move was a leap (>= 4 st), recover stepwise opposite!
        if (pendingLeapDir !== 0) {
          const stepBack = prevMidi - pendingLeapDir * 2;
          nextMidi = snapToScaleMask(stepBack, scaleMask);
          if (Math.abs(nextMidi - prevMidi) > 2) {
            nextMidi = prevMidi - pendingLeapDir;
          }
          tag = RuleTagCode.LEAP_RESOLVED;
          role = ContourRole.RESOLUTION;
          pendingLeapDir = 0;
        } else if (b === numBars - 1 && sub >= 12) {
          // Final bar cadence target (^7 -> ^1 or stable tonic/3rd)
          const tonicTarget = 60 + tonicPc;
          nextMidi = Math.abs(tonicTarget + 12 - prevMidi) < Math.abs(tonicTarget - prevMidi)
            ? tonicTarget + 12
            : tonicTarget;
          tag = RuleTagCode.CADENCE;
          role = ContourRole.RESOLUTION;
        } else {
          // 2. Motion + MAESTRO LITE O(1) interval prior
          const randByte = Math.floor(nextRand(rng) * 256);
          let delta = sampleMaestroInterval(randByte, isChromaticFeel);

          // Steer direction by MotionCode
          if (params.motion === MotionCode.ARCH) {
            const phrasePos = (b * STEPS_PER_BAR + sub) / (numBars * STEPS_PER_BAR);
            delta = phrasePos < 0.62 ? Math.abs(delta) : -Math.abs(delta);
          } else if (params.motion === MotionCode.CONTRARY && activeBassMidi > 0) {
            // Move contrary to bass register center
            const bassCenter = 42;
            const bassHigh = activeBassMidi > bassCenter;
            delta = bassHigh ? -Math.abs(delta) : Math.abs(delta);
          } else if (params.motion === MotionCode.STEPWISE) {
            delta = delta === 0 ? 1 : Math.sign(delta) * Math.min(2, Math.abs(delta));
          } else if (params.motion === MotionCode.OBLIQUE && sub % 4 !== 0) {
            delta = 0;
          }

          nextMidi = prevMidi + delta;

          // Keep comfortably inside melodic lead range (C4..A5 = 60..81)
          if (nextMidi < 60) nextMidi += 12;
          if (nextMidi > 81) nextMidi -= 12;

          // 3. Apply Chromatic Friction (m2 / tritone against bass or chord) on tense/chromatic feels
          const wantFriction =
            isChromaticFeel &&
            sub !== 0 &&
            (params.feel === FeelCode.TENSE || params.feel === FeelCode.CHROMATIC) &&
            nextRand(rng) < 0.42;

          if (wantFriction) {
            const frictionMask = FRICTION_MASK_LUT[activeBassPc];
            const candidatePc = ((nextMidi % 12) + 12) % 12;
            if (!pcInMask(candidatePc, frictionMask)) {
              // Nudge +/-1 semitone into authentic m2 chromatic friction
              if (pcInMask((candidatePc + 1) % 12, frictionMask)) {
                nextMidi += 1;
              } else if (pcInMask((candidatePc + 11) % 12, frictionMask)) {
                nextMidi -= 1;
              }
            }
            const nextPc = ((nextMidi % 12) + 12) % 12;
            const icToBass = (((nextPc - activeBassPc) % 12) + 12) % 12;
            tag = icToBass === 1 || icToBass === 11 ? RuleTagCode.M2_FRICTION : RuleTagCode.TENSION;
            role = ContourRole.PEAK;
          } else {
            // Quantize cleanly to scale; on strong beats (0, 8) prefer chord tone
            nextMidi = snapToScaleMask(nextMidi, scaleMask);
            const nextPc = ((nextMidi % 12) + 12) % 12;
            if ((sub === 0 || sub === 8) && !pcInMask(nextPc, activeChordMask)) {
              // Step by 1 or 2 semitones to land on chord tone
              if (pcInMask((nextPc + 1) % 12, activeChordMask)) nextMidi += 1;
              else if (pcInMask((nextPc + 11) % 12, activeChordMask)) nextMidi -= 1;
              else if (pcInMask((nextPc + 2) % 12, activeChordMask)) nextMidi += 2;
            }
            const resolvedPc = ((nextMidi % 12) + 12) % 12;
            tag = pcInMask(resolvedPc, activeChordMask)
              ? RuleTagCode.CHORD_TONE
              : RuleTagCode.PASSING;
          }

          // R9 Guard: forbid accidental melodic augmented 2nd (b6 <-> #7) in minor
          if (isMelodicAugSecond(prevMidi, nextMidi, tonicPc)) {
            nextMidi += nextMidi > prevMidi ? -1 : 1;
          }

          // Register leap for next note's Burstein & Straus Leap-Recovery!
          const interval = nextMidi - prevMidi;
          if (Math.abs(interval) >= 4) {
            pendingLeapDir = Math.sign(interval);
            role = ContourRole.LEAP;
          }
        }

        const stepGap =
          params.rate === RateCode.SIXTEENTH
            ? 0.9
            : params.rate === RateCode.EIGHTH
              ? 1.75
              : params.density === DensityCode.SPARSE
                ? 3.2
                : 1.85;

        const phrasing = applyMaestroPhrasing(
          baseVel,
          sub,
          globalStep & 63,
          role,
          params.phrasing,
          params.humanizeAmount
        );

        notes.push({
          id: `m_${barNum}_${sub}`,
          step: globalStep,
          durSteps: Math.min(stepGap, STEPS_PER_BAR - sub),
          midi: nextMidi,
          velocity: phrasing.velocity,
          microOffsetMs: phrasing.microOffsetMs,
          ruleTag: tag,
        });

        prevMidi = nextMidi;
      }
    }
  } else if (trackId === TrackId.DRUMS) {
    // MIDI Ch 10 drum map: 36=Kick, 38=Snare, 42=Closed Hat, 46=Open Hat, 39=Perc
    const lane = params.drumLane;
    const isRunningHats =
      params.density === DensityCode.RUNNING || params.rate === RateCode.SIXTEENTH;
    const swung = params.rate === RateCode.SWUNG;

    for (let b = 0; b < numBars; b++) {
      const barNum = clampedStart + b;
      const barZero = barNum - 1;
      for (let sub = 0; sub < STEPS_PER_BAR; sub++) {
        const globalStep = barZero * STEPS_PER_BAR + sub;
        const swingMs = swung && (sub & 1) === 1 ? 16 : 0;

        // KICK
        if (lane === DrumLane.FULL_KIT || lane === DrumLane.KICK) {
          const isFourOnFloor = sub % 4 === 0;
          const isSyncoKick = sub === 0 || sub === 6 || sub === 10;
          if ((params.rate === RateCode.SYNCOPATED && isSyncoKick) || (params.rate !== RateCode.SYNCOPATED && isFourOnFloor)) {
            const ph = applyMaestroPhrasing(baseVel + 12, sub, globalStep & 63, ContourRole.PEAK, params.phrasing, params.humanizeAmount);
            notes.push({
              id: `dk_${barNum}_${sub}`,
              step: globalStep,
              durSteps: 0.5,
              midi: 36,
              velocity: ph.velocity,
              microOffsetMs: ph.microOffsetMs,
              ruleTag: RuleTagCode.ROOT_ANCHOR,
            });
          }
        }

        // SNARE
        if (lane === DrumLane.FULL_KIT || lane === DrumLane.SNARE) {
          if (sub === 4 || sub === 12 || (b === numBars - 1 && sub === 15)) {
            const ph = applyMaestroPhrasing(baseVel + 6, sub, globalStep & 63, ContourRole.PEAK, params.phrasing, params.humanizeAmount);
            notes.push({
              id: `ds_${barNum}_${sub}`,
              step: globalStep,
              durSteps: 0.5,
              midi: 38,
              velocity: ph.velocity,
              microOffsetMs: ph.microOffsetMs + swingMs * 0.3,
              ruleTag: RuleTagCode.NONE,
            });
          }
        }

        // HATS
        if (lane === DrumLane.FULL_KIT || lane === DrumLane.HATS) {
          const hit = isRunningHats ? true : params.density === DensityCode.SPARSE ? sub % 4 === 2 : sub % 2 === 0;
          if (hit) {
            const isOpen = sub === 14 || (isRunningHats && sub === 6 && b % 2 === 1);
            const accentVel = sub % 4 === 0 ? baseVel : sub % 2 === 0 ? baseVel - 12 : baseVel - 24;
            const ph = applyMaestroPhrasing(accentVel, sub, globalStep & 63, sub % 4 === 0 ? ContourRole.NEUTRAL : ContourRole.PASSING, params.phrasing, params.humanizeAmount);
            notes.push({
              id: `dh_${barNum}_${sub}`,
              step: globalStep,
              durSteps: isOpen ? 1.2 : 0.4,
              midi: isOpen ? 46 : 42,
              velocity: ph.velocity,
              microOffsetMs: ph.microOffsetMs + swingMs,
              ruleTag: RuleTagCode.NONE,
            });
          }
        }

        // PERC
        if (lane === DrumLane.PERC) {
          if (sub === 3 || sub === 7 || sub === 11 || sub === 14) {
            const ph = applyMaestroPhrasing(baseVel - 6, sub, globalStep & 63, ContourRole.NEUTRAL, params.phrasing, params.humanizeAmount);
            notes.push({
              id: `dp_${barNum}_${sub}`,
              step: globalStep,
              durSteps: 0.5,
              midi: 39,
              velocity: ph.velocity,
              microOffsetMs: ph.microOffsetMs + swingMs,
              ruleTag: RuleTagCode.NONE,
            });
          }
        }
      }
    }
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : 0;
  const solveTimeMs = Math.max(0.1, Math.round((t1 - t0) * 100) / 100);

  const prefix =
    trackId === TrackId.CHORDS
      ? 'CHORDS'
      : trackId === TrackId.MELODY
        ? 'MELODY'
        : trackId === TrackId.BASS
          ? 'BASS'
          : params.drumLane === DrumLane.HATS
            ? 'HATS'
            : params.drumLane === DrumLane.KICK
              ? 'KICK'
              : params.drumLane === DrumLane.SNARE
                ? 'SNARE'
                : 'DRUMS';

  const feelStr = FEEL_LABELS[params.feel];
  const densityStr = DENSITY_LABELS[params.density];
  const rateStr = RATE_LABELS[params.rate];
  const idxStr = String(clipIndex).padStart(2, '0');

  const name =
    trackId === TrackId.DRUMS
      ? `${prefix}_${densityStr}_${rateStr} (${numBars} BARS)`
      : `${prefix}_${idxStr} (${feelStr} / ${numBars} BARS)`;

  const rulesetSummary =
    trackId === TrackId.MELODY
      ? 'Burstein & Straus — Chromatic Friction & Leap-Recovery'
      : trackId === TrackId.CHORDS
        ? 'Burstein & Straus — SATB Voice Leading (R1/R5/R6 Guard)'
        : trackId === TrackId.BASS
          ? 'Functional Root/5th Anchor & Pocket Sync'
          : '16th Metric Hierarchy + MAESTRO Micro-Timing';

  return {
    id: `clip_${trackId}_${clampedStart}_${clampedEnd}_${Date.now().toString(36)}_${clipIndex}`,
    trackId,
    name,
    startBar: clampedStart,
    endBar: clampedEnd,
    params,
    notes,
    solveTimeMs,
    rulesetSummary,
  };
}

/** Mutates an existing clip's pitch (SHIFT) cleanly in O(N) without altering rhythm/feel */
export function shiftClipNotes(clip: MidiClip, semitones: number): MidiClip {
  return {
    ...clip,
    notes: clip.notes.map((n) => ({
      ...n,
      midi: Math.max(24, Math.min(108, n.midi + semitones)),
    })),
  };
}

/** Moves or copies a clip to a new 1-based startBar */
export function relocateClip(clip: MidiClip, newStartBar: number, keepId: boolean): MidiClip {
  const lenBars = clip.endBar - clip.startBar + 1;
  const clampedStart = Math.max(1, Math.min(16 - lenBars + 1, Math.round(newStartBar)));
  const clampedEnd = Math.min(16, clampedStart + lenBars - 1);
  const stepDelta = (clampedStart - clip.startBar) * STEPS_PER_BAR;

  return {
    ...clip,
    id: keepId ? clip.id : `${clip.id}_copy_${clampedStart}_${Date.now().toString(36)}`,
    startBar: clampedStart,
    endBar: clampedEnd,
    notes: clip.notes
      .map((n, idx) => ({
        ...n,
        id: keepId ? n.id : `${n.id}_c${idx}`,
        step: n.step + stepDelta,
      }))
      .filter((n) => n.step >= 0 && n.step < 256),
  };
}

/** Applies or strips MAESTRO LITE humanization on an existing clip in place */
export function rehumanizeClip(
  clip: MidiClip,
  phrasing: PhrasingCode,
  humanizeAmount: number
): MidiClip {
  const baseVel = baseVelocityForDynamic(clip.params.dynamics);
  return {
    ...clip,
    params: {
      ...clip.params,
      phrasing,
      humanizeAmount,
    },
    notes: clip.notes.map((n, idx) => {
      const ph = applyMaestroPhrasing(
        baseVel,
        n.step & 15,
        n.step & 63,
        n.ruleTag === 2 || n.ruleTag === 5 ? ContourRole.PEAK : ContourRole.NEUTRAL,
        phrasing,
        humanizeAmount,
        idx & 3
      );
      return {
        ...n,
        velocity: ph.velocity,
        microOffsetMs: ph.microOffsetMs,
      };
    }),
  };
}

/**
 * Compiles custom MIDI notes (e.g., from Conversational Gemini's write_custom_notes tool)
 * into a first-class MidiClip while running strict O(1) Burstein & Straus cross-track
 * rule tagging (m2 friction, chord tone, tension, passing) + optional MAESTRO LITE phrasing.
 */
export function createCustomNotesClip(
  trackId: TrackId,
  customNotes: readonly CustomNoteSpec[],
  tonicPc: number,
  mode: ScaleMode,
  contextSlot: BinaryScheduleSlot | null,
  clipName?: string,
  humanizeAmount = 35
): MidiClip {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const scaleMask = getScaleMask(tonicPc, mode);

  let minBar = 16;
  let maxBar = 1;
  const notes: MidiNoteEvent[] = [];

  for (let i = 0; i < customNotes.length; i++) {
    const spec = customNotes[i];
    const bar = Math.max(1, Math.min(16, Math.round(spec.bar)));
    const sub = Math.max(0, Math.min(15, Math.round(spec.stepInBar)));
    const midi = Math.max(24, Math.min(108, Math.round(spec.midi)));
    const durSteps = Math.max(0.25, Math.min(16, spec.durSteps));
    const globalStep = (bar - 1) * STEPS_PER_BAR + sub;

    if (bar < minBar) minBar = bar;
    if (bar > maxBar) maxBar = bar;

    let tag = RuleTagCode.CHORD_TONE;
    if (trackId !== TrackId.DRUMS) {
      const pc = ((midi % 12) + 12) % 12;
      const activeChordMask = contextSlot ? contextSlot.chordMaskGrid[globalStep] : 0;
      const activeBassMidi = contextSlot ? contextSlot.bassPitchGrid[globalStep] : 0;
      const activeBassPc = activeBassMidi > 0 ? activeBassMidi % 12 : -1;

      if (activeBassPc >= 0 && pcInMask(pc, FRICTION_MASK_LUT[activeBassPc])) {
        const ic = (((pc - activeBassPc) % 12) + 12) % 12;
        tag = ic === 1 || ic === 11 ? RuleTagCode.M2_FRICTION : RuleTagCode.TENSION;
      } else if (activeChordMask !== 0 && pcInMask(pc, activeChordMask)) {
        tag = RuleTagCode.CHORD_TONE;
      } else if (pcInMask(pc, scaleMask)) {
        tag = RuleTagCode.PASSING;
      } else {
        tag = RuleTagCode.TENSION;
      }
    } else {
      tag = midi === 36 ? RuleTagCode.ROOT_ANCHOR : RuleTagCode.NONE;
    }

    const phrasing = applyMaestroPhrasing(
      spec.velocity ?? 96,
      sub,
      globalStep & 63,
      tag === RuleTagCode.M2_FRICTION || tag === RuleTagCode.TENSION
        ? ContourRole.PEAK
        : ContourRole.NEUTRAL,
      humanizeAmount > 0 ? PhrasingCode.HUMAN : PhrasingCode.STRICT,
      humanizeAmount
    );

    notes.push({
      id: `ai_${trackId}_${bar}_${sub}_${i}`,
      step: globalStep,
      durSteps,
      midi,
      velocity: phrasing.velocity,
      microOffsetMs: phrasing.microOffsetMs,
      ruleTag: tag,
    });
  }

  if (notes.length === 0) {
    minBar = 1;
    maxBar = 4;
  }

  notes.sort((a, b) => a.step - b.step);
  const t1 = typeof performance !== 'undefined' ? performance.now() : 0;
  const solveTimeMs = Math.max(0.1, Math.round((t1 - t0) * 100) / 100);
  const numBars = maxBar - minBar + 1;

  const baseParams = defaultClipParams(trackId, 777);
  return {
    id: `clip_ai_${trackId}_${minBar}_${maxBar}_${Date.now().toString(36)}`,
    trackId,
    name: clipName ? `${clipName.toUpperCase()} (${numBars} BARS)` : `LOU_CUSTOM (${numBars} BARS)`,
    startBar: minBar,
    endBar: maxBar,
    params: { ...baseParams, humanizeAmount },
    notes,
    solveTimeMs,
    rulesetSummary: 'Gemini Custom Notes + Burstein & Straus O(1) Rule Audit',
  };
}

