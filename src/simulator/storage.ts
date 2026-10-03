import { clip, metrics, wettest } from './engine.ts';
import { ENGINE_VERSION, EVENT_LIMITS, validateConfig } from './model.ts';
import type { JobStatus, SimConfig, SimEvent, SimState } from './model.ts';
import { replay, stateAt } from './recording.ts';
import type { Action, Recording } from './recording.ts';

import { segmentIds } from './site.ts';

const SETTINGS_KEY = 'cat-track:quarry-scenario:v2';
const RUNS_KEY = 'cat-track:runs:v5';
/**
 * Memories from earlier models, kept untouched and shown as summaries: the single-loop simulator (tag simulator-v1)
 * and the first quarry engine (checkpoint 1), whose flat roads and continuous loading cannot be replayed by this engine.
 */
const LEGACY_KEYS = { loop: 'cat-track:runs:v3', 'quarry-v1': 'cat-track:runs:v4' } as const;
export type LegacyOrigin = keyof typeof LEGACY_KEYS;
export const MAX_RUNS = 12;
export const SERIES_EVERY = 30;
const eventKinds = ['environment', 'operation', 'intervention', 'note'];
const statuses: JobStatus[] = ['running', 'complete', 'deadline', 'exhausted'];

export interface RunSummary {
  duration: number;
  status: JobStatus;
  processed: number;
  target: number;
  delivered: number;
  waste: number;
  cycles: number;
  notes: number;
  interventions: number;
  fleetSize: number;
}

/** [time, processed t, delivered t, wettest road's wetness] */
export type SeriesPoint = [number, number, number, number];

/** A saved memory: the starting scenario plus every action, so the run can be rebuilt exactly. */
export interface StoredRun {
  version: 5;
  engine: number;
  id: string;
  name: string;
  savedAt: string;
  config: SimConfig;
  actions: Action[];
  events: SimEvent[];
  series: SeriesPoint[];
  summary: RunSummary;
}

export interface LegacyRun { id: string; origin: LegacyOrigin; name: string; savedAt: string; duration: number; delivered: number; notes: number; processed?: number; target?: number; status?: JobStatus }

/** A memory opened for replay. `mismatch` is set when the rebuilt run does not match what was saved. */
export interface SavedRun extends StoredRun { recording: Recording; replayable: boolean; mismatch: boolean }

export class StorageError extends Error {}

function storage() {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

function write(key: string, value: string) {
  const store = storage();
  if (!store) throw new StorageError('Browser storage is unavailable here, so memories can’t be kept after this tab closes.');
  try { store.setItem(key, value); }
  catch (error) {
    const quota = error instanceof DOMException && (error.name === 'QuotaExceededError' || error.code === 22);
    throw new StorageError(quota ? 'Browser storage is full. Delete an older memory and try again.' : 'Browser storage refused the save. Memories can’t be kept in this browser mode.');
  }
}

export function loadSettings(fallback: SimConfig): SimConfig {
  try { const text = storage()?.getItem(SETTINGS_KEY); return text ? validateConfig(JSON.parse(text)) : fallback; } catch { return fallback; }
}
export function saveSettings(config: SimConfig) { write(SETTINGS_KEY, JSON.stringify(validateConfig(config))); }

const round = (n: number, places: number) => Number(n.toFixed(places));
export const seriesPoint = (s: SimState): SeriesPoint => [s.time, round(s.crusher.processed, 1), round(s.crusher.received, 1), round(wettest(s).wetness, 3)];

export function summarize(end: SimState): RunSummary {
  const m = metrics(end);
  return {
    duration: end.time, status: end.status, processed: m.processed, target: m.target, delivered: m.delivered, waste: m.waste,
    cycles: m.totalCycles, fleetSize: end.config.trucks.length,
    notes: end.events.filter((e) => e.kind === 'note').length,
    interventions: end.events.filter((e) => e.kind === 'intervention').length,
  };
}

export function seriesOf(rec: Recording): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const k of rec.keyframes) if (k.time % SERIES_EVERY === 0 && (!points.length || points.at(-1)![0] !== k.time)) points.push(seriesPoint(k));
  if (!points.length || points.at(-1)![0] !== rec.end.time) points.push(seriesPoint(rec.end));
  return points;
}

export function encodeRun(rec: Recording, name: string, id: string = crypto.randomUUID(), savedAt = new Date().toISOString()): StoredRun {
  if (rec.end.time < 1) throw new Error('Run the simulation before saving a memory.');
  return {
    version: 5, engine: ENGINE_VERSION, id, name: name.trim().slice(0, 70) || rec.end.config.name, savedAt,
    config: rec.config, actions: [...rec.actions], events: rec.end.events, series: seriesOf(rec), summary: summarize(rec.end),
  };
}

/** Rebuild a memory by re-simulating it. Memories from another engine version are shown from their saved summary only. */
export function decodeRun(stored: StoredRun): SavedRun {
  if (stored.engine !== ENGINE_VERSION) return { ...stored, recording: replay(stored.config, [], 0), replayable: false, mismatch: false };
  const recording = replay(stored.config, stored.actions, stored.summary.duration);
  const end = recording.end;
  const mismatch = end.time !== stored.summary.duration || Math.abs(end.crusher.processed - stored.summary.processed) > 1e-6;
  return { ...stored, recording, replayable: true, mismatch };
}

export const memoryFrame = (run: SavedRun, time: number) => stateAt(run.recording, time);

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length <= max;

/**
 * A saved event, held to the same limits the engine writes to. Longer text comes only from earlier builds, which
 * wrote unbounded change lists; it is shortened rather than discarding the whole memory.
 */
function readEvent(value: unknown): SimEvent | null {
  const e = value as SimEvent;
  if (!e || typeof e !== 'object' || !isString(e.id, 40) || !isNumber(e.time) || !eventKinds.includes(e.kind) || typeof e.title !== 'string' || typeof e.detail !== 'string') return null;
  return { id: e.id, time: e.time, kind: e.kind, title: clip(e.title, EVENT_LIMITS.title), detail: clip(e.detail, EVENT_LIMITS.detail) };
}

function validAction(value: unknown): Action | null {
  const a = value as Action;
  if (!a || typeof a !== 'object' || !isNumber(a.at) || a.at < 0 || a.at > 36000) return null;
  if (a.kind === 'grade') return segmentIds.includes(a.segment) ? { kind: 'grade', at: a.at, segment: a.segment } : null;
  if (a.kind === 'branch') return isNumber(a.discarded) ? { kind: 'branch', at: a.at, discarded: a.discarded } : null;
  if (a.kind === 'note') return isString(a.text, 400) && isNumber(a.pinned) && a.pinned <= a.at ? { kind: 'note', at: a.at, pinned: a.pinned, text: a.text } : null;
  if (a.kind === 'config') return { kind: 'config', at: a.at, config: validateConfig(a.config) };
  return null;
}

/** Strictly validates untrusted browser storage. Returns null for anything malformed. */
export function validateStoredRun(value: unknown): StoredRun | null {
  try {
    const run = value as StoredRun;
    if (!run || typeof run !== 'object' || run.version !== 5 || !isNumber(run.engine) || !isString(run.id, 80) || !isString(run.name, 70) || !run.name.trim() || !isString(run.savedAt, 40) || Number.isNaN(Date.parse(run.savedAt))) return null;
    const config = validateConfig(run.config);
    if (!Array.isArray(run.actions) || run.actions.length > 2000) return null;
    const actions = run.actions.map(validAction);
    if (actions.some((a) => a === null)) return null;
    for (let i = 1; i < actions.length; i++) if (actions[i]!.at < actions[i - 1]!.at) return null;
    if (!Array.isArray(run.events) || run.events.length > 600) return null;
    const events = run.events.map(readEvent);
    if (events.some((e) => e === null)) return null;
    if (!Array.isArray(run.series) || run.series.length > 2000 || !run.series.every((p) => Array.isArray(p) && p.length === 4 && p.every(isNumber))) return null;
    const s = run.summary;
    if (!s || typeof s !== 'object' || !statuses.includes(s.status) || !['duration', 'processed', 'target', 'delivered', 'waste', 'cycles', 'notes', 'interventions', 'fleetSize'].every((k) => isNumber((s as unknown as Record<string, unknown>)[k]))) return null;
    if (s.duration < 1 || s.duration > 36000) return null;
    return { ...run, config, actions: actions as Action[], events: events as SimEvent[] };
  } catch {
    return null;
  }
}

export function loadRuns(): StoredRun[] {
  const store = storage();
  if (!store) return [];
  try {
    const data: unknown = JSON.parse(store.getItem(RUNS_KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.map(validateStoredRun).filter((run): run is StoredRun => run !== null).slice(0, MAX_RUNS);
  } catch {
    return [];
  }
}

/** Saves memories. Anything the reader would reject is refused here, so a save that succeeds is a memory that reloads. */
export function persistRuns(runs: StoredRun[]) {
  const kept = runs.slice(0, MAX_RUNS);
  if (kept.some((run) => validateStoredRun(run) === null)) throw new StorageError('This memory could not be saved in a form that reloads. Nothing was changed.');
  write(RUNS_KEY, JSON.stringify(kept));
  return kept;
}

/** Summaries of memories saved by earlier models. Their stored data is left exactly as it was. */
export function loadLegacyRuns(): LegacyRun[] {
  const store = storage();
  if (!store) return [];
  return (Object.entries(LEGACY_KEYS) as [LegacyOrigin, string][]).flatMap(([origin, key]) => {
    try {
      const data: unknown = JSON.parse(store.getItem(key) ?? '[]');
      if (!Array.isArray(data)) return [];
      return data.flatMap((run): LegacyRun[] => {
        const r = run as { version?: unknown; id?: unknown; name?: unknown; savedAt?: unknown; summary?: { duration?: unknown; delivered?: unknown; notes?: unknown; processed?: unknown; target?: unknown; status?: unknown } };
        if (!r || r.version !== (origin === 'loop' ? 3 : 4) || !isString(r.id, 80) || !isString(r.name, 70) || !isString(r.savedAt, 40) || !r.summary || !isNumber(r.summary.duration) || !isNumber(r.summary.delivered)) return [];
        const s = r.summary;
        return [{
          id: r.id, origin, name: r.name, savedAt: r.savedAt, duration: s.duration as number, delivered: s.delivered as number, notes: isNumber(s.notes) ? s.notes : 0,
          ...(isNumber(s.processed) && isNumber(s.target) && statuses.includes(s.status as JobStatus) ? { processed: s.processed, target: s.target, status: s.status as JobStatus } : {}),
        }];
      });
    } catch {
      return [];
    }
  });
}

export function deleteLegacyRun(id: string) {
  const store = storage();
  if (!store) return;
  for (const key of Object.values(LEGACY_KEYS)) {
    const data: unknown = JSON.parse(store.getItem(key) ?? '[]');
    if (Array.isArray(data) && data.some((r) => (r as { id?: unknown })?.id === id)) write(key, JSON.stringify(data.filter((r) => (r as { id?: unknown })?.id !== id)));
  }
}

export function downloadScenario(config: SimConfig) {
  const blob = new Blob([JSON.stringify({ version: 3, kind: 'cat-track-quarry-scenario', config }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${config.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'scenario'}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseScenario(text: string): SimConfig {
  if (text.length > 100000) throw new Error('Scenario file is too large. Maximum size is 100 KB.');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'cat-track-scenario') throw new Error('This scenario was made for the earlier single-loop simulator (simulator-v1) and does not describe a quarry job.');
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'cat-track-quarry-scenario' && 'version' in value && value.version === 2) throw new Error('This scenario was saved by the first quarry model, before grades, truck models, and bucket loading. Start from a preset and re-enter its changes.');
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'cat-track-quarry-scenario' || !('version' in value) || value.version !== 3 || !('config' in value)) throw new Error('This is not a supported Cat Track quarry scenario file.');
  return validateConfig(value.config);
}
