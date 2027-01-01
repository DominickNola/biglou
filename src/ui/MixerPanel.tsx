import React, { useEffect, useRef } from 'react';
import {
  ArrangementState,
  ConvoMessage,
  LogEntry,
  LouPersona,
  RightDockTab,
  TRACK_META,
  TrackId,
} from '../engine/types';

interface MixerPanelProps {
  readonly state: ArrangementState;
  readonly activeTab: RightDockTab;
  readonly expanded: boolean;
  readonly meters: readonly [number, number, number, number, number];
  readonly louMeter: number;
  readonly logs: readonly LogEntry[];
  readonly convo: readonly ConvoMessage[];
  readonly isThinking: boolean;
  readonly persona: LouPersona;
  readonly onChangePersona: (p: LouPersona) => void;
  readonly onClearConvo: () => void;
  readonly onChangeTab: (tab: RightDockTab) => void;
  readonly onToggleExpand: () => void;
  readonly onExportMidi: () => void;
  readonly onTrackVolume: (trackId: TrackId, volume: number) => void;
  readonly onTrackPan: (trackId: TrackId, pan: number) => void;
  readonly onToggleMute: (trackId: TrackId) => void;
  readonly onToggleSolo: (trackId: TrackId) => void;
  readonly onMasterVolume: (volume: number) => void;
  readonly onToggleMasterMute: () => void;
  readonly onLouVoxVolume: (volume: number) => void;
  readonly onToggleLouVoxMute: () => void;
}

const STRIP_COLORS: Record<TrackId, string> = {
  [TrackId.CHORDS]: 'var(--accent-chords)',
  [TrackId.MELODY]: 'var(--accent-melody)',
  [TrackId.BASS]: 'var(--accent-bass)',
  [TrackId.DRUMS]: 'var(--accent-drums)',
};

function volumeToDbLabel(vol: number): string {
  if (vol <= 0.005) return '-∞ dB';
  const db = 20 * Math.log10(vol);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

function PanKnob({
  value,
  accent,
  onChange,
}: {
  readonly value: number;
  readonly accent: string;
  readonly onChange: (v: number) => void;
}) {
  const dragStartRef = useRef<{ y: number; val: number } | null>(null);
  const angle = value * 135;

  return (
    <div
      className="pan-knob-wrap"
      title={`Pan ${value === 0 ? 'C' : value < 0 ? `L${Math.round(-value * 100)}` : `R${Math.round(value * 100)}`} (drag up/down, double-click to center)`}
      onDoubleClick={() => onChange(0)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragStartRef.current = { y: e.clientY, val: value };
      }}
      onPointerMove={(e) => {
        if (!dragStartRef.current) return;
        const dy = dragStartRef.current.y - e.clientY;
        const next = Math.max(-1, Math.min(1, dragStartRef.current.val + dy / 75));
        onChange(Math.round(next * 20) / 20);
      }}
      onPointerUp={() => {
        dragStartRef.current = null;
      }}
    >
      <svg width="26" height="26" viewBox="0 0 28 28">
        <circle cx="14" cy="14" r="11" fill="#23272f" stroke="#5b616e" strokeWidth="1.5" />
        <g transform={`rotate(${angle} 14 14)`}>
          <line x1="14" y1="5" x2="14" y2="11" stroke={accent} strokeWidth="2.4" strokeLinecap="round" />
        </g>
      </svg>
      <span className="pan-label">
        {Math.abs(value) < 0.05 ? 'PAN C' : value < 0 ? `L${Math.round(-value * 50)}` : `R${Math.round(value * 50)}`}
      </span>
    </div>
  );
}

function VerticalFader({
  value,
  onChange,
  label,
}: {
  readonly value: number;
  readonly onChange: (v: number) => void;
  readonly label?: string;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);

  const updateFromPointer = (clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const norm = 1 - (clientY - rect.top) / rect.height;
    onChange(Math.max(0, Math.min(1, Math.round(norm * 100) / 100)));
  };

  return (
    <div
      ref={trackRef}
      className="fader-track"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromPointer(e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.buttons !== 1 && e.pressure === 0) return;
        updateFromPointer(e.clientY);
      }}
      role="slider"
      aria-label={label ?? 'Volume fader'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      tabIndex={0}
    >
      <div className="fader-slot" />
      <div className="fader-thumb" style={{ bottom: `${Math.max(6, Math.min(94, value * 100))}%` }} />
    </div>
  );
}

function LedMeter({ level }: { readonly level: number }) {
  const segCount = 12;
  const litCount = Math.round(Math.max(0, Math.min(1, level)) * segCount);
  return (
    <div className="led-meter" aria-hidden="true">
      {Array.from({ length: segCount }, (_, i) => {
        const isLit = i < litCount;
        let cls = 'led-seg';
        if (isLit) {
          cls += i >= 10 ? ' lit-red' : i >= 7 ? ' lit-amber' : ' lit-green';
        }
        return <div key={i} className={cls} />;
      })}
    </div>
  );
}

export const MixerPanel: React.FC<MixerPanelProps> = ({
  state,
  activeTab,
  expanded,
  meters,
  louMeter,
  logs,
  convo,
  isThinking,
  persona,
  onChangePersona,
  onClearConvo,
  onChangeTab,
  onToggleExpand,
  onExportMidi,
  onTrackVolume,
  onTrackPan,
  onToggleMute,
  onToggleSolo,
  onMasterVolume,
  onToggleMasterMute,
  onLouVoxVolume,
  onToggleLouVoxMute,
}) => {
  const convoEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeTab === 'convo') {
      convoEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [convo.length, isThinking, activeTab]);

  return (
    <>
      <div className="dock-header">
        <div className="tab-switcher" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'convo'}
            className={`tab-btn${activeTab === 'convo' ? ' active' : ''}`}
            onClick={() => onChangeTab('convo')}
          >
            ✦ CONVO
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mixer'}
            className={`tab-btn${activeTab === 'mixer' ? ' active' : ''}`}
            onClick={() => onChangeTab('mixer')}
          >
            MIXER
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'log'}
            className={`tab-btn${activeTab === 'log' ? ' active' : ''}`}
            onClick={() => onChangeTab('log')}
          >
            LOG
          </button>
        </div>

        <div className="dock-header-actions">
          {activeTab === 'convo' && (
            <>
              <button
                type="button"
                className="mini-pill-btn"
                onClick={() =>
                  onChangePersona(persona === 'co-producer' ? 'technical' : 'co-producer')
                }
                title="Toggle Big Lou's reply style"
              >
                {persona === 'co-producer' ? 'CO-PRODUCER' : 'TECHNICAL'}
              </button>
              <button
                type="button"
                className="mini-pill-btn"
                onClick={onClearConvo}
                title="Clear conversation memory"
              >
                CLR
              </button>
            </>
          )}
          <button
            type="button"
            className="mini-pill-btn"
            onClick={onToggleExpand}
            title={expanded ? 'Restore split view' : 'Expand full width'}
          >
            {expanded ? '⤡ SPLIT' : '⤢ EXPAND'}
          </button>
          <button type="button" className="export-btn" onClick={onExportMidi}>
            ↓ MIDI
          </button>
        </div>
      </div>

      {activeTab === 'mixer' && (
        <div className="mixer-rack">
          {TRACK_META.map((meta) => {
            const ch = state.mixer[meta.id];
            const accent = STRIP_COLORS[meta.id];
            return (
              <div className="channel-strip" key={meta.id}>
                <div className="strip-banner" style={{ background: accent }}>
                  {meta.id === TrackId.DRUMS ? 'DRUMS' : meta.name}
                </div>

                <div className="strip-top-controls">
                  <PanKnob
                    value={ch.pan}
                    accent={accent}
                    onChange={(p) => onTrackPan(meta.id, p)}
                  />
                  <div className="strip-ms-col">
                    <button
                      type="button"
                      className={`strip-ms-btn${ch.muted ? ' muted' : ''}`}
                      onClick={() => onToggleMute(meta.id)}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      className={`strip-ms-btn${ch.solo ? ' soloed' : ''}`}
                      onClick={() => onToggleSolo(meta.id)}
                    >
                      S
                    </button>
                  </div>
                </div>

                <div className="fader-meter-zone">
                  <VerticalFader
                    value={ch.volume}
                    onChange={(v) => onTrackVolume(meta.id, v)}
                    label={`${meta.name} volume`}
                  />
                  <LedMeter level={meters[meta.id]} />
                </div>

                <div className="strip-db">{volumeToDbLabel(ch.volume)}</div>
                <div className="strip-ch">CH {meta.midiChannel}</div>
              </div>
            );
          })}

          {/* Separated MASTER Music Bus Strip */}
          <div className="channel-strip master-strip">
            <div className="strip-banner" style={{ background: 'var(--accent-master)' }}>
              MASTER
            </div>

            <div className="strip-top-controls">
              <span className="pan-label" style={{ fontWeight: 700 }}>MUSIC</span>
              <button
                type="button"
                className={`strip-ms-btn${state.masterMuted ? ' muted' : ''}`}
                onClick={onToggleMasterMute}
                title="Mute Master Music Bus"
              >
                M
              </button>
            </div>

            <div className="fader-meter-zone">
              <VerticalFader
                value={state.masterVolume}
                onChange={onMasterVolume}
                label="Master music volume"
              />
              <LedMeter level={meters[4]} />
            </div>

            <div className="strip-db">{volumeToDbLabel(state.masterVolume)}</div>
            <div className="strip-ch">OUT</div>
          </div>

          {/* Dedicated Independent LOU VOX Strip (Zero Auto-Ducking) */}
          <div className="channel-strip lou-vox-strip">
            <div className="strip-banner" style={{ background: '#364152' }}>
              LOU VOX
            </div>

            <div className="strip-top-controls">
              <span className="pan-label" style={{ fontWeight: 700 }}>TALK</span>
              <button
                type="button"
                className={`strip-ms-btn${state.louVoxMuted ? ' muted' : ''}`}
                onClick={onToggleLouVoxMute}
                title="Mute Big Lou's spoken voice (Text-only replies)"
              >
                M
              </button>
            </div>

            <div className="fader-meter-zone">
              <VerticalFader
                value={state.louVoxVolume}
                onChange={onLouVoxVolume}
                label="Big Lou voice volume"
              />
              <LedMeter level={state.louVoxMuted ? 0 : louMeter} />
            </div>

            <div className="strip-db">
              {state.louVoxMuted ? 'TEXT' : `${Math.round(state.louVoxVolume * 100)}%`}
            </div>
            <div className="strip-ch">VOX</div>
          </div>
        </div>
      )}

      {activeTab === 'convo' && (
        <div className="convo-feed">
          {convo.length === 0 ? (
            <div className="convo-empty">
              Talk naturally to <strong>Big Lou</strong> — e.g.{' '}
              <em>
                “Bar 5 feels flat, give it anxious chromatic tension against the bass and clear the hats on the turnaround.”
              </em>
            </div>
          ) : (
            convo.map((msg) => (
              <div key={msg.id} className={`convo-bubble ${msg.role}`}>
                <div className="convo-meta">
                  <span className="convo-who">
                    {msg.role === 'lou' ? 'BIG LOU' : 'YOU'}
                  </span>
                  <span className="convo-tag">
                    {msg.engine === 'gemini' ? '✦ GEMINI' : '⚡ O(1)'}
                    {msg.latencyMs !== undefined ? ` · ${msg.latencyMs}ms` : ''}
                  </span>
                </div>
                <div className="convo-text">{msg.text}</div>
                {msg.chips && msg.chips.length > 0 && (
                  <div className="convo-chips">
                    {msg.chips.map((c, idx) => (
                      <span key={idx} className={`convo-mini-chip ${c.colorToken}`}>
                        {c.verbLabel} {c.targetLabel} {c.rangeLabel ?? ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {isThinking && (
            <div className="convo-bubble lou thinking">
              <div className="convo-meta">
                <span className="convo-who">BIG LOU</span>
                <span className="convo-tag">✦ LISTENING &amp; ARRANGING…</span>
              </div>
            </div>
          )}
          <div ref={convoEndRef} />
        </div>
      )}

      {activeTab === 'log' && (
        <div className="log-feed">
          {logs.length === 0 ? (
            <div className="log-row">
              <span className="log-time">[READY]</span>
              <span>Speak or type above to mutate the arrangement in O(1).</span>
            </div>
          ) : (
            logs.map((entry) => (
              <div className="log-row" key={entry.id}>
                <span className="log-time">[{entry.timestamp}]</span>
                <span>{entry.text}</span>
                <span className="log-detail">→ {entry.detail}</span>
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
};
