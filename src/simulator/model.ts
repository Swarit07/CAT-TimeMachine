import { surfaceIds, surfaces, truckModelIds, truckModels } from './equipment.ts';
import type { FaceLoading, LoadPlan, SpeedLimit, SurfaceId, TruckModelId } from './equipment.ts';
import { lengthLimits, loaderIds, nodes, segmentById, segmentIds, segments } from './site.ts';
import type { Leg, LoaderId, NodeId, RoadSettings, SegmentId, StandArea } from './site.ts';

/** Bump when the step function changes in a way that would alter replayed outcomes. */
export const ENGINE_VERSION = 6;
export const MAX_TRUCKS = 10;

export interface TruckSpec {
  /** Persistent asset id, e.g. T-04. */
  id: string;
  model: TruckModelId;
  face: LoaderId;
  /** Minutes after shift start when the truck joins. */
  availableFrom: number;
  /** Minutes after shift start when a scheduled service falls due, or null. */
  serviceAt: number | null;
  serviceMinutes: number;
}

export interface FaceSpec extends FaceLoading {
  /** Crusher feed at this face, t. */
  ore: number;
  /** Unsuitable material to strip first, t. */
  waste: number;
}

/** A localized road problem that appears at a scheduled time and stays until the road is graded. */
export interface RoadIssue { segment: SegmentId; at: number }
export type Routing = 'shortest' | 'fastest' | 'avoid-cut';

export interface SimConfig {
  name: string;
  seed: number;
  startHour: number;
  shiftHours: number;
  target: number;
  trucks: TruckSpec[];
  routing: Routing;
  reassign: boolean;
  faces: Record<LoaderId, FaceSpec>;
  /** Loose (as-loaded) densities, t/m³. */
  oreDensity: number;
  wasteDensity: number;
  crusherRate: number;
  bufferCapacity: number;
  /** Seconds to reverse onto a tip point, before the published hoist times. */
  tipSpot: number;
  /** Rainfall for each hour of the shift, mm/hr. */
  rain: number[];
  /** Where the rain profile came from. */
  weather: string;
  issue: RoadIssue | null;
  roads: Record<SegmentId, RoadSettings>;
  /** Roads closed by a protest sit-in. Each is also closed in `roads`; absent when there is none, so older runs are unchanged. */
  protests?: SegmentId[];
}

export type TruckPhase = 'unassigned' | 'returning' | 'approaching' | 'loading' | 'hauling' | 'waiting-unload' | 'unloading' | 'unavailable';
export const truckPhases: readonly TruckPhase[] = ['unassigned', 'returning', 'approaching', 'loading', 'hauling', 'waiting-unload', 'unloading', 'unavailable'];
export type WaitReason = 'loader' | 'unload' | 'buffer' | 'cut' | 'junction' | 'traffic' | 'no-route' | 'no-material' | null;
export type Material = 'ore' | 'waste';
export type ServiceState = 'none' | 'due' | 'in' | 'done';

/** Where each truck's seconds went. */
export interface TruckTime {
  travelLoaded: number;
  travelEmpty: number;
  queueLoader: number;
  loading: number;
  queueTip: number;
  tipping: number;
  roadWait: number;
  blocked: number;
  idle: number;
  unavailable: number;
}
export const timeKeys: (keyof TruckTime)[] = ['travelLoaded', 'travelEmpty', 'loading', 'tipping', 'queueLoader', 'queueTip', 'roadWait', 'blocked', 'idle', 'unavailable'];
export const emptyTime = (): TruckTime => ({ travelLoaded: 0, travelEmpty: 0, queueLoader: 0, loading: 0, queueTip: 0, tipping: 0, roadWait: 0, blocked: 0, idle: 0, unavailable: 0 });

export interface SimTruck {
  id: string;
  index: number;
  model: TruckModelId;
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
  /** Displacement over the last second, km/h. */
  speed: number;
  /** Speed carried into the next second, m/s. */
  velocity: number;
  /** What capped the truck's speed in the last second, when travelling. */
  limit: SpeedLimit | null;
  /** Grade and total resistance where the truck is, %. */
  grade: number;
  resistance: number;
  wait: WaitReason;
  waitSince: number;
  arrivedAt: number;
  cycles: number;
  tonnes: number;
  fuelUsed: number;
  /** The plan for the load in the body (or being loaded). */
  plan: LoadPlan | null;
  service: ServiceState;
  serviceStart: number;
  /** The bay this truck holds, from entering it until it has pulled clear of the place's zone. */
  bay: { node: StandArea; slot: number } | null;
  time: TruckTime;
}

export interface LoaderState {
  id: LoaderId;
  ore: number;
  waste: number;
  /** Tonnes committed to the truck being loaded and not yet in its body. */
  reserved: number;
  loading: string | null;
  /** Passes completed for the current truck. */
  passes: number;
  /** Seconds into the current truck exchange or pass. */
  timer: number;
  /** The truck being loaded has finished reversing into position. */
  spotted: boolean;
  exhausted: boolean;
  busySeconds: number;
}
export interface CrusherState { buffer: number; incoming: number; processed: number; unloading: string | null; received: number; busySeconds: number }

export interface RoadState {
  wetness: number;
  condition: number;
  softSpot: boolean;
  /** The scheduled problem has been repaired and will not recur. */
  repaired: boolean;
  grading: { start: number; until: number } | null;
  loadedPasses: number;
}

/** Truck-seconds spent waiting, by place. */
export interface QueueTime { north: number; west: number; crusher: number; waste: number; cut: number; traffic: number; blocked: number }
export const emptyQueues = (): QueueTime => ({ north: 0, west: 0, crusher: 0, waste: 0, cut: 0, traffic: 0, blocked: 0 });

export type JobStatus = 'running' | 'complete' | 'deadline' | 'exhausted';
export type EventKind = 'environment' | 'operation' | 'intervention' | 'note';
export interface SimEvent { id: string; time: number; kind: EventKind; title: string; detail: string }
/** Longest event title and detail, in characters. The engine never writes longer text and saved memories are held to it. */
export const EVENT_LIMITS = { title: 160, detail: 800 } as const;

export interface SimState {
  time: number;
  config: SimConfig;
  trucks: SimTruck[];
  loaders: Record<LoaderId, LoaderState>;
  crusher: CrusherState;
  roads: Record<SegmentId, RoadState>;
  wasteReceived: number;
  wasteUnloading: string[];
  cutDirection: 1 | -1 | 0;
  queues: QueueTime;
  status: JobStatus;
  stalledSince: number;
  /** [time, processed] once a minute, for rolling rates. */
  progress: [number, number][];
  events: SimEvent[];
}

const road = (id: SegmentId, patch: Partial<RoadSettings> = {}): RoadSettings => {
  const s = segmentById[id];
  return { length: s.defaultLength, open: true, speed: s.defaultSpeed, surface: s.defaultSurface, drainage: s.defaultDrainage, condition: s.defaultCondition, ...patch };
};
export const defaultRoads = (): Record<SegmentId, RoadSettings> => Object.fromEntries(segmentIds.map((id) => [id, road(id)])) as Record<SegmentId, RoadSettings>;
const withRoads = (patch: Partial<Record<SegmentId, Partial<RoadSettings>>>) => {
  const roads = defaultRoads();
  for (const [id, value] of Object.entries(patch)) roads[id as SegmentId] = { ...roads[id as SegmentId], ...value };
  return roads;
};

export const truckId = (n: number) => `T-${String(n).padStart(2, '0')}`;
const truck = (n: number, model: TruckModelId, face: LoaderId, patch: Partial<TruckSpec> = {}): TruckSpec => ({ id: truckId(n), model, face, availableFrom: 0, serviceAt: null, serviceMinutes: 45, ...patch });
export const defaultTrucks = (): TruckSpec[] => [
  truck(1, '745', 'north'), truck(2, '745', 'north'), truck(3, '745', 'north'),
  truck(4, '745', 'west', { serviceAt: 120, serviceMinutes: 45 }), truck(5, '730', 'west'),
];
export const defaultFaces = (): Record<LoaderId, FaceSpec> => ({
  north: { ore: 2600, waste: 0, bucket: 4.6, fill: 90, passSeconds: 28, spotSeconds: 35 },
  west: { ore: 1800, waste: 450, bucket: 3.8, fill: 95, passSeconds: 26, spotSeconds: 30 },
});

export const DRY = 'No rain';
/** Hourly precipitation for 7–11 AM, Peoria, Illinois, 8 July 2025. Regional reanalysis context, not a haul-road measurement. */
export const HISTORICAL_RAIN = { label: 'Open-Meteo historical, Peoria IL, 8 Jul 2025, 7–11 AM', values: [0, 5.1, 7.1, 0.3], url: 'https://open-meteo.com/en/docs/historical-weather-api' };

export const defaultConfig: SimConfig = {
  name: 'Ridgeway Quarry · day shift', seed: 42, startHour: 7, shiftHours: 4, target: 2900,
  trucks: defaultTrucks(), routing: 'shortest', reassign: true,
  faces: defaultFaces(), oreDensity: 1.65, wasteDensity: 1.35,
  crusherRate: 900, bufferCapacity: 150, tipSpot: 20,
  rain: [0, 0, 0, 0], weather: DRY, issue: null,
  roads: defaultRoads(),
};

/** A fresh, deep copy so edits never share nested objects with the preset. */
export const cloneConfig = (config: SimConfig): SimConfig => structuredClone(config);

export type NumericKey = 'seed' | 'startHour' | 'shiftHours' | 'target' | 'oreDensity' | 'wasteDensity' | 'crusherRate' | 'bufferCapacity' | 'tipSpot';
export type FaceKey = 'ore' | 'waste' | 'bucket' | 'fill' | 'passSeconds' | 'spotSeconds';
export type TruckKey = 'availableFrom' | 'serviceAt' | 'serviceMinutes';
export type RoadKey = 'speed' | 'drainage' | 'condition';

/** [min, max, step]. Every default and preset value sits on its field's step grid. */
export const limits: Record<NumericKey, [number, number, number]> = {
  seed: [1, 99999, 1], startHour: [5, 18, 1], shiftHours: [1, 10, 1], target: [100, 20000, 50],
  oreDensity: [1, 2.4, 0.05], wasteDensity: [1, 2.4, 0.05],
  crusherRate: [200, 2000, 10], bufferCapacity: [40, 600, 10], tipSpot: [5, 90, 5],
};
export const faceLimits: Record<FaceKey, [number, number, number]> = {
  ore: [0, 20000, 50], waste: [0, 10000, 50], bucket: [1, 12, 0.1], fill: [50, 110, 5], passSeconds: [15, 60, 1], spotSeconds: [10, 120, 5],
};
export const truckLimits: Record<TruckKey, [number, number, number]> = { availableFrom: [0, 600, 15], serviceAt: [0, 600, 15], serviceMinutes: [15, 240, 5] };
export const roadLimits: Record<RoadKey, [number, number, number]> = { speed: [5, 50, 1], drainage: [0, 100, 5], condition: [0, 100, 5] };
export const rainLimits: [number, number, number] = [0, 50, 0.1];
export const issueLimits: [number, number, number] = [0, 600, 15];

export const fieldMeta: Record<NumericKey | 'name' | 'routing' | 'reassign', { label: string; unit: string; hint?: string }> = {
  name: { label: 'Scenario name', unit: '' },
  seed: { label: 'Site seed', unit: '', hint: 'Varies terrain details only.' },
  startHour: { label: 'Shift start', unit: 'h' },
  shiftHours: { label: 'Shift length', unit: 'h', hint: 'The job must finish before the shift deadline.' },
  target: { label: 'Processed target', unit: 't', hint: 'Tonnes that must leave the crusher, not tonnes delivered to it.' },
  oreDensity: { label: 'Ore loose density', unit: 't/m³', hint: 'Blasted, as-loaded material. Converts bucket and body volume to tonnes.' },
  wasteDensity: { label: 'Unsuitable loose density', unit: 't/m³', hint: 'Lighter material fills the body by volume before it reaches rated payload.' },
  crusherRate: { label: 'Crusher capacity', unit: 't/hr', hint: 'Processing rate from the receiving buffer to the product stockpile.' },
  bufferCapacity: { label: 'Receiving buffer', unit: 't', hint: 'Trucks wait to tip when their load will not fit.' },
  tipSpot: { label: 'Reverse and spot to tip', unit: 's', hint: 'Added to each model’s published hoist raise and lower times.' },
  routing: { label: 'Routing rule', unit: '' },
  reassign: { label: 'Reassign trucks when a face runs out', unit: '' },
};
export const faceMeta: Record<FaceKey, { label: string; unit: string; hint?: string }> = {
  ore: { label: 'Ore', unit: 't', hint: 'Crusher feed available at this face.' },
  waste: { label: 'Unsuitable', unit: 't', hint: 'Stripped to the waste dump before the ore.' },
  bucket: { label: 'Bucket', unit: 'm³', hint: 'Heaped bucket capacity.' },
  fill: { label: 'Fill factor', unit: '%', hint: 'Share of the heaped bucket actually carried each pass.' },
  passSeconds: { label: 'Pass cycle', unit: 's', hint: 'Dig, swing, dump, and return for one bucket.' },
  spotSeconds: { label: 'Truck exchange', unit: 's', hint: 'Time for a truck to reverse into the loading position.' },
};
export const roadMeta: Record<RoadKey, { label: string; unit: string }> = {
  speed: { label: 'Speed limit', unit: 'km/h' }, drainage: { label: 'Drainage', unit: '%' }, condition: { label: 'Starting condition', unit: '/100 rutting' },
};
export const routingLabels: Record<Routing, string> = { shortest: 'Shortest distance', fastest: 'Fastest for conditions', 'avoid-cut': 'Avoid the narrow cut' };

export interface Preset { id: string; name: string; description: string; watch: string; config: SimConfig }
export const presets: Preset[] = [
  { id: 'standard', name: 'Standard shift', description: 'Dry roads, five trucks, T-04 due for service at 9:00.', watch: 'Whether processed tonnes reach the target before the shift ends.', config: cloneConfig(defaultConfig) },
  {
    id: 'wet', name: 'Morning storm', description: 'A recorded July storm; the narrow cut softens at 9:30.', watch: 'Clay roads stay wet long after the rock roads dry.',
    config: { ...cloneConfig(defaultConfig), name: 'Ridgeway Quarry · morning storm', rain: [...HISTORICAL_RAIN.values], weather: HISTORICAL_RAIN.label, issue: { segment: 'narrow-cut', at: 150 } },
  },
  { id: 'cut-closed', name: 'Narrow cut closed', description: 'The short route is shut; every load takes the ring road.', watch: 'Longer cycles and a crusher waiting for trucks.', config: { ...cloneConfig(defaultConfig), name: 'Ridgeway Quarry · cut closed', roads: withRoads({ 'narrow-cut': { open: false } }) } },
  {
    id: 'short-fleet', name: 'Two trucks down', description: 'Three trucks for the same target.', watch: 'Loaders waiting for trucks while the crusher runs below capacity.',
    config: { ...cloneConfig(defaultConfig), name: 'Ridgeway Quarry · short fleet', trucks: [truck(1, '745', 'north'), truck(2, '745', 'north'), truck(4, '745', 'west', { serviceAt: 120, serviceMinutes: 45 })] },
  },
];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const unitText = (unit: string) => unit && !unit.startsWith('/') ? ` ${unit}` : '';
function num(raw: unknown, range: [number, number, number], label: string, unit = '', integer = false) {
  const [min, max] = range;
  if (!isNum(raw) || raw < min || raw > max) throw new Error(`${label} must be between ${min} and ${max}${unitText(unit)}.`);
  if (integer && !Number.isInteger(raw)) throw new Error(`${label} must be a whole number.`);
  return raw;
}

export const largestPayload = (config: Pick<SimConfig, 'trucks'>) => Math.max(...config.trucks.map((t) => truckModels[t.model].ratedPayload));

export function validateConfig(value: unknown): SimConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a Cat Track quarry scenario file.');
  const raw = value as Record<string, unknown>;
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 70) throw new Error('Scenario name must contain 1–70 characters.');
  const shiftHours = num(raw.shiftHours, limits.shiftHours, 'Shift length', 'h', true);
  const shiftMinutes = shiftHours * 60;
  const result = { name: raw.name.trim() } as SimConfig;
  for (const [key, range] of Object.entries(limits) as [NumericKey, [number, number, number]][]) {
    result[key] = num(raw[key], range, fieldMeta[key].label, fieldMeta[key].unit, ['seed', 'startHour', 'shiftHours'].includes(key));
  }
  if (raw.routing !== 'shortest' && raw.routing !== 'fastest' && raw.routing !== 'avoid-cut') throw new Error('Routing rule must be shortest, fastest, or avoid-cut.');
  if (typeof raw.reassign !== 'boolean') throw new Error('Reassignment must be true or false.');
  result.routing = raw.routing; result.reassign = raw.reassign;

  if (!Array.isArray(raw.trucks) || raw.trucks.length < 1 || raw.trucks.length > MAX_TRUCKS) throw new Error(`The fleet needs between 1 and ${MAX_TRUCKS} trucks.`);
  const ids = new Set<string>();
  result.trucks = raw.trucks.map((item) => {
    const t = item as Record<string, unknown>;
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^T-\d{2}$/.test(t.id) || ids.has(t.id)) throw new Error('Each truck needs a unique id like T-04.');
    ids.add(t.id);
    if (!truckModelIds.includes(t.model as TruckModelId)) throw new Error(`${t.id} must be one of: ${truckModelIds.map((m) => truckModels[m].label).join(', ')}.`);
    if (t.face !== 'north' && t.face !== 'west') throw new Error(`${t.id} must be assigned to North pit or West face.`);
    const availableFrom = num(t.availableFrom, truckLimits.availableFrom, `${t.id} start`, 'min');
    if (availableFrom >= shiftMinutes) throw new Error(`${t.id} must join before the shift ends.`);
    const serviceAt = t.serviceAt === null ? null : num(t.serviceAt, truckLimits.serviceAt, `${t.id} service time`, 'min');
    if (serviceAt !== null && serviceAt >= shiftMinutes) throw new Error(`${t.id}’s service must fall within the shift.`);
    return { id: t.id, model: t.model as TruckModelId, face: t.face, availableFrom, serviceAt, serviceMinutes: num(t.serviceMinutes, truckLimits.serviceMinutes, `${t.id} service length`, 'min') };
  });

  const faces = raw.faces as Record<string, Record<string, unknown>> | undefined;
  if (!faces || typeof faces !== 'object') throw new Error('Loading face settings are missing.');
  result.faces = {} as Record<LoaderId, FaceSpec>;
  for (const id of loaderIds) {
    const f = faces[id];
    if (!f || typeof f !== 'object') throw new Error(`${nodes[id].label} settings are missing.`);
    result.faces[id] = Object.fromEntries((Object.keys(faceLimits) as FaceKey[]).map((key) => [key, num(f[key], faceLimits[key], `${nodes[id].label} ${faceMeta[key].label.toLowerCase()}`, faceMeta[key].unit)])) as unknown as FaceSpec;
  }
  if (result.bufferCapacity < largestPayload(result)) throw new Error(`The receiving buffer must hold at least one full ${largestPayload(result)} t payload.`);

  if (!Array.isArray(raw.rain) || raw.rain.length !== shiftHours) throw new Error('The rain profile needs one value for each hour of the shift.');
  result.rain = raw.rain.map((r, i) => num(r, rainLimits, `Rain in hour ${i + 1}`, 'mm/hr'));
  if (typeof raw.weather !== 'string' || raw.weather.length > 120) throw new Error('Weather source must be a short description.');
  result.weather = raw.weather || DRY;
  if (raw.issue === null) result.issue = null;
  else {
    const issue = raw.issue as Record<string, unknown> | undefined;
    if (!issue || typeof issue !== 'object' || !segmentIds.includes(issue.segment as SegmentId)) throw new Error('The road problem must name a road segment.');
    const at = num(issue.at, issueLimits, 'Road problem time', 'min');
    if (at >= shiftMinutes) throw new Error('The road problem must appear within the shift.');
    result.issue = { segment: issue.segment as SegmentId, at };
  }

  const roads = raw.roads as Record<string, unknown> | undefined;
  if (!roads || typeof roads !== 'object') throw new Error('Road settings are missing.');
  result.roads = {} as Record<SegmentId, RoadSettings>;
  for (const seg of segments) {
    const r = roads[seg.id] as Record<string, unknown> | undefined;
    if (!r || typeof r !== 'object') throw new Error(`${seg.label} settings are missing.`);
    const length = num(r.length, lengthLimits(seg), `${seg.label} length`, 'm');
    if (typeof r.open !== 'boolean') throw new Error(`${seg.label} must be open or closed.`);
    if (!surfaceIds.includes(r.surface as SurfaceId)) throw new Error(`${seg.label} surface must be ${surfaceIds.map((s) => surfaces[s].label.toLowerCase()).join(', ')}.`);
    result.roads[seg.id] = {
      length, open: r.open, surface: r.surface as SurfaceId,
      speed: num(r.speed, roadLimits.speed, `${seg.label} speed limit`, 'km/h'),
      drainage: num(r.drainage, roadLimits.drainage, `${seg.label} drainage`, '%'),
      condition: num(r.condition, roadLimits.condition, `${seg.label} starting condition`),
    };
  }
  // A protest only holds a road that is closed: reopening the road ends the sit-in.
  if (raw.protests !== undefined) {
    if (!Array.isArray(raw.protests)) throw new Error('Protests must be a list of road segments.');
    const held = segmentIds.filter((id) => (raw.protests as unknown[]).includes(id) && !result.roads[id].open);
    if (held.length) result.protests = held;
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

/** Resize the hourly rain profile when the shift length changes. */
export const resizeRain = (rain: number[], hours: number) => Array.from({ length: hours }, (_, i) => rain[i] ?? 0);

export interface ConfigChange { key: string; label: string; from: string; to: string; structural: boolean }

export const clockAt = (config: Pick<SimConfig, 'startHour'>, minutes: number) => simClock(minutes * 60, config as SimConfig);
const truckText = (t: TruckSpec) => `${truckModels[t.model].label} at ${nodes[t.face].label}`;
const fleetText = (trucks: TruckSpec[]) => {
  const counts = new Map<string, number>();
  for (const t of trucks) counts.set(truckModels[t.model].label, (counts.get(truckModels[t.model].label) ?? 0) + 1);
  return `${trucks.length} truck${trucks.length === 1 ? '' : 's'} (${[...counts].map(([label, n]) => `${n}× ${label}`).join(', ')})`;
};
export const rainTotal = (rain: number[]) => rain.reduce((sum, r) => sum + r, 0);
const rainText = (config: SimConfig) => rainTotal(config.rain) ? `${Number(rainTotal(config.rain).toFixed(1))} mm over the shift` : 'dry';
const issueText = (config: SimConfig) => config.issue ? `soft spot on ${segmentById[config.issue.segment].label} at ${clockAt(config, config.issue.at)}` : 'none';
const serviceText = (config: SimConfig, t: TruckSpec) => t.serviceAt === null ? 'none' : `${clockAt(config, t.serviceAt)} for ${t.serviceMinutes} min`;
const number = (value: number, unit: string) => `${value.toLocaleString()}${unitText(unit)}`;

/** Every difference between two configurations, in plain language, and whether it requires a new run. */
const protestText = (c: SimConfig) => c.protests?.length ? c.protests.map((id) => segmentById[id].label).join(', ') : 'none';

export function diffConfig(a: SimConfig, b: SimConfig): ConfigChange[] {
  const changes: ConfigChange[] = [];
  const push = (key: string, label: string, from: string, to: string, structural: boolean) => { if (from !== to) changes.push({ key, label, from, to, structural }); };
  push('name', 'Scenario name', `“${a.name}”`, `“${b.name}”`, false);
  for (const key of Object.keys(limits) as NumericKey[]) {
    if (a[key] === b[key]) continue;
    const meta = fieldMeta[key];
    push(key, meta.label, key === 'startHour' ? `${a[key]}:00` : number(a[key], meta.unit), key === 'startHour' ? `${b[key]}:00` : number(b[key], meta.unit), key !== 'crusherRate' && key !== 'tipSpot');
  }
  push('routing', 'Routing rule', routingLabels[a.routing].toLowerCase(), routingLabels[b.routing].toLowerCase(), false);
  push('reassign', fieldMeta.reassign.label, a.reassign ? 'on' : 'off', b.reassign ? 'on' : 'off', false);
  // Trucks are compared by their persistent id, so a model swap between two trucks is a change even when the
  // fleet's totals stay the same. Adding, removing, re-ordering, or re-modelling a truck needs a new run.
  push('trucks', 'Fleet', fleetText(a.trucks), fleetText(b.trucks), true);
  const before = new Map(a.trucks.map((t) => [t.id, t]));
  const after = new Set(b.trucks.map((t) => t.id));
  for (const t of a.trucks) if (!after.has(t.id)) push(`trucks.${t.id}`, t.id, truckText(t), 'removed', true);
  for (const u of b.trucks) {
    const t = before.get(u.id);
    if (!t) { push(`trucks.${u.id}`, u.id, 'not in the fleet', truckText(u), true); continue; }
    push(`trucks.${u.id}.model`, `${u.id} model`, truckModels[t.model].label, truckModels[u.model].label, true);
    push(`trucks.${u.id}.face`, `${u.id} assignment`, nodes[t.face].label, nodes[u.face].label, false);
    push(`trucks.${u.id}.availableFrom`, `${u.id} joins`, clockAt(a, t.availableFrom), clockAt(b, u.availableFrom), false);
    push(`trucks.${u.id}.service`, `${u.id} service`, serviceText(a, t), serviceText(b, u), false);
  }
  const shared = (list: TruckSpec[]) => list.filter((t) => before.has(t.id) && after.has(t.id)).map((t) => t.id).join(', ');
  push('trucks.order', 'Fleet order', shared(a.trucks), shared(b.trucks), true);
  for (const id of loaderIds) for (const key of Object.keys(faceLimits) as FaceKey[]) {
    const meta = faceMeta[key];
    push(`faces.${id}.${key}`, `${nodes[id].label} ${meta.label.toLowerCase()}`, number(a.faces[id][key], meta.unit), number(b.faces[id][key], meta.unit), key === 'ore' || key === 'waste');
  }
  push('rain', 'Rain', rainText(a), rainText(b), true);
  if (a.rain.join() !== b.rain.join() && rainText(a) === rainText(b)) push('rain', 'Rain profile', a.rain.join(' / ') + ' mm/hr', b.rain.join(' / ') + ' mm/hr', true);
  push('weather', 'Weather source', a.weather, b.weather, true);
  push('issue', 'Road problem', issueText(a), issueText(b), true);
  for (const seg of segments) {
    const ra = a.roads[seg.id], rb = b.roads[seg.id];
    push(`roads.${seg.id}.open`, seg.label, ra.open ? 'open' : 'closed', rb.open ? 'open' : 'closed', false);
    push(`roads.${seg.id}.speed`, `${seg.label} speed limit`, `${ra.speed} km/h`, `${rb.speed} km/h`, false);
    push(`roads.${seg.id}.length`, `${seg.label} length`, `${ra.length} m`, `${rb.length} m`, true);
    push(`roads.${seg.id}.surface`, `${seg.label} surface`, surfaces[ra.surface].label.toLowerCase(), surfaces[rb.surface].label.toLowerCase(), true);
    push(`roads.${seg.id}.drainage`, `${seg.label} drainage`, `${ra.drainage}%`, `${rb.drainage}%`, true);
    push(`roads.${seg.id}.condition`, `${seg.label} starting condition`, `${ra.condition}`, `${rb.condition}`, true);
  }
  push('protests', 'Protest sit-in', protestText(a), protestText(b), false);
  return changes;
}

export const requiresRestart = (a: SimConfig, b: SimConfig) => diffConfig(a, b).some((c) => c.structural);
export const shiftSeconds = (config: SimConfig) => config.shiftHours * 3600;
/** Rainfall in effect at a simulated second, mm/hr. */
export const rainAt = (config: SimConfig, time: number) => config.rain[Math.min(config.rain.length - 1, Math.floor(time / 3600))] ?? 0;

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
