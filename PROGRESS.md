# BIG LOU // Harmonic Engine — Progress Ledger

- **Live Preview (iPad / Desktop):** https://dominicknola.github.io/biglou/
- **Repository:** https://github.com/DominickNola/biglou
- **Current Version:** `v0.2` (Sprint 2 Complete)

---

## Sprint 2 — Conversational Gemini (Phase 2A) & Phrase-Forward Conducting (`2027-01-01`)

### Completed
- [x] Built compact live **Arrangement Snapshot** builder giving Gemini full visibility into chords, registers, active feels, rule tags, mixer state, and live `playheadBar` / `nextPhraseBars` / `turnaroundBar` (`src/engine/arrangementSnapshot.ts`).
- [x] Built single-round-trip **Conversational Gemini Client** (`gemini-3.8-flash` default + `gemini-3.6-flash` / `gemini-2.5-flash` fallbacks) with structured multi-action output, rolling conversation memory, `CO-PRODUCER` vs `TECHNICAL` persona toggle, and connection test (`src/ai/geminiConvo.ts`).
- [x] Added **`WRITE_CUSTOM_NOTES`** precision MIDI tool in `composer.ts` + `dawStore.ts` that audits every AI-authored note in `O(1)` against Burstein & Straus cross-track grids (`m2 friction`, `chord tone`, `tension`, `passing`) and commits atomically to `DoubleBufferSchedule`.
- [x] Upgraded **`ERASE`** to surgical bar-range slicing (e.g., clearing bar 8 of an 8-bar hat loop cleanly trims it to bars 1–7 for turnarounds).
- [x] Added **Hybrid Fast-Path** (`isInstantReflexCommand`) so reflex words (`play`, `stop`, `undo`, `redo`, `mute drums`) still execute locally in `<1ms` even in Gemini Convo mode.
- [x] Added **Relative Horizon Conducting** (`next bar`, `next 4 bars`, `next phrase`, `on the turnaround`) plus automatic **`INCOMING`** clip cue badges ahead of the live playhead.
- [x] Added independent **`LOU VOX` Mixer Channel Strip** (dedicated volume fader + Mute + live speaking LED meter) with **zero automatic music ducking** (`src/audio/louVoice.ts`, `src/ui/MixerPanel.tsx`).
- [x] Added **`✦ CONVO`** tab alongside `MIXER` and `LOG`, a persistent 1-line **Big Lou Live Reply Bar**, and a **3-step Google AI Studio API key setup card** inside `⚙ Settings` (stored strictly in local device storage).

### Verification
- `npm test` (`tests/engine.test.ts`): **12 / 12 passing**
- `npm run build` (`tsc --noEmit && vite build`): **0 errors**
- GitHub Pages deployment (`Deploy BigLou to GitHub Pages`): **Green & live**

---

## Sprint 1 — Foundation & Live iPad Prototype (`2026-12-31`)

### Completed
- [x] Created `DominickNola/biglou` repo and automated GitHub Actions Pages CI/CD.
- [x] Implemented strict `O(1)` core types, Burstein & Straus LUTs, starter MAESTRO LITE phrasing tables, lock-free `DoubleBufferSchedule`, cross-track MIDI composer, collision-free Voice Comms parser, Format-1 480-PPQ `.mid` exporter, Web MIDI Out, Web Audio lookahead synths, and `#3 Hardware Ash (Hybrid)` UI with two-way resizable `[ LOG | MIXER ]` dock.

---

## iPad Testing Notes & Open Feedback *(Add As We Go)*
- [ ] Conversational Gemini feel & musical understanding (after pasting free Google AI Studio key in `⚙ Settings`)
- [ ] `LOU VOX` fader balance & spoken reply cadence (`Co-Producer` vs `Technical`)
- [ ] Phrase-forward live conducting feel (`next 4 bars`, `turnaround`, `INCOMING` badges)

---

## Up Next — Sprint 3 Queue
- [ ] Longer / rolling timeline horizon (32–64 bars + playhead auto-follow)
- [ ] Optional Next-Bar / Next-Loop quantized commit mode
- [ ] Offline Python MAESTRO v3 LITE distillation pipeline → swappable `O(1)` JSON Feel DNA packs
- [ ] Deeper Burstein & Straus `R1–R11+` live voice-leading audit inside Piano Roll
