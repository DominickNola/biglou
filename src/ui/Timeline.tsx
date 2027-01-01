import React from 'react';
import {
  ArrangementState,
  MidiClip,
  STEPS_PER_BAR,
  TOTAL_BARS,
  TOTAL_STEPS,
  TRACK_META,
  TrackId,
} from '../engine/types';

interface TimelineProps {
  readonly state: ArrangementState;
  readonly playheadStep: number;
  readonly onSelectClip: (clipId: string) => void;
  readonly onSeekStep: (step: number) => void;
  readonly onToggleMute: (trackId: TrackId) => void;
  readonly onToggleSolo: (trackId: TrackId) => void;
}

const CLIP_COLORS: Record<TrackId, { bg: string; border: string; note: string }> = {
  [TrackId.CHORDS]: { bg: 'rgba(123, 107, 230, 0.72)', border: '#9c90f2', note: '#e9e5ff' },
  [TrackId.MELODY]: { bg: 'rgba(32, 166, 149, 0.74)', border: '#4dd4c2', note: '#d9fffa' },
  [TrackId.BASS]: { bg: 'rgba(242, 84, 27, 0.76)', border: '#ff8a5e', note: '#ffe6dc' },
  [TrackId.DRUMS]: { bg: 'rgba(35, 150, 104, 0.74)', border: '#54cc9c', note: '#dcffef' },
};

const TRACK_BORDER_COLORS: Record<TrackId, string> = {
  [TrackId.CHORDS]: 'var(--accent-chords)',
  [TrackId.MELODY]: 'var(--accent-melody)',
  [TrackId.BASS]: 'var(--accent-bass)',
  [TrackId.DRUMS]: 'var(--accent-drums)',
};

function ClipMiniPreview({ clip }: { readonly clip: MidiClip }) {
  const startStep = (clip.startBar - 1) * STEPS_PER_BAR;
  const totalClipSteps = (clip.endBar - clip.startBar + 1) * STEPS_PER_BAR;
  const colors = CLIP_COLORS[clip.trackId];

  if (clip.trackId === TrackId.DRUMS) {
    return (
      <svg className="clip-preview-svg" viewBox={`0 0 ${totalClipSteps} 20`} preserveAspectRatio="none">
        {clip.notes.map((n) => {
          const x = n.step - startStep;
          const h = n.midi === 36 ? 15 : n.midi === 38 ? 13 : n.midi === 46 ? 11 : 7;
          const y = 18 - h;
          return (
            <rect
              key={n.id}
              x={x}
              y={y}
              width={0.55}
              height={h}
              rx={0.2}
              fill={colors.note}
              opacity={Math.max(0.45, n.velocity / 127)}
            />
          );
        })}
      </svg>
    );
  }

  let minMidi = 127;
  let maxMidi = 0;
  for (const n of clip.notes) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }
  const span = Math.max(12, maxMidi - minMidi + 2);

  return (
    <svg className="clip-preview-svg" viewBox={`0 0 ${totalClipSteps} 24`} preserveAspectRatio="none">
      {clip.notes.map((n) => {
        const x = n.step - startStep;
        const w = Math.max(0.7, n.durSteps - 0.15);
        const norm = (n.midi - minMidi) / span;
        const y = 20 - norm * 17;
        return (
          <rect
            key={n.id}
            x={x}
            y={y}
            width={w}
            height={2.3}
            rx={0.5}
            fill={colors.note}
            opacity={0.92}
          />
        );
      })}
    </svg>
  );
}

export const Timeline: React.FC<TimelineProps> = ({
  state,
  playheadStep,
  onSelectClip,
  onSeekStep,
  onToggleMute,
  onToggleSolo,
}) => {
  const bars = Array.from({ length: TOTAL_BARS }, (_, i) => i + 1);
  const playheadPct = (playheadStep / TOTAL_STEPS) * 100;

  return (
    <section className="timeline-card" aria-label="Arrangement Timeline">
      <div className="timeline-ruler-row">
        <div className="ruler-corner">
          <span>TRACKS</span>
          <span>1–16 BARS</span>
        </div>
        <div className="ruler-bars">
          {bars.map((bar) => {
            const inLoop =
              state.loopEnabled && bar >= state.loopStartBar && bar <= state.loopEndBar;
            return (
              <div
                key={bar}
                className={`ruler-bar-cell${inLoop ? ' in-loop' : ''}${(bar - 1) % 4 === 0 ? ' bar-group-start' : ''}`}
                onClick={() => onSeekStep((bar - 1) * STEPS_PER_BAR)}
                title={`Jump to Bar ${bar}`}
              >
                {bar}
              </div>
            );
          })}
        </div>
      </div>

      <div className="timeline-tracks">
        <div className="playhead-overlay">
          <div className="playhead-line" style={{ left: `${playheadPct}%` }} />
        </div>

        {TRACK_META.map((meta) => {
          const trackMixer = state.mixer[meta.id];
          const trackClips = state.clips.filter((c) => c.trackId === meta.id);
          const colors = CLIP_COLORS[meta.id];

          return (
            <div className="track-row" key={meta.id}>
              <div
                className="track-header"
                style={{ '--track-color': TRACK_BORDER_COLORS[meta.id] } as React.CSSProperties}
              >
                <div className="track-title-group">
                  <span className="track-name">{meta.name}</span>
                  <span className="track-sub">{trackMixer.activeLabel}</span>
                </div>
                <div className="track-ms-btns">
                  <button
                    type="button"
                    className={`ms-btn${trackMixer.muted ? ' muted' : ''}`}
                    onClick={() => onToggleMute(meta.id)}
                    aria-label={`Mute ${meta.name}`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`ms-btn${trackMixer.solo ? ' soloed' : ''}`}
                    onClick={() => onToggleSolo(meta.id)}
                    aria-label={`Solo ${meta.name}`}
                  >
                    S
                  </button>
                </div>
              </div>

              <div className="track-lane">
                {bars.map((bar) => (
                  <div
                    key={bar}
                    className={`lane-bar-bg${(bar - 1) % 4 === 0 ? ' bar-group-start' : ''}`}
                  />
                ))}

                {trackClips.map((clip) => {
                  const leftPct = ((clip.startBar - 1) / TOTAL_BARS) * 100;
                  const widthPct = ((clip.endBar - clip.startBar + 1) / TOTAL_BARS) * 100;
                  const isSelected = clip.id === state.selectedClipId;
                  const isIncoming = state.incomingClipIds.includes(clip.id);

                  return (
                    <div
                      key={clip.id}
                      className={`midi-clip${isSelected ? ' selected' : ''}${isIncoming ? ' incoming' : ''}`}
                      style={
                        {
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                          '--clip-bg': colors.bg,
                          '--clip-border': colors.border,
                        } as React.CSSProperties
                      }
                      onClick={() => onSelectClip(clip.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') onSelectClip(clip.id);
                      }}
                    >
                      <div className="clip-head">
                        <span className="clip-head-name">{clip.name}</span>
                        {isIncoming && <span className="incoming-pill">INCOMING</span>}
                      </div>
                      <ClipMiniPreview clip={clip} />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
