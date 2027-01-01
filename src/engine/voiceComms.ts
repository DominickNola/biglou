/**
 * BigLou — Collision-Free Voice Comms Language Parser (v0.1)
 *
 * Enforces strictly disjoint slots:
 *   [VERB] + [TARGET] + [RANGE] + [MODIFIERS]
 *
 * Key collision guards:
 *  - KEY prefix required ("key A minor" never collides with article "a")
 *  - TEMPO / BPM = master clock only; 16th/8th/half/whole = clip rhythm only
 *  - SHIFT = pitch only; MOVE = bar position only; LEVEL = mixer fader only; pp..ff = MIDI velocity only
 *  - Ambiguous words like "drop" or "cut" are never bound to conflicting actions
 *  - Handles common Web Speech API homophones ("bar to" -> "bar 2", "for bars" -> "4 bars")
 */

import { computeUpcomingPhraseRange } from './arrangementSnapshot';
import {
  ActionChip,
  DENSITY_LABELS,
  DensityCode,
  DrumLane,
  DYNAMIC_LABELS,
  DynamicCode,
  FEEL_LABELS,
  FeelCode,
  MOTION_LABELS,
  MotionCode,
  NOTE_NAMES,
  ParsedCommand,
  PHRASING_LABELS,
  PhrasingCode,
  RATE_LABELS,
  RateCode,
  RightDockTab,
  SCALE_MODE_LABELS,
  ScaleMode,
  TrackId,
  VerbCode,
} from './types';

export interface ParseHorizonContext {
  readonly playheadBar?: number;
  readonly loopStartBar?: number;
  readonly loopEndBar?: number;
}

export interface CommandGuideGroup {
  readonly title: string;
  readonly examples: readonly { readonly say: string; readonly does: string }[];
}

export const VOICE_COMMAND_GUIDE: readonly CommandGuideGroup[] = Object.freeze([
  {
    title: 'Transport & Global',
    examples: [
      { say: 'play / stop', does: 'Start or stop the master transport' },
      { say: 'tempo 124', does: 'Set master BPM (40–220)' },
      { say: 'key C minor / key D harmonic minor', does: 'Set master key & scale' },
      { say: 'loop 1 to 8 / loop off', does: 'Set or disable loop bar range' },
    ],
  },
  {
    title: 'Write & Arrange MIDI Clips',
    examples: [
      { say: 'put a sparse 4-bar bass on bar 1', does: 'Generate sparse bass on bars 1–4' },
      { say: 'put a tense chromatic melody on bar 5', does: 'Generate tense melody on bars 5–8' },
      { say: 'put running 16th hats on bars 1 to 8', does: 'Generate running 16th hi-hats on bars 1–8' },
      { say: 'put dark chords on bars 1 to 8', does: 'Generate SATB voice-led dark chords' },
      { say: 'reroll melody / copy bass to bar 9', does: 'New seed variation or duplicate clip' },
      { say: 'erase melody on bars 5 to 8', does: 'Clear clips in range' },
    ],
  },
  {
    title: 'Edit, Phrasing & Mixer',
    examples: [
      { say: 'shift melody up 1 octave', does: 'Transpose pitch (octaves or semitones)' },
      { say: 'move melody to bar 9', does: 'Relocate clip on timeline' },
      { say: 'make melody denser / contrary / rubato', does: 'Mutate modifiers in place' },
      { say: 'humanize melody 70 percent / quantize bass', does: 'Apply or remove MAESTRO LITE feel' },
      { say: 'mute drums / solo bass / level bass 80', does: 'Mixer channel controls' },
      { say: 'show mixer / show log / undo / redo / export midi', does: 'UI view, rollback & SMF export' },
    ],
  },
]);

export const QUICK_TEST_PROMPTS: readonly string[] = Object.freeze([
  'Put a sparse 4-bar bass on bar 1, then put a tense chromatic melody on bar 5, and put running 16th hats on bars 1 to 8',
  'Put dark chords on bars 1 to 8, then shift melody up 1 octave',
  'Reroll melody on bars 5 to 8, then humanize melody 80 percent',
  'Key F harmonic minor, then tempo 128, then put busy syncopated bass on bars 1 to 8',
  'Copy melody to bar 9, then make melody arch and rubato on bars 9 to 12',
]);

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
};

const NOTE_TO_PC: Readonly<Record<string, number>> = {
  c: 0, 'c#': 1, 'c sharp': 1, db: 1, 'd flat': 1,
  d: 2, 'd#': 3, 'd sharp': 3, eb: 3, 'e flat': 3,
  e: 4, fb: 4,
  f: 5, 'f#': 6, 'f sharp': 6, gb: 6, 'g flat': 6,
  g: 7, 'g#': 8, 'g sharp': 8, ab: 8, 'a flat': 8,
  a: 9, 'a#': 10, 'a sharp': 10, bb: 10, 'b flat': 10,
  b: 11, cb: 11,
};

const TRACK_COLORS: readonly ('chords' | 'melody' | 'bass' | 'drums')[] = [
  'chords',
  'melody',
  'bass',
  'drums',
];

const TRACK_NAMES: readonly string[] = ['CHORDS', 'MELODY', 'BASS', 'DRUMS'];

function sanitizeSpeech(raw: string): string {
  let s = raw.toLowerCase().trim();
  // Normalize smart quotes and hyphenated bar phrases ("4-bar" -> "4 bar")
  s = s.replace(/[“”"']/g, '').replace(/(\d+)\s*-\s*bars?\b/g, '$1 bars');
  s = s.replace(/(\d+)\s*-\s*(\d+)/g, '$1 to $2');

  // Speech homophone fixes ONLY in unambiguous bar contexts
  s = s.replace(/\bbar\s+(?:to|too)\b/g, 'bar 2');
  s = s.replace(/\bbar\s+for\b/g, 'bar 4');
  s = s.replace(/\bfor\s+bar\b/g, '4 bar');
  s = s.replace(/\bfor\s+bars\b/g, '4 bars');
  s = s.replace(/\b(?:base|bassline|bass line)\b/g, 'bass');
  s = s.replace(/\b(?:hi-hats|hi hats|hihats|high hats)\b/g, 'hats');
  s = s.replace(/\b(?:16th|sixteenth|sixteenths|16ths)\b/g, 'sixteenth');
  s = s.replace(/\b(?:8th|eighth|eighths|8ths)\b/g, 'eighth');
  s = s.replace(/\b(?:4th|quarter|quarters)\b/g, 'quarter');
  s = s.replace(/\bre-roll\b/g, 'reroll');

  // Convert standalone spoken small numbers ("bar one" -> "bar 1")
  s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)\b/g, (m) =>
    String(WORD_NUMBERS[m] ?? m)
  );
  return s;
}

/**
 * Splits multi-command utterances cleanly at commas, semicolons, "then",
 * or "and <verb>" while keeping "bars 1 to 8" and "tense and dark" intact.
 */
function splitClauses(text: string): string[] {
  const marked = text
    .replace(/\s*[;.]\s*/g, ' | ')
    .replace(/\s*,\s*(?:then|and)?\s*/g, ' | ')
    .replace(/\s+\bthen\b\s+/g, ' | ')
    .replace(
      /\s+\band\s+(?=(?:put|add|write|replace|rewrite|reroll|variation|copy|extend|repeat|erase|clear|delete|shift|transpose|move|slide|make|set|tweak|humanize|quantize|mute|unmute|solo|unsolo|level|volume|tempo|bpm|key|loop|play|stop|undo|redo|export|show|running|sparse|tense|dark|bright|chords|melody|bass|drums|kick|snare|hats|perc)\b)/g,
      ' | '
    );

  return marked
    .split('|')
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

function detectTarget(clause: string): { trackId?: TrackId; drumLane?: DrumLane } {
  if (/\b(?:chords?|harmony|pad|satb|progression|track\s*1)\b/.test(clause)) {
    return { trackId: TrackId.CHORDS };
  }
  if (/\b(?:melody|melodic|lead|topline|line|track\s*2)\b/.test(clause)) {
    return { trackId: TrackId.MELODY };
  }
  if (/\b(?:bass|303|sub|track\s*3)\b/.test(clause)) {
    return { trackId: TrackId.BASS };
  }
  if (/\b(?:hats?)\b/.test(clause)) {
    return { trackId: TrackId.DRUMS, drumLane: DrumLane.HATS };
  }
  if (/\b(?:kick|kicks)\b/.test(clause)) {
    return { trackId: TrackId.DRUMS, drumLane: DrumLane.KICK };
  }
  if (/\b(?:snare|snares|clap)\b/.test(clause)) {
    return { trackId: TrackId.DRUMS, drumLane: DrumLane.SNARE };
  }
  if (/\b(?:perc|percussion|rim|shaker)\b/.test(clause)) {
    return { trackId: TrackId.DRUMS, drumLane: DrumLane.PERC };
  }
  if (/\b(?:drums?|kit|beat|track\s*4)\b/.test(clause)) {
    return { trackId: TrackId.DRUMS, drumLane: DrumLane.FULL_KIT };
  }
  return {};
}

function detectVerb(clause: string, hasTarget: boolean): VerbCode {
  // Safety & view & transport first (strictly disjoint words)
  if (/^\s*(?:undo|back)\b/.test(clause)) return VerbCode.UNDO;
  if (/^\s*redo\b/.test(clause)) return VerbCode.REDO;
  if (/\bexport\b/.test(clause)) return VerbCode.EXPORT;
  if (/\b(?:show|open|view)\s+(?:mixer|log|convo|chat)\b/.test(clause)) return VerbCode.VIEW;
  if (/^\s*(?:play|start)\b/.test(clause) && !hasTarget) return VerbCode.PLAY;
  if (/^\s*(?:stop|pause)\b/.test(clause) && !hasTarget) return VerbCode.STOP;
  if (/\b(?:tempo|bpm)\b/.test(clause)) return VerbCode.TEMPO;
  if (/\bkey\s+(?:[a-g](?:#|b|\s+sharp|\s+flat)?)\b/.test(clause)) return VerbCode.KEY;
  if (/\bloop\b/.test(clause)) return VerbCode.LOOP;

  // Mixer channel controls
  if (/\bunmute\b/.test(clause)) return VerbCode.UNMUTE;
  if (/\bmute\b/.test(clause)) return VerbCode.MUTE;
  if (/\bunsolo\b/.test(clause)) return VerbCode.UNSOLO;
  if (/\bsolo\b/.test(clause)) return VerbCode.SOLO;
  if (/\b(?:level|volume)\b/.test(clause)) return VerbCode.LEVEL;

  // Existing-clip surgery
  if (/\b(?:shift|transpose)\b/.test(clause)) return VerbCode.SHIFT;
  if (/\b(?:move|slide)\b/.test(clause)) return VerbCode.MOVE;
  if (/\b(?:humanize|phrasing)\b/.test(clause)) return VerbCode.HUMANIZE;
  if (/\b(?:quantize|snap)\b/.test(clause)) return VerbCode.QUANTIZE;
  if (/\b(?:reroll|variation|again|regenerate)\b/.test(clause)) return VerbCode.REROLL;
  if (/\b(?:copy|extend|repeat|duplicate)\b/.test(clause)) return VerbCode.COPY;
  if (/\b(?:erase|clear|delete|remove)\b/.test(clause)) return VerbCode.ERASE;
  if (/\b(?:replace|rewrite)\b/.test(clause)) return VerbCode.REPLACE;
  if (/\b(?:tweak|make|set)\b/.test(clause)) return VerbCode.TWEAK;
  if (/\b(?:put|add|write|create|generate)\b/.test(clause)) return VerbCode.PUT;

  // Implicit PUT if user chained e.g. "...and running hats on bar 1"
  if (hasTarget) return VerbCode.PUT;
  return VerbCode.NONE;
}

function detectRange(
  clause: string,
  ctx?: ParseHorizonContext
): { startBar?: number; endBar?: number; destBar?: number } {
  const playheadBar = ctx?.playheadBar ?? 1;
  const loopStartBar = ctx?.loopStartBar ?? 1;
  const loopEndBar = ctx?.loopEndBar ?? 16;

  // Explicit destination for COPY/MOVE: "...to bar 9"
  const destMatch = clause.match(/\bto\s+bar\s+(\d+)\b/);
  const destBar = destMatch ? clampBar(parseInt(destMatch[1], 10)) : undefined;

  // Relative horizon conducting phrases ("next bar", "next 4 bars", "next phrase", "on the turnaround")
  if (/\b(?:on\s+the\s+turnaround|turnaround|last\s+bar)\b/.test(clause)) {
    return { startBar: loopEndBar, endBar: loopEndBar, destBar };
  }
  const nextNBars = clause.match(/\bnext\s+(\d+)\s+bars?\b/);
  if (nextNBars) {
    const len = Math.max(1, Math.min(16, parseInt(nextNBars[1], 10)));
    const [startBar, endBar] = computeUpcomingPhraseRange(playheadBar, loopStartBar, loopEndBar, len);
    return { startBar, endBar, destBar };
  }
  if (/\bnext\s+phrase\b/.test(clause)) {
    const [startBar, endBar] = computeUpcomingPhraseRange(playheadBar, loopStartBar, loopEndBar, 4);
    return { startBar, endBar, destBar };
  }
  if (/\bnext\s+bar\b/.test(clause)) {
    const nextBar = playheadBar >= loopEndBar ? loopStartBar : clampBar(playheadBar + 1);
    return { startBar: nextBar, endBar: nextBar, destBar };
  }

  // Explicit span: "bars 5 to 8" or "bar 1 to 4" or "bars 1 through 8"
  const spanMatch = clause.match(/\bbars?\s+(\d+)\s+(?:to|through|thru)\s+(\d+)\b/);
  if (spanMatch) {
    const a = clampBar(parseInt(spanMatch[1], 10));
    const b = clampBar(parseInt(spanMatch[2], 10));
    return { startBar: Math.min(a, b), endBar: Math.max(a, b), destBar };
  }

  // Length + start: "4 bar(s) ... on bar 1"
  const lenMatch = clause.match(/\b(\d+)\s+bars?\b/);
  const onBarMatch = clause.match(/\b(?:on|at|from)\s+bar\s+(\d+)\b/);
  if (onBarMatch) {
    const start = clampBar(parseInt(onBarMatch[1], 10));
    const length = lenMatch ? Math.max(1, Math.min(16, parseInt(lenMatch[1], 10))) : 4;
    return { startBar: start, endBar: clampBar(start + length - 1), destBar };
  }

  // Standalone "bar 5" (not preceded by "to ")
  const singleBar = clause.match(/(?<!\bto\s)\bbar\s+(\d+)\b/);
  if (singleBar) {
    const start = clampBar(parseInt(singleBar[1], 10));
    const length = lenMatch ? Math.max(1, Math.min(16, parseInt(lenMatch[1], 10))) : 4;
    return { startBar: start, endBar: clampBar(start + length - 1), destBar };
  }

  // Loop syntax without "bar" word: "loop 1 to 8"
  const loopSpan = clause.match(/\bloop\s+(\d+)\s+(?:to|through)\s+(\d+)\b/);
  if (loopSpan) {
    const a = clampBar(parseInt(loopSpan[1], 10));
    const b = clampBar(parseInt(loopSpan[2], 10));
    return { startBar: Math.min(a, b), endBar: Math.max(a, b) };
  }

  return { destBar };
}

function clampBar(n: number): number {
  return Math.max(1, Math.min(16, n));
}

function detectModifiers(clause: string): {
  feel?: FeelCode;
  density?: DensityCode;
  motion?: MotionCode;
  rate?: RateCode;
  dynamics?: DynamicCode;
  phrasing?: PhrasingCode;
  humanizeAmount?: number;
} {
  let feel: FeelCode | undefined;
  if (/\b(?:tense|tension|friction)\b/.test(clause)) feel = FeelCode.TENSE;
  else if (/\bchromatic\b/.test(clause)) feel = FeelCode.CHROMATIC;
  else if (/\bdark\b/.test(clause)) feel = FeelCode.DARK;
  else if (/\bbright\b/.test(clause)) feel = FeelCode.BRIGHT;
  else if (/\b(?:resolved|resolve)\b/.test(clause)) feel = FeelCode.RESOLVED;
  else if (/\bcadence\b/.test(clause)) feel = FeelCode.CADENCE;
  else if (/\bdiatonic\b/.test(clause)) feel = FeelCode.DIATONIC;

  let density: DensityCode | undefined;
  if (/\b(?:sparse|minimal|simple|lighter)\b/.test(clause)) density = DensityCode.SPARSE;
  else if (/\b(?:running|driving|constant)\b/.test(clause)) density = DensityCode.RUNNING;
  else if (/\b(?:busy|dense|denser|active)\b/.test(clause)) density = DensityCode.BUSY;
  else if (/\b(?:medium|balanced)\b/.test(clause)) density = DensityCode.MEDIUM;

  let motion: MotionCode | undefined;
  if (/\bcontrary\b/.test(clause)) motion = MotionCode.CONTRARY;
  else if (/\barch\b/.test(clause)) motion = MotionCode.ARCH;
  else if (/\boblique\b/.test(clause)) motion = MotionCode.OBLIQUE;
  else if (/\bweave\b/.test(clause)) motion = MotionCode.WEAVE;
  else if (/\b(?:leap|leaping|skip)\b/.test(clause)) motion = MotionCode.LEAP;
  else if (/\bstepwise\b/.test(clause)) motion = MotionCode.STEPWISE;

  let rate: RateCode | undefined;
  if (/\bsixteenth\b/.test(clause)) rate = RateCode.SIXTEENTH;
  else if (/\beighth\b/.test(clause)) rate = RateCode.EIGHTH;
  else if (/\bquarter\b/.test(clause)) rate = RateCode.QUARTER;
  else if (/\bhalf\b/.test(clause)) rate = RateCode.HALF;
  else if (/\bwhole\b/.test(clause)) rate = RateCode.WHOLE;
  else if (/\bsyncopated\b/.test(clause)) rate = RateCode.SYNCOPATED;
  else if (/\b(?:swung|swing)\b/.test(clause)) rate = RateCode.SWUNG;

  let dynamics: DynamicCode | undefined;
  if (/\b(?:pp|pianissimo|whisper)\b/.test(clause)) dynamics = DynamicCode.PP;
  else if (/\b(?:ff|fortissimo|hard)\b/.test(clause)) dynamics = DynamicCode.FF;
  else if (/\b(?:mp|mezzo piano)\b/.test(clause)) dynamics = DynamicCode.MP;
  else if (/\b(?:mf|mezzo forte)\b/.test(clause)) dynamics = DynamicCode.MF;
  else if (/\b(?:soft|piano)\b/.test(clause)) dynamics = DynamicCode.P;
  else if (/\b(?:strong|forte)\b/.test(clause)) dynamics = DynamicCode.F;

  let phrasing: PhrasingCode | undefined;
  if (/\brubato\b/.test(clause)) phrasing = PhrasingCode.RUBATO;
  else if (/\brolled\b/.test(clause)) phrasing = PhrasingCode.ROLLED;
  else if (/\b(?:strict|grid)\b/.test(clause)) phrasing = PhrasingCode.STRICT;
  else if (/\b(?:human|humanize|expressive)\b/.test(clause)) phrasing = PhrasingCode.HUMAN;

  let humanizeAmount: number | undefined;
  const pctMatch = clause.match(/\b(\d{1,3})\s*(?:%|percent)\b/);
  if (pctMatch) {
    humanizeAmount = Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)));
  }

  return { feel, density, motion, rate, dynamics, phrasing, humanizeAmount };
}

export function buildCommandChip(cmd: Omit<ParsedCommand, 'chip'>): ActionChip {
  const colorToken =
    cmd.trackId !== undefined ? TRACK_COLORS[cmd.trackId] : 'system';

  const verbNames: Record<VerbCode, string> = {
    [VerbCode.NONE]: 'NOOP',
    [VerbCode.PLAY]: 'PLAY',
    [VerbCode.STOP]: 'STOP',
    [VerbCode.LOOP]: 'LOOP',
    [VerbCode.TEMPO]: 'TEMPO',
    [VerbCode.KEY]: 'KEY',
    [VerbCode.PUT]: 'PUT',
    [VerbCode.REPLACE]: 'REPLACE',
    [VerbCode.REROLL]: 'REROLL',
    [VerbCode.COPY]: 'COPY',
    [VerbCode.ERASE]: 'ERASE',
    [VerbCode.SHIFT]: 'SHIFT',
    [VerbCode.MOVE]: 'MOVE',
    [VerbCode.TWEAK]: 'TWEAK',
    [VerbCode.HUMANIZE]: 'HUMANIZE',
    [VerbCode.QUANTIZE]: 'QUANTIZE',
    [VerbCode.MUTE]: 'MUTE',
    [VerbCode.UNMUTE]: 'UNMUTE',
    [VerbCode.SOLO]: 'SOLO',
    [VerbCode.UNSOLO]: 'UNSOLO',
    [VerbCode.LEVEL]: 'LEVEL',
    [VerbCode.UNDO]: 'UNDO',
    [VerbCode.REDO]: 'REDO',
    [VerbCode.EXPORT]: 'EXPORT',
    [VerbCode.VIEW]: 'VIEW',
    [VerbCode.WRITE_CUSTOM]: 'CUSTOM',
  };

  let targetLabel = '';
  if (cmd.verb === VerbCode.TEMPO && cmd.bpm !== undefined) {
    targetLabel = `${cmd.bpm} BPM`;
  } else if (cmd.verb === VerbCode.KEY && cmd.keyTonic !== undefined) {
    targetLabel = `${NOTE_NAMES[cmd.keyTonic]} ${SCALE_MODE_LABELS[cmd.keyMode ?? ScaleMode.NATURAL_MINOR]}`;
  } else if (cmd.verb === VerbCode.LOOP) {
    targetLabel = cmd.loopEnabled === false ? 'OFF' : `${cmd.startBar ?? 1}–${cmd.endBar ?? 16}`;
  } else if (cmd.verb === VerbCode.VIEW) {
    targetLabel = (cmd.viewTarget ?? 'mixer').toUpperCase();
  } else if (cmd.verb === VerbCode.EXPORT) {
    targetLabel = 'MIDI';
  } else if (cmd.trackId !== undefined) {
    if (cmd.trackId === TrackId.DRUMS && cmd.drumLane === DrumLane.HATS) targetLabel = 'HATS';
    else if (cmd.trackId === TrackId.DRUMS && cmd.drumLane === DrumLane.KICK) targetLabel = 'KICK';
    else if (cmd.trackId === TrackId.DRUMS && cmd.drumLane === DrumLane.SNARE) targetLabel = 'SNARE';
    else if (cmd.trackId === TrackId.DRUMS && cmd.drumLane === DrumLane.PERC) targetLabel = 'PERC';
    else targetLabel = TRACK_NAMES[cmd.trackId];
  }

  let rangeLabel: string | undefined;
  if (cmd.startBar !== undefined && cmd.endBar !== undefined && cmd.verb !== VerbCode.LOOP) {
    rangeLabel = `BARS ${cmd.startBar}–${cmd.endBar}`;
  } else if (cmd.destBar !== undefined) {
    rangeLabel = `→ BAR ${cmd.destBar}`;
  }

  const mods: string[] = [];
  if (cmd.density !== undefined) mods.push(DENSITY_LABELS[cmd.density]);
  if (cmd.feel !== undefined) mods.push(FEEL_LABELS[cmd.feel]);
  if (cmd.motion !== undefined) mods.push(MOTION_LABELS[cmd.motion]);
  if (cmd.rate !== undefined) mods.push(RATE_LABELS[cmd.rate]);
  if (cmd.dynamics !== undefined) mods.push(DYNAMIC_LABELS[cmd.dynamics]);
  if (cmd.phrasing !== undefined) mods.push(PHRASING_LABELS[cmd.phrasing]);
  if (cmd.humanizeAmount !== undefined) mods.push(`${cmd.humanizeAmount}%`);
  if (cmd.semitoneShift !== undefined) {
    mods.push(cmd.semitoneShift > 0 ? `+${cmd.semitoneShift} ST` : `${cmd.semitoneShift} ST`);
  }
  if (cmd.levelValue !== undefined) mods.push(`${cmd.levelValue}%`);
  if (cmd.levelDelta !== undefined) mods.push(cmd.levelDelta > 0 ? '+LEVEL' : '-LEVEL');
  if (cmd.customNotes && cmd.customNotes.length > 0) {
    mods.push(`${cmd.customNotes.length} NOTES`);
  }

  return {
    verbLabel: verbNames[cmd.verb],
    targetLabel,
    rangeLabel,
    modLabel: mods.length > 0 ? mods.join(' ') : undefined,
    colorToken,
  };
}

/**
 * Parses an utterance into an ordered array of collision-free ParsedCommands.
 */
export function parseVoiceUtterance(
  rawText: string,
  ctx?: ParseHorizonContext
): ParsedCommand[] {
  const sanitized = sanitizeSpeech(rawText);
  if (!sanitized) return [];

  const clauses = splitClauses(sanitized);
  const results: ParsedCommand[] = [];
  let lastTrack: TrackId | undefined;

  for (const clause of clauses) {
    const target = detectTarget(clause);
    const hasTarget = target.trackId !== undefined;
    const verb = detectVerb(clause, hasTarget);
    if (verb === VerbCode.NONE) continue;

    const range = detectRange(clause, ctx);
    const mods = detectModifiers(clause);

    const trackId = target.trackId ?? (needsTrack(verb) ? lastTrack : undefined);
    if (trackId !== undefined) lastTrack = trackId;

    let bpm: number | undefined;
    if (verb === VerbCode.TEMPO) {
      const m = clause.match(/\b(\d{2,3})\b/);
      if (m) bpm = Math.max(40, Math.min(220, parseInt(m[1], 10)));
    }

    let keyTonic: number | undefined;
    let keyMode: ScaleMode | undefined;
    if (verb === VerbCode.KEY) {
      const km = clause.match(/\bkey\s+([a-g](?:#|b|\s+sharp|\s+flat)?)\s*(harmonic\s+minor|natural\s+minor|minor|major|dorian|phrygian)?\b/);
      if (km) {
        const noteStr = km[1].trim().replace(/\s+/g, ' ');
        keyTonic = NOTE_TO_PC[noteStr] ?? 0;
        const modeStr = (km[2] ?? 'minor').trim();
        if (modeStr.includes('harmonic')) keyMode = ScaleMode.HARMONIC_MINOR;
        else if (modeStr.includes('major')) keyMode = ScaleMode.MAJOR;
        else if (modeStr.includes('dorian')) keyMode = ScaleMode.DORIAN;
        else if (modeStr.includes('phrygian')) keyMode = ScaleMode.PHRYGIAN;
        else keyMode = ScaleMode.NATURAL_MINOR;
      }
    }

    let loopEnabled: boolean | undefined;
    if (verb === VerbCode.LOOP) {
      loopEnabled = !/\boff\b/.test(clause);
    }

    let semitoneShift: number | undefined;
    if (verb === VerbCode.SHIFT) {
      const dir = /\bdown\b/.test(clause) ? -1 : 1;
      const octMatch = clause.match(/\b(\d+)\s*octaves?\b/);
      const stMatch = clause.match(/\b(\d+)\s*(?:semitones?|steps?|half\s+steps?)\b/);
      if (octMatch) semitoneShift = dir * parseInt(octMatch[1], 10) * 12;
      else if (stMatch) semitoneShift = dir * parseInt(stMatch[1], 10);
      else semitoneShift = dir * 12; // default 1 octave
    }

    let levelValue: number | undefined;
    let levelDelta: number | undefined;
    if (verb === VerbCode.LEVEL) {
      const numMatch = clause.match(/\b(\d{1,3})\b/);
      if (numMatch) levelValue = Math.max(0, Math.min(100, parseInt(numMatch[1], 10)));
      else if (/\b(?:down|softer|lower|quieter)\b/.test(clause)) levelDelta = -15;
      else if (/\b(?:up|louder|higher)\b/.test(clause)) levelDelta = 15;
    }

    let viewTarget: RightDockTab | undefined;
    if (verb === VerbCode.VIEW) {
      if (/\b(?:convo|chat)\b/.test(clause)) viewTarget = 'convo';
      else if (/\blog\b/.test(clause)) viewTarget = 'log';
      else viewTarget = 'mixer';
    }

    const baseCmd: Omit<ParsedCommand, 'chip'> = {
      verb,
      trackId,
      drumLane: target.drumLane,
      startBar: range.startBar,
      endBar: range.endBar,
      destBar: range.destBar,
      bpm,
      keyTonic,
      keyMode,
      feel: mods.feel,
      density: mods.density,
      motion: mods.motion,
      rate: mods.rate,
      dynamics: mods.dynamics,
      phrasing: mods.phrasing,
      humanizeAmount: mods.humanizeAmount,
      semitoneShift,
      levelValue,
      levelDelta,
      loopEnabled,
      viewTarget,
      rawClause: clause,
    };

    results.push({
      ...baseCmd,
      chip: buildCommandChip(baseCmd),
    });
  }

  return results;
}

/**
 * Hybrid Fast-Path detector: returns true ONLY for ultra-short, unmistakable
 * reflex commands (play, stop, undo, redo, mute/solo a track, export midi)
 * so they execute in <1ms locally even when Gemini Convo Mode is active.
 */
export function isInstantReflexCommand(rawText: string): boolean {
  const s = rawText.toLowerCase().trim().replace(/[.!?]+$/g, '');
  if (!s || s.split(/\s+/).length > 3) return false;
  return /^(?:play|start|stop|pause|undo|redo|export\s+midi|(?:mute|unmute|solo|unsolo)\s+(?:chords?|melody|bass|drums?|hats?))$/.test(
    s
  );
}

function needsTrack(verb: VerbCode): boolean {
  return (
    verb === VerbCode.PUT ||
    verb === VerbCode.REPLACE ||
    verb === VerbCode.REROLL ||
    verb === VerbCode.COPY ||
    verb === VerbCode.ERASE ||
    verb === VerbCode.SHIFT ||
    verb === VerbCode.MOVE ||
    verb === VerbCode.TWEAK ||
    verb === VerbCode.HUMANIZE ||
    verb === VerbCode.QUANTIZE ||
    verb === VerbCode.MUTE ||
    verb === VerbCode.UNMUTE ||
    verb === VerbCode.SOLO ||
    verb === VerbCode.UNSOLO ||
    verb === VerbCode.LEVEL
  );
}
