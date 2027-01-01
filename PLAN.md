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

### Sprint 2 — Conversational Gemini (Phase 2A) & Phrase-Forward Conducting *(In Progress)*
- **Conversational Gemini Brain (`gemini-3.8-flash`):** Understands free-form musical intent using a live compact Arrangement Snapshot (`bpm`, `key`, `playheadBar`, chord progression, active clips, rule tags, mixer state) + multi-turn conversation memory.
- **Function Calling into `O(1)` Engine:** Chains high-level DAW tools (`write_clip`, `mutate_clip`, `erase_bars`, `shift_pitch`, `copy_or_move`, `reroll_clip`, `set_mixer`, `set_transport`, `undo`) PLUS `write_custom_notes` (exact custom MIDI notes tagged by Burstein & Straus rules and committed atomically to `DoubleBufferSchedule`).
- **Hybrid Fast-Path & Atomic Turn Undo:** Reflex commands (`play`, `stop`, `undo`, `redo`, `mute`) still fire locally in `<1ms`; multi-tool Gemini turns group into a single atomic Undo step.
- **Dedicated `LOU VOX` Mixer Channel (Zero Auto-Ducking):** Independent volume fader + Mute button for Big Lou's spoken replies—your music mix stays 100% untouched.
- **Persona Toggle & Easy Setup:** Switch between `CO-PRODUCER` (warm studio collaborator) and `TECHNICAL` (concise readout), plus a 3-step Google AI Studio API key setup & live connection test inside `⚙ Settings` (stored strictly in local browser storage).
- **Relative Horizon Conducting:** Natural playhead-aware placement (`next bar`, `next 4 bars`, `next phrase`, `on the turnaround`) in both Local `O(1)` and Gemini Convo modes, plus visual `INCOMING` bar highlight ahead of the playhead.

### Sprint 3 — Extended Horizon, Theory Audit & Real MAESTRO v3 LITE Distillation
- Longer/rolling timeline horizon (32–64 bars + playhead auto-follow) and optional Next-Bar / Next-Loop quantized commit.
- Offline Python distillation pipeline over MAESTRO v3 MIDI files emitting compact (~100–250 KB) `O(1)` JSON DNA cartridges (micro-timing rubato curves, velocity phrasing arcs, chord roll profiles, and Vose-alias priors) + personal MIDI DNA loader.
- Deeper Burstein & Straus common-practice verification (`R1–R11+` voice-leading audit badges inside the Piano Roll inspector).

### Sprint 4 — Always-On Live Duplex Voice (`gemini-live-1`) & Studio Bridge
- Upgrade from turn-based Convo to always-on bidirectional WebRTC/WebSocket live audio (`gemini-live-1` / `gemini-live-duplex-1`) with natural barge-in and async tool calling via lightweight ephemeral-token relay.
- Optional live bridge into external studio/booth controllers (e.g., `djs-orbital-controller` / Web MIDI sync).
