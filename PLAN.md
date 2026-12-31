# BIG LOU // Harmonic Engine — Project Plan

> Named after Big Lou, who runs the show.

## 1. North Star Pillars
Every feature, UI element, and optimization must serve four non-negotiable goals:
1. **Musical Accuracy:** Grounded in Burstein & Straus (*Concise Introduction to Tonal Harmony*) common-practice voice-leading and tendency-tone rules, paired with real expressive phrasing priors and spec-accurate MIDI output.
2. **Stability:** Drift-free Web Audio lookahead scheduling, lock-free atomic double-buffering (zero dropouts or torn state during live playback), full Undo/Redo history, and zero-stuck-note Web MIDI routing.
3. **Performance & Efficiency:** Strict **`O(1)` per-note / per-step runtime**—precompiled 12-bit bitmasks, flat lookup tables, Vose-alias probability buckets, and direct step-indexed cross-track grids. All heavy analysis happens offline at build time.
4. **Creative Flow:** Zero-friction voice-and-touch control, live parsed Action Chips for instant transparency, and phrase-forward conducting ahead of the playhead without ever stopping playback.

---

## 2. Architecture Contract
- **MIDI-First Symbolic Core:** All tracks (`CHORDS`, `MELODY`, `BASS`, `DRUMS`) live as structured MIDI events so every track has full cross-track harmonic and rhythmic context (`chordMaskGrid[step]`, `bassPitchGrid[step]`, `drumHitGrid[step]`) in `O(1)`.
- **Lock-Free Atomic Double Buffer (`src/engine/scheduleBuffer.ts`):**
  - Two pre-allocated `BinaryScheduleSlot` buffers (`Slot 0`, `Slot 1`).
  - UI/Voice edits write exclusively to `activeIndex ^ 1`, then atomically flip `activeIndex`.
  - Audio/MIDI scheduler reads only the active slot with zero allocations and zero string lookups.
- **Visual Design System (`#3 Hardware Ash — Hybrid`):**
  - Warm matte bone/ash industrial chassis (`#ecebe4` / `#d7d5cd`) inspired by Spaceprint, paired with recessed dark OLED wells (`#191c21`) for the Timeline, Transcript, and Piano Roll.
  - Two-way mouse + iPad touch-resizable bottom dock (`Piano Roll` left, tabbed `[ LOG | MIXER ]` + `⤢ EXPAND` right).
  - Optional theme presets in Settings (`Hardware Ash`, `Spaceprint Bone`, `Obsidian Studio`).
- **Collision-Free Voice Comms Language (`src/engine/voiceComms.ts`):**
  - Disjoint 4-slot grammar: `[VERB] + [TARGET] + [RANGE] + [MODIFIERS]`.
  - Strict collision guards: `KEY` prefix required; `TEMPO` vs clip `RATE`; `SHIFT` (pitch) vs `MOVE` (bar position) vs `LEVEL` (mixer fader) vs `pp–ff` (MIDI velocity); no overloaded verbs like `"drop"` or `"cut"`.
  - Dual execution modes: `AUTO-FIRE` (instant atomic commit + 1-word `UNDO`) and `CONFIRM` (inspect chips first).

---

## 3. Sprint Roadmap

### Sprint 1 — Foundation, Hardware Ash UI & Live iPad Deployment *(Complete)*
- Vite + React + TypeScript + Vanilla CSS app deployed via GitHub Actions to GitHub Pages.
- Lock-free `DoubleBufferSchedule`, Burstein & Straus `O(1)` harmonic LUTs, starter MAESTRO LITE phrasing tables, cross-track MIDI composer, collision-free Voice Comms parser, Format-1 480-PPQ `.mid` exporter, Web Audio lookahead synths, and Web MIDI Out (`Ch 1, 2, 3, 10`).
- Hardware Ash UI with 16-bar timeline, annotated Piano Roll, two-way resizable `[ LOG | MIXER ]` dock, and interactive `?` Voice Comms Cheat Sheet.

### Sprint 2 — Phrase-Forward Conducting & iPad Field Polish *(Next)*
- Incorporate first round of real iPad Safari touch & voice testing notes.
- **Relative Horizon Conducting Grammar:** Support `"next bar"`, `"next 4 bars"`, `"next 8 bars"`, `"next phrase"`, and `"on the turnaround"` resolved dynamically ahead of the live playhead.
- **Longer / Rolling Canvas:** Expand timeline canvas (32 / 64 bars or paged rolling window with playhead auto-follow).
- **Incoming Cue & Quantized Commit:** Subtle "ARMED / INCOMING" highlight on bars conducted ahead of the playhead, plus optional Next-Bar / Next-Loop quantized staging for live performance.
- **Expanded Palette & Articulation:** Dedicated `ARP` lane/track, richer bass 303 slide/accent behavior, and drum fill commands.

### Sprint 3 — Full Textbook Audit & Real MAESTRO v3 LITE Distillation
- Offline Python distillation pipeline over MAESTRO v3 MIDI files emitting compact (~100–250 KB) `O(1)` JSON DNA cartridges (micro-timing rubato curves, velocity phrasing arcs, chord roll profiles, and Vose-alias melodic/rhythmic transition priors).
- Plug-in DNA loader so personal MIDI folders can also be distilled into swappable `O(1)` feel packs.
- Deeper Burstein & Straus common-practice verification (`R1–R11+` voice-leading audit badges inside the Piano Roll inspector).

### Sprint 4 — Optional AI Composer Plug-In & Conversation Mode
- Optional client-configured **Gemini API** provider (calling the exact same collision-free Action Schema + textbook ruleset) for open-ended natural-language arranging.
- **Conversation Mode:** Multi-turn studio collaborator with session memory, spoken talk-back, and automatic Web Audio volume ducking while listening/speaking.
- Optional live bridge into external studio/booth controllers (e.g., `djs-orbital-controller` / Web MIDI sync).
