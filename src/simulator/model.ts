export interface SimConfig {
  name: string;
  fleetSize: number;
  truckCapacity: number;
  maxSpeed: number;
  roadLength: number;
  roadWidth: number;
  grade: number;
  roughness: number;
  rainfall: number;
  drainage: number;
  loaderRate: number;
  health: number;
  dumpTime: number;
  surface: 'gravel' | 'clay';
  seed: number;
  startHour: number;
  bottleneck: boolean;
}

export type TruckPhase = 'waiting' | 'loading' | 'hauling' | 'road-queue' | 'dumping' | 'returning';
export const truckPhases: readonly TruckPhase[] = ['waiting', 'loading', 'hauling', 'road-queue', 'dumping', 'returning'];
export interface SimTruck {
  id: string;
  phase: TruckPhase;
  distance: number;
  payload: number;
  phaseSeconds: number;
  speed: number;
  fuelUsed: number;
  temperature: number;
  cycles: number;
  arrivedAt: number;
}
export type EventKind = 'environment' | 'operation' | 'intervention' | 'note';
export interface SimEvent {
  id: string;
  time: number;
  kind: EventKind;
  title: string;
  detail: string;
}
export interface SimState {
  time: number;
  config: SimConfig;
  trucks: SimTruck[];
  wetness: number;
  delivered: number;
  deliveries: { time: number; tonnes: number }[];
  loaderBusySeconds: number;
  gateAvailableAt: number;
  events: SimEvent[];
}

export const MAX_SECONDS = 3600;
export const defaultConfig: SimConfig = {
  name: 'East Ridge Earthworks', fleetSize: 4, truckCapacity: 24,
  maxSpeed: 30, roadLength: 800, roadWidth: 12, grade: 3,
  roughness: 20, rainfall: 0, drainage: 60, loaderRate: 480,
  health: 95, dumpTime: 40, surface: 'gravel', seed: 42,
  startHour: 13, bottleneck: false,
};

export type NumericKey = Exclude<keyof SimConfig, 'name' | 'surface' | 'bottleneck'>;
/** [min, max, step]. Every default and preset value sits on its field's step grid. */
export const limits: Record<NumericKey, [number, number, number]> = {
  fleetSize: [1, 10, 1], truckCapacity: [10, 45, 1], maxSpeed: [10, 45, 1],
  roadLength: [400, 1600, 50], roadWidth: [8, 18, 1], grade: [0, 12, 1],
  roughness: [0, 100, 1], rainfall: [0, 40, 1], drainage: [5, 95, 5],
  loaderRate: [150, 900, 10], health: [40, 100, 1], dumpTime: [20, 120, 5],
  seed: [1, 99999, 1], startHour: [6, 18, 1],
};

/** Settings that change the fleet or route geometry and therefore begin a new run. */
export const structuralKeys = ['fleetSize', 'truckCapacity', 'roadLength', 'roadWidth', 'seed', 'startHour'] as const;

export const fieldMeta: Record<keyof SimConfig, { label: string; unit: string; hint?: string }> = {
  name: { label: 'Scenario name', unit: '' },
  rainfall: { label: 'Rainfall', unit: 'mm/hr', hint: 'Water added to the haul road surface.' },
  roughness: { label: 'Road roughness', unit: '%', hint: 'Ruts and potholes that slow every truck.' },
  drainage: { label: 'Drainage', unit: '%', hint: 'How quickly standing water leaves the road.' },
  grade: { label: 'Grade resistance', unit: '%', hint: 'Effort lost to slope; applied as resistance.' },
  surface: { label: 'Road surface', unit: '', hint: 'Clay loses more traction than gravel when wet.' },
  bottleneck: { label: 'Road restriction', unit: '', hint: 'One loaded truck at a time through the east section.' },
  maxSpeed: { label: 'Speed limit', unit: 'km/h', hint: 'Top haul speed before conditions are applied.' },
  loaderRate: { label: 'Loader capacity', unit: 't/hr', hint: 'Excavator loading rate at full condition.' },
  health: { label: 'Equipment condition', unit: '%', hint: 'Shared condition of trucks and loader.' },
  dumpTime: { label: 'Unload time', unit: 's', hint: 'Seconds a truck spends tipping at the dump.' },
  fleetSize: { label: 'Haul trucks', unit: 'trucks' },
  truckCapacity: { label: 'Payload per truck', unit: 't' },
  roadLength: { label: 'Haul loop length', unit: 'm' },
  roadWidth: { label: 'Road width', unit: 'm' },
  startHour: { label: 'Shift start', unit: 'h' },
  seed: { label: 'Site seed', unit: '', hint: 'Varies terrain details and driver pace.' },
};

export function formatSetting(key: keyof SimConfig, value: SimConfig[keyof SimConfig]) {
  if (key === 'bottleneck') return value ? 'restricted' : 'open';
  if (key === 'surface') return value === 'clay' ? 'clay' : 'gravel';
  if (key === 'name') return `“${value}”`;
  if (key === 'startHour') return `${value}:00`;
  const unit = fieldMeta[key].unit;
  return unit ? `${value} ${unit}` : String(value);
}

export interface Preset { id: string; name: string; description: string; watch: string; config: SimConfig }
export const presets: Preset[] = [
  { id: 'balanced', name: 'Dry baseline', description: 'Four trucks on dry, compacted gravel with healthy equipment.', watch: 'A steady rhythm. Save it as your reference run.', config: { ...defaultConfig } },
  { id: 'rain', name: 'Wet haul road', description: 'Heavy rain on a clay road with poor drainage.', watch: 'Surface wetness climbs and haul speed falls.', config: { ...defaultConfig, name: 'Rainfall stress test', rainfall: 30, drainage: 15, surface: 'clay', roughness: 40 } },
  { id: 'bottleneck', name: 'Road restriction', description: 'Six trucks share a one-at-a-time section of the east haul road.', watch: 'Loaded trucks stack up at the restriction.', config: { ...defaultConfig, name: 'East road restriction', fleetSize: 6, bottleneck: true, rainfall: 12, loaderRate: 800, truckCapacity: 16 } },
  { id: 'underfleet', name: 'Under-trucked site', description: 'A fast loader, a long haul, and only two trucks.', watch: 'The loader sits idle waiting for trucks.', config: { ...defaultConfig, name: 'Fleet balance experiment', fleetSize: 2, roadLength: 1400, loaderRate: 850, maxSpeed: 22 } },
];

export function validateConfig(value: unknown): SimConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a Cat Track scenario JSON file.');
  const raw = value as Record<string, unknown>;
  const result = { ...defaultConfig };
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 70) throw new Error('Scenario name must contain 1–70 characters.');
  result.name = raw.name.trim();
  for (const [key, [min, max]] of Object.entries(limits)) {
    const number = raw[key];
    const label = fieldMeta[key as NumericKey].label;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) throw new Error(`${label} must be between ${min} and ${max}.`);
    if (['fleetSize', 'seed'].includes(key) && !Number.isInteger(number)) throw new Error(`${label} must be a whole number.`);
    (result as unknown as Record<string, unknown>)[key] = number;
  }
  if (raw.surface !== 'gravel' && raw.surface !== 'clay') throw new Error('Surface must be gravel or clay.');
  if (typeof raw.bottleneck !== 'boolean') throw new Error('Road restriction must be true or false.');
  result.surface = raw.surface;
  result.bottleneck = raw.bottleneck;
  return result;
}

/** Clamp a typed value into range and onto the field's step grid. */
export function normalizeField(key: NumericKey, value: number) {
  const [min, max, step] = limits[key];
  if (!Number.isFinite(value)) return min;
  const snapped = min + Math.round((value - min) / step) * step;
  return Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
}

export function requiresRestart(a: SimConfig, b: SimConfig) {
  return structuralKeys.some((key) => a[key] !== b[key]);
}

export function changedKeys(a: SimConfig, b: SimConfig) {
  return (Object.keys(b) as (keyof SimConfig)[]).filter((key) => a[key] !== b[key]);
}

export function simClock(time: number, config: SimConfig, seconds = false) {
  const total = Math.floor(config.startHour * 3600 + time);
  const h = Math.floor(total / 3600) % 24;
  const m = String(Math.floor(total / 60) % 60).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h % 12 || 12}:${m}${seconds ? `:${s}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function duration(time: number) {
  return `${Math.floor(time / 60)}:${String(Math.floor(time) % 60).padStart(2, '0')}`;
}
