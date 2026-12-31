# BIG LOU // Harmonic Engine (v0.1)

A browser-native, voice-controlled **`O(1)` Harmonic MIDI DAW** built in the **Hardware Ash (Hybrid)** industrial studio aesthetic—named after Big Lou, who runs the show.

## Sprint 1 Highlights
- **Collision-Free Voice Comms Language:** Disjoint `[VERB] + [TARGET] + [RANGE] + [MODIFIERS]` grammar with live color-coded Action Chips, homophone cleanup, `AUTO-FIRE / CONFIRM` mode, Undo/Redo stack, and interactive `?` Cheat Sheet.
- **Strict `O(1)` Tonal Harmony & MAESTRO LITE Engine:** Precompiled 12-bit scale & chromatic friction masks (Burstein & Straus *Concise Introduction to Tonal Harmony* SATB voice-leading & leap-recovery rules) paired with pre-baked MAESTRO LITE phrasing/rubato lookup tables.
- **Lock-Free Atomic Double-Buffer Schedule:** Zero-allocation active/inactive buffer swapping with `O(1)` cross-track step grids (`chordMaskGrid[step]`, `bassPitchGrid[step]`) so generated melodies are harmonically aware of the bass and chords underneath.
- **Hardware Ash (Hybrid) UI + Two-Way Resizable Mixer:** Warm matte bone/ash chassis with recessed dark OLED Timeline, Transcript, and Annotated Piano Roll, plus a touch/mouse resizable `[ LOG | MIXER ]` dock with vertical faders, PAN knobs, LED peak meters, Web MIDI Out (Ch 1, 2, 3, 10), and Format-1 `.mid` export.

## Local Development
```bash
npm install
npm test
npm run dev
```
