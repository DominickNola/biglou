/**
 * BigLou — Immutable Arrangement Store, Command Executor & Undo/Redo Stack
 *
 * Every mutation commits atomically into the lock-free DoubleBufferSchedule
 * so audio/MIDI playback never drops or tears during live voice edits.
 */

import {
  createCustomNotesClip,
  defaultClipParams,
  generateClip,
  rehumanizeClip,
  relocateClip,
  shiftClipNotes,
} from './composer';
import { DoubleBufferSchedule } from './scheduleBuffer';
import {
  ArrangementState,
  DENSITY_LABELS,
  DensityCode,
  DrumLane,
  DynamicCode,
  FEEL_LABELS,
  FeelCode,
  LogEntry,
  MidiClip,
  MotionCode,
  NOTE_NAMES,
  ParsedCommand,
  PhrasingCode,
  RateCode,
  RightDockTab,
  SCALE_MODE_LABELS,
  ScaleMode,
  STEPS_PER_BAR,
  TrackId,
  TrackMixerState,
  VerbCode,
} from './types';

function nowTimestamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

/** Creates the preloaded showcase arrangement (C minor, 124 BPM) matching the Hardware Ash design */
export function createStarterArrangement(schedule: DoubleBufferSchedule): ArrangementState {
  const initialMixer: readonly [TrackMixerState, TrackMixerState, TrackMixerState, TrackMixerState] = [
    { volume: 0.68, pan: -0.15, muted: false, solo: false, activeLabel: 'Diatonic SATB' },
    { volume: 0.80, pan: 0.12, muted: false, solo: false, activeLabel: 'Tense Chromatic' },
    { volume: 0.74, pan: 0.0, muted: false, solo: false, activeLabel: 'Sparse Diatonic' },
    { volume: 0.62, pan: 0.08, muted: false, solo: false, activeLabel: 'Running 16th Hats' },
  ];

  let state: ArrangementState = {
    bpm: 124,
    keyTonic: 0, // C
    keyMode: ScaleMode.HARMONIC_MINOR,
    loopStartBar: 1,
    loopEndBar: 8,
    loopEnabled: true,
    clips: [],
    mixer: initialMixer,
    masterVolume: 0.85,
    masterMuted: false,
    louVoxVolume: 0.85,
    louVoxMuted: false,
    selectedClipId: null,
    incomingClipIds: [],
  };

  // 1. Chords on bars 1-8 (SATB voice-led foundation)
  const chordsClip = generateClip(
    TrackId.CHORDS,
    1,
    8,
    state.keyTonic,
    state.keyMode,
    { ...defaultClipParams(TrackId.CHORDS, 101), feel: FeelCode.DIATONIC, phrasing: PhrasingCode.ROLLED, humanizeAmount: 55 },
    null,
    1
  );
  state = { ...state, clips: [chordsClip] };
  let slot = schedule.commit(state);

  // 2. Bass sparse clips on bars 1-4 and 5-8 (reading chords in O(1))
  const bass1 = generateClip(
    TrackId.BASS,
    1,
    4,
    state.keyTonic,
    state.keyMode,
    { ...defaultClipParams(TrackId.BASS, 201), density: DensityCode.SPARSE, feel: FeelCode.DIATONIC, rate: RateCode.SYNCOPATED },
    slot,
    1
  );
  const bass2 = generateClip(
    TrackId.BASS,
    5,
    8,
    state.keyTonic,
    state.keyMode,
    { ...defaultClipParams(TrackId.BASS, 202), density: DensityCode.SPARSE, feel: FeelCode.CHROMATIC, rate: RateCode.SYNCOPATED },
    slot,
    2
  );
  state = { ...state, clips: [...state.clips, bass1, bass2] };
  slot = schedule.commit(state);

  // 3. Melody tense chromatic clip on bars 5-8 (reading BOTH chords + bass in O(1)!)
  const melody1 = generateClip(
    TrackId.MELODY,
    5,
    8,
    state.keyTonic,
    state.keyMode,
    {
      ...defaultClipParams(TrackId.MELODY, 305),
      feel: FeelCode.TENSE,
      density: DensityCode.MEDIUM,
      motion: MotionCode.CONTRARY,
      rate: RateCode.EIGHTH,
      dynamics: DynamicCode.MF,
      phrasing: PhrasingCode.HUMAN,
      humanizeAmount: 60,
    },
    slot,
    1
  );

  // 4. Running 16th Hats on bars 1-8
  const hats1 = generateClip(
    TrackId.DRUMS,
    1,
    8,
    state.keyTonic,
    state.keyMode,
    {
      ...defaultClipParams(TrackId.DRUMS, 401),
      density: DensityCode.RUNNING,
      rate: RateCode.SIXTEENTH,
      drumLane: DrumLane.HATS,
    },
    slot,
    1
  );

  state = {
    ...state,
    clips: [...state.clips, melody1, hats1],
    selectedClipId: melody1.id,
  };
  schedule.commit(state);
  return state;
}

function removeOverlappingClips(
  clips: readonly MidiClip[],
  trackId: TrackId,
  startBar: number,
  endBar: number
): MidiClip[] {
  return clips.filter(
    (c) => c.trackId !== trackId || c.endBar < startBar || c.startBar > endBar
  );
}

function updateMixerTrack(
  mixer: ArrangementState['mixer'],
  trackId: TrackId,
  patch: Partial<TrackMixerState>
): ArrangementState['mixer'] {
  const next = [...mixer] as [TrackMixerState, TrackMixerState, TrackMixerState, TrackMixerState];
  next[trackId] = { ...next[trackId], ...patch };
  return next;
}

export interface ExecutionSideEffects {
  play?: boolean;
  stop?: boolean;
  exportMidi?: boolean;
  viewTarget?: RightDockTab;
  undo?: boolean;
  redo?: boolean;
}

export interface ExecuteBatchResult {
  readonly nextState: ArrangementState;
  readonly logs: readonly LogEntry[];
  readonly effects: ExecutionSideEffects;
}

/**
 * Executes an ordered list of collision-free ParsedCommands against ArrangementState,
 * updating the DoubleBufferSchedule cleanly between commands so chained voice prompts
 * immediately share cross-track O(1) context.
 */
export function executeCommandBatch(
  initialState: ArrangementState,
  commands: readonly ParsedCommand[],
  schedule: DoubleBufferSchedule,
  livePlayheadBar?: number
): ExecuteBatchResult {
  let state = initialState;
  const logs: LogEntry[] = [];
  const effects: ExecutionSideEffects = {};
  const newlyIncoming = new Set<string>(initialState.incomingClipIds);

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    const ts = nowTimestamp();
    const id = `log_${Date.now().toString(36)}_${i}`;

    switch (cmd.verb) {
      case VerbCode.PLAY:
        effects.play = true;
        logs.push({ id, timestamp: ts, text: 'Transport PLAY', detail: `${state.bpm} BPM`, solveMs: 0.1, colorToken: 'system' });
        break;

      case VerbCode.STOP:
        effects.stop = true;
        logs.push({ id, timestamp: ts, text: 'Transport STOP', detail: 'MIDI Panic Flushed', solveMs: 0.1, colorToken: 'system' });
        break;

      case VerbCode.UNDO:
        effects.undo = true;
        break;

      case VerbCode.REDO:
        effects.redo = true;
        break;

      case VerbCode.EXPORT:
        effects.exportMidi = true;
        logs.push({ id, timestamp: ts, text: 'Exported Format-1 MIDI', detail: `${state.clips.length} clips @ 480 PPQ`, solveMs: 0.5, colorToken: 'system' });
        break;

      case VerbCode.VIEW:
        effects.viewTarget = cmd.viewTarget ?? 'mixer';
        logs.push({ id, timestamp: ts, text: `Switched dock to ${effects.viewTarget.toUpperCase()}`, detail: 'UI View', solveMs: 0.1, colorToken: 'system' });
        break;

      case VerbCode.TEMPO:
        if (cmd.bpm !== undefined) {
          state = { ...state, bpm: cmd.bpm };
          schedule.commit(state);
          logs.push({ id, timestamp: ts, text: `Tempo → ${cmd.bpm} BPM`, detail: 'Atomic ParamF32 update', solveMs: 0.1, colorToken: 'system' });
        }
        break;

      case VerbCode.KEY:
        if (cmd.keyTonic !== undefined) {
          const mode = cmd.keyMode ?? state.keyMode;
          state = { ...state, keyTonic: cmd.keyTonic, keyMode: mode };
          schedule.commit(state);
          logs.push({
            id,
            timestamp: ts,
            text: `Key → ${NOTE_NAMES[cmd.keyTonic]} ${SCALE_MODE_LABELS[mode]}`,
            detail: '12-bit scale mask updated',
            solveMs: 0.1,
            colorToken: 'system',
          });
        }
        break;

      case VerbCode.LOOP:
        state = {
          ...state,
          loopEnabled: cmd.loopEnabled ?? true,
          loopStartBar: cmd.startBar ?? state.loopStartBar,
          loopEndBar: cmd.endBar ?? state.loopEndBar,
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text: state.loopEnabled ? `Loop → Bars ${state.loopStartBar}–${state.loopEndBar}` : 'Loop OFF',
          detail: 'Transport cycle updated',
          solveMs: 0.1,
          colorToken: 'system',
        });
        break;

      case VerbCode.MUTE:
      case VerbCode.UNMUTE:
        if (cmd.trackId !== undefined) {
          const muted = cmd.verb === VerbCode.MUTE;
          state = { ...state, mixer: updateMixerTrack(state.mixer, cmd.trackId, { muted }) };
          schedule.commit(state);
          logs.push({ id, timestamp: ts, text: `${muted ? 'Muted' : 'Unmuted'} ${cmd.chip.targetLabel}`, detail: 'MUTE_MASK flipped', solveMs: 0.1, colorToken: cmd.chip.colorToken });
        }
        break;

      case VerbCode.SOLO:
      case VerbCode.UNSOLO:
        if (cmd.trackId !== undefined) {
          const solo = cmd.verb === VerbCode.SOLO;
          state = { ...state, mixer: updateMixerTrack(state.mixer, cmd.trackId, { solo }) };
          schedule.commit(state);
          logs.push({ id, timestamp: ts, text: `${solo ? 'Soloed' : 'Unsoloed'} ${cmd.chip.targetLabel}`, detail: 'SOLO_MASK flipped', solveMs: 0.1, colorToken: cmd.chip.colorToken });
        }
        break;

      case VerbCode.LEVEL:
        if (cmd.trackId !== undefined) {
          const cur = state.mixer[cmd.trackId].volume;
          const nextVol =
            cmd.levelValue !== undefined
              ? cmd.levelValue / 100
              : Math.max(0, Math.min(1, cur + (cmd.levelDelta ?? 0) / 100));
          state = { ...state, mixer: updateMixerTrack(state.mixer, cmd.trackId, { volume: nextVol }) };
          schedule.commit(state);
          logs.push({ id, timestamp: ts, text: `${cmd.chip.targetLabel} Level → ${Math.round(nextVol * 100)}%`, detail: 'Mixer fader updated', solveMs: 0.1, colorToken: cmd.chip.colorToken });
        }
        break;

      case VerbCode.PUT:
      case VerbCode.REPLACE: {
        const trackId = cmd.trackId ?? TrackId.MELODY;
        const startBar = cmd.startBar ?? state.loopStartBar;
        const endBar = cmd.endBar ?? Math.min(16, startBar + 3);
        const defaults = defaultClipParams(trackId, Math.floor(Math.random() * 9000) + 100);
        const params = {
          ...defaults,
          feel: cmd.feel ?? defaults.feel,
          density: cmd.density ?? defaults.density,
          motion: cmd.motion ?? defaults.motion,
          rate: cmd.rate ?? defaults.rate,
          dynamics: cmd.dynamics ?? defaults.dynamics,
          phrasing: cmd.phrasing ?? defaults.phrasing,
          humanizeAmount: cmd.humanizeAmount ?? defaults.humanizeAmount,
          drumLane: cmd.drumLane ?? defaults.drumLane,
        };

        const activeSlot = schedule.getActiveSlot();
        const existingCount = state.clips.filter((c) => c.trackId === trackId).length + 1;
        const clip = generateClip(
          trackId,
          startBar,
          endBar,
          state.keyTonic,
          state.keyMode,
          params,
          activeSlot,
          existingCount
        );
        const pruned = removeOverlappingClips(state.clips, trackId, startBar, endBar);
        const activeLabel = `${DENSITY_LABELS[params.density]} ${FEEL_LABELS[params.feel]}`;

        if (livePlayheadBar !== undefined && startBar !== livePlayheadBar) {
          newlyIncoming.add(clip.id);
        }

        state = {
          ...state,
          clips: [...pruned, clip],
          mixer: updateMixerTrack(state.mixer, trackId, { activeLabel }),
          selectedClipId: clip.id,
          loopEndBar: Math.max(state.loopEndBar, endBar),
          incomingClipIds: Array.from(newlyIncoming),
        };
        schedule.commit(state);

        logs.push({
          id,
          timestamp: ts,
          text: `"${cmd.rawClause}"`,
          detail: `Solved ${clip.notes.length} notes (${clip.solveTimeMs}ms) → ${clip.name}`,
          solveMs: clip.solveTimeMs,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.WRITE_CUSTOM: {
        const trackId = cmd.trackId ?? TrackId.MELODY;
        const customNotes = cmd.customNotes ?? [];
        if (customNotes.length === 0) break;

        const activeSlot = schedule.getActiveSlot();
        const clip = createCustomNotesClip(
          trackId,
          customNotes,
          state.keyTonic,
          state.keyMode,
          activeSlot,
          cmd.customClipName,
          cmd.humanizeAmount ?? 35
        );
        const pruned = removeOverlappingClips(state.clips, trackId, clip.startBar, clip.endBar);
        if (livePlayheadBar !== undefined && clip.startBar !== livePlayheadBar) {
          newlyIncoming.add(clip.id);
        }

        state = {
          ...state,
          clips: [...pruned, clip],
          mixer: updateMixerTrack(state.mixer, trackId, {
            activeLabel: cmd.customClipName || 'Lou Custom',
          }),
          selectedClipId: clip.id,
          loopEndBar: Math.max(state.loopEndBar, clip.endBar),
          incomingClipIds: Array.from(newlyIncoming),
        };
        schedule.commit(state);

        logs.push({
          id,
          timestamp: ts,
          text: `Custom MIDI → ${clip.name}`,
          detail: `Audited ${clip.notes.length} notes (${clip.solveTimeMs}ms O(1))`,
          solveMs: clip.solveTimeMs,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.REROLL:
      case VerbCode.TWEAK: {
        const trackId = cmd.trackId ?? state.clips.find((c) => c.id === state.selectedClipId)?.trackId ?? TrackId.MELODY;
        const targets = findTargetClips(state, trackId, cmd.startBar, cmd.endBar);
        if (targets.length === 0) break;

        const activeSlot = schedule.getActiveSlot();
        let nextClips = [...state.clips];
        let lastCreatedId = state.selectedClipId;
        let totalNotes = 0;
        let totalMs = 0;

        for (const orig of targets) {
          const nextParams = {
            ...orig.params,
            feel: cmd.feel ?? orig.params.feel,
            density: cmd.density ?? orig.params.density,
            motion: cmd.motion ?? orig.params.motion,
            rate: cmd.rate ?? orig.params.rate,
            dynamics: cmd.dynamics ?? orig.params.dynamics,
            phrasing: cmd.phrasing ?? orig.params.phrasing,
            humanizeAmount: cmd.humanizeAmount ?? orig.params.humanizeAmount,
            seed: cmd.verb === VerbCode.REROLL ? orig.params.seed + 37 : orig.params.seed,
          };
          const regenerated = generateClip(
            orig.trackId,
            orig.startBar,
            orig.endBar,
            state.keyTonic,
            state.keyMode,
            nextParams,
            activeSlot,
            1
          );
          if (livePlayheadBar !== undefined && regenerated.startBar !== livePlayheadBar) {
            newlyIncoming.add(regenerated.id);
          }
          nextClips = nextClips.map((c) => (c.id === orig.id ? regenerated : c));
          lastCreatedId = regenerated.id;
          totalNotes += regenerated.notes.length;
          totalMs += regenerated.solveTimeMs;
        }

        state = {
          ...state,
          clips: nextClips,
          selectedClipId: lastCreatedId,
          incomingClipIds: Array.from(newlyIncoming),
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text: `${cmd.verb === VerbCode.REROLL ? 'Rerolled' : 'Tweaked'} ${cmd.chip.targetLabel || 'CLIP'}`,
          detail: `Re-solved ${totalNotes} notes (${Math.round(totalMs * 100) / 100}ms)`,
          solveMs: totalMs,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.ERASE: {
        const trackId = cmd.trackId ?? state.clips.find((c) => c.id === state.selectedClipId)?.trackId;
        if (trackId === undefined) break;
        const startBar = cmd.startBar ?? 1;
        const endBar = cmd.endBar ?? 16;
        const eraseStepStart = (startBar - 1) * STEPS_PER_BAR;
        const eraseStepEnd = endBar * STEPS_PER_BAR; // exclusive

        const nextClips: MidiClip[] = [];
        let affected = 0;

        for (const c of state.clips) {
          if (c.trackId !== trackId || c.endBar < startBar || c.startBar > endBar) {
            nextClips.push(c);
            continue;
          }
          affected++;
          // If completely covered by erase range, remove clip
          if (c.startBar >= startBar && c.endBar <= endBar) {
            continue;
          }
          // Surgical bar trim: keep notes outside [eraseStepStart, eraseStepEnd)
          const keptNotes = c.notes.filter(
            (n) => n.step < eraseStepStart || n.step >= eraseStepEnd
          );
          if (keptNotes.length === 0) continue;

          const newStartBar =
            c.startBar >= startBar && c.startBar <= endBar ? endBar + 1 : c.startBar;
          const newEndBar =
            c.endBar >= startBar && c.endBar <= endBar ? startBar - 1 : c.endBar;

          nextClips.push({
            ...c,
            startBar: Math.min(newStartBar, newEndBar),
            endBar: Math.max(newStartBar, newEndBar),
            notes: keptNotes,
          });
        }

        state = {
          ...state,
          clips: nextClips,
          selectedClipId: nextClips.some((c) => c.id === state.selectedClipId)
            ? state.selectedClipId
            : (nextClips[0]?.id ?? null),
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text: `Cleared ${cmd.chip.targetLabel || 'TRACK'} on Bars ${startBar}–${endBar}`,
          detail: `${affected} clip(s) updated`,
          solveMs: 0.1,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.SHIFT: {
        const trackId = cmd.trackId ?? state.clips.find((c) => c.id === state.selectedClipId)?.trackId ?? TrackId.MELODY;
        const targets = findTargetClips(state, trackId, cmd.startBar, cmd.endBar);
        const shift = cmd.semitoneShift ?? 12;
        const targetIds = new Set(targets.map((c) => c.id));
        state = {
          ...state,
          clips: state.clips.map((c) => (targetIds.has(c.id) ? shiftClipNotes(c, shift) : c)),
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text: `Shifted ${cmd.chip.targetLabel || 'CLIP'} ${shift > 0 ? `+${shift}` : shift} semitones`,
          detail: `${targets.length} clip(s) transposed`,
          solveMs: 0.1,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.COPY:
      case VerbCode.MOVE: {
        const trackId = cmd.trackId ?? state.clips.find((c) => c.id === state.selectedClipId)?.trackId ?? TrackId.MELODY;
        const targets = findTargetClips(state, trackId, cmd.startBar, cmd.endBar);
        if (targets.length === 0) break;
        const src = targets[targets.length - 1];
        const destBar = cmd.destBar ?? Math.min(16, src.endBar + 1);
        const moved = relocateClip(src, destBar, cmd.verb === VerbCode.MOVE);

        let nextClips = removeOverlappingClips(state.clips, trackId, moved.startBar, moved.endBar);
        if (cmd.verb === VerbCode.MOVE) {
          nextClips = nextClips.filter((c) => c.id !== src.id);
        }
        nextClips.push(moved);
        state = {
          ...state,
          clips: nextClips,
          selectedClipId: moved.id,
          loopEndBar: Math.max(state.loopEndBar, moved.endBar),
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text: `${cmd.verb === VerbCode.COPY ? 'Copied' : 'Moved'} ${cmd.chip.targetLabel || 'CLIP'} → Bar ${moved.startBar}`,
          detail: `Bars ${moved.startBar}–${moved.endBar}`,
          solveMs: 0.1,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      case VerbCode.HUMANIZE:
      case VerbCode.QUANTIZE: {
        const trackId = cmd.trackId ?? state.clips.find((c) => c.id === state.selectedClipId)?.trackId ?? TrackId.MELODY;
        const targets = findTargetClips(state, trackId, cmd.startBar, cmd.endBar);
        const targetIds = new Set(targets.map((c) => c.id));
        const phrasing =
          cmd.verb === VerbCode.QUANTIZE
            ? PhrasingCode.STRICT
            : (cmd.phrasing ?? PhrasingCode.HUMAN);
        const amt =
          cmd.verb === VerbCode.QUANTIZE ? 0 : (cmd.humanizeAmount ?? 65);

        state = {
          ...state,
          clips: state.clips.map((c) =>
            targetIds.has(c.id) ? rehumanizeClip(c, phrasing, amt) : c
          ),
        };
        schedule.commit(state);
        logs.push({
          id,
          timestamp: ts,
          text:
            cmd.verb === VerbCode.QUANTIZE
              ? `Quantized ${cmd.chip.targetLabel || 'CLIP'} to strict grid`
              : `Applied MAESTRO LITE (${amt}%) to ${cmd.chip.targetLabel || 'CLIP'}`,
          detail: `${targets.length} clip(s) updated`,
          solveMs: 0.1,
          colorToken: cmd.chip.colorToken,
        });
        break;
      }

      default:
        break;
    }
  }

  return { nextState: state, logs, effects };
}

function findTargetClips(
  state: ArrangementState,
  trackId: TrackId,
  startBar?: number,
  endBar?: number
): MidiClip[] {
  const onTrack = state.clips.filter((c) => c.trackId === trackId);
  if (startBar !== undefined && endBar !== undefined) {
    const overlapping = onTrack.filter((c) => c.endBar >= startBar && c.startBar <= endBar);
    if (overlapping.length > 0) return overlapping;
  }
  const selected = onTrack.find((c) => c.id === state.selectedClipId);
  if (selected) return [selected];
  return onTrack.length > 0 ? [onTrack[onTrack.length - 1]] : [];
}
