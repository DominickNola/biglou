/**
 * BigLou — Raw Studio Mic Recorder (Zero macOS Voice-Call Ducking)
 *
 * Uses getUserMedia with echoCancellation/autoGainControl/noiseSuppression
 * explicitly FALSE so macOS/Chrome opens a clean CoreAudio recording stream
 * instead of VoiceProcessingIO call mode (leaving iTunes / Ableton / DAW
 * headphone volume 100% untouched!).
 */

export interface RecordedAudioClip {
  readonly base64: string;
  readonly mimeType: string;
  readonly durationMs: number;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio clip.'));
    reader.readAsDataURL(blob);
  });
}

export function isRawMicSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export class RawStudioMic {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private active = false;

  public isRecording(): boolean {
    return this.active;
  }

  public async start(onState: (recording: boolean, err?: string) => void): Promise<void> {
    if (!isRawMicSupported()) {
      onState(false, 'Microphone capture unavailable in this browser.');
      return;
    }

    try {
      // CRITICAL: Disable all voice-call DSP so macOS does NOT engage VoiceProcessingIO ducking
      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const mimeType = pickSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      this.stream = stream;
      this.recorder = recorder;
      this.chunks = [];
      this.startedAt = performance.now();
      this.active = true;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.chunks.push(ev.data);
        }
      };

      recorder.start(150);
      onState(true);
    } catch (err) {
      this.cleanup();
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Mic permission denied — allow mic access or type commands.'
          : err instanceof Error
            ? err.message
            : 'Could not open studio microphone.';
      onState(false, msg);
    }
  }

  public stop(): Promise<RecordedAudioClip | null> {
    return new Promise((resolve) => {
      if (!this.recorder || !this.active) {
        this.cleanup();
        resolve(null);
        return;
      }

      const rec = this.recorder;
      const elapsed = Math.round(performance.now() - this.startedAt);
      const mime = rec.mimeType || 'audio/webm';
      this.active = false;

      rec.onstop = async () => {
        try {
          const blob = new Blob(this.chunks, { type: mime });
          this.cleanup();
          if (blob.size < 400) {
            resolve(null);
            return;
          }
          const base64 = await blobToBase64(blob);
          // Strip codec params (e.g. "audio/webm;codecs=opus" -> "audio/webm") for Gemini inlineData
          const cleanMime = mime.split(';')[0].trim() || 'audio/webm';
          resolve({ base64, mimeType: cleanMime, durationMs: elapsed });
        } catch {
          this.cleanup();
          resolve(null);
        }
      };

      try {
        rec.stop();
      } catch {
        this.cleanup();
        resolve(null);
      }
    });
  }

  public cancel(): void {
    if (this.recorder && this.active) {
      this.recorder.onstop = null;
      try {
        this.recorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanup();
  }

  private cleanup(): void {
    this.active = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.recorder = null;
    this.chunks = [];
  }
}
