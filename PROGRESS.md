# BIG LOU // Harmonic Engine — Progress Ledger

- **Live Preview (iPad / Desktop):** https://dominicknola.github.io/biglou/
- **Repository:** https://github.com/DominickNola/biglou
- **Current Version:** `v0.1` (Sprint 1 Complete)

---

## Sprint 1 — Foundation & Live iPad Prototype (`2026-12-31`)

### Completed
- [x] Created `DominickNola/biglou` repo and configured automated GitHub Actions Pages CI/CD (`.github/workflows/deploy-pages.yml`).
- [x] Implemented strict `O(1)` core types and numeric opcodes (`src/engine/types.ts`).
- [x] Built Burstein & Straus 12-bit scale masks, chromatic `m2`/tritone friction LUTs, functional minor/major progressions, SATB voice-leading with parallel 5th/8ve & spacing guards, and melodic aug-2nd guard (`src/engine/harmonyLut.ts`).
- [x] Built MAESTRO LITE `O(1)` phrasing tables (metric velocity hierarchy, contour swells, rubato offsets, chord roll, and pre-bucketed interval priors) (`src/engine/maestroLite.ts`).
- [x] Built lock-free `DoubleBufferSchedule` with atomic slot flipping and `O(1)` cross-track grids (`chordMaskGrid`, `bassPitchGrid`, `drumHitGrid`) (`src/engine/scheduleBuffer.ts`).
- [x] Built cross-track MIDI composer for `CHORDS`, `MELODY`, `BASS`, and `DRUMS` (`src/engine/composer.ts`).
- [x] Built collision-free Voice Comms Language parser with multi-clause splitting, homophone cleanup, live Action Chips, and `?` Cheat Sheet (`src/engine/voiceComms.ts`).
- [x] Built Format-1 480-PPQ Standard MIDI File exporter (`src/engine/midiExport.ts`) and Web MIDI Out bus with zero-stuck-note ledger & panic flush (`src/audio/webMidiOut.ts`).
- [x] Built drift-free Web Audio lookahead scheduler + 4 synth/drum voices + per-track Gain/Pan/Analyser metering + iPad Safari AudioContext unlock (`src/audio/audioEngine.ts`).
- [x] Built `#3 Hardware Ash (Hybrid)` UI (`src/styles/hardwareAsh.css`, `src/App.tsx`, `src/ui/Timeline.tsx`, `src/ui/PianoRoll.tsx`, `src/ui/MixerPanel.tsx`, `src/ui/Modals.tsx`) featuring two-way touch/mouse dock splitters and tabbed `[ LOG | MIXER ]` + `⤢ EXPAND`.

### Verification
- `npm test` (`tests/engine.test.ts`): **8 / 8 passing**
- `npm run build` (`tsc --noEmit && vite build`): **0 errors**, `71.18 kB` gzipped JS, `4.82 kB` gzipped CSS
- GitHub Pages deployment (`Deploy BigLou to GitHub Pages`): **Green & live**

---

## iPad Testing Notes & Open Feedback *(To Be Filled After Testing)*
- [ ] Voice Push-to-Talk experience on iPad Safari (mic prompt, interim transcript, auto-fire accuracy)
- [ ] Touch ergonomics on horizontal/vertical resize splitters, mixer faders, and PAN knobs
- [ ] Audio synth balance & loudness on iPad speakers / headphones
- [ ] Phrase-forward live conducting feel while looping

---

## Up Next — Sprint 2 Queue
- [ ] Apply iPad field-test fixes from notes above
- [ ] Add relative horizon conducting commands (`next bar`, `next 4 bars`, `next phrase`, `on the turnaround`)
- [ ] Add longer / rolling timeline horizon (32–64 bars + playhead follow)
- [ ] Add visual `INCOMING / ARMED` indicator and optional Next-Bar / Next-Loop quantized commit
