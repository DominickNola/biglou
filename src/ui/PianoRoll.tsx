import React from 'react';
import {
  FEEL_LABELS,
  MidiClip,
  MOTION_LABELS,
  NOTE_NAMES,
  PHRASING_LABELS,
  RULE_TAG_LABELS,
  RuleTagCode,
  STEPS_PER_BAR,
  TrackId,
} from '../engine/types';

interface PianoRollProps {
  readonly clip: MidiClip | null;
  readonly playheadStep: number;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

const TRACK_NOTE_COLOR: Record<TrackId, string> = {
  [TrackId.CHORDS]: '#9485f2',
  [TrackId.MELODY]: '#29c4b0',
  [TrackId.BASS]: '#ff6b35',
  [TrackId.DRUMS]: '#33c288',
};

function tagClass(tag: RuleTagCode): string {
  if (tag === RuleTagCode.M2_FRICTION) return 'friction';
  if (tag === RuleTagCode.LEAP_RESOLVED || tag === RuleTagCode.SEVENTH_RES) return 'resolved';
  if (tag === RuleTagCode.TENSION || tag === RuleTagCode.LEADING_TONE) return 'tension';
  return 'cadence';
}

function shouldAnnotate(tag: RuleTagCode): boolean {
  return (
    tag === RuleTagCode.M2_FRICTION ||
    tag === RuleTagCode.LEAP_RESOLVED ||
    tag === RuleTagCode.LEADING_TONE ||
    tag === RuleTagCode.TENSION ||
    tag === RuleTagCode.CADENCE
  );
}

export const PianoRoll: React.FC<PianoRollProps> = ({ clip, playheadStep }) => {
  if (!clip) {
    return (
      <div className="piano-roll-body">
        <div className="piano-roll-well" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--oled-muted)', fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
          Click any clip on the timeline to inspect MIDI notes &amp; theory rules
        </div>
      </div>
    );
  }

  // Compute pitch window (16 semitone rows centered on clip range)
  let minP = 127;
  let maxP = 0;
  for (const n of clip.notes) {
    if (n.midi < minP) minP = n.midi;
    if (n.midi > maxP) maxP = n.midi;
  }
  if (clip.notes.length === 0) {
    minP = 60;
    maxP = 75;
  }
  const lowMidi = Math.max(24, minP - 2);
  const highMidi = Math.max(lowMidi + 14, maxP + 2);
  const totalRows = highMidi - lowMidi + 1;
  const rows = Array.from({ length: totalRows }, (_, i) => highMidi - i);

  const clipStartStep = (clip.startBar - 1) * STEPS_PER_BAR;
  const clipTotalSteps = (clip.endBar - clip.startBar + 1) * STEPS_PER_BAR;
  const playheadInClip =
    playheadStep >= clipStartStep && playheadStep < clipStartStep + clipTotalSteps
      ? ((playheadStep - clipStartStep) / clipTotalSteps) * 100
      : null;

  // Throttle annotations so pills never collide visually
  let lastTagStep = -99;

  return (
    <div className="piano-roll-body">
      <div className="dock-sub">
        RULESET: {clip.rulesetSummary} · Bars {clip.startBar}–{clip.endBar}
      </div>

      <div className="piano-roll-well">
        <div className="piano-keys-col">
          {rows.map((midi) => {
            const pc = ((midi % 12) + 12) % 12;
            const octave = Math.floor(midi / 12) - 1;
            const isC = pc === 0;
            return (
              <div key={midi} className={`piano-key${BLACK_PCS.has(pc) ? ' black' : ''}`}>
                {isC ? `C${octave}` : ''}
              </div>
            );
          })}
        </div>

        <div className="piano-grid-canvas">
          {playheadInClip !== null && (
            <div className="playhead-line" style={{ left: `${playheadInClip}%`, zIndex: 5 }} />
          )}

          {clip.notes.map((n) => {
            const leftPct = ((n.step - clipStartStep) / clipTotalSteps) * 100;
            const widthPct = Math.max(1.2, (n.durSteps / clipTotalSteps) * 100);
            const rowIdx = highMidi - n.midi;
            const topPct = (rowIdx / totalRows) * 100;
            const heightPct = Math.max(4, (1 / totalRows) * 100 - 0.6);

            const showPill =
              shouldAnnotate(n.ruleTag) &&
              n.step - lastTagStep >= 4 &&
              leftPct < 88;
            if (showPill) lastTagStep = n.step;

            const noteColor =
              n.ruleTag === RuleTagCode.M2_FRICTION
                ? '#f2541b'
                : TRACK_NOTE_COLOR[clip.trackId];

            const pitchName = `${NOTE_NAMES[((n.midi % 12) + 12) % 12]}${Math.floor(n.midi / 12) - 1}`;

            return (
              <React.Fragment key={n.id}>
                <div
                  className="pr-note"
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    top: `${topPct}%`,
                    height: `${heightPct}%`,
                    background: noteColor,
                    opacity: Math.max(0.55, n.velocity / 127),
                  }}
                  title={`${pitchName} · vel ${n.velocity} · ${n.microOffsetMs >= 0 ? '+' : ''}${n.microOffsetMs}ms${n.ruleTag ? ` · ${RULE_TAG_LABELS[n.ruleTag]}` : ''}`}
                />
                {showPill && (
                  <div
                    className={`pr-rule-tag ${tagClass(n.ruleTag)}`}
                    style={{ left: `${leftPct}%`, top: `${Math.max(14, topPct)}%` }}
                  >
                    {RULE_TAG_LABELS[n.ruleTag]}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      <div className="pr-footer-metrics">
        <span>[Feel: {FEEL_LABELS[clip.params.feel]}]</span>
        <span>[Motion: {MOTION_LABELS[clip.params.motion]}]</span>
        <span>
          [MAESTRO: {PHRASING_LABELS[clip.params.phrasing]} {clip.params.humanizeAmount}%]
        </span>
        <span>
          [{clip.notes.length} notes · {clip.solveTimeMs}ms O(1)]
        </span>
      </div>
    </div>
  );
};
