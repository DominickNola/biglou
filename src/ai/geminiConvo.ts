/**
 * BigLou — Conversational Gemini Client (Phase 2A)
 *
 * Uses Gemini structured JSON output in a single fast round trip so Gemini:
 *  1. Sees the live ArrangementSnapshot (chords, clips, playheadBar, loop, mixer)
 *  2. Remembers recent conversation turns
 *  3. Understands free-form musical direction & questions
 *  4. Returns BOTH executable BigLou O(1) engine actions AND Big Lou's spoken reply
 */

import { ArrangementSnapshot } from '../engine/arrangementSnapshot';
import {
  ConvoMessage,
  CustomNoteSpec,
  DensityCode,
  DrumLane,
  DynamicCode,
  FeelCode,
  LouPersona,
  MotionCode,
  ParsedCommand,
  PhrasingCode,
  RateCode,
  ScaleMode,
  TrackId,
  VerbCode,
} from '../engine/types';
import { buildCommandChip } from '../engine/voiceComms';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const GEMINI_MODEL_OPTIONS: readonly { readonly id: string; readonly label: string }[] =
  Object.freeze([
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fastest & Low Latency)' },
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Stable Smart)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Most Intelligent)' },
    { id: 'gemini-helium', label: 'Gemini Helium (Fast Next-Gen)' },
  ]);

const FALLBACK_MODEL_CHAIN: readonly string[] = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-helium',
  'gemini-3.8-flash',
]);

export function sanitizeGeminiModel(saved: string): string {
  const trimmed = saved.trim();
  if (GEMINI_MODEL_OPTIONS.some((m) => m.id === trimmed)) {
    return trimmed;
  }
  return DEFAULT_GEMINI_MODEL;
}

function buildModelTryList(primary: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const m of [sanitizeGeminiModel(primary), ...FALLBACK_MODEL_CHAIN]) {
    if (m && !seen.has(m)) {
      seen.add(m);
      list.push(m);
    }
  }
  return list;
}

export interface GeminiRawAction {
  readonly type: string;
  readonly track?: string;
  readonly drumLane?: string;
  readonly startBar?: number;
  readonly endBar?: number;
  readonly destBar?: number;
  readonly feel?: string;
  readonly density?: string;
  readonly motion?: string;
  readonly rate?: string;
  readonly dynamics?: string;
  readonly phrasing?: string;
  readonly humanizePct?: number;
  readonly semitones?: number;
  readonly muted?: boolean;
  readonly solo?: boolean;
  readonly levelPct?: number;
  readonly bpm?: number;
  readonly keyTonic?: string;
  readonly keyMode?: string;
  readonly loopStartBar?: number;
  readonly loopEndBar?: number;
  readonly loopEnabled?: boolean;
  readonly play?: boolean;
  readonly stop?: boolean;
  readonly clipName?: string;
  readonly notes?: readonly CustomNoteSpec[];
}

export interface GeminiConvoResponse {
  readonly heard?: string;
  readonly reply: string;
  readonly commands: readonly ParsedCommand[];
  readonly latencyMs: number;
}

const TRACK_MAP: Readonly<Record<string, TrackId>> = {
  CHORDS: TrackId.CHORDS,
  MELODY: TrackId.MELODY,
  BASS: TrackId.BASS,
  DRUMS: TrackId.DRUMS,
  HATS: TrackId.DRUMS,
  KICK: TrackId.DRUMS,
  SNARE: TrackId.DRUMS,
  PERC: TrackId.DRUMS,
};

const DRUM_LANE_MAP: Readonly<Record<string, DrumLane>> = {
  FULL_KIT: DrumLane.FULL_KIT,
  KICK: DrumLane.KICK,
  SNARE: DrumLane.SNARE,
  HATS: DrumLane.HATS,
  PERC: DrumLane.PERC,
};

const FEEL_MAP: Readonly<Record<string, FeelCode>> = {
  DIATONIC: FeelCode.DIATONIC,
  CHROMATIC: FeelCode.CHROMATIC,
  TENSE: FeelCode.TENSE,
  DARK: FeelCode.DARK,
  BRIGHT: FeelCode.BRIGHT,
  RESOLVED: FeelCode.RESOLVED,
  CADENCE: FeelCode.CADENCE,
};

const DENSITY_MAP: Readonly<Record<string, DensityCode>> = {
  SPARSE: DensityCode.SPARSE,
  MEDIUM: DensityCode.MEDIUM,
  BUSY: DensityCode.BUSY,
  RUNNING: DensityCode.RUNNING,
};

const MOTION_MAP: Readonly<Record<string, MotionCode>> = {
  STEPWISE: MotionCode.STEPWISE,
  ARCH: MotionCode.ARCH,
  CONTRARY: MotionCode.CONTRARY,
  OBLIQUE: MotionCode.OBLIQUE,
  WEAVE: MotionCode.WEAVE,
  LEAP: MotionCode.LEAP,
};

const RATE_MAP: Readonly<Record<string, RateCode>> = {
  WHOLE: RateCode.WHOLE,
  HALF: RateCode.HALF,
  QUARTER: RateCode.QUARTER,
  EIGHTH: RateCode.EIGHTH,
  SIXTEENTH: RateCode.SIXTEENTH,
  SYNCOPATED: RateCode.SYNCOPATED,
  SWUNG: RateCode.SWUNG,
};

const DYN_MAP: Readonly<Record<string, DynamicCode>> = {
  PP: DynamicCode.PP,
  P: DynamicCode.P,
  MP: DynamicCode.MP,
  MF: DynamicCode.MF,
  F: DynamicCode.F,
  FF: DynamicCode.FF,
};

const PHRASING_MAP: Readonly<Record<string, PhrasingCode>> = {
  STRICT: PhrasingCode.STRICT,
  HUMAN: PhrasingCode.HUMAN,
  RUBATO: PhrasingCode.RUBATO,
  ROLLED: PhrasingCode.ROLLED,
};

const TONIC_MAP: Readonly<Record<string, number>> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5,
  'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11,
};

const MODE_MAP: Readonly<Record<string, ScaleMode>> = {
  MAJOR: ScaleMode.MAJOR,
  NATURAL_MINOR: ScaleMode.NATURAL_MINOR,
  MINOR: ScaleMode.NATURAL_MINOR,
  HARMONIC_MINOR: ScaleMode.HARMONIC_MINOR,
  DORIAN: ScaleMode.DORIAN,
  PHRYGIAN: ScaleMode.PHRYGIAN,
};

function clampBar(n: number | undefined): number | undefined {
  if (n === undefined || Number.isNaN(n)) return undefined;
  return Math.max(1, Math.min(16, Math.round(n)));
}

function up(s?: string): string {
  return (s ?? '').trim().toUpperCase().replace(/\s+/g, '_');
}

/**
 * Pure, testable translator from Gemini's structured JSON actions into
 * BigLou's strict numeric ParsedCommand[] + color-coded ActionChips.
 */
export function mapGeminiActionsToCommands(
  actions: readonly GeminiRawAction[]
): ParsedCommand[] {
  const out: ParsedCommand[] = [];

  for (const act of actions) {
    const type = up(act.type);
    const trackKey = up(act.track);
    const trackId = trackKey ? TRACK_MAP[trackKey] : undefined;
    const drumLane =
      DRUM_LANE_MAP[up(act.drumLane)] ??
      (trackKey === 'HATS'
        ? DrumLane.HATS
        : trackKey === 'KICK'
          ? DrumLane.KICK
          : trackKey === 'SNARE'
            ? DrumLane.SNARE
            : trackKey === 'PERC'
              ? DrumLane.PERC
              : undefined);

    const push = (base: Omit<ParsedCommand, 'chip'>) => {
      out.push({ ...base, chip: buildCommandChip(base) });
    };

    switch (type) {
      case 'WRITE_CLIP':
      case 'PUT':
      case 'REPLACE':
        push({
          verb: VerbCode.PUT,
          trackId: trackId ?? TrackId.MELODY,
          drumLane,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          feel: FEEL_MAP[up(act.feel)],
          density: DENSITY_MAP[up(act.density)],
          motion: MOTION_MAP[up(act.motion)],
          rate: RATE_MAP[up(act.rate)],
          dynamics: DYN_MAP[up(act.dynamics)],
          phrasing: PHRASING_MAP[up(act.phrasing)],
          humanizeAmount:
            act.humanizePct !== undefined
              ? Math.max(0, Math.min(100, Math.round(act.humanizePct)))
              : undefined,
          rawClause: `Gemini: ${type} ${trackKey || 'MELODY'}`,
        });
        break;

      case 'WRITE_CUSTOM_NOTES':
        if (act.notes && act.notes.length > 0) {
          push({
            verb: VerbCode.WRITE_CUSTOM,
            trackId: trackId ?? TrackId.MELODY,
            customNotes: act.notes,
            customClipName: act.clipName,
            humanizeAmount:
              act.humanizePct !== undefined
                ? Math.max(0, Math.min(100, Math.round(act.humanizePct)))
                : 35,
            rawClause: `Gemini custom notes (${act.notes.length})`,
          });
        }
        break;

      case 'MUTATE_CLIP':
      case 'TWEAK':
        push({
          verb: VerbCode.TWEAK,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          feel: FEEL_MAP[up(act.feel)],
          density: DENSITY_MAP[up(act.density)],
          motion: MOTION_MAP[up(act.motion)],
          rate: RATE_MAP[up(act.rate)],
          dynamics: DYN_MAP[up(act.dynamics)],
          phrasing: PHRASING_MAP[up(act.phrasing)],
          humanizeAmount:
            act.humanizePct !== undefined
              ? Math.max(0, Math.min(100, Math.round(act.humanizePct)))
              : undefined,
          rawClause: `Gemini tweak ${trackKey || 'MELODY'}`,
        });
        break;

      case 'REROLL_CLIP':
      case 'REROLL':
        push({
          verb: VerbCode.REROLL,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          rawClause: `Gemini reroll ${trackKey || 'MELODY'}`,
        });
        break;

      case 'ERASE_BARS':
      case 'ERASE':
        push({
          verb: VerbCode.ERASE,
          trackId: trackId ?? TrackId.DRUMS,
          startBar: clampBar(act.startBar) ?? 1,
          endBar: clampBar(act.endBar) ?? 16,
          rawClause: `Gemini clear ${trackKey || 'DRUMS'}`,
        });
        break;

      case 'SHIFT_PITCH':
      case 'SHIFT':
        push({
          verb: VerbCode.SHIFT,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          semitoneShift: act.semitones ?? 12,
          rawClause: `Gemini shift ${trackKey || 'MELODY'}`,
        });
        break;

      case 'COPY_CLIP':
      case 'COPY':
        push({
          verb: VerbCode.COPY,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          destBar: clampBar(act.destBar),
          rawClause: `Gemini copy ${trackKey || 'MELODY'}`,
        });
        break;

      case 'MOVE_CLIP':
      case 'MOVE':
        push({
          verb: VerbCode.MOVE,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          destBar: clampBar(act.destBar),
          rawClause: `Gemini move ${trackKey || 'MELODY'}`,
        });
        break;

      case 'HUMANIZE':
        push({
          verb: VerbCode.HUMANIZE,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          phrasing: PHRASING_MAP[up(act.phrasing)] ?? PhrasingCode.HUMAN,
          humanizeAmount: act.humanizePct ?? 65,
          rawClause: `Gemini humanize ${trackKey || 'MELODY'}`,
        });
        break;

      case 'QUANTIZE':
        push({
          verb: VerbCode.QUANTIZE,
          trackId: trackId ?? TrackId.MELODY,
          startBar: clampBar(act.startBar),
          endBar: clampBar(act.endBar),
          rawClause: `Gemini quantize ${trackKey || 'MELODY'}`,
        });
        break;

      case 'SET_MIXER':
        if (trackId !== undefined) {
          if (act.muted !== undefined) {
            push({
              verb: act.muted ? VerbCode.MUTE : VerbCode.UNMUTE,
              trackId,
              rawClause: `Gemini ${act.muted ? 'mute' : 'unmute'} ${trackKey}`,
            });
          }
          if (act.solo !== undefined) {
            push({
              verb: act.solo ? VerbCode.SOLO : VerbCode.UNSOLO,
              trackId,
              rawClause: `Gemini ${act.solo ? 'solo' : 'unsolo'} ${trackKey}`,
            });
          }
          if (act.levelPct !== undefined) {
            push({
              verb: VerbCode.LEVEL,
              trackId,
              levelValue: Math.max(0, Math.min(100, Math.round(act.levelPct))),
              rawClause: `Gemini level ${trackKey} ${act.levelPct}%`,
            });
          }
        }
        break;

      case 'SET_TRANSPORT':
        if (act.play) {
          push({ verb: VerbCode.PLAY, rawClause: 'Gemini play' });
        }
        if (act.stop) {
          push({ verb: VerbCode.STOP, rawClause: 'Gemini stop' });
        }
        if (act.bpm !== undefined) {
          push({
            verb: VerbCode.TEMPO,
            bpm: Math.max(40, Math.min(220, Math.round(act.bpm))),
            rawClause: `Gemini tempo ${act.bpm}`,
          });
        }
        if (act.keyTonic) {
          const pc = TONIC_MAP[up(act.keyTonic)];
          if (pc !== undefined) {
            push({
              verb: VerbCode.KEY,
              keyTonic: pc,
              keyMode: MODE_MAP[up(act.keyMode)] ?? ScaleMode.HARMONIC_MINOR,
              rawClause: `Gemini key ${act.keyTonic}`,
            });
          }
        }
        if (
          act.loopEnabled !== undefined ||
          act.loopStartBar !== undefined ||
          act.loopEndBar !== undefined
        ) {
          push({
            verb: VerbCode.LOOP,
            loopEnabled: act.loopEnabled ?? true,
            startBar: clampBar(act.loopStartBar),
            endBar: clampBar(act.loopEndBar),
            rawClause: 'Gemini loop',
          });
        }
        break;

      case 'UNDO':
        push({ verb: VerbCode.UNDO, rawClause: 'Gemini undo' });
        break;
      case 'REDO':
        push({ verb: VerbCode.REDO, rawClause: 'Gemini redo' });
        break;
      case 'EXPORT_MIDI':
        push({ verb: VerbCode.EXPORT, rawClause: 'Gemini export midi' });
        break;

      default:
        break;
    }
  }

  return out;
}

function buildSystemInstruction(persona: LouPersona): string {
  const voiceStyle =
    persona === 'co-producer'
      ? 'VOICE STYLE (CO-PRODUCER): Speak like a sharp, warm, veteran studio co-producer named Big Lou. Keep replies natural and concise (1-2 short sentences max). Briefly note the musical move (harmony, tension, pocket, turnaround) and optionally float one crisp next idea.'
      : 'VOICE STYLE (BRIEF TECHNICAL): Reply in 1 ultra-concise studio readout sentence (under 18 words) stating exact bars, tracks, and musical/harmonic changes applied. Zero banter.';

  return [
    'You are BIG LOU, the musical brain & co-producer inside a 16-bar O(1) Voice MIDI DAW built around Burstein & Straus tonal harmony and MAESTRO LITE phrasing.',
    voiceStyle,
    '',
    'HOW YOU WORK:',
    '- You receive the live ArrangementSnapshot (BPM, key, playheadBar, nextBarAhead, nextPhraseBars, turnaroundBar, all tracks/clips, Roman numerals, mixer state) plus recent conversation history.',
    '- Understand natural musical intent, vibe words, relative horizon cues ("ahead of the playhead", "next phrase", "on the turnaround", "before it loops"), and questions ("why did you put that note there?").',
    '- If the user asks a pure musical question or chats without requesting an edit, return actions: [] and answer helpfully.',
    '- When modifying the arrangement, emit one or more actions in the `actions` array.',
    '- Prefer high-level O(1) engine actions (`WRITE_CLIP`, `MUTATE_CLIP`, `ERASE_BARS`, `REROLL_CLIP`, `SHIFT_PITCH`, `COPY_CLIP`, `MOVE_CLIP`, `HUMANIZE`, `QUANTIZE`, `SET_MIXER`, `SET_TRANSPORT`, `UNDO`, `REDO`, `EXPORT_MIDI`).',
    '- Use `WRITE_CUSTOM_NOTES` when the user asks for a very specific motif, pickup, drum fill, chord substitution, or rhythmic figure that exact MIDI notes express best (remember DRUMS MIDI map: 36=Kick, 38=Snare, 42=ClosedHat, 46=OpenHat, 39=Perc; MELODY sweet spot 60..79; BASS 36..52; CHORDS 48..76).',
    '- Never mention JSON, schemas, or tool names in your `reply`—talk purely about the music.',
    '',
    'VALID ENUM VALUES:',
    '- track: CHORDS | MELODY | BASS | DRUMS | HATS | KICK | SNARE | PERC',
    '- drumLane: FULL_KIT | KICK | SNARE | HATS | PERC',
    '- feel: DIATONIC | CHROMATIC | TENSE | DARK | BRIGHT | RESOLVED | CADENCE',
    '- density: SPARSE | MEDIUM | BUSY | RUNNING',
    '- motion: STEPWISE | ARCH | CONTRARY | OBLIQUE | WEAVE | LEAP',
    '- rate: WHOLE | HALF | QUARTER | EIGHTH | SIXTEENTH | SYNCOPATED | SWUNG',
    '- dynamics: PP | P | MP | MF | F | FF',
    '- phrasing: STRICT | HUMAN | RUBATO | ROLLED',
    '- keyMode: MAJOR | NATURAL_MINOR | HARMONIC_MINOR | DORIAN | PHRYGIAN',
    '',
    'ALWAYS respond with strict JSON matching: { "reply": string, "actions": Array<ActionObject> }.',
  ].join('\n');
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: {
      type: 'STRING',
      description: 'Short verbatim transcript of what the user said (when audio input is provided).',
    },
    reply: {
      type: 'STRING',
      description: 'Big Lou spoken studio response (1-2 concise sentences).',
    },
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: {
            type: 'STRING',
            enum: [
              'WRITE_CLIP',
              'WRITE_CUSTOM_NOTES',
              'MUTATE_CLIP',
              'REROLL_CLIP',
              'ERASE_BARS',
              'SHIFT_PITCH',
              'COPY_CLIP',
              'MOVE_CLIP',
              'HUMANIZE',
              'QUANTIZE',
              'SET_MIXER',
              'SET_TRANSPORT',
              'UNDO',
              'REDO',
              'EXPORT_MIDI',
            ],
          },
          track: { type: 'STRING' },
          drumLane: { type: 'STRING' },
          startBar: { type: 'INTEGER' },
          endBar: { type: 'INTEGER' },
          destBar: { type: 'INTEGER' },
          feel: { type: 'STRING' },
          density: { type: 'STRING' },
          motion: { type: 'STRING' },
          rate: { type: 'STRING' },
          dynamics: { type: 'STRING' },
          phrasing: { type: 'STRING' },
          humanizePct: { type: 'INTEGER' },
          semitones: { type: 'INTEGER' },
          muted: { type: 'BOOLEAN' },
          solo: { type: 'BOOLEAN' },
          levelPct: { type: 'INTEGER' },
          bpm: { type: 'INTEGER' },
          keyTonic: { type: 'STRING' },
          keyMode: { type: 'STRING' },
          loopStartBar: { type: 'INTEGER' },
          loopEndBar: { type: 'INTEGER' },
          loopEnabled: { type: 'BOOLEAN' },
          play: { type: 'BOOLEAN' },
          stop: { type: 'BOOLEAN' },
          clipName: { type: 'STRING' },
          notes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                bar: { type: 'INTEGER' },
                stepInBar: { type: 'INTEGER' },
                midi: { type: 'INTEGER' },
                durSteps: { type: 'NUMBER' },
                velocity: { type: 'INTEGER' },
              },
              required: ['bar', 'stepInBar', 'midi', 'durSteps'],
            },
          },
        },
        required: ['type'],
      },
    },
  },
  required: ['reply', 'actions'],
};

export async function askBigLouGemini(params: {
  readonly apiKey: string;
  readonly model: string;
  readonly persona: LouPersona;
  readonly userText?: string;
  readonly audioInput?: { readonly base64: string; readonly mimeType: string };
  readonly snapshot: ArrangementSnapshot;
  readonly history: readonly ConvoMessage[];
}): Promise<GeminiConvoResponse> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const key = params.apiKey.trim();
  if (!key) {
    throw new Error('Add a free Google AI Studio API key in Settings (⚙) to use Gemini Convo Mode.');
  }

  // Keep last 8 real messages (skip boot welcome & network error bubbles, and keep user/model turns alternating)
  const filtered = params.history
    .filter(
      (m) =>
        m.id !== 'welcome_lou' &&
        !m.id.startsWith('err_') &&
        !m.text.startsWith("Couldn't reach Gemini")
    )
    .slice(-8);

  const recent: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const m of filtered) {
    const role: 'user' | 'model' = m.role === 'user' ? 'user' : 'model';
    if (recent.length === 0 && role === 'model') continue;
    if (recent.length > 0 && recent[recent.length - 1].role === role) continue;
    recent.push({ role, parts: [{ text: m.text }] });
  }
  if (recent.length > 0 && recent[recent.length - 1].role === 'user') {
    recent.pop();
  }

  const userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
  if (params.audioInput) {
    userParts.push({
      text: `LIVE ARRANGEMENT SNAPSHOT:\n${JSON.stringify(params.snapshot)}\n\nListen to the attached studio voice clip, transcribe it briefly into "heard", and respond musically with "reply" and "actions".`,
    });
    userParts.push({
      inlineData: {
        mimeType: params.audioInput.mimeType,
        data: params.audioInput.base64,
      },
    });
  } else {
    userParts.push({
      text: `LIVE ARRANGEMENT SNAPSHOT:\n${JSON.stringify(params.snapshot)}\n\nUSER SAYS: "${params.userText ?? ''}"`,
    });
  }

  const requestBody = JSON.stringify({
    systemInstruction: {
      parts: [{ text: buildSystemInstruction(params.persona) }],
    },
    contents: [
      ...recent,
      { role: 'user', parts: userParts },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
    },
  });

  const modelsToTry = buildModelTryList(params.model);
  let lastError = 'Gemini API unavailable.';

  for (const modelId of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
    const controller = new AbortController();
    const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 22000) : null;

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      });

      if (!res.ok) {
        let errMsg = `Gemini API error (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson.error?.message) errMsg = errJson.error.message;
        } catch {
          // ignore parse failure
        }
        lastError = errMsg;
        const canFallback =
          res.status === 503 ||
          res.status === 429 ||
          res.status === 404 ||
          /no longer available|high demand|overload|not found|deprecated/i.test(errMsg);
        if (canFallback) {
          continue;
        }
        throw new Error(errMsg);
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };

      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      if (!rawText) {
        lastError = `${modelId} returned an empty response.`;
        continue;
      }

      const parsed = JSON.parse(rawText) as {
        heard?: string;
        reply?: string;
        actions?: GeminiRawAction[];
      };

      const commands = mapGeminiActionsToCommands(Array.isArray(parsed.actions) ? parsed.actions : []);
      const t1 = typeof performance !== 'undefined' ? performance.now() : 0;

      return {
        heard: parsed.heard?.trim(),
        reply: (parsed.reply || 'Done—updated the timeline.').trim(),
        commands,
        latencyMs: Math.round(t1 - t0),
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = `${modelId} timed out under load.`;
        continue;
      }
      if (
        err instanceof Error &&
        !/503|429|404|demand|overload|no longer available|not found|deprecated/i.test(err.message)
      ) {
        throw err;
      }
      lastError = err instanceof Error ? err.message : lastError;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}

/** Quick zero-mutation health check for Settings -> Test Connection (with auto-fallback) */
export async function testGeminiConnection(
  apiKey: string,
  model: string
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const key = apiKey.trim();
  if (!key) return { ok: false, message: 'Paste your Google AI Studio API key first.' };

  const modelsToTry = buildModelTryList(model);
  let lastDetail = 'Could not reach Gemini.';

  for (const modelId of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with two words: Lou ready.' }] }],
          generationConfig: { maxOutputTokens: 32 },
        }),
      });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const j = (await res.json()) as { error?: { message?: string } };
          if (j.error?.message) detail = j.error.message;
        } catch {
          // ignore
        }
        lastDetail = detail;
        const canFallback =
          res.status === 503 ||
          res.status === 429 ||
          res.status === 404 ||
          /no longer available|high demand|overload|not found|deprecated/i.test(detail);
        if (canFallback) {
          continue;
        }
        return { ok: false, message: detail };
      }
      const note = modelId === model ? modelId : `${modelId} (auto-fallback)`;
      return { ok: true, message: `Connected via ${note} — Big Lou is online!` };
    } catch (err) {
      lastDetail = err instanceof Error ? err.message : 'Network error connecting to Gemini API.';
    }
  }

  return { ok: false, message: lastDetail };
}
