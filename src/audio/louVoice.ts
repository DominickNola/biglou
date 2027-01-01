/**
 * BigLou — Independent LOU VOX Talk-Back Voice Controller
 *
 * Strictly ZERO automatic ducking of the music bus:
 * Big Lou's spoken volume & mute are controlled solely by the dedicated
 * `LOU VOX` channel strip in the Mixer (0..1 volume + independent Mute).
 */

export class LouVoiceController {
  private speaking = false;
  private onSpeakingChange: ((speaking: boolean) => void) | null = null;

  public setOnSpeakingChange(cb: (speaking: boolean) => void): void {
    this.onSpeakingChange = cb;
  }

  public isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public stop(): void {
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel race
      }
    }
    if (this.speaking) {
      this.speaking = false;
      this.onSpeakingChange?.(false);
    }
  }

  public speak(text: string, volume: number, muted: boolean): void {
    if (muted || volume <= 0.01 || !text.trim() || !this.isSupported()) {
      return;
    }

    this.stop();

    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.volume = Math.max(0, Math.min(1, volume));
      utter.rate = 1.04;
      utter.pitch = 0.96;

      // Prefer a crisp natural English voice if loaded
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => /en[-_]US/i.test(v.lang) && /(samantha|daniel|aaron|alex|google us)/i.test(v.name)) ??
        voices.find((v) => /en[-_]US/i.test(v.lang));
      if (preferred) {
        utter.voice = preferred;
      }

      utter.onstart = () => {
        this.speaking = true;
        this.onSpeakingChange?.(true);
      };
      utter.onend = () => {
        this.speaking = false;
        this.onSpeakingChange?.(false);
      };
      utter.onerror = () => {
        this.speaking = false;
        this.onSpeakingChange?.(false);
      };

      window.speechSynthesis.speak(utter);
    } catch {
      this.speaking = false;
      this.onSpeakingChange?.(false);
    }
  }
}
