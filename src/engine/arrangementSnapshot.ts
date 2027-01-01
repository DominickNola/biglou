/**
 * BigLou — Compact Live Arrangement Snapshot for Gemini "Musical Eyes"
 *
 * Distills the current DAW state into a tight, structured JSON view (~250-400 tokens)
 * so Gemini can reason musically about chords, registers, density, tension,
 * mixer balance, and exact bars ahead of the live playhead.
 */

import {
  ArrangementState,
  DENSITY_LABELS,
  DYNAMIC_LABELS,
  FEEL_LABELS,
  MOTION_LABELS,
  NOTE_NAMES,
  PHRASING_LABELS,
  RATE_LABELS,
  RULE_TAG_LABELS,
  RuleTagCode,
  SCALE_MODE_LABELS,
  STEPS_PER_BAR,
  TRACK_META,
} from './types';

function midiToNoteLabel(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

/** Computes the next clean 4-bar phrase window ahead of the live playhead */
export function computeUpcomingPhraseRange(
  playheadBar: number,
  loopStartBar: number,
  loopEndBar: number,
  lengthBars = 4
): [number, number] {
  const cur = Math.max(1, Math.min(16, playheadBar));
  // Next 4-bar boundary strictly after cur
  const nextBoundary = Math.floor((cur - 1) / 4) * 4 + 5;
  let start = nextBoundary;
  if (start > loopEndBar || start > 16) {
    start = loopStartBar;
  }
  const end = Math.min(16, start + Math.max(1, lengthBars) - 1);
  return [start, end];
}

export interface ArrangementSnapshot {
  readonly transport: {
    readonly isPlaying: boolean;
    readonly bpm: number;
    readonly key: string;
    readonly playheadBar: number;
    readonly playheadBeat: number;
    readonly loopEnabled: boolean;
    readonly loopBars: readonly [number, number];
    readonly nextBarAhead: number;
    readonly nextPhraseBars: readonly [number, number];
    readonly turnaroundBar: number;
  };
  readonly tracks: readonly {
    readonly id: number;
    readonly name: string;
    readonly muted: boolean;
    readonly solo: boolean;
    readonly levelPct: number;
    readonly pan: number;
    readonly clips: readonly {
      readonly name: string;
      readonly bars: readonly [number, number];
      readonly feel: string;
      readonly density: string;
      readonly motion: string;
      readonly rate: string;
      readonly dynamics: string;
      readonly phrasing: string;
      readonly humanizePct: number;
      readonly noteCount: number;
      readonly pitchRange: string;
      readonly chords?: readonly string[];
      readonly ruleTags?: readonly string[];
    }[];
  }[];
  readonly selectedClipName: string | null;
}

export function buildArrangementSnapshot(
  state: ArrangementState,
  playheadStep: number,
  isPlaying: boolean
): ArrangementSnapshot {
  const playheadBar = Math.floor(playheadStep / STEPS_PER_BAR) + 1;
  const playheadBeat = Math.floor((playheadStep % STEPS_PER_BAR) / 4) + 1;
  const nextBarAhead =
    playheadBar >= state.loopEndBar ? state.loopStartBar : Math.min(16, playheadBar + 1);
  const nextPhraseBars = computeUpcomingPhraseRange(
    playheadBar,
    state.loopStartBar,
    state.loopEndBar,
    4
  );

  const selectedClip = state.clips.find((c) => c.id === state.selectedClipId) ?? null;

  const tracks = TRACK_META.map((meta) => {
    const m = state.mixer[meta.id];
    const clips = state.clips
      .filter((c) => c.trackId === meta.id)
      .sort((a, b) => a.startBar - b.startBar)
      .map((c) => {
        let minP = 127;
        let maxP = 0;
        const chords: string[] = [];
        const tagSet = new Set<string>();

        for (const n of c.notes) {
          if (n.midi < minP) minP = n.midi;
          if (n.midi > maxP) maxP = n.midi;
          if (n.chordLabel) chords.push(n.chordLabel);
          if (n.ruleTag !== RuleTagCode.NONE) {
            const lbl = RULE_TAG_LABELS[n.ruleTag];
            if (lbl) tagSet.add(lbl);
          }
        }

        return {
          name: c.name,
          bars: [c.startBar, c.endBar] as readonly [number, number],
          feel: FEEL_LABELS[c.params.feel],
          density: DENSITY_LABELS[c.params.density],
          motion: MOTION_LABELS[c.params.motion],
          rate: RATE_LABELS[c.params.rate],
          dynamics: DYNAMIC_LABELS[c.params.dynamics],
          phrasing: PHRASING_LABELS[c.params.phrasing],
          humanizePct: c.params.humanizeAmount,
          noteCount: c.notes.length,
          pitchRange:
            c.notes.length > 0 ? `${midiToNoteLabel(minP)}–${midiToNoteLabel(maxP)}` : 'empty',
          ...(chords.length > 0 ? { chords } : {}),
          ...(tagSet.size > 0 ? { ruleTags: Array.from(tagSet) } : {}),
        };
      });

    return {
      id: meta.id,
      name: meta.name,
      muted: m.muted,
      solo: m.solo,
      levelPct: Math.round(m.volume * 100),
      pan: m.pan,
      clips,
    };
  });

  return {
    transport: {
      isPlaying,
      bpm: state.bpm,
      key: `${NOTE_NAMES[state.keyTonic]} ${SCALE_MODE_LABELS[state.keyMode]}`,
      playheadBar,
      playheadBeat,
      loopEnabled: state.loopEnabled,
      loopBars: [state.loopStartBar, state.loopEndBar],
      nextBarAhead,
      nextPhraseBars,
      turnaroundBar: state.loopEndBar,
    },
    tracks,
    selectedClipName: selectedClip?.name ?? null,
  };
}
