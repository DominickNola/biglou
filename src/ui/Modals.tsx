import React, { useState } from 'react';
import { GEMINI_MODEL_OPTIONS, testGeminiConnection } from '../ai/geminiConvo';
import { LouPersona } from '../engine/types';
import { QUICK_TEST_PROMPTS, VOICE_COMMAND_GUIDE } from '../engine/voiceComms';

export type ThemeId = 'hardware-ash' | 'spaceprint-bone' | 'obsidian-dark';

const CONVO_TEST_PROMPTS: readonly string[] = Object.freeze([
  'Bar 5 feels kind of flat—give it sinister chromatic tension against the bass and clear the hats on the turnaround',
  'On the next 4 bars, drop the drums out and make the chords dark and rolled',
  'Write a 4-note descending chromatic melody pickup at the end of bar 4 leading into bar 5',
  'Why did you pick the harmony on bars 5 to 8?',
]);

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
          <h2>BIG LOU // VOICE &amp; CONVO GUIDE (TAP ANY TO RUN)</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="modal-body">
          <div className="guide-section">
            <h3>✦ Conversational Gemini Prompts (Natural Studio Talk)</h3>
            <div className="guide-grid">
              {CONVO_TEST_PROMPTS.map((p) => (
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
                  <span className="guide-does">Best in ✦ GEMINI CONVO mode</span>
                </button>
              ))}
            </div>
          </div>

          <div className="guide-section">
            <h3>⚡ Phrase-Forward &amp; Multi-Clause O(1) Prompts</h3>
            <div className="guide-grid">
              <button
                type="button"
                className="guide-item"
                onClick={() => {
                  onPickPrompt('Put dark chords on the next 4 bars, then clear hats on the turnaround');
                  onClose();
                }}
              >
                <span className="guide-say">
                  “Put dark chords on the next 4 bars, then clear hats on the turnaround”
                </span>
                <span className="guide-does">Conducts ahead of the live playhead</span>
              </button>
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
                  <span className="guide-does">Works offline in O(1) Local or Gemini mode</span>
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
  readonly apiKey: string;
  readonly geminiModel: string;
  readonly persona: LouPersona;
  readonly midiOutputs: readonly string[];
  readonly selectedMidiOutput: string;
  readonly onChangeTheme: (t: ThemeId) => void;
  readonly onChangeApiKey: (key: string) => void;
  readonly onChangeModel: (model: string) => void;
  readonly onChangePersona: (p: LouPersona) => void;
  readonly onSelectMidiOutput: (name: string) => void;
  readonly onRefreshMidi: () => void;
  readonly onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  theme,
  apiKey,
  geminiModel,
  persona,
  midiOutputs,
  selectedMidiOutput,
  onChangeTheme,
  onChangeApiKey,
  onChangeModel,
  onChangePersona,
  onSelectMidiOutput,
  onRefreshMidi,
  onClose,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [testStatus, setTestStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  if (!open) return null;

  const handleTest = async () => {
    setTesting(true);
    setTestStatus(null);
    const res = await testGeminiConnection(apiKey, geminiModel);
    setTestStatus(res);
    setTesting(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>BIG LOU // STUDIO SETTINGS &amp; GEMINI CONVO</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="modal-body">
          {/* Conversational Gemini Setup Card */}
          <div className="gemini-setup-card">
            <div className="gemini-setup-head">
              <div>
                <div className="guide-say">✦ Conversational Gemini API Key (Stored Only on This Device)</div>
                <div className="guide-does">
                  Powers natural musical understanding, multi-turn memory &amp; custom MIDI writing. Never leaves your browser except to call Google AI Studio directly.
                </div>
              </div>
              <span className={`status-pill${apiKey.trim() ? ' ok' : ' amber'}`}>
                {apiKey.trim() ? 'KEY SAVED' : 'NO KEY YET'}
              </span>
            </div>

            <ol className="setup-steps">
              <li>
                Open{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="setup-link"
                >
                  aistudio.google.com/apikey ↗
                </a>{' '}
                and sign in with your Google account.
              </li>
              <li>Tap <strong>Create API key</strong> (free tier works right away—no card needed to test).</li>
              <li>Paste it below and tap <strong>TEST</strong>, then switch the Voice Deck to <strong>✦ GEMINI CONVO</strong>.</li>
            </ol>

            <div className="key-input-row">
              <input
                type={showKey ? 'text' : 'password'}
                className="key-input"
                value={apiKey}
                onChange={(e) => {
                  onChangeApiKey(e.target.value);
                  setTestStatus(null);
                }}
                placeholder="Paste your AIza... Google AI Studio API key"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="mini-pill-btn"
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? 'HIDE' : 'SHOW'}
              </button>
              <button
                type="button"
                className="exec-btn"
                onClick={() => void handleTest()}
                disabled={testing || !apiKey.trim()}
              >
                {testing ? 'TESTING…' : 'TEST'}
              </button>
            </div>

            {testStatus && (
              <div className={`test-banner ${testStatus.ok ? 'ok' : 'err'}`}>
                {testStatus.ok ? '✓ ' : '⚠ '}
                {testStatus.message}
              </div>
            )}
          </div>

          <div className="setting-row">
            <div>
              <div className="guide-say">Gemini Model</div>
              <div className="guide-does">Fast structured-output model for conversational conducting</div>
            </div>
            <select
              className="setting-select"
              value={geminiModel}
              onChange={(e) => onChangeModel(e.target.value)}
            >
              {GEMINI_MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="guide-say">Big Lou Talk-Back Style</div>
              <div className="guide-does">
                Control Lou&apos;s speaking volume or mute him anytime with the <strong>LOU VOX</strong> fader in the Mixer (zero music ducking).
              </div>
            </div>
            <select
              className="setting-select"
              value={persona}
              onChange={(e) => onChangePersona(e.target.value as LouPersona)}
            >
              <option value="co-producer">Studio Co-Producer (Warm)</option>
              <option value="technical">Brief Technical (Concise)</option>
            </select>
          </div>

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
        </div>
      </div>
    </div>
  );
};
