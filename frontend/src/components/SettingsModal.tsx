import { Moon, Sun, X } from 'lucide-react';
import { AnswerMode, AppSettings, HealthStatus } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  health: HealthStatus | null;
}

export function SettingsModal({ open, onClose, settings, onUpdateSettings, health }: SettingsModalProps) {
  if (!open) return null;

  const modes: Array<{ value: AnswerMode; label: string; desc: string }> = [
    {
      value: 'standard',
      label: 'Adaptive Academic',
      desc: 'Adapts format automatically: concise facts, tables for comparisons, steps for procedures.',
    },
    {
      value: 'simple',
      label: 'Simple Words',
      desc: 'Breaks down technical concepts into beginner-friendly explanations.',
    },
    {
      value: 'key_points',
      label: 'Point-Wise Bullets',
      desc: 'Organizes explanations into crisp, scannable bullet points.',
    },
    {
      value: 'exam',
      label: 'Exam Ready',
      desc: 'Structured introduction, key points, PDF examples, and conclusion for writing exams.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Assistant Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 p-6">
          {/* Default Answer Mode */}
          <div>
            <label className="block font-display text-sm font-medium text-slate-900 dark:text-slate-100">
              Default Answer Style
            </label>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Controls how responses are formatted across general AI and PDF questions.
            </p>
            <div className="mt-3 space-y-2">
              {modes.map((m) => {
                const active = settings.defaultMode === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, defaultMode: m.value })}
                    className={`w-full rounded-lg border px-4 py-3 text-left transition-colors ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/70 dark:border-indigo-500 dark:bg-indigo-950/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display text-sm font-medium text-slate-900 dark:text-slate-100">
                        {m.label}
                      </span>
                      {active && (
                        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400">Active</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{m.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Citation Passage Preview Toggle */}
          <div className="flex items-center justify-between gap-4 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div>
              <p className="font-display text-sm font-medium text-slate-900 dark:text-slate-100">
                Show Supporting Excerpts
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Display quoted PDF and web snippets inside source references.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showSourcePassages}
              onClick={() =>
                onUpdateSettings({ ...settings, showSourcePassages: !settings.showSourcePassages })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                settings.showSourcePassages ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  settings.showSourcePassages ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Appearance Theme */}
          <div className="flex items-center justify-between gap-4 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div>
              <p className="font-display text-sm font-medium text-slate-900 dark:text-slate-100">
                Interface Theme
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Switch between clean light workspace and dark study mode.
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, theme: 'light' })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                Light
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, theme: 'dark' })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  settings.theme === 'dark'
                    ? 'bg-slate-700 text-slate-100 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                Dark
              </button>
            </div>
          </div>

          {/* Backend Configuration Summary (read-only) */}
          {health && (
            <div className="border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>SQLite: {health.database}</span>
                <span aria-hidden="true">·</span>
                <span>AI Service: {health.geminiConfigured ? 'Configured' : 'Key Required'}</span>
                <span aria-hidden="true">·</span>
                <span>Live Search: {health.searchConfigured ? 'Active' : 'Unavailable'}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{health.agentsCount ?? 10} Agents</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Max PDF: {health.maxFileSizeMb} MB</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-slate-200 px-6 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
