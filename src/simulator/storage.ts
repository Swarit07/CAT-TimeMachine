import { validateConfig } from './model.ts';
import type { RunRecord, SimConfig, SimState } from './model.ts';

const SETTINGS_KEY = 'cat-track:scenario:v2';
const RUNS_KEY = 'cat-track:runs:v2';

export function loadSettings(fallback: SimConfig): SimConfig {
  try { const text = localStorage.getItem(SETTINGS_KEY); return text ? validateConfig(JSON.parse(text)) : fallback; } catch { return fallback; }
}
export function saveSettings(config: SimConfig) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(validateConfig(config)));
}
export function loadRuns(): RunRecord[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(RUNS_KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((run) => run && run.version === 1 && typeof run.id === 'string' && typeof run.name === 'string' && Array.isArray(run.frames) && run.frames.length > 0 && run.frames.every((frame: SimState) => Number.isFinite(frame.time) && Array.isArray(frame.trucks) && frame.trucks.length > 0 && Array.isArray(frame.events))).slice(0, 3);
  } catch { return []; }
}
export function archiveRun(history: readonly SimState[], existing: RunRecord[]): RunRecord[] {
  const end = history.at(-1);
  if (!end || end.time < 1) throw new Error('Run the simulator before saving a memory.');
  // Keep each frame's delivery ledger so replay shows its original throughput.
  const frames = history.filter((frame, i) => frame.time % 10 === 0 || i === history.length - 1)
    .map((frame) => ({ ...frame, events: frame.time === end.time ? end.events : [] }));
  const record: RunRecord = { version: 1, id: crypto.randomUUID(), name: end.config.name, savedAt: new Date().toISOString(), frames };
  const next = [record, ...existing].slice(0, 3);
  localStorage.setItem(RUNS_KEY, JSON.stringify(next));
  return next;
}
export function deleteRun(id: string, existing: RunRecord[]) {
  const next = existing.filter((run) => run.id !== id);
  localStorage.setItem(RUNS_KEY, JSON.stringify(next));
  return next;
}
export function downloadScenario(config: SimConfig) {
  const blob = new Blob([JSON.stringify({ version: 1, kind: 'cat-track-scenario', config }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${config.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function parseScenario(text: string): SimConfig {
  if (text.length > 100000) throw new Error('Scenario file is too large. Maximum size is 100 KB.');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'cat-track-scenario' || !('version' in value) || value.version !== 1 || !('config' in value)) throw new Error('This is not a supported Cat Track scenario file.');
  return validateConfig(value.config);
}
