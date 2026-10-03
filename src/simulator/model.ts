import { lengthLimits, segmentById, segmentIds, segments } from './site.ts';
import type { Leg, LoaderId, NodeId, RoadSettings, SegmentId } from './site.ts';

/** Bump when the step function changes in a way that would alter replayed outcomes. */
export const ENGINE_VERSION = 2;

export interface SimConfig {
  name: string;
  seed: number;
  startHour: number;
  shiftHours: number;
  target: number;
  fleetSize: number;
  northTrucks: number;
  payload: number;
  northOre: number;
  northWaste: number;
  northRate: number;
  westOre: number;
  westWaste: number;
  westRate: number;
  crusherRate: number;
  bufferCapacity: number;
  unloadTime: number;
  routing: 'shortest' | 'avoid-cut';
  reassign: boolean;
  rainfall: number;
  drainage: number;
  roughness: number;
  surface: 'gravel' | 'clay';
  roads: Record<SegmentId, RoadSettings>;
}

export type TruckPhase = 'unassigned' | 'returning' | 'approaching' | 'loading' | 'hauling' | 'waiting-unload' | 'unloading' | 'unavailable';
export const truckPhases: readonly TruckPhase[] = ['unassigned', 'returning', 'approaching', 'loading', 'hauling', 'waiting-unload', 'unloading', 'unavailable'];
export type WaitReason = 'loader' | 'unload' | 'buffer' | 'cut' | 'traffic' | 'no-route' | 'no-material' | null;
export type Material = 'ore' | 'waste';

export interface SimTruck {
  id: string;
  index: number;
  phase: TruckPhase;
  assignment: LoaderId | null;
  material: Material | null;
  payload: number;
  route: Leg[] | null;
  leg: number;
  offset: number;
  destination: NodeId | null;
  /** Node the truck is at, or last left. */
  node: NodeId;
  phaseSeconds: number;
  speed: number;
  wait: WaitReason;
  waitSince: number;
  arrivedAt: number;
  cycles: number;
  fuelUsed: number;
  temperature: number;
  loadedSeconds: number;
  emptySeconds: number;
  waitingSeconds: number;
  serviceSeconds: number;
}

export interface LoaderState { id: LoaderId; ore: number; waste: number; reserved: number; loading: string | null; exhausted: boolean; busySeconds: number }
export interface CrusherState { buffer: number; incoming: number; processed: number; unloading: string | null; received: number; busySeconds: number }
export type JobStatus = 'running' | 'complete' | 'deadline' | 'exhausted';
export type EventKind = 'environment' | 'operation' | 'intervention' | 'note';
export interface SimEvent { id: string; time: number; kind: EventKind; title: string; detail: string }

export interface SimState {
  time: number;
  config: SimConfig;
  trucks: SimTruck[];
  loaders: Record<LoaderId, LoaderState>;
  crusher: CrusherState;
  wasteReceived: number;
  wasteUnloading: string[];
  cutDirection: 1 | -1 | 0;
  wetness: number;
  status: JobStatus;
  stalledSince: number;
  /** [time, processed] once a minute, for rolling rates. */
  progress: [number, number][];
  events: SimEvent[];
}

const road = (id: SegmentId, patch: Partial<RoadSettings> = {}): RoadSettings => ({ length: segmentById[id].defaultLength, open: true, speed: segmentById[id].defaultSpeed, ...patch });
export const defaultRoads = (): Record<SegmentId, RoadSettings> => Object.fromEntries(segmentIds.map((id) => [id, road(id)])) as Record<SegmentId, RoadSettings>;

export const defaultConfig: SimConfig = {
  name: 'Ridgeway Quarry · day shift', seed: 42, startHour: 7, shiftHours: 4, target: 2800,
  fleetSize: 5, northTrucks: 3, payload: 30,
  northOre: 2400, northWaste: 0, northRate: 620,
  westOre: 1800, westWaste: 450, westRate: 560,
  crusherRate: 900, bufferCapacity: 150, unloadTime: 40,
  routing: 'shortest', reassign: true,
  rainfall: 0, drainage: 60, roughness: 20, surface: 'gravel',
  roads: defaultRoads(),
};

export type NumericKey = 'seed' | 'startHour' | 'shiftHours' | 'target' | 'fleetSize' | 'northTrucks' | 'payload' | 'northOre' | 'northWaste' | 'northRate' | 'westOre' | 'westWaste' | 'westRate' | 'crusherRate' | 'bufferCapacity' | 'unloadTime' | 'rainfall' | 'drainage' | 'roughness';

/** [min, max, step]. Every default and preset value sits on its field's step grid. */
export const limits: Record<NumericKey, [number, number, number]> = {
  seed: [1, 99999, 1], startHour: [5, 18, 1], shiftHours: [1, 10, 1], target: [100, 20000, 50],
  fleetSize: [1, 10, 1], northTrucks: [0, 10, 1], payload: [15, 45, 1],
  northOre: [0, 20000, 50], northWaste: [0, 10000, 50], northRate: [200, 1500, 10],
  westOre: [0, 20000, 50], westWaste: [0, 10000, 50], westRate: [200, 1500, 10],
  crusherRate: [200, 2000, 10], bufferCapacity: [40, 600, 10], unloadTime: [20, 120, 5],
  rainfall: [0, 40, 1], drainage: [5, 95, 5], roughness: [0, 100, 1],
};
export const roadSpeedLimits: [number, number, number] = [5, 50, 1];

/** Settings that redefine the job, fleet, or site geometry and therefore begin a new run. */
export const structuralKeys = ['seed', 'startHour', 'shiftHours', 'target', 'fleetSize', 'payload', 'northOre', 'northWaste', 'westOre', 'westWaste', 'bufferCapacity'] as const;

export const fieldMeta: Record<NumericKey | 'name' | 'routing' | 'reassign' | 'surface', { label: string; unit: string; hint?: string }> = {
  name: { label: 'Scenario name', unit: '' },
  seed: { label: 'Site seed', unit: '', hint: 'Varies terrain details only.' },
  startHour: { label: 'Shift start', unit: 'h' },
  shiftHours: { label: 'Shift length', unit: 'h', hint: 'The job must finish before the shift deadline.' },
  target: { label: 'Processed target', unit: 't', hint: 'Tonnes that must leave the crusher, not tonnes delivered to it.' },
  fleetSize: { label: 'Haul trucks', unit: 'trucks' },
  northTrucks: { label: 'Trucks on North pit', unit: 'trucks', hint: 'The rest work the West face. Changes apply at each truck’s next dispatch.' },
  payload: { label: 'Payload per truck', unit: 't' },
  northOre: { label: 'North pit ore', unit: 't', hint: 'Crusher feed available at this face.' },
  northWaste: { label: 'North pit unsuitable', unit: 't', hint: 'Must be stripped to the waste dump before ore.' },
  northRate: { label: 'North loader rate', unit: 't/hr', hint: 'One truck is loaded at a time.' },
  westOre: { label: 'West face ore', unit: 't' },
  westWaste: { label: 'West face unsuitable', unit: 't', hint: 'Stripped to the waste dump before the ore below it.' },
  westRate: { label: 'West loader rate', unit: 't/hr', hint: 'One truck is loaded at a time.' },
  crusherRate: { label: 'Crusher capacity', unit: 't/hr', hint: 'Processing rate from the receiving buffer to the product stockpile.' },
  bufferCapacity: { label: 'Receiving buffer', unit: 't', hint: 'Trucks wait to tip when a full payload will not fit.' },
  unloadTime: { label: 'Tipping time', unit: 's', hint: 'Seconds to tip at the crusher pocket or waste dump.' },
  routing: { label: 'Routing rule', unit: '' },
  reassign: { label: 'Reassign trucks when a face runs out', unit: '' },
  rainfall: { label: 'Rainfall', unit: 'mm/hr', hint: 'Interim site-wide approximation; segment-level effects come later.' },
  drainage: { label: 'Drainage', unit: '%' },
  roughness: { label: 'Road roughness', unit: '%' },
  surface: { label: 'Road surface', unit: '' },
};

export interface Preset { id: string; name: string; description: string; watch: string; config: SimConfig }
const withRoads = (patch: Partial<Record<SegmentId, Partial<RoadSettings>>>) => {
  const roads = defaultRoads();
  for (const [id, value] of Object.entries(patch)) roads[id as SegmentId] = { ...roads[id as SegmentId], ...value };
  return roads;
};
export const presets: Preset[] = [
  { id: 'standard', name: 'Standard shift', description: 'Five trucks, two faces, the short route through the narrow cut.', watch: 'Whether processed tonnes reach the target before the shift ends.', config: { ...defaultConfig, roads: defaultRoads() } },
  { id: 'cut-closed', name: 'Narrow cut closed', description: 'The short route is shut; every load takes the longer ring road.', watch: 'Longer cycles and how close the crusher stays to its capacity.', config: { ...defaultConfig, name: 'Ridgeway Quarry · cut closed', roads: withRoads({ 'narrow-cut': { open: false } }) } },
  { id: 'wet', name: 'Wet shift', description: 'Steady rain on a clay surface with poor drainage.', watch: 'Haul speeds fall as modeled wetness rises.', config: { ...defaultConfig, name: 'Ridgeway Quarry · wet shift', rainfall: 12, drainage: 40, surface: 'clay', roughness: 30, roads: defaultRoads() } },
  { id: 'short-fleet', name: 'Two trucks down', description: 'Only three trucks available for the same target.', watch: 'Loaders waiting for trucks while the crusher runs below capacity.', config: { ...defaultConfig, name: 'Ridgeway Quarry · short fleet', fleetSize: 3, northTrucks: 2, roads: defaultRoads() } },
];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function validateConfig(value: unknown): SimConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a Cat Track quarry scenario file.');
  const raw = value as Record<string, unknown>;
  const result: SimConfig = { ...defaultConfig, roads: defaultRoads() };
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 70) throw new Error('Scenario name must contain 1–70 characters.');
  result.name = raw.name.trim();
  for (const [key, [min, max]] of Object.entries(limits) as [NumericKey, [number, number, number]][]) {
    const n = raw[key];
    const label = fieldMeta[key].label;
    if (!isNum(n) || n < min || n > max) throw new Error(`${label} must be between ${min} and ${max}${fieldMeta[key].unit ? ` ${fieldMeta[key].unit}` : ''}.`);
    if (['fleetSize', 'northTrucks', 'seed', 'startHour', 'shiftHours'].includes(key) && !Number.isInteger(n)) throw new Error(`${label} must be a whole number.`);
    result[key] = n;
  }
  if (result.northTrucks > result.fleetSize) throw new Error('Trucks on North pit cannot exceed the number of haul trucks.');
  if (result.bufferCapacity < result.payload) throw new Error('The receiving buffer must hold at least one full payload.');
  if (raw.routing !== 'shortest' && raw.routing !== 'avoid-cut') throw new Error('Routing rule must be “shortest” or “avoid-cut”.');
  if (typeof raw.reassign !== 'boolean') throw new Error('Reassignment must be true or false.');
  if (raw.surface !== 'gravel' && raw.surface !== 'clay') throw new Error('Surface must be gravel or clay.');
  result.routing = raw.routing; result.reassign = raw.reassign; result.surface = raw.surface;
  const roads = raw.roads as Record<string, unknown> | undefined;
  if (!roads || typeof roads !== 'object') throw new Error('Road settings are missing.');
  for (const seg of segments) {
    const r = roads[seg.id] as Record<string, unknown> | undefined;
    if (!r || typeof r !== 'object') throw new Error(`${seg.label} settings are missing.`);
    const [min, max] = lengthLimits(seg);
    if (!isNum(r.length) || r.length < min || r.length > max) throw new Error(`${seg.label} length must be between ${min} and ${max} m.`);
    if (!isNum(r.speed) || r.speed < roadSpeedLimits[0] || r.speed > roadSpeedLimits[1]) throw new Error(`${seg.label} speed limit must be between ${roadSpeedLimits[0]} and ${roadSpeedLimits[1]} km/h.`);
    if (typeof r.open !== 'boolean') throw new Error(`${seg.label} must be open or closed.`);
    result.roads[seg.id] = { length: r.length, speed: r.speed, open: r.open };
  }
  return result;
}

/** Clamp a typed value into range and onto the field's step grid. */
export function normalizeValue(range: [number, number, number], value: number) {
  const [min, max, step] = range;
  if (!Number.isFinite(value)) return min;
  const snapped = min + Math.round((value - min) / step) * step;
  return Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
}
export const normalizeField = (key: NumericKey, value: number) => normalizeValue(limits[key], value);

export interface ConfigChange { key: string; label: string; from: string; to: string; structural: boolean }

function formatValue(key: string, value: unknown) {
  if (key === 'routing') return value === 'avoid-cut' ? 'avoid the narrow cut' : 'shortest open route';
  if (key === 'reassign' || key.endsWith('.open')) return key.endsWith('.open') ? (value ? 'open' : 'closed') : value ? 'on' : 'off';
  if (key === 'name') return `“${value}”`;
  if (key === 'startHour') return `${value}:00`;
  if (key.endsWith('.length')) return `${value} m`;
  if (key.endsWith('.speed')) return `${value} km/h`;
  const meta = fieldMeta[key as NumericKey];
  return meta?.unit ? `${typeof value === 'number' ? value.toLocaleString() : value} ${meta.unit}` : String(value);
}

/** Every difference between two configurations, with labels and whether it requires a new run. */
export function diffConfig(a: SimConfig, b: SimConfig): ConfigChange[] {
  const changes: ConfigChange[] = [];
  for (const key of Object.keys(b) as (keyof SimConfig)[]) {
    if (key === 'roads') continue;
    if (a[key] !== b[key]) changes.push({ key, label: fieldMeta[key as keyof typeof fieldMeta]?.label ?? key, from: formatValue(key, a[key]), to: formatValue(key, b[key]), structural: (structuralKeys as readonly string[]).includes(key) });
  }
  for (const seg of segments) {
    for (const field of ['open', 'length', 'speed'] as const) {
      const from = a.roads[seg.id][field], to = b.roads[seg.id][field];
      if (from !== to) changes.push({ key: `roads.${seg.id}.${field}`, label: `${seg.label} ${field === 'open' ? '' : field === 'length' ? 'length' : 'speed limit'}`.trim(), from: formatValue(`x.${field}`, from), to: formatValue(`x.${field}`, to), structural: field === 'length' });
    }
  }
  return changes;
}

export const requiresRestart = (a: SimConfig, b: SimConfig) => diffConfig(a, b).some((c) => c.structural);
export const shiftSeconds = (config: SimConfig) => config.shiftHours * 3600;

export function simClock(time: number, config: SimConfig, seconds = false) {
  const total = Math.floor(config.startHour * 3600 + time);
  const h = Math.floor(total / 3600) % 24;
  const m = String(Math.floor(total / 60) % 60).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h % 12 || 12}:${m}${seconds ? `:${s}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function duration(time: number) {
  const t = Math.max(0, Math.floor(time));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
