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
export interface SimEvent {
  id: string;
  time: number;
  kind: 'environment' | 'operation' | 'intervention' | 'note';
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
export interface RunRecord {
  version: 1;
  id: string;
  name: string;
  savedAt: string;
  frames: SimState[];
}

export const MAX_SECONDS = 3600;
export const defaultConfig: SimConfig = {
  name: 'East Ridge Earthworks', fleetSize: 4, truckCapacity: 24,
  maxSpeed: 30, roadLength: 800, roadWidth: 12, grade: 3,
  roughness: 20, rainfall: 0, drainage: 60, loaderRate: 480,
  health: 95, dumpTime: 40, surface: 'gravel', seed: 42,
  startHour: 13, bottleneck: false,
};

export const limits: Record<Exclude<keyof SimConfig, 'name' | 'surface' | 'bottleneck'>, [number, number, number]> = {
  fleetSize: [1, 10, 1], truckCapacity: [10, 45, 1], maxSpeed: [10, 45, 1],
  roadLength: [400, 1600, 50], roadWidth: [8, 18, 1], grade: [0, 12, 1],
  roughness: [0, 100, 1], rainfall: [0, 40, 1], drainage: [5, 95, 5],
  loaderRate: [150, 900, 25], health: [40, 100, 1], dumpTime: [20, 120, 5],
  seed: [1, 99999, 1], startHour: [6, 18, 1],
};

export const presets: { id: string; name: string; description: string; config: SimConfig }[] = [
  { id: 'balanced', name: 'Balanced operation', description: 'Four trucks, dry gravel, healthy equipment.', config: { ...defaultConfig } },
  { id: 'rain', name: 'Wet haul road', description: 'Heavy rain, clay surface, limited drainage.', config: { ...defaultConfig, name: 'Rainfall stress test', rainfall: 30, drainage: 15, surface: 'clay', roughness: 40 } },
  { id: 'bottleneck', name: 'Road restriction', description: 'Six trucks approach a constrained road section.', config: { ...defaultConfig, name: 'East road restriction', fleetSize: 6, bottleneck: true, rainfall: 12, loaderRate: 800, truckCapacity: 16 } },
  { id: 'underfleet', name: 'Under-trucked site', description: 'A fast loader waits on a small fleet and a long route.', config: { ...defaultConfig, name: 'Fleet balance experiment', fleetSize: 2, roadLength: 1400, loaderRate: 850, maxSpeed: 22 } },
];

export function validateConfig(value: unknown): SimConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a Cat Track scenario JSON file.');
  const raw = value as Record<string, unknown>;
  const result = { ...defaultConfig };
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 70) throw new Error('Scenario name must contain 1–70 characters.');
  result.name = raw.name.trim();
  for (const [key, [min, max]] of Object.entries(limits)) {
    const number = raw[key];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) throw new Error(`${key} must be between ${min} and ${max}.`);
    if (['fleetSize', 'seed'].includes(key) && !Number.isInteger(number)) throw new Error(`${key} must be a whole number.`);
    (result as unknown as Record<string, unknown>)[key] = number;
  }
  if (raw.surface !== 'gravel' && raw.surface !== 'clay') throw new Error('Surface must be gravel or clay.');
  if (typeof raw.bottleneck !== 'boolean') throw new Error('Road restriction must be true or false.');
  result.surface = raw.surface;
  result.bottleneck = raw.bottleneck;
  return result;
}

export function requiresRestart(a: SimConfig, b: SimConfig) {
  return (['fleetSize', 'truckCapacity', 'roadLength', 'roadWidth', 'seed', 'startHour'] as const).some((key) => a[key] !== b[key]);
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
