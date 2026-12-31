/**
 * BigLou — Web Speech API Input Controller
 *
 * Wraps browser SpeechRecognition / webkitSpeechRecognition cleanly for
 * desktop Chrome/Safari and iPad Safari with graceful text-only fallback.
 */

interface SpeechRecognitionEventLike {
  readonly results: {
    readonly length: number;
    [index: number]: {
      readonly isFinal: boolean;
      [index: number]: { readonly transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechSupported(): boolean {
  return getSpeechCtor() !== null;
}

export class SpeechController {
  private rec: SpeechRecognitionLike | null = null;
  private active = false;

  public start(
    onInterim: (text: string) => void,
    onFinal: (text: string) => void,
    onStateChange: (listening: boolean, err?: string) => void
  ): void {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      onStateChange(false, 'Web Speech API unavailable — type commands directly.');
      return;
    }

    if (this.active && this.rec) {
      this.stop();
      return;
    }

    const rec = new Ctor();
    rec.lang = 'en-US';
    rec.continuous = false;
    rec.interimResults = true;

    let finalTranscript = '';

    rec.onresult = (e) => {
      let interim = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        const txt = res[0]?.transcript ?? '';
        if (res.isFinal) finalTranscript += `${txt} `;
        else interim += txt;
      }
      const combined = `${finalTranscript}${interim}`.trim();
      onInterim(combined);
    };

    rec.onerror = (e) => {
      this.active = false;
      onStateChange(false, e.error === 'not-allowed' ? 'Mic permission denied — type commands instead.' : e.error);
    };

    rec.onend = () => {
      this.active = false;
      onStateChange(false);
      const cleaned = finalTranscript.trim();
      if (cleaned) onFinal(cleaned);
    };

    this.rec = rec;
    this.active = true;
    onStateChange(true);
    try {
      rec.start();
    } catch {
      this.active = false;
      onStateChange(false, 'Could not start speech capture.');
    }
  }

  public stop(): void {
    if (this.rec && this.active) {
      try {
        this.rec.stop();
      } catch {
        // ignore stop race
      }
    }
    this.active = false;
  }
}
