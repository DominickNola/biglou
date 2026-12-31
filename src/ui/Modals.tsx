import React from 'react';
import { QUICK_TEST_PROMPTS, VOICE_COMMAND_GUIDE } from '../engine/voiceComms';

export type ThemeId = 'hardware-ash' | 'spaceprint-bone' | 'obsidian-dark';

interface CheatSheetModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onPickPrompt: (prompt: string) => void;
}

export const CheatSheetModal: React.FC<CheatSheetModalProps> = ({
  open,
  onClose,
  onPickPrompt,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>BIG LOU // VOICE COMMS GUIDE (TAP ANY TO RUN)</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="modal-body">
          <div className="guide-section">
            <h3>Multi-Clause Test Prompts</h3>
            <div className="guide-grid">
              {QUICK_TEST_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="guide-item"
                  onClick={() => {
                    onPickPrompt(p);
                    onClose();
                  }}
                >
                  <span className="guide-say">“{p}”</span>
                  <span className="guide-does">Tap to populate &amp; fire</span>
                </button>
              ))}
            </div>
          </div>

          {VOICE_COMMAND_GUIDE.map((group) => (
            <div className="guide-section" key={group.title}>
              <h3>{group.title}</h3>
              <div className="guide-grid">
                {group.examples.map((ex) => (
                  <button
                    key={ex.say}
                    type="button"
                    className="guide-item"
                    onClick={() => {
                      onPickPrompt(ex.say.split('/')[0].trim());
                      onClose();
                    }}
                  >
                    <span className="guide-say">“{ex.say}”</span>
                    <span className="guide-does">{ex.does}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface SettingsModalProps {
  readonly open: boolean;
  readonly theme: ThemeId;
  readonly midiOutputs: readonly string[];
  readonly selectedMidiOutput: string;
  readonly onChangeTheme: (t: ThemeId) => void;
  readonly onSelectMidiOutput: (name: string) => void;
  readonly onRefreshMidi: () => void;
  readonly onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  theme,
  midiOutputs,
  selectedMidiOutput,
  onChangeTheme,
  onSelectMidiOutput,
  onRefreshMidi,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>BIG LOU // STUDIO SETTINGS</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="modal-body">
          <div className="setting-row">
            <div>
              <div className="guide-say">Color Palette</div>
              <div className="guide-does">Switch live between Hardware Ash, Spaceprint Bone, or Obsidian Dark</div>
            </div>
            <select
              className="setting-select"
              value={theme}
              onChange={(e) => onChangeTheme(e.target.value as ThemeId)}
            >
              <option value="hardware-ash">Hardware Ash (Hybrid)</option>
              <option value="spaceprint-bone">Spaceprint Bone (Light)</option>
              <option value="obsidian-dark">Obsidian Studio (Dark)</option>
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="guide-say">Web MIDI Output Bus (Ch 1, 2, 3, 10)</div>
              <div className="guide-does">Route BigLou live into Ableton, Logic, or hardware synths</div>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <select
                className="setting-select"
                value={selectedMidiOutput}
                onChange={(e) => onSelectMidiOutput(e.target.value)}
              >
                <option value="">Built-in Web Audio Only</option>
                {midiOutputs.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <button type="button" className="mini-pill-btn" onClick={onRefreshMidi}>
                SCAN
              </button>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="guide-say">Sprint 2 Plug-In Slots (Coming Next)</div>
              <div className="guide-does">
                Optional Gemini API free-form composer, Conversation Mode talk-back, and custom MAESTRO v3 / personal MIDI DNA pack loader.
              </div>
            </div>
            <span className="status-pill ok">O(1) LOCAL</span>
          </div>
        </div>
      </div>
    </div>
  );
};
