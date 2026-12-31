/**
 * BigLou — Standard MIDI File (Format 1, 480 PPQ) Exporter
 *
 * Writes clean, spec-accurate multi-track .mid files preserving exact
 * tempo, key signature, track names, MIDI channels (Ch 1, 2, 3, 10),
 * note velocities, and MAESTRO LITE micro-timing offsets.
 */

import { ArrangementState, NOTE_NAMES, ScaleMode, TRACK_COUNT, TRACK_META } from './types';

const PPQ = 480;
const TICKS_PER_16TH = PPQ / 4; // 120 ticks per 16th note

function writeVarLen(value: number, out: number[]): void {
  let v = Math.max(0, Math.round(value));
  const bytes: number[] = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  for (let i = bytes.length - 1; i >= 0; i--) {
    out.push(bytes[i]);
  }
}

function pushU16(v: number, out: number[]): void {
  out.push((v >>> 8) & 0xff, v & 0xff);
}

function pushU32(v: number, out: number[]): void {
  out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function pushAscii(str: string, out: number[]): void {
  for (let i = 0; i < str.length; i++) {
    out.push(str.charCodeAt(i) & 0x7f);
  }
}

function wrapTrackChunk(eventsBytes: number[]): number[] {
  const chunk: number[] = [];
  pushAscii('MTrk', chunk);
  pushU32(eventsBytes.length, chunk);
  for (let i = 0; i < eventsBytes.length; i++) {
    chunk.push(eventsBytes[i]);
  }
  return chunk;
}

interface RawMidiEvent {
  readonly tick: number;
  readonly order: number; // 0=noteOff before 1=noteOn on ties
  readonly bytes: readonly number[];
}

export function buildStandardMidiFile(state: ArrangementState): Uint8Array {
  const chunks: number[][] = [];
  const msPerTick = 60000 / (state.bpm * PPQ);

  // Track 0: Conductor / Tempo & Key Meta Track
  const meta: number[] = [];
  const trackName = `BigLou ${NOTE_NAMES[state.keyTonic]} ${state.bpm}BPM`;
  meta.push(0x00, 0xff, 0x03, trackName.length);
  pushAscii(trackName, meta);

  // Tempo meta event (microseconds per quarter note)
  const usPerQuarter = Math.round(60_000_000 / state.bpm);
  meta.push(
    0x00, 0xff, 0x51, 0x03,
    (usPerQuarter >>> 16) & 0xff,
    (usPerQuarter >>> 8) & 0xff,
    usPerQuarter & 0xff
  );

  // Time signature 4/4
  meta.push(0x00, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);

  // Key signature (0=major, 1=minor)
  const isMinor = state.keyMode !== ScaleMode.MAJOR ? 1 : 0;
  meta.push(0x00, 0xff, 0x59, 0x02, 0x00, isMinor);

  // End of track
  meta.push(0x00, 0xff, 0x2f, 0x00);
  chunks.push(wrapTrackChunk(meta));

  // Tracks 1..4: CHORDS, MELODY, BASS, DRUMS
  for (let t = 0; t < TRACK_COUNT; t++) {
    const tMeta = TRACK_META[t];
    const chZero = (tMeta.midiChannel - 1) & 0x0f;
    const rawEvents: RawMidiEvent[] = [];

    for (const clip of state.clips) {
      if (clip.trackId !== t) continue;
      for (const n of clip.notes) {
        const offsetTicks = Math.round(n.microOffsetMs / msPerTick);
        const startTick = Math.max(0, Math.round(n.step * TICKS_PER_16TH) + offsetTicks);
        const durTicks = Math.max(24, Math.round(n.durSteps * TICKS_PER_16TH));
        const endTick = startTick + durTicks;
        const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
        const vel = Math.max(1, Math.min(127, Math.round(n.velocity)));

        rawEvents.push({ tick: startTick, order: 1, bytes: [0x90 | chZero, pitch, vel] });
        rawEvents.push({ tick: endTick, order: 0, bytes: [0x80 | chZero, pitch, 0] });
      }
    }

    rawEvents.sort((a, b) => (a.tick !== b.tick ? a.tick - b.tick : a.order - b.order));

    const bytes: number[] = [];
    bytes.push(0x00, 0xff, 0x03, tMeta.name.length);
    pushAscii(tMeta.name, bytes);

    let lastTick = 0;
    for (const ev of rawEvents) {
      const delta = Math.max(0, ev.tick - lastTick);
      writeVarLen(delta, bytes);
      for (let i = 0; i < ev.bytes.length; i++) {
        bytes.push(ev.bytes[i]);
      }
      lastTick = ev.tick;
    }

    bytes.push(0x00, 0xff, 0x2f, 0x00);
    chunks.push(wrapTrackChunk(bytes));
  }

  // SMF Header chunk
  const fileBytes: number[] = [];
  pushAscii('MThd', fileBytes);
  pushU32(6, fileBytes);
  pushU16(1, fileBytes); // Format 1
  pushU16(chunks.length, fileBytes);
  pushU16(PPQ, fileBytes);

  for (const ch of chunks) {
    for (let i = 0; i < ch.length; i++) {
      fileBytes.push(ch[i]);
    }
  }

  return new Uint8Array(fileBytes);
}

export function downloadMidiFile(state: ArrangementState): void {
  const data = buildStandardMidiFile(state);
  const blob = new Blob([data.buffer as ArrayBuffer], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const keyName = NOTE_NAMES[state.keyTonic].replace('#', 's');
  a.href = url;
  a.download = `BigLou_${keyName}_${state.bpm}bpm.mid`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
