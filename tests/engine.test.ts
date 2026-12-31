import { describe, expect, it } from 'vitest';
import { createStarterArrangement, executeCommandBatch } from '../src/engine/dawStore';
import {
  FRICTION_MASK_LUT,
  getChordForBar,
  getScaleMask,
  isMelodicAugSecond,
  pcInMask,
  voiceLeadChord,
} from '../src/engine/harmonyLut';
import { buildStandardMidiFile } from '../src/engine/midiExport';
import { DoubleBufferSchedule } from '../src/engine/scheduleBuffer';
import {
  DensityCode,
  DrumLane,
  FeelCode,
  ScaleMode,
  TrackId,
  VerbCode,
} from '../src/engine/types';
import { parseVoiceUtterance } from '../src/engine/voiceComms';

describe('BigLou Voice Comms Parser (Collision-Free Spec)', () => {
  it('parses multi-clause studio arrangement accurately', () => {
    const cmds = parseVoiceUtterance(
      'Put a sparse 4-bar bass on bar 1, then put a tense chromatic melody on bar 5, and put running 16th hats on bars 1 to 8'
    );
    expect(cmds).toHaveLength(3);

    expect(cmds[0].verb).toBe(VerbCode.PUT);
    expect(cmds[0].trackId).toBe(TrackId.BASS);
    expect(cmds[0].startBar).toBe(1);
    expect(cmds[0].endBar).toBe(4);
    expect(cmds[0].density).toBe(DensityCode.SPARSE);

    expect(cmds[1].verb).toBe(VerbCode.PUT);
    expect(cmds[1].trackId).toBe(TrackId.MELODY);
    expect(cmds[1].startBar).toBe(5);
    expect(cmds[1].endBar).toBe(8);
    expect(cmds[1].feel).toBe(FeelCode.TENSE);

    expect(cmds[2].verb).toBe(VerbCode.PUT);
    expect(cmds[2].trackId).toBe(TrackId.DRUMS);
    expect(cmds[2].drumLane).toBe(DrumLane.HATS);
    expect(cmds[2].startBar).toBe(1);
    expect(cmds[2].endBar).toBe(8);
  });

  it('guards KEY A minor from colliding with article "a"', () => {
    const cmds = parseVoiceUtterance('Key A harmonic minor, then put a sparse bass on bar 1');
    expect(cmds).toHaveLength(2);
    expect(cmds[0].verb).toBe(VerbCode.KEY);
    expect(cmds[0].keyTonic).toBe(9);
    expect(cmds[0].keyMode).toBe(ScaleMode.HARMONIC_MINOR);
    expect(cmds[1].verb).toBe(VerbCode.PUT);
    expect(cmds[1].trackId).toBe(TrackId.BASS);
  });

  it('keeps SHIFT (pitch), MOVE (bars), and LEVEL (mixer) strictly disjoint', () => {
    const cmds = parseVoiceUtterance(
      'Shift melody up 1 octave, then move bass to bar 9, then level hats 65'
    );
    expect(cmds).toHaveLength(3);
    expect(cmds[0].verb).toBe(VerbCode.SHIFT);
    expect(cmds[0].semitoneShift).toBe(12);
    expect(cmds[1].verb).toBe(VerbCode.MOVE);
    expect(cmds[1].destBar).toBe(9);
    expect(cmds[2].verb).toBe(VerbCode.LEVEL);
    expect(cmds[2].levelValue).toBe(65);
  });

  it('sanitizes common Web Speech homophones like "bar to"', () => {
    const cmds = parseVoiceUtterance('Put a 4-bar melody on bar to');
    expect(cmds).toHaveLength(1);
    expect(cmds[0].startBar).toBe(2);
    expect(cmds[0].endBar).toBe(5);
  });
});

describe('BigLou O(1) Harmonic LUT & DoubleBufferSchedule', () => {
  it('verifies C Harmonic Minor 12-bit scale mask & chromatic m2 friction mask', () => {
    const mask = getScaleMask(0, ScaleMode.HARMONIC_MINOR);
    expect(pcInMask(0, mask)).toBe(true);  // C
    expect(pcInMask(3, mask)).toBe(true);  // Eb
    expect(pcInMask(8, mask)).toBe(true);  // Ab
    expect(pcInMask(11, mask)).toBe(true); // B natural (raised ^7)
    expect(pcInMask(10, mask)).toBe(false); // Bb excluded

    // C friction mask must include Db (1), B (11), F# (6)
    expect(pcInMask(1, FRICTION_MASK_LUT[0])).toBe(true);
    expect(pcInMask(11, FRICTION_MASK_LUT[0])).toBe(true);
    expect(pcInMask(6, FRICTION_MASK_LUT[0])).toBe(true);
  });

  it('detects minor-key melodic augmented 2nd (R9: b6 <-> #7)', () => {
    // In C minor: Ab4 (68) -> B4 (71)
    expect(isMelodicAugSecond(68, 71, 0)).toBe(true);
    // Normal minor 3rd C5 (72) -> Eb5 (75) is allowed
    expect(isMelodicAugSecond(72, 75, 0)).toBe(false);
  });

  it('voice-leads 4-bar minor progression with clean SATB spacing (R5 <= 12)', () => {
    let prev: number[] | null = null;
    for (let b = 0; b < 4; b++) {
      const spec = getChordForBar(b, ScaleMode.HARMONIC_MINOR, FeelCode.DIATONIC, b === 3);
      const voices = voiceLeadChord(0, spec, prev);
      expect(voices).toHaveLength(4);
      expect(voices[3] - voices[2]).toBeLessThanOrEqual(12);
      expect(voices[2] - voices[1]).toBeLessThanOrEqual(12);
      prev = voices;
    }
  });

  it('commits atomically to DoubleBufferSchedule and exports valid Format-1 SMF', () => {
    const schedule = new DoubleBufferSchedule();
    const starter = createStarterArrangement(schedule);
    const active = schedule.getActiveSlot();

    // Cross-track O(1) context grids populated
    expect(active.chordMaskGrid[0]).toBeGreaterThan(0);
    expect(active.bassPitchGrid[0]).toBeGreaterThan(0);
    expect(active.stepGrid[TrackId.MELODY][64]?.length ?? 0).toBeGreaterThan(0);

    // Chained execution updates schedule version monotonically
    const cmds = parseVoiceUtterance('Tempo 130, then mute drums, then show log');
    const res = executeCommandBatch(starter, cmds, schedule);
    expect(res.nextState.bpm).toBe(130);
    expect(res.nextState.mixer[TrackId.DRUMS].muted).toBe(true);
    expect(res.effects.viewTarget).toBe('log');
    expect(DoubleBufferSchedule.isTrackAudible(schedule.getActiveSlot(), TrackId.DRUMS)).toBe(false);

    // Valid SMF binary header "MThd"
    const smf = buildStandardMidiFile(res.nextState);
    expect(String.fromCharCode(smf[0], smf[1], smf[2], smf[3])).toBe('MThd');
    expect(smf.length).toBeGreaterThan(200);
  });
});
