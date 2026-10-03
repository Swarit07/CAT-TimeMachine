import { metrics } from './engine.ts';
import { truckPhases, validateConfig } from './model.ts';
import type { SimConfig, SimEvent, SimState, SimTruck } from './model.ts';

const SETTINGS_KEY = 'cat-track:scenario:v2';
const RUNS_KEY = 'cat-track:runs:v3';
const LEGACY_RUNS_KEY = 'cat-track:runs:v2';
export const MAX_RUNS = 8;
/** Saved replays keep one exact snapshot every five simulated seconds, plus the final second. */
export const SAMPLE_EVERY = 5;
const FRAME_HEADER = 6;
const TRUCK_FIELDS = 9;
const eventKinds = ['environment', 'operation', 'intervention', 'note'];

export interface RunSummary {
  duration: number;
  delivered: number;
  production: number;
  utilization: number;
  cycles: number;
  peakRoadQueue: number;
  peakWetness: number;
  notes: number;
  interventions: number;
}

/** Compact, versioned saved memory. Frames are numeric rows decoded on demand. */
export interface StoredRun {
  version: 3;
  id: string;
  name: string;
  savedAt: string;
  configs: SimConfig[];
  ledger: [number, number][];
  events: SimEvent[];
  frames: number[][];
  series: [number, number, number][];
  summary: RunSummary;
}

export interface SavedRun extends Omit<StoredRun, 'frames'> {
  frames: SimState[];
}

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
export function saveSettings(config: SimConfig) {
  write(SETTINGS_KEY, JSON.stringify(validateConfig(config)));
}

const round = (value: number, places: number) => Number(value.toFixed(places));

function encodeFrame(frame: SimState, configIndex: number) {
  const row = [frame.time, configIndex, round(frame.wetness, 4), round(frame.delivered, 3), frame.loaderBusySeconds, frame.gateAvailableAt];
  for (const t of frame.trucks) row.push(truckPhases.indexOf(t.phase), round(t.distance, 2), round(t.payload, 3), Math.round(t.phaseSeconds), round(t.speed, 2), round(t.fuelUsed, 3), round(t.temperature, 2), t.cycles, t.arrivedAt);
  return row;
}

export function summarize(end: SimState, peakRoadQueue: number, peakWetness: number): RunSummary {
  const m = metrics(end);
  return {
    duration: end.time, delivered: end.delivered, production: m.production, utilization: m.utilization, cycles: m.totalCycles,
    peakRoadQueue, peakWetness,
    notes: end.events.filter((e) => e.kind === 'note').length,
    interventions: end.events.filter((e) => e.kind === 'intervention').length,
  };
}

/** [time, production t/hr, modeled wetness] for charts. */
export function seriesPoint(frame: SimState): [number, number, number] {
  const m = metrics(frame);
  return [frame.time, round(m.production, 1), round(frame.wetness, 3)];
}

export function encodeRun(history: readonly SimState[], events: SimEvent[], name: string, id: string = crypto.randomUUID(), savedAt = new Date().toISOString()): StoredRun {
  const end = history.at(-1);
  if (!end || end.time < 1) throw new Error('Run the simulator before saving a memory.');
  const configs: SimConfig[] = [];
  const configIndex = new Map<SimConfig, number>();
  const indexOf = (config: SimConfig) => {
    let index = configIndex.get(config);
    if (index === undefined) {
      index = configs.findIndex((c) => JSON.stringify(c) === JSON.stringify(config));
      if (index < 0) { configs.push(config); index = configs.length - 1; }
      configIndex.set(config, index);
    }
    return index;
  };
  const ledger = new Map<number, number>();
  let peakRoadQueue = 0, peakWetness = 0;
  const frames: number[][] = [];
  const series: [number, number, number][] = [];
  for (let i = 0; i < history.length; i++) {
    const frame = history[i];
    for (const d of frame.deliveries) ledger.set(d.time, d.tonnes);
    peakWetness = Math.max(peakWetness, frame.wetness);
    const last = i === history.length - 1;
    if (frame.time % SAMPLE_EVERY === 0 || last) {
      frames.push(encodeFrame(frame, indexOf(frame.config)));
      peakRoadQueue = Math.max(peakRoadQueue, metrics(frame).roadQueue);
      series.push(seriesPoint(frame));
    }
  }
  const finalEvents = events.filter((e) => e.time <= end.time);
  return {
    version: 3, id, name: name.trim().slice(0, 70) || end.config.name, savedAt, configs,
    ledger: [...ledger].sort((a, b) => a[0] - b[0]), events: finalEvents, frames, series,
    summary: summarize({ ...end, events: finalEvents }, peakRoadQueue, peakWetness),
  };
}

export function decodeRun(stored: StoredRun): SavedRun {
  const frames = stored.frames.map((row) => {
    const time = row[0];
    const config = stored.configs[row[1]];
    const trucks: SimTruck[] = [];
    for (let i = FRAME_HEADER, n = 1; i < row.length; i += TRUCK_FIELDS, n++) {
      trucks.push({ id: `T-${String(n).padStart(2, '0')}`, phase: truckPhases[row[i]], distance: row[i + 1], payload: row[i + 2], phaseSeconds: row[i + 3], speed: row[i + 4], fuelUsed: row[i + 5], temperature: row[i + 6], cycles: row[i + 7], arrivedAt: row[i + 8] });
    }
    return {
      time, config, wetness: row[2], delivered: row[3], loaderBusySeconds: row[4], gateAvailableAt: row[5], trucks,
      deliveries: stored.ledger.filter(([t]) => t > time - 600 && t <= time).map(([t, tonnes]) => ({ time: t, tonnes })),
      events: stored.events.filter((e) => e.time <= time),
    } satisfies SimState;
  });
  return { ...stored, frames };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length <= max;

function validEvent(value: unknown): value is SimEvent {
  const e = value as SimEvent;
  return !!e && typeof e === 'object' && isString(e.id, 40) && isNumber(e.time) && eventKinds.includes(e.kind) && isString(e.title, 120) && isString(e.detail, 600);
}

/** Strictly validates untrusted browser storage. Returns null for anything malformed or stale. */
export function validateStoredRun(value: unknown): StoredRun | null {
  try {
    const run = value as StoredRun;
    if (!run || typeof run !== 'object' || run.version !== 3 || !isString(run.id, 80) || !isString(run.name, 70) || !run.name.trim() || !isString(run.savedAt, 40) || Number.isNaN(Date.parse(run.savedAt))) return null;
    if (!Array.isArray(run.configs) || !run.configs.length || run.configs.length > 500) return null;
    const configs = run.configs.map((c) => validateConfig(c));
    if (!Array.isArray(run.frames) || !run.frames.length || run.frames.length > 3601) return null;
    let previousTime = -1;
    for (const row of run.frames) {
      if (!Array.isArray(row) || !row.every(isNumber)) return null;
      const config = Number.isInteger(row[1]) ? configs[row[1]] : undefined;
      if (!config || row.length !== FRAME_HEADER + config.fleetSize * TRUCK_FIELDS) return null;
      if (row[0] <= previousTime || row[0] > 3600 || row[2] < 0 || row[2] > 1 || row[3] < 0) return null;
      for (let i = FRAME_HEADER; i < row.length; i += TRUCK_FIELDS) {
        if (!Number.isInteger(row[i]) || row[i] < 0 || row[i] >= truckPhases.length) return null;
        if (row[i + 1] < 0 || row[i + 1] > config.roadLength || row[i + 2] < 0 || row[i + 2] > config.truckCapacity + 0.01) return null;
      }
      previousTime = row[0];
    }
    if (!Array.isArray(run.ledger) || !run.ledger.every((d) => Array.isArray(d) && d.length === 2 && isNumber(d[0]) && isNumber(d[1]) && d[1] >= 0)) return null;
    if (!Array.isArray(run.events) || run.events.length > 400 || !run.events.every(validEvent)) return null;
    if (!Array.isArray(run.series) || !run.series.every((p) => Array.isArray(p) && p.length === 3 && p.every(isNumber))) return null;
    const s = run.summary;
    if (!s || typeof s !== 'object' || !['duration', 'delivered', 'production', 'utilization', 'cycles', 'peakRoadQueue', 'peakWetness', 'notes', 'interventions'].every((k) => isNumber((s as unknown as Record<string, unknown>)[k]))) return null;
    return { ...run, configs };
  } catch {
    return null;
  }
}

/** Earlier checkpoint stored full snapshots every ten seconds; convert valid ones once. */
function migrateLegacy(): StoredRun[] {
  const store = storage();
  const text = store?.getItem(LEGACY_RUNS_KEY);
  if (!store || !text) return [];
  const migrated: StoredRun[] = [];
  try {
    const data: unknown = JSON.parse(text);
    if (Array.isArray(data)) for (const run of data) {
      try {
        const frames = (run.frames as SimState[]).map((f) => ({ ...f, config: validateConfig(f.config) }));
        const encoded = validateStoredRun(encodeRun(frames, frames.at(-1)!.events, String(run.name), String(run.id), String(run.savedAt)));
        if (encoded) migrated.push(encoded);
      } catch { /* skip malformed legacy entries */ }
    }
  } catch { /* unreadable legacy data */ }
  try { store.removeItem(LEGACY_RUNS_KEY); if (migrated.length) store.setItem(RUNS_KEY, JSON.stringify(migrated)); } catch { /* keep in memory only */ }
  return migrated;
}

export function loadRuns(): StoredRun[] {
  const store = storage();
  if (!store) return [];
  try {
    const text = store.getItem(RUNS_KEY);
    if (!text) return migrateLegacy().slice(0, MAX_RUNS);
    const data: unknown = JSON.parse(text);
    if (!Array.isArray(data)) return [];
    return data.map(validateStoredRun).filter((run): run is StoredRun => run !== null).slice(0, MAX_RUNS);
  } catch {
    return [];
  }
}

export function persistRuns(runs: StoredRun[]) {
  write(RUNS_KEY, JSON.stringify(runs.slice(0, MAX_RUNS)));
  return runs.slice(0, MAX_RUNS);
}

export function downloadScenario(config: SimConfig) {
  const blob = new Blob([JSON.stringify({ version: 1, kind: 'cat-track-scenario', config }, null, 2)], { type: 'application/json' });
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
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'cat-track-scenario' || !('version' in value) || value.version !== 1 || !('config' in value)) throw new Error('This is not a supported Cat Track scenario file.');
  return validateConfig(value.config);
}
