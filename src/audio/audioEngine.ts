/**
 * BigLou — Drift-Free Web Audio Lookahead Scheduler & Studio Synth Engine
 *
 * Reads ONLY from the lock-free DoubleBufferSchedule active slot in strict O(1)
 * per 16th-note step. Features:
 *  - Warm analog poly pad (CHORDS)
 *  - Expressive velocity-sensitive lead/EP synth (MELODY)
 *  - Punchy resonant 303/sub bass synth (BASS)
 *  - Crisp synthesized drum kit: Kick, Snare, Closed/Open Hats, Perc (DRUMS)
 *  - Per-track Gain + StereoPanner + AnalyserNode for live mixer LED metering
 *  - iOS / iPad Safari AudioContext auto-unlock on first user gesture
 */

import { DoubleBufferSchedule, FlagU8, ParamF32 } from '../engine/scheduleBuffer';
import { STEPS_PER_BAR, TRACK_COUNT, TRACK_META, TrackId } from '../engine/types';
import { WebMidiBus } from './webMidiOut';

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.11;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface TrackAudioBus {
  readonly gain: GainNode;
  readonly pan: StereoPannerNode;
  readonly analyser: AnalyserNode;
  readonly meterBuf: Float32Array;
}

export class BigLouAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private masterBuf = new Float32Array(256);
  private trackBuses: TrackAudioBus[] = [];
  private noiseBuffer: AudioBuffer | null = null;

  private isPlaying = false;
  private timerId: number | null = null;
  private currentStep = 0; // 0..255
  private nextNoteTime = 0;
  private onStepCallback: ((step: number) => void) | null = null;

  constructor(
    private readonly schedule: DoubleBufferSchedule,
    private readonly midiBus: WebMidiBus
  ) {}

  /** Safe lazy AudioContext init & iPad Safari unlock */
  public async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;

      this.masterAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser.fftSize = 256;
      this.masterBuf = new Float32Array(this.masterAnalyser.fftSize);

      this.masterGain.connect(comp);
      comp.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.ctx.destination);

      this.trackBuses = [];
      for (let t = 0; t < TRACK_COUNT; t++) {
        const gain = this.ctx.createGain();
        const pan = this.ctx.createStereoPanner();
        const analyser = this.ctx.createAnalyser();
        analyser.fftSize = 256;
        gain.connect(pan);
        pan.connect(analyser);
        analyser.connect(this.masterGain);
        this.trackBuses.push({
          gain,
          pan,
          analyser,
          meterBuf: new Float32Array(analyser.fftSize),
        });
      }

      // Precompute 1-second white noise buffer for snare/hats
      const sr = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, sr, sr);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < sr; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.syncMixerNodes();
    return this.ctx;
  }

  public setOnStep(cb: (step: number) => void): void {
    this.onStepCallback = cb;
  }

  public syncMixerNodes(): void {
    if (!this.ctx || !this.masterGain || this.trackBuses.length === 0) return;
    const slot = this.schedule.getActiveSlot();
    const now = this.ctx.currentTime;

    const masterVol = slot.flagsU8[FlagU8.MASTER_MUTED] ? 0 : slot.paramsF32[ParamF32.MASTER_VOL];
    this.masterGain.gain.setTargetAtTime(masterVol, now, 0.015);

    const volIndices = [ParamF32.VOL_CHORDS, ParamF32.VOL_MELODY, ParamF32.VOL_BASS, ParamF32.VOL_DRUMS];
    const panIndices = [ParamF32.PAN_CHORDS, ParamF32.PAN_MELODY, ParamF32.PAN_BASS, ParamF32.PAN_DRUMS];

    for (let t = 0; t < TRACK_COUNT; t++) {
      const audible = DoubleBufferSchedule.isTrackAudible(slot, t as TrackId);
      const vol = audible ? slot.paramsF32[volIndices[t]] : 0;
      const pan = slot.paramsF32[panIndices[t]];
      this.trackBuses[t].gain.gain.setTargetAtTime(vol, now, 0.015);
      this.trackBuses[t].pan.pan.setTargetAtTime(pan, now, 0.015);
    }
  }

  public async play(startStep?: number): Promise<void> {
    const ctx = await this.ensureContext();
    if (this.isPlaying) return;

    const slot = this.schedule.getActiveSlot();
    const loopStartStep = (slot.flagsU8[FlagU8.LOOP_START_BAR] - 1) * STEPS_PER_BAR;
    this.currentStep = startStep !== undefined ? startStep : loopStartStep;
    this.nextNoteTime = ctx.currentTime + 0.04;
    this.isPlaying = true;

    this.timerId = window.setInterval(() => this.schedulerTick(), LOOKAHEAD_MS);
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.midiBus.panic();
  }

  public seekStep(step: number): void {
    this.currentStep = Math.max(0, Math.min(255, Math.floor(step)));
    if (this.onStepCallback) this.onStepCallback(this.currentStep);
  }

  public getPlaying(): boolean {
    return this.isPlaying;
  }

  /** Reads instantaneous normalized peak levels (0..1) for 4 tracks + master */
  public readMeters(): [number, number, number, number, number] {
    if (!this.ctx || !this.masterAnalyser || !this.isPlaying) {
      return [0, 0, 0, 0, 0];
    }
    const levels: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    for (let t = 0; t < TRACK_COUNT; t++) {
      const bus = this.trackBuses[t];
      bus.analyser.getFloatTimeDomainData(bus.meterBuf as Float32Array<ArrayBuffer>);
      let peak = 0;
      for (let i = 0; i < bus.meterBuf.length; i++) {
        const a = Math.abs(bus.meterBuf[i]);
        if (a > peak) peak = a;
      }
      levels[t] = Math.min(1, peak * 2.2);
    }

    this.masterAnalyser.getFloatTimeDomainData(this.masterBuf as Float32Array<ArrayBuffer>);
    let mPeak = 0;
    for (let i = 0; i < this.masterBuf.length; i++) {
      const a = Math.abs(this.masterBuf[i]);
      if (a > mPeak) mPeak = a;
    }
    levels[4] = Math.min(1, mPeak * 2.0);
    return levels;
  }

  private schedulerTick(): void {
    if (!this.ctx || !this.isPlaying) return;
    this.syncMixerNodes();
    const slot = this.schedule.getActiveSlot();
    const bpm = Math.max(40, slot.paramsF32[ParamF32.BPM] || 124);
    const secPer16th = 60 / bpm / 4;

    while (this.nextNoteTime < this.ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      const stepToPlay = this.currentStep;
      const schedTime = this.nextNoteTime;

      this.scheduleStepEvents(slot, stepToPlay, schedTime, secPer16th);

      // Update UI playhead smoothly close to audio trigger time
      const uiDelayMs = Math.max(0, (schedTime - this.ctx.currentTime) * 1000);
      if (this.onStepCallback) {
        const cb = this.onStepCallback;
        window.setTimeout(() => {
          if (this.isPlaying) cb(stepToPlay);
        }, uiDelayMs);
      }

      // Advance step respecting loop bounds
      const loopOn = slot.flagsU8[FlagU8.LOOP_ENABLED] === 1;
      const loopStartStep = (slot.flagsU8[FlagU8.LOOP_START_BAR] - 1) * STEPS_PER_BAR;
      const loopEndStep = slot.flagsU8[FlagU8.LOOP_END_BAR] * STEPS_PER_BAR; // exclusive

      this.currentStep += 1;
      if (loopOn && this.currentStep >= loopEndStep) {
        this.currentStep = loopStartStep;
      } else if (this.currentStep >= 256) {
        this.currentStep = 0;
      }

      this.nextNoteTime += secPer16th;
    }
  }

  private scheduleStepEvents(
    slot: ReturnType<DoubleBufferSchedule['getActiveSlot']>,
    step: number,
    baseTime: number,
    secPer16th: number
  ): void {
    if (!this.ctx) return;

    for (let t = 0; t < TRACK_COUNT; t++) {
      const events = slot.stepGrid[t][step];
      if (!events || events.length === 0) continue;
      if (!DoubleBufferSchedule.isTrackAudible(slot, t as TrackId)) continue;

      const midiCh = TRACK_META[t].midiChannel;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const when = Math.max(this.ctx.currentTime + 0.005, baseTime + ev.microOffsetMs / 1000);
        const durSec = Math.max(0.04, ev.durSteps * secPer16th);
        const velNorm = Math.max(0.08, Math.min(1, ev.velocity / 127));

        if (t === TrackId.CHORDS) {
          this.triggerChordVoice(when, ev.midi, velNorm, durSec);
        } else if (t === TrackId.MELODY) {
          this.triggerMelodyVoice(when, ev.midi, velNorm, durSec);
        } else if (t === TrackId.BASS) {
          this.triggerBassVoice(when, ev.midi, velNorm, durSec);
        } else if (t === TrackId.DRUMS) {
          this.triggerDrumVoice(when, ev.midi, velNorm);
        }

        // Parallel Web MIDI Out
        if (this.midiBus.isConnected()) {
          const delayMs = (when - this.ctx.currentTime) * 1000;
          this.midiBus.scheduleNote(midiCh, ev.midi, ev.velocity, delayMs, durSec * 1000);
        }
      }
    }
  }

  private triggerChordVoice(when: number, midi: number, vel: number, dur: number): void {
    if (!this.ctx) return;
    const bus = this.trackBuses[TrackId.CHORDS];
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    const f = midiToFreq(midi);
    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(f, when);
    osc2.frequency.setValueAtTime(f * 1.003, when);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900 + vel * 1200, when);
    filter.Q.value = 1.2;

    const peak = vel * 0.14;
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.035);
    env.gain.exponentialRampToValueAtTime(peak * 0.7, when + Math.max(0.08, dur * 0.7));
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.18);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(env);
    env.connect(bus.gain);

    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.22);
    osc2.stop(when + dur + 0.22);
  }

  private triggerMelodyVoice(when: number, midi: number, vel: number, dur: number): void {
    if (!this.ctx) return;
    const bus = this.trackBuses[TrackId.MELODY];
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    const f = midiToFreq(midi);
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(f, when);
    osc2.frequency.setValueAtTime(f * 2, when); // subtle harmonic shimmer

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600 * vel + 600, when);
    filter.frequency.exponentialRampToValueAtTime(750, when + Math.min(dur, 0.35));
    filter.Q.value = 2.4;

    const peak = vel * 0.22;
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.01);
    env.gain.exponentialRampToValueAtTime(peak * 0.45, when + Math.max(0.06, dur * 0.65));
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.08);

    const shimmerGain = this.ctx.createGain();
    shimmerGain.gain.value = 0.22;

    osc1.connect(filter);
    osc2.connect(shimmerGain);
    shimmerGain.connect(filter);
    filter.connect(env);
    env.connect(bus.gain);

    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.12);
    osc2.stop(when + dur + 0.12);
  }

  private triggerBassVoice(when: number, midi: number, vel: number, dur: number): void {
    if (!this.ctx) return;
    const bus = this.trackBuses[TrackId.BASS];
    const saw = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    const f = midiToFreq(midi);
    saw.type = 'sawtooth';
    sub.type = 'sine';
    saw.frequency.setValueAtTime(f, when);
    sub.frequency.setValueAtTime(f, when);

    // Classic 303 resonant lowpass sweep
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400 * vel + 260, when);
    filter.frequency.exponentialRampToValueAtTime(180, when + Math.min(dur, 0.24));
    filter.Q.value = 5.5;

    const peak = vel * 0.36;
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.006);
    env.gain.exponentialRampToValueAtTime(peak * 0.65, when + Math.max(0.05, dur * 0.75));
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.05);

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.65;

    saw.connect(filter);
    sub.connect(subGain);
    subGain.connect(env);
    filter.connect(env);
    env.connect(bus.gain);

    saw.start(when);
    sub.start(when);
    saw.stop(when + dur + 0.08);
    sub.stop(when + dur + 0.08);
  }

  private triggerDrumVoice(when: number, midi: number, vel: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const bus = this.trackBuses[TrackId.DRUMS];

    if (midi === 36) {
      // Punchy Kick
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, when);
      osc.frequency.exponentialRampToValueAtTime(44, when + 0.075);
      env.gain.setValueAtTime(vel * 0.7, when);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.24);
      osc.connect(env);
      env.connect(bus.gain);
      osc.start(when);
      osc.stop(when + 0.26);
    } else if (midi === 38) {
      // Snappy Snare
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.value = 1200;
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(vel * 0.32, when);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.14);
      src.connect(bp);
      bp.connect(env);
      env.connect(bus.gain);
      src.start(when);
      src.stop(when + 0.16);

      const body = this.ctx.createOscillator();
      const bEnv = this.ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(195, when);
      body.frequency.exponentialRampToValueAtTime(115, when + 0.05);
      bEnv.gain.setValueAtTime(vel * 0.25, when);
      bEnv.gain.exponentialRampToValueAtTime(0.001, when + 0.08);
      body.connect(bEnv);
      bEnv.connect(bus.gain);
      body.start(when);
      body.stop(when + 0.1);
    } else if (midi === 42 || midi === 46) {
      // Crisp 16th Closed / Open Hi-Hat
      const isOpen = midi === 46;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;
      const env = this.ctx.createGain();
      const decay = isOpen ? 0.19 : 0.048;
      env.gain.setValueAtTime(vel * (isOpen ? 0.20 : 0.15), when);
      env.gain.exponentialRampToValueAtTime(0.001, when + decay);
      src.connect(hp);
      hp.connect(env);
      env.connect(bus.gain);
      src.start(when);
      src.stop(when + decay + 0.02);
    } else {
      // Crisp Rim / Perc
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(720, when);
      osc.frequency.exponentialRampToValueAtTime(340, when + 0.03);
      env.gain.setValueAtTime(vel * 0.25, when);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.055);
      osc.connect(env);
      env.connect(bus.gain);
      osc.start(when);
      osc.stop(when + 0.06);
    }
  }
}
