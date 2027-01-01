import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { askBigLouGemini, DEFAULT_GEMINI_MODEL, sanitizeGeminiModel } from './ai/geminiConvo';
import { BigLouAudioEngine } from './audio/audioEngine';
import { LouVoiceController } from './audio/louVoice';
import { isRawMicSupported, RawStudioMic, RecordedAudioClip } from './audio/rawMicRecorder';
import { isSpeechSupported, SpeechController } from './audio/speechInput';
import { WebMidiBus } from './audio/webMidiOut';
import { buildArrangementSnapshot } from './engine/arrangementSnapshot';
import { createStarterArrangement, executeCommandBatch } from './engine/dawStore';
import { downloadMidiFile } from './engine/midiExport';
import { DoubleBufferSchedule } from './engine/scheduleBuffer';
import {
  ArrangementState,
  ConvoMessage,
  EngineMode,
  LogEntry,
  LouPersona,
  NOTE_NAMES,
  RightDockTab,
  SCALE_MODE_LABELS,
  ScaleMode,
  STEPS_PER_BAR,
  TrackId,
} from './engine/types';
import { isInstantReflexCommand, parseVoiceUtterance } from './engine/voiceComms';
import { MixerPanel } from './ui/MixerPanel';
import { CheatSheetModal, SettingsModal, ThemeId } from './ui/Modals';
import { PianoRoll } from './ui/PianoRoll';
import { Timeline } from './ui/Timeline';

const DEFAULT_PROMPT =
  'Put a sparse 4-bar bass on bar 1, then put a tense chromatic melody on bar 5, and put running 16th hats on bars 1 to 8';

const LS_API_KEY = 'biglou_gemini_api_key';
const LS_MODEL = 'biglou_gemini_model';
const LS_PERSONA = 'biglou_persona';
const LS_THEME = 'biglou_theme';

function safeStorageGet(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function safeStorageSet(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // ignore private browsing quota errors
  }
}

function timeNow(): string {
  return new Date().toTimeString().slice(0, 8);
}

export const App: React.FC = () => {
  const scheduleRef = useRef<DoubleBufferSchedule | null>(null);
  const midiBusRef = useRef<WebMidiBus | null>(null);
  const audioRef = useRef<BigLouAudioEngine | null>(null);
  const speechRef = useRef<SpeechController | null>(null);
  const rawMicRef = useRef<RawStudioMic | null>(null);
  const louVoiceRef = useRef<LouVoiceController | null>(null);

  if (!scheduleRef.current) scheduleRef.current = new DoubleBufferSchedule();
  if (!midiBusRef.current) midiBusRef.current = new WebMidiBus();
  if (!audioRef.current) audioRef.current = new BigLouAudioEngine(scheduleRef.current, midiBusRef.current);
  if (!speechRef.current) speechRef.current = new SpeechController();
  if (!rawMicRef.current) rawMicRef.current = new RawStudioMic();
  if (!louVoiceRef.current) louVoiceRef.current = new LouVoiceController();

  const [state, setState] = useState<ArrangementState>(() =>
    createStarterArrangement(scheduleRef.current!)
  );
  const [undoStack, setUndoStack] = useState<ArrangementState[]>([]);
  const [redoStack, setRedoStack] = useState<ArrangementState[]>([]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadStep, setPlayheadStep] = useState(64); // Bar 5.1 initial visual position
  const [meters, setMeters] = useState<[number, number, number, number, number]>([0, 0, 0, 0, 0]);
  const [louSpeaking, setLouSpeaking] = useState(false);
  const [louMeter, setLouMeter] = useState(0);

  const [transcript, setTranscript] = useState(DEFAULT_PROMPT);
  const [isListening, setIsListening] = useState(false);
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const [autoFire, setAutoFire] = useState(true);

  // Sprint 2: Conversational Gemini state
  const [apiKey, setApiKey] = useState(() => safeStorageGet(LS_API_KEY, ''));
  const [geminiModel, setGeminiModel] = useState(() =>
    sanitizeGeminiModel(safeStorageGet(LS_MODEL, DEFAULT_GEMINI_MODEL))
  );
  const [persona, setPersona] = useState<LouPersona>(() =>
    safeStorageGet(LS_PERSONA, 'co-producer') === 'technical' ? 'technical' : 'co-producer'
  );
  const [engineMode, setEngineMode] = useState<EngineMode>(() =>
    safeStorageGet(LS_API_KEY, '').trim() ? 'gemini' : 'local'
  );
  const [isThinking, setIsThinking] = useState(false);
  const [louError, setLouError] = useState<string | null>(null);
  const [convo, setConvo] = useState<ConvoMessage[]>([
    {
      id: 'welcome_lou',
      role: 'lou',
      timestamp: timeNow(),
      text: 'Big Lou is on the board. Tap PLAY to hear the C minor starter, speak in O(1) Local anytime, or drop a free Google AI Studio key in ⚙ Settings to talk naturally in Gemini Convo mode.',
      engine: 'local',
    },
  ]);

  const [rightTab, setRightTab] = useState<RightDockTab>('mixer');
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [dockHeightPx, setDockHeightPx] = useState(255);
  const [leftRatio, setLeftRatio] = useState(0.50);

  const [showGuide, setShowGuide] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = safeStorageGet(LS_THEME, 'hardware-ash');
    if (saved === 'spaceprint-bone' || saved === 'obsidian-dark') return saved;
    return 'hardware-ash';
  });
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
  const stateRef = useRef(state);
  stateRef.current = state;
  const playheadRef = useRef(playheadStep);
  playheadRef.current = playheadStep;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Persist user preferences cleanly in localStorage
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    safeStorageSet(LS_THEME, theme);
  }, [theme]);

  useEffect(() => {
    safeStorageSet(LS_API_KEY, apiKey);
  }, [apiKey]);

  useEffect(() => {
    safeStorageSet(LS_MODEL, geminiModel);
  }, [geminiModel]);

  useEffect(() => {
    safeStorageSet(LS_PERSONA, persona);
  }, [persona]);

  // Lou voice speaking callback
  useEffect(() => {
    louVoiceRef.current!.setOnSpeakingChange((speaking) => setLouSpeaking(speaking));
    return () => louVoiceRef.current?.stop();
  }, []);

  // Connect audio step callback, auto-clear INCOMING badges on bar entry, & 60fps meter polling
  useEffect(() => {
    const audio = audioRef.current!;
    audio.setOnStep((step) => {
      setPlayheadStep(step);
      const currentBar = Math.floor(step / STEPS_PER_BAR) + 1;
      const curState = stateRef.current;
      if (curState.incomingClipIds.length > 0) {
        const stillIncoming = curState.incomingClipIds.filter((id) => {
          const clip = curState.clips.find((c) => c.id === id);
          return clip ? clip.startBar !== currentBar : false;
        });
        if (stillIncoming.length !== curState.incomingClipIds.length) {
          setState((prev) => ({ ...prev, incomingClipIds: stillIncoming }));
        }
      }
    });

    let rafId = 0;
    const poll = () => {
      if (audio.getPlaying()) {
        setMeters(audio.readMeters());
      } else {
        setMeters((prev) => (prev.some((v) => v > 0.01) ? [0, 0, 0, 0, 0] : prev));
      }
      if (louVoiceRef.current!.isSpeaking()) {
        const vol = stateRef.current.louVoxMuted ? 0 : stateRef.current.louVoxVolume;
        const pulse = (0.45 + 0.5 * Math.abs(Math.sin(performance.now() / 85))) * vol;
        setLouMeter(Math.min(1, pulse));
      } else {
        setLouMeter((prev) => (prev > 0.01 ? 0 : prev));
      }
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, []);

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

  const displayBar = Math.floor(playheadStep / STEPS_PER_BAR) + 1;
  const displayBeat = Math.floor((playheadStep % STEPS_PER_BAR) / 4) + 1;

  const parsedPreview = useMemo(
    () =>
      parseVoiceUtterance(transcript, {
        playheadBar: displayBar,
        loopStartBar: state.loopStartBar,
        loopEndBar: state.loopEndBar,
      }),
    [transcript, displayBar, state.loopStartBar, state.loopEndBar]
  );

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

  const applySideEffects = useCallback(
    (
      effects: ReturnType<typeof executeCommandBatch>['effects'],
      nextState: ArrangementState
    ) => {
      if (effects.undo) handleUndo();
      if (effects.redo) handleRedo();
      if (effects.play) {
        void audioRef.current!.play().then(() => setIsPlaying(true));
      }
      if (effects.stop) {
        audioRef.current!.stop();
        setIsPlaying(false);
      }
      if (effects.exportMidi) {
        downloadMidiFile(nextState);
      }
      if (effects.viewTarget) {
        setRightTab(effects.viewTarget);
      }
    },
    [handleUndo, handleRedo]
  );

  const executeUtterance = useCallback(
    async (utterance: string) => {
      const cleaned = utterance.trim();
      if (!cleaned) return;
      setLouError(null);

      const curState = stateRef.current;
      const curBar = Math.floor(playheadRef.current / STEPS_PER_BAR) + 1;
      const useGemini =
        engineMode === 'gemini' &&
        apiKey.trim().length > 0 &&
        !isInstantReflexCommand(cleaned);

      if (!useGemini) {
        if (engineMode === 'gemini' && !apiKey.trim() && !isInstantReflexCommand(cleaned)) {
          setLouError('No Gemini API key yet — running O(1) Local parser (open ⚙ Settings to add a free key).');
        }

        const cmds = parseVoiceUtterance(cleaned, {
          playheadBar: curBar,
          loopStartBar: curState.loopStartBar,
          loopEndBar: curState.loopEndBar,
        });
        if (cmds.length === 0) return;

        const result = executeCommandBatch(
          curState,
          cmds,
          scheduleRef.current!,
          isPlayingRef.current ? curBar : undefined
        );

        if (result.effects.undo || result.effects.redo) {
          applySideEffects(result.effects, curState);
          return;
        }
        if (result.nextState !== curState) {
          commitStateWithHistory(result.nextState);
        }
        if (result.logs.length > 0) {
          setLogs((prev) => [...result.logs.slice().reverse(), ...prev].slice(0, 60));
        }
        applySideEffects(result.effects, result.nextState);

        const summary =
          result.logs.map((l) => l.detail).join(' · ') ||
          `Executed ${cmds.length} command(s).`;
        setConvo((prev) => [
          ...prev.slice(-24),
          {
            id: `u_${Date.now().toString(36)}`,
            role: 'user',
            timestamp: timeNow(),
            text: cleaned,
            engine: 'local',
          },
          {
            id: `l_${Date.now().toString(36)}_o1`,
            role: 'lou',
            timestamp: timeNow(),
            text: summary,
            chips: cmds.map((c) => c.chip),
            engine: 'local',
            latencyMs: result.logs.reduce((acc, l) => acc + l.solveMs, 0),
          },
        ]);
        return;
      }

      // Conversational Gemini Mode (Phase 2A)
      const userMsg: ConvoMessage = {
        id: `u_${Date.now().toString(36)}`,
        role: 'user',
        timestamp: timeNow(),
        text: cleaned,
        engine: 'gemini',
      };
      setConvo((prev) => [...prev.slice(-24), userMsg]);
      setIsThinking(true);

      try {
        const snapshot = buildArrangementSnapshot(
          curState,
          playheadRef.current,
          isPlayingRef.current
        );
        const resp = await askBigLouGemini({
          apiKey,
          model: geminiModel,
          persona,
          userText: cleaned,
          snapshot,
          history: convo,
        });

        let finalState = stateRef.current;
        if (resp.commands.length > 0) {
          const latestBar = Math.floor(playheadRef.current / STEPS_PER_BAR) + 1;
          const result = executeCommandBatch(
            finalState,
            resp.commands,
            scheduleRef.current!,
            isPlayingRef.current ? latestBar : undefined
          );
          if (result.effects.undo || result.effects.redo) {
            applySideEffects(result.effects, finalState);
          } else {
            if (result.nextState !== finalState) {
              commitStateWithHistory(result.nextState);
              finalState = result.nextState;
            }
            if (result.logs.length > 0) {
              setLogs((prev) => [...result.logs.slice().reverse(), ...prev].slice(0, 60));
            }
            applySideEffects(result.effects, finalState);
          }
        }

        const louMsg: ConvoMessage = {
          id: `l_${Date.now().toString(36)}`,
          role: 'lou',
          timestamp: timeNow(),
          text: resp.reply,
          chips: resp.commands.map((c) => c.chip),
          engine: 'gemini',
          latencyMs: resp.latencyMs,
        };
        setConvo((prev) => [...prev.slice(-24), louMsg]);

        // Speak aloud at Big Lou's dedicated LOU VOX mixer volume (ZERO music ducking!)
        louVoiceRef.current!.speak(
          resp.reply,
          finalState.louVoxVolume,
          finalState.louVoxMuted
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gemini request failed.';
        setLouError(msg);
        setConvo((prev) => [
          ...prev.slice(-24),
          {
            id: `err_${Date.now().toString(36)}`,
            role: 'lou',
            timestamp: timeNow(),
            text: `Couldn't reach Gemini: ${msg}`,
            engine: 'gemini',
          },
        ]);
      } finally {
        setIsThinking(false);
      }
    },
    [engineMode, apiKey, geminiModel, persona, convo, commitStateWithHistory, applySideEffects]
  );

  const executeAudioClip = useCallback(
    async (clip: RecordedAudioClip) => {
      setLouError(null);
      setIsThinking(true);
      const pendingId = `u_${Date.now().toString(36)}`;
      setConvo((prev) => [
        ...prev.slice(-24),
        {
          id: pendingId,
          role: 'user',
          timestamp: timeNow(),
          text: `🎙️ Studio voice clip (${(clip.durationMs / 1000).toFixed(1)}s)…`,
          engine: 'gemini',
        },
      ]);

      try {
        const curState = stateRef.current;
        const snapshot = buildArrangementSnapshot(
          curState,
          playheadRef.current,
          isPlayingRef.current
        );
        const resp = await askBigLouGemini({
          apiKey,
          model: geminiModel,
          persona,
          audioInput: { base64: clip.base64, mimeType: clip.mimeType },
          snapshot,
          history: convo,
        });

        const heardText = resp.heard || `🎙️ Voice clip (${(clip.durationMs / 1000).toFixed(1)}s)`;
        if (resp.heard) setTranscript(resp.heard);

        let finalState = stateRef.current;
        if (resp.commands.length > 0) {
          const latestBar = Math.floor(playheadRef.current / STEPS_PER_BAR) + 1;
          const result = executeCommandBatch(
            finalState,
            resp.commands,
            scheduleRef.current!,
            isPlayingRef.current ? latestBar : undefined
          );
          if (result.effects.undo || result.effects.redo) {
            applySideEffects(result.effects, finalState);
          } else {
            if (result.nextState !== finalState) {
              commitStateWithHistory(result.nextState);
              finalState = result.nextState;
            }
            if (result.logs.length > 0) {
              setLogs((prev) => [...result.logs.slice().reverse(), ...prev].slice(0, 60));
            }
            applySideEffects(result.effects, finalState);
          }
        }

        const louMsg: ConvoMessage = {
          id: `l_${Date.now().toString(36)}`,
          role: 'lou',
          timestamp: timeNow(),
          text: resp.reply,
          chips: resp.commands.map((c) => c.chip),
          engine: 'gemini',
          latencyMs: resp.latencyMs,
        };
        setConvo((prev) => [
          ...prev.map((m) => (m.id === pendingId ? { ...m, text: heardText } : m)),
          louMsg,
        ]);

        louVoiceRef.current!.speak(
          resp.reply,
          finalState.louVoxVolume,
          finalState.louVoxMuted
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gemini audio request failed.';
        setLouError(msg);
        setConvo((prev) => [
          ...prev.slice(-24),
          {
            id: `err_${Date.now().toString(36)}`,
            role: 'lou',
            timestamp: timeNow(),
            text: `Couldn't reach Gemini: ${msg}`,
            engine: 'gemini',
          },
        ]);
      } finally {
        setIsThinking(false);
      }
    },
    [apiKey, geminiModel, persona, convo, commitStateWithHistory, applySideEffects]
  );

  // Keyboard shortcuts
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

  const useRawStudioMic =
    engineMode === 'gemini' && apiKey.trim().length > 0 && isRawMicSupported();

  const handleMicClick = () => {
    void audioRef.current!.ensureContext();
    louVoiceRef.current!.stop();
    setSpeechNote(null);

    if (useRawStudioMic) {
      const mic = rawMicRef.current!;
      if (mic.isRecording()) {
        setIsListening(false);
        void mic.stop().then((clip) => {
          if (clip) void executeAudioClip(clip);
        });
      } else {
        void mic.start((recording, err) => {
          setIsListening(recording);
          if (err) setSpeechNote(err);
        });
      }
      return;
    }

    speechRef.current!.start(
      (interim) => setTranscript(interim),
      (finalText) => {
        setTranscript(finalText);
        if (autoFire) void executeUtterance(finalText);
      },
      (listening, err) => {
        setIsListening(listening);
        if (err) setSpeechNote(err);
      }
    );
  };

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

  // Horizontal Splitter Drag
  const [draggingH, setDraggingH] = useState(false);
  const startHDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingH(true);
    const startY = e.clientY;
    const startH = dockHeightPx;
    const wsHeight = workspaceRef.current?.clientHeight ?? 600;

    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      const next = Math.max(175, Math.min(wsHeight - 150, startH + delta));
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

  // Vertical Splitter Drag
  const [draggingV, setDraggingV] = useState(false);
  const startVDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingV(true);
    const dockRect = dockRef.current?.getBoundingClientRect();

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

  const latestLouReply = useMemo(() => {
    for (let i = convo.length - 1; i >= 0; i--) {
      if (convo[i].role === 'lou') return convo[i];
    }
    return null;
  }, [convo]);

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
              <span className="version-tag">v0.2</span>
            </h1>
            <span className="brand-sub">VOICE MIDI DAW · CONVO + O(1)</span>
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
          <span className={`status-pill${useRawStudioMic || speechReady ? ' ok' : ''}`}>
            {useRawStudioMic ? 'STUDIO MIC: RAW' : speechReady ? 'SPEECH: READY' : 'TEXT MODE'}
          </span>
          <span
            className={`status-pill${engineMode === 'gemini' && apiKey.trim() ? ' ok' : ' amber'}`}
            style={{ cursor: 'pointer' }}
            onClick={() => setShowSettings(true)}
            title="Click to configure Gemini API key"
          >
            {engineMode === 'gemini'
              ? apiKey.trim()
                ? '✦ GEMINI: ONLINE'
                : '✦ GEMINI: ADD KEY'
              : '⚡ O(1) LOCAL'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowGuide(true)}
            title="Voice & Convo Guide"
            aria-label="Voice Command Guide"
          >
            ?
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowSettings(true)}
            title="Studio Settings & Gemini Key"
            aria-label="Studio Settings"
          >
            ⚙
          </button>
        </div>
      </header>

      {/* Voice & Conversational Command Deck */}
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
            {isListening
              ? useRawStudioMic
                ? 'STUDIO MIC LIVE… TAP TO SEND'
                : 'LISTENING… TAP TO STOP'
              : useRawStudioMic
                ? 'TAP TO TALK // RAW STUDIO MIC'
                : 'PUSH TO TALK // SPEAK OR TYPE'}
          </span>
        </div>

        <div className="transcript-col">
          <form
            className="transcript-well"
            onSubmit={(e) => {
              e.preventDefault();
              void executeUtterance(transcript);
            }}
          >
            <span className="transcript-prefix">
              {engineMode === 'gemini' ? 'LOU ✦' : 'CMD >'}
            </span>
            <input
              type="text"
              id="input-command"
              className="transcript-input"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={
                engineMode === 'gemini'
                  ? 'Talk naturally to Big Lou… e.g. "Bar 5 feels flat—add anxious chromatic tension against the bass"'
                  : 'Speak or type… e.g. "Put dark chords on the next 4 bars, then clear hats on the turnaround"'
              }
            />
            <button
              type="submit"
              id="btn-execute"
              className="exec-btn"
              disabled={isThinking}
            >
              {isThinking ? 'THINKING…' : engineMode === 'gemini' ? 'SEND' : 'EXECUTE'}
            </button>
          </form>

          <div className="chips-row">
            <div className="chips-list">
              <div className="mode-switch" role="group" aria-label="Engine Mode">
                <button
                  type="button"
                  className={`mode-pill${engineMode === 'local' ? ' active-local' : ''}`}
                  onClick={() => setEngineMode('local')}
                >
                  ⚡ O(1) LOCAL
                </button>
                <button
                  type="button"
                  className={`mode-pill${engineMode === 'gemini' ? ' active-gemini' : ''}`}
                  onClick={() => {
                    setEngineMode('gemini');
                    if (!apiKey.trim()) setShowSettings(true);
                  }}
                >
                  ✦ GEMINI CONVO
                </button>
              </div>

              {speechNote && <span className="status-pill amber">{speechNote}</span>}

              {engineMode === 'local' &&
                parsedPreview.map((cmd, idx) => (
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
                title="Auto-Fire sends spoken input immediately"
              >
                {autoFire ? '⚡ AUTO-FIRE' : '✓ CONFIRM'}
              </button>
            </div>
          </div>

          {/* 1-Line Live Big Lou Reply Bar (visible even while MIXER tab is open) */}
          <div className="lou-reply-strip">
            <div className="lou-reply-left">
              <span
                className={`lou-badge${isThinking ? ' thinking' : louSpeaking ? ' speaking' : ''}`}
              >
                {isThinking ? 'LOU ✦ THINKING' : louSpeaking ? 'LOU 🔊 SPEAKING' : 'BIG LOU'}
              </span>
              <span className={`lou-reply-text${louError ? ' err' : ''}`}>
                {louError ?? latestLouReply?.text ?? 'Ready on the board.'}
              </span>
            </div>

            <div className="chip-controls">
              {!apiKey.trim() && (
                <button
                  type="button"
                  className="mini-pill-btn active"
                  onClick={() => setShowSettings(true)}
                >
                  + ADD GEMINI KEY
                </button>
              )}
              <button
                type="button"
                className="mini-pill-btn"
                onClick={() => setRightTab('convo')}
                title="Open full Convo history"
              >
                CONVO ({convo.length})
              </button>
              <button
                type="button"
                className={`mini-pill-btn${state.louVoxMuted ? '' : ' active'}`}
                onClick={() => {
                  const nextMuted = !state.louVoxMuted;
                  if (nextMuted) louVoiceRef.current!.stop();
                  patchStateLive((prev) => ({ ...prev, louVoxMuted: nextMuted }));
                }}
                title="Toggle Big Lou spoken voice (independent of music — zero auto-ducking)"
              >
                {state.louVoxMuted ? '🔇 VOX OFF' : '🔊 VOX ON'}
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

        {/* Bottom Dock: Piano Roll + Vertical Splitter + Tabbed Convo/Mixer/Log */}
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
            aria-label="Studio Mixer, Convo, and Command Log"
          >
            <MixerPanel
              state={state}
              activeTab={rightTab}
              expanded={mixerExpanded}
              meters={meters}
              louMeter={louMeter}
              logs={logs}
              convo={convo}
              isThinking={isThinking}
              persona={persona}
              onChangePersona={setPersona}
              onClearConvo={() => setConvo([])}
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
              onLouVoxVolume={(vol) =>
                patchStateLive((prev) => ({ ...prev, louVoxVolume: vol }))
              }
              onToggleLouVoxMute={() => {
                const nextMuted = !state.louVoxMuted;
                if (nextMuted) louVoiceRef.current!.stop();
                patchStateLive((prev) => ({ ...prev, louVoxMuted: nextMuted }));
              }}
            />
          </section>
        </div>
      </main>

      <CheatSheetModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        onPickPrompt={(prompt) => {
          setTranscript(prompt);
          void executeUtterance(prompt);
        }}
      />

      <SettingsModal
        open={showSettings}
        theme={theme}
        apiKey={apiKey}
        geminiModel={geminiModel}
        persona={persona}
        midiOutputs={midiOutputs}
        selectedMidiOutput={selectedMidiOutput}
        onChangeTheme={setTheme}
        onChangeApiKey={(k) => {
          setApiKey(k);
          if (k.trim()) setEngineMode('gemini');
        }}
        onChangeModel={setGeminiModel}
        onChangePersona={setPersona}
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
