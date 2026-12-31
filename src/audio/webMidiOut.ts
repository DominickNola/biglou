/**
 * BigLou — Web MIDI Out Router with Zero-Stuck-Note Active Ledger
 *
 * Routes CHORDS (Ch 1), MELODY (Ch 2), BASS (Ch 3), and DRUMS (Ch 10)
 * to any connected hardware synth or virtual MIDI bus (IAC / DAW).
 */

export class WebMidiBus {
  private output: MIDIOutput | null = null;
  private outputs: MIDIOutput[] = [];
  private activeNotes = new Set<number>(); // key = (chZero << 8) | pitch
  private pendingTimeouts = new Set<number>();

  public async init(): Promise<readonly string[]> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      return [];
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.outputs = Array.from(access.outputs.values());
      if (this.outputs.length > 0 && !this.output) {
        this.output = this.outputs[0];
      }
      return this.outputs.map((o) => o.name || o.id);
    } catch {
      return [];
    }
  }

  public getOutputNames(): string[] {
    return this.outputs.map((o) => o.name || o.id);
  }

  public selectOutput(name: string): void {
    this.panic();
    this.output = this.outputs.find((o) => (o.name || o.id) === name) ?? null;
  }

  public isConnected(): boolean {
    return this.output !== null;
  }

  public scheduleNote(
    channel1Based: number,
    midi: number,
    velocity: number,
    delayMs: number,
    durationMs: number
  ): void {
    if (!this.output) return;
    const out = this.output;
    const ch = (channel1Based - 1) & 0x0f;
    const note = Math.max(0, Math.min(127, Math.round(midi)));
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    const now = performance.now();
    const onTime = now + Math.max(0, delayMs);
    const offTime = onTime + Math.max(25, durationMs);
    const key = (ch << 8) | note;

    // Retrigger guard: send pre-off if note already active
    if (this.activeNotes.has(key)) {
      out.send([0x80 | ch, note, 0], Math.max(now, onTime - 2));
    }
    out.send([0x90 | ch, note, vel], onTime);
    this.activeNotes.add(key);

    out.send([0x80 | ch, note, 0], offTime);
    const tid = window.setTimeout(() => {
      this.activeNotes.delete(key);
      this.pendingTimeouts.delete(tid);
    }, Math.max(10, offTime - now + 15));
    this.pendingTimeouts.add(tid);
  }

  /** Instant zero-stuck-note flush across all channels */
  public panic(): void {
    for (const tid of this.pendingTimeouts) {
      window.clearTimeout(tid);
    }
    this.pendingTimeouts.clear();
    if (!this.output) {
      this.activeNotes.clear();
      return;
    }
    for (const key of this.activeNotes) {
      const ch = (key >>> 8) & 0x0f;
      const note = key & 0x7f;
      this.output.send([0x80 | ch, note, 0]);
    }
    this.activeNotes.clear();
    // Send All Notes Off (CC 123) on Ch 1, 2, 3, 10
    for (const ch1 of [1, 2, 3, 10]) {
      this.output.send([0xb0 | ((ch1 - 1) & 0x0f), 123, 0]);
    }
  }
}
