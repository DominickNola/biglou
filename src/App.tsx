import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BigLouAudioEngine } from './audio/audioEngine';
import { isSpeechSupported, SpeechController } from './audio/speechInput';
import { WebMidiBus } from './audio/webMidiOut';
import { createStarterArrangement, executeCommandBatch } from './engine/dawStore';
import { downloadMidiFile } from './engine/midiExport';
import { DoubleBufferSchedule } from './engine/scheduleBuffer';
import {
  ArrangementState,
  LogEntry,
  NOTE_NAMES,
  SCALE_MODE_LABELS,
  ScaleMode,
  STEPS_PER_BAR,
  TrackId,
} from './engine/types';
import { parseVoiceUtterance } from './engine/voiceComms';
import { MixerPanel } from './ui/MixerPanel';
import { CheatSheetModal, SettingsModal, ThemeId } from './ui/Modals';
import { PianoRoll } from './ui/PianoRoll';
import { Timeline } from './ui/Timeline';

const DEFAULT_PROMPT =
  'Put a sparse 4-bar bass on bar 1, then put a tense chromatic melody on bar 5, and put running 16th hats on bars 1 to 8';

export const App: React.FC = () => {
  const scheduleRef = useRef<DoubleBufferSchedule | null>(null);
  const midiBusRef = useRef<WebMidiBus | null>(null);
  const audioRef = useRef<BigLouAudioEngine | null>(null);
  const speechRef = useRef<SpeechController | null>(null);

  if (!scheduleRef.current) {
    scheduleRef.current = new DoubleBufferSchedule();
  }
  if (!midiBusRef.current) {
    midiBusRef.current = new WebMidiBus();
  }
  if (!audioRef.current) {
    audioRef.current = new BigLouAudioEngine(scheduleRef.current, midiBusRef.current);
  }
  if (!speechRef.current) {
    speechRef.current = new SpeechController();
  }

  const [state, setState] = useState<ArrangementState>(() =>
    createStarterArrangement(scheduleRef.current!)
  );
  const [undoStack, setUndoStack] = useState<ArrangementState[]>([]);
  const [redoStack, setRedoStack] = useState<ArrangementState[]>([]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadStep, setPlayheadStep] = useState(64); // Bar 5.1 initial visual position
  const [meters, setMeters] = useState<[number, number, number, number, number]>([0, 0, 0, 0, 0]);

  const [transcript, setTranscript] = useState(DEFAULT_PROMPT);
  const [isListening, setIsListening] = useState(false);
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const [autoFire, setAutoFire] = useState(true);

  const [rightTab, setRightTab] = useState<'mixer' | 'log'>('mixer');
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [dockHeightPx, setDockHeightPx] = useState(255);
  const [leftRatio, setLeftRatio] = useState(0.50);

  const [showGuide, setShowGuide] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [theme, setTheme] = useState<ThemeId>('hardware-ash');
  const [midiOutputs, setMidiOutputs] = useState<string[]>([]);
  const [selectedMidiOutput, setSelectedMidiOutput] = useState('');

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 'boot_1',
      timestamp: '00:00:00',
      text: 'BigLou O(1) Engine initialized',
      detail: 'Burstein & Straus LUT + MAESTRO LITE + DoubleBuffer Ready',
      solveMs: 0.4,
      colorToken: 'system',
    },
    {
      id: 'boot_2',
      timestamp: '00:00:00',
      text: 'Loaded starter arrangement (C Harmonic Minor @ 124 BPM)',
      detail: 'Chords 1–8 · Bass 1–8 · Tense Melody 5–8 · 16th Hats 1–8',
      solveMs: 0.9,
      colorToken: 'melody',
    },
  ]);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);

  // Sync theme attribute on root element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Connect audio step callback & 60fps meter polling while playing
  useEffect(() => {
    const audio = audioRef.current!;
    audio.setOnStep((step) => setPlayheadStep(step));

    let rafId = 0;
    const poll = () => {
      if (audio.getPlaying()) {
        setMeters(audio.readMeters());
      } else {
        setMeters((prev) => (prev.some((v) => v > 0.01) ? [0, 0, 0, 0, 0] : prev));
      }
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Scan Web MIDI outputs once at boot
  const scanMidi = useCallback(async () => {
    const names = await midiBusRef.current!.init();
    setMidiOutputs([...names]);
    if (names.length > 0 && !selectedMidiOutput) {
      setSelectedMidiOutput(names[0]);
    }
  }, [selectedMidiOutput]);

  useEffect(() => {
    void scanMidi();
  }, [scanMidi]);

  // Live parsed action chips preview
  const parsedPreview = useMemo(() => parseVoiceUtterance(transcript), [transcript]);

  const commitStateWithHistory = useCallback((next: ArrangementState) => {
    setState((prev) => {
      setUndoStack((u) => [...u.slice(-29), prev]);
      setRedoStack([]);
      scheduleRef.current!.commit(next);
      audioRef.current!.syncMixerNodes();
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setState((cur) => {
        setRedoStack((r) => [...r.slice(-29), cur]);
        scheduleRef.current!.commit(previous);
        audioRef.current!.syncMixerNodes();
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const restored = stack[stack.length - 1];
      setState((cur) => {
        setUndoStack((u) => [...u.slice(-29), cur]);
        scheduleRef.current!.commit(restored);
        audioRef.current!.syncMixerNodes();
        return restored;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handlePlayToggle = useCallback(async () => {
    const audio = audioRef.current!;
    if (audio.getPlaying()) {
      audio.stop();
      setIsPlaying(false);
    } else {
      await audio.play();
      setIsPlaying(true);
    }
  }, []);

  const handleStop = useCallback(() => {
    audioRef.current!.stop();
    setIsPlaying(false);
    const loopStartStep = (state.loopStartBar - 1) * STEPS_PER_BAR;
    audioRef.current!.seekStep(loopStartStep);
    setPlayheadStep(loopStartStep);
  }, [state.loopStartBar]);

  const executeUtterance = useCallback(
    (utterance: string) => {
      const cmds = parseVoiceUtterance(utterance);
      if (cmds.length === 0) return;

      const result = executeCommandBatch(state, cmds, scheduleRef.current!);
      if (result.effects.undo) {
        handleUndo();
        return;
      }
      if (result.effects.redo) {
        handleRedo();
        return;
      }
      if (result.nextState !== state) {
        commitStateWithHistory(result.nextState);
      }
      if (result.logs.length > 0) {
        setLogs((prev) => [...result.logs.slice().reverse(), ...prev].slice(0, 60));
      }
      if (result.effects.play) {
        void audioRef.current!.play().then(() => setIsPlaying(true));
      }
      if (result.effects.stop) {
        audioRef.current!.stop();
        setIsPlaying(false);
      }
      if (result.effects.exportMidi) {
        downloadMidiFile(result.nextState);
      }
      if (result.effects.viewTarget) {
        setRightTab(result.effects.viewTarget);
      }
    },
    [state, commitStateWithHistory, handleUndo, handleRedo]
  );

  // Keyboard shortcuts (Space = Play/Stop, Cmd/Ctrl+Z = Undo/Redo)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        void handlePlayToggle();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePlayToggle, handleUndo, handleRedo]);

  const handleMicClick = () => {
    void audioRef.current!.ensureContext();
    setSpeechNote(null);
    speechRef.current!.start(
      (interim) => setTranscript(interim),
      (finalText) => {
        setTranscript(finalText);
        if (autoFire) executeUtterance(finalText);
      },
      (listening, err) => {
        setIsListening(listening);
        if (err) setSpeechNote(err);
      }
    );
  };

  // Mixer & Transport Direct Controls (commit cleanly without spamming undo stack on continuous drag)
  const patchStateLive = useCallback((updater: (prev: ArrangementState) => ArrangementState) => {
    setState((prev) => {
      const next = updater(prev);
      scheduleRef.current!.commit(next);
      audioRef.current!.syncMixerNodes();
      return next;
    });
  }, []);

  const handleTrackVolume = (trackId: TrackId, volume: number) => {
    patchStateLive((prev) => {
      const mixer = [...prev.mixer] as [
        ArrangementState['mixer'][0],
        ArrangementState['mixer'][1],
        ArrangementState['mixer'][2],
        ArrangementState['mixer'][3],
      ];
      mixer[trackId] = { ...mixer[trackId], volume };
      return { ...prev, mixer };
    });
  };

  const handleTrackPan = (trackId: TrackId, pan: number) => {
    patchStateLive((prev) => {
      const mixer = [...prev.mixer] as [
        ArrangementState['mixer'][0],
        ArrangementState['mixer'][1],
        ArrangementState['mixer'][2],
        ArrangementState['mixer'][3],
      ];
      mixer[trackId] = { ...mixer[trackId], pan };
      return { ...prev, mixer };
    });
  };

  const handleToggleMute = (trackId: TrackId) => {
    patchStateLive((prev) => {
      const mixer = [...prev.mixer] as [
        ArrangementState['mixer'][0],
        ArrangementState['mixer'][1],
        ArrangementState['mixer'][2],
        ArrangementState['mixer'][3],
      ];
      mixer[trackId] = { ...mixer[trackId], muted: !mixer[trackId].muted };
      return { ...prev, mixer };
    });
  };

  const handleToggleSolo = (trackId: TrackId) => {
    patchStateLive((prev) => {
      const mixer = [...prev.mixer] as [
        ArrangementState['mixer'][0],
        ArrangementState['mixer'][1],
        ArrangementState['mixer'][2],
        ArrangementState['mixer'][3],
      ];
      mixer[trackId] = { ...mixer[trackId], solo: !mixer[trackId].solo };
      return { ...prev, mixer };
    });
  };

  // Horizontal Splitter Drag (Timeline vs Bottom Dock height)
  const [draggingH, setDraggingH] = useState(false);
  const startHDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingH(true);
    const startY = e.clientY;
    const startH = dockHeightPx;
    const wsHeight = workspaceRef.current?.clientHeight ?? 600;

    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      const next = Math.max(175, Math.min(wsHeight - 160, startH + delta));
      setDockHeightPx(Math.round(next));
    };
    const onUp = () => {
      setDraggingH(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Vertical Splitter Drag (Piano Roll vs Mixer width)
  const [draggingV, setDraggingV] = useState(false);
  const startVDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingV(true);
    const dockEl = dockRef.current;
    const dockRect = dockEl?.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      if (!dockRect) return;
      const ratio = (ev.clientX - dockRect.left) / dockRect.width;
      setLeftRatio(Math.max(0.28, Math.min(0.72, ratio)));
    };
    const onUp = () => {
      setDraggingV(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const selectedClip = useMemo(
    () => state.clips.find((c) => c.id === state.selectedClipId) ?? state.clips[0] ?? null,
    [state.clips, state.selectedClipId]
  );

  const displayBar = Math.floor(playheadStep / STEPS_PER_BAR) + 1;
  const displayBeat = Math.floor((playheadStep % STEPS_PER_BAR) / 4) + 1;
  const speechReady = isSpeechSupported();

  return (
    <div className="daw-shell">
      {/* Top Transport & Status Header */}
      <header className="top-bar">
        <div className="brand-block">
          <div className="brand-emblem" aria-hidden="true">
            <span style={{ height: '10px' }} />
            <span style={{ height: '18px' }} />
            <span style={{ height: '13px' }} />
            <span style={{ height: '16px' }} />
          </div>
          <div className="brand-title-wrap">
            <h1 className="brand-title">
              BIG LOU // HARMONIC ENGINE
              <span className="version-tag">v0.1</span>
            </h1>
            <span className="brand-sub">VOICE MIDI DAW · HARDWARE ASH</span>
          </div>
        </div>

        <div className="transport-cluster">
          <button
            type="button"
            id="btn-play"
            className={`transport-btn play-btn${isPlaying ? ' playing' : ''}`}
            onClick={() => void handlePlayToggle()}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? '❚❚ PAUSE' : '▶ PLAY'}
          </button>

          <button
            type="button"
            id="btn-stop"
            className="transport-btn"
            onClick={handleStop}
            aria-label="Stop"
          >
            ■ STOP
          </button>

          <button
            type="button"
            className={`transport-btn${state.loopEnabled ? ' active-toggle' : ''}`}
            onClick={() =>
              patchStateLive((prev) => ({ ...prev, loopEnabled: !prev.loopEnabled }))
            }
            title="Toggle Loop"
          >
            ↻ {state.loopStartBar}–{state.loopEndBar}
          </button>

          <div className="oled-readout-strip">
            <div className="readout-cell">
              <span className="readout-label">BPM</span>
              <input
                type="number"
                className="readout-input"
                min={40}
                max={220}
                value={state.bpm}
                onChange={(e) => {
                  const v = Math.max(40, Math.min(220, parseInt(e.target.value, 10) || 124));
                  patchStateLive((prev) => ({ ...prev, bpm: v }));
                }}
                aria-label="Master BPM"
              />
            </div>

            <div className="readout-cell">
              <span className="readout-label">KEY</span>
              <div style={{ display: 'flex', gap: '4px' }}>
                <select
                  className="readout-select"
                  value={state.keyTonic}
                  onChange={(e) =>
                    patchStateLive((prev) => ({ ...prev, keyTonic: parseInt(e.target.value, 10) }))
                  }
                  aria-label="Key Tonic"
                >
                  {NOTE_NAMES.map((n, idx) => (
                    <option key={n} value={idx}>
                      {n}
                    </option>
                  ))}
                </select>
                <select
                  className="readout-select"
                  value={state.keyMode}
                  onChange={(e) =>
                    patchStateLive((prev) => ({
                      ...prev,
                      keyMode: parseInt(e.target.value, 10) as ScaleMode,
                    }))
                  }
                  aria-label="Key Scale"
                >
                  {SCALE_MODE_LABELS.map((label, idx) => (
                    <option key={label} value={idx}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="readout-cell">
              <span className="readout-label">BAR</span>
              <span className="readout-value">
                {displayBar}.{displayBeat}
              </span>
            </div>
          </div>
        </div>

        <div className="status-cluster">
          <span className={`status-pill${speechReady ? ' ok' : ''}`}>
            {speechReady ? 'SPEECH: READY' : 'TEXT MODE'}
          </span>
          <span className="status-pill amber">O(1) LUT: ACTIVE</span>
          <span className={`status-pill${selectedMidiOutput ? ' ok' : ''}`}>
            {selectedMidiOutput ? 'MIDI OUT: ON' : 'WEB AUDIO'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowGuide(true)}
            title="Voice Comms Cheat Sheet"
            aria-label="Voice Command Guide"
          >
            ?
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowSettings(true)}
            title="Studio Settings"
            aria-label="Studio Settings"
          >
            ⚙
          </button>
        </div>
      </header>

      {/* Voice Command Deck */}
      <section className="voice-deck" aria-label="Voice Command Deck">
        <div className={`ptt-zone${isListening ? ' listening' : ''}`}>
          <div className="ptt-row">
            <div className="wave-bars" aria-hidden="true">
              <span style={{ height: '10px', animationDelay: '0ms' }} />
              <span style={{ height: '20px', animationDelay: '90ms' }} />
              <span style={{ height: '14px', animationDelay: '180ms' }} />
              <span style={{ height: '24px', animationDelay: '60ms' }} />
            </div>

            <button
              type="button"
              id="btn-ptt"
              className={`mic-btn${isListening ? ' listening' : ''}`}
              onClick={handleMicClick}
              aria-label="Push to Talk"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </svg>
            </button>

            <div className="wave-bars" aria-hidden="true">
              <span style={{ height: '24px', animationDelay: '60ms' }} />
              <span style={{ height: '14px', animationDelay: '180ms' }} />
              <span style={{ height: '20px', animationDelay: '90ms' }} />
              <span style={{ height: '10px', animationDelay: '0ms' }} />
            </div>
          </div>
          <span className="ptt-caption">
            {isListening ? 'LISTENING… TAP TO STOP' : 'PUSH TO TALK // SPEAK OR TYPE'}
          </span>
        </div>

        <div className="transcript-col">
          <form
            className="transcript-well"
            onSubmit={(e) => {
              e.preventDefault();
              executeUtterance(transcript);
            }}
          >
            <span className="transcript-prefix">CMD &gt;</span>
            <input
              type="text"
              id="input-command"
              className="transcript-input"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder='Try: "Put a sparse 4-bar bass on bar 1, then put a tense chromatic melody on bar 5"'
            />
            <button type="submit" id="btn-execute" className="exec-btn">
              EXECUTE
            </button>
          </form>

          <div className="chips-row">
            <div className="chips-list">
              {speechNote && (
                <span className="status-pill amber">{speechNote}</span>
              )}
              {parsedPreview.map((cmd, idx) => (
                <div key={`${cmd.rawClause}_${idx}`} className={`action-chip-group ${cmd.chip.colorToken}`}>
                  <span className="chip-seg chip-verb">
                    {cmd.chip.verbLabel}
                    {cmd.chip.targetLabel ? ` ${cmd.chip.targetLabel}` : ''}
                  </span>
                  {cmd.chip.rangeLabel && <span className="chip-seg">{cmd.chip.rangeLabel}</span>}
                  {cmd.chip.modLabel && <span className="chip-seg">{cmd.chip.modLabel}</span>}
                </div>
              ))}
            </div>

            <div className="chip-controls">
              <button
                type="button"
                className="mini-pill-btn"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
              >
                ↶ UNDO
              </button>
              <button
                type="button"
                className="mini-pill-btn"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
              >
                ↷ REDO
              </button>
              <button
                type="button"
                className={`mini-pill-btn${autoFire ? ' active' : ''}`}
                onClick={() => setAutoFire((v) => !v)}
                title="Auto-Fire executes spoken commands immediately; turn off for Confirm Mode"
              >
                {autoFire ? '⚡ AUTO-FIRE' : '✓ CONFIRM'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Arrangement Timeline + Resizable Bottom Dock */}
      <main className="workspace-split" ref={workspaceRef}>
        <Timeline
          state={state}
          playheadStep={playheadStep}
          onSelectClip={(id) => setState((prev) => ({ ...prev, selectedClipId: id }))}
          onSeekStep={(step) => {
            audioRef.current!.seekStep(step);
            setPlayheadStep(step);
          }}
          onToggleMute={handleToggleMute}
          onToggleSolo={handleToggleSolo}
        />

        {/* Horizontal Resize Splitter */}
        <div
          className={`h-splitter${draggingH ? ' dragging' : ''}`}
          onPointerDown={startHDrag}
          title="Drag up or down to resize Mixer & Piano Roll"
        >
          <div className="h-splitter-grip" />
        </div>

        {/* Bottom Dock: Piano Roll + Vertical Splitter + Tabbed Mixer/Log */}
        <div
          className="bottom-dock"
          ref={dockRef}
          style={{ height: `${dockHeightPx}px` }}
        >
          {!mixerExpanded && (
            <>
              <section
                className="dock-panel"
                style={{ width: `calc(${leftRatio * 100}% - 6px)` }}
                aria-label="Harmonic Engine Piano Roll"
              >
                <div className="dock-header">
                  <span className="dock-title">HARMONIC ENGINE // PIANO ROLL</span>
                  <span className="dock-sub">
                    {selectedClip ? selectedClip.name : 'NO CLIP SELECTED'}
                  </span>
                </div>
                <PianoRoll clip={selectedClip} playheadStep={playheadStep} />
              </section>

              <div
                className={`v-splitter${draggingV ? ' dragging' : ''}`}
                onPointerDown={startVDrag}
                title="Drag left or right to resize Mixer vs Piano Roll"
              >
                <div className="v-splitter-grip" />
              </div>
            </>
          )}

          <section
            className="dock-panel"
            style={{
              width: mixerExpanded ? '100%' : `calc(${(1 - leftRatio) * 100}% - 6px)`,
            }}
            aria-label="Studio Mixer and Command Log"
          >
            <MixerPanel
              state={state}
              activeTab={rightTab}
              expanded={mixerExpanded}
              meters={meters}
              logs={logs}
              onChangeTab={setRightTab}
              onToggleExpand={() => setMixerExpanded((v) => !v)}
              onExportMidi={() => downloadMidiFile(state)}
              onTrackVolume={handleTrackVolume}
              onTrackPan={handleTrackPan}
              onToggleMute={handleToggleMute}
              onToggleSolo={handleToggleSolo}
              onMasterVolume={(vol) =>
                patchStateLive((prev) => ({ ...prev, masterVolume: vol }))
              }
              onToggleMasterMute={() =>
                patchStateLive((prev) => ({ ...prev, masterMuted: !prev.masterMuted }))
              }
            />
          </section>
        </div>
      </main>

      <CheatSheetModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        onPickPrompt={(prompt) => {
          setTranscript(prompt);
          executeUtterance(prompt);
        }}
      />

      <SettingsModal
        open={showSettings}
        theme={theme}
        midiOutputs={midiOutputs}
        selectedMidiOutput={selectedMidiOutput}
        onChangeTheme={setTheme}
        onSelectMidiOutput={(name) => {
          setSelectedMidiOutput(name);
          midiBusRef.current!.selectOutput(name);
        }}
        onRefreshMidi={() => void scanMidi()}
        onClose={() => setShowSettings(false)}
      />
    </div>
  );
};
