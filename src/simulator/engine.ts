import { MAX_SECONDS, requiresRestart, validateConfig } from './model.ts';
import type { SimConfig, SimEvent, SimState } from './model.ts';

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const GAP = 14;

/** Simplified, illustrative operational model. No Caterpillar calibration or safety predictions. */
export function createRun(input: SimConfig): SimState {
  const config = validateConfig(input);
  return {
    time: 0, config, wetness: 0.08, delivered: 0, deliveries: [], loaderBusySeconds: 0, gateAvailableAt: 0,
    trucks: Array.from({ length: config.fleetSize }, (_, i) => ({
      id: `T-${String(i + 1).padStart(2, '0')}`,
      phase: i === 0 ? 'loading' : 'returning',
      distance: i === 0 ? 0 : config.roadLength / 2 + GAP * 2 + (i - 1) * (config.roadLength / 2 - GAP * 4) / Math.max(1, config.fleetSize - 1),
      payload: 0, phaseSeconds: 0, speed: 0, fuelUsed: 0, temperature: 72, cycles: 0, arrivedAt: 0,
    })),
    events: [{ id: 'start', time: 0, kind: 'operation', title: 'Simulation started', detail: `${config.fleetSize} trucks · ${config.truckCapacity} t payload · ${config.roadLength} m haul loop. All telemetry is simulated.` }],
  };
}

function append(state: SimState, event: Omit<SimEvent, 'id' | 'time'>): SimState {
  const sequence = Number(state.events.at(-1)?.id.split(':').at(-1)) || 0;
  return { ...state, events: [...state.events, { ...event, id: `event:${sequence + 1}`, time: state.time }].slice(-160) };
}

export function addNote(state: SimState, note: string): SimState {
  const clean = note.trim().slice(0, 400);
  return clean ? append(state, { kind: 'note', title: 'Superintendent note', detail: clean }) : state;
}

export function applyConfig(state: SimState, input: SimConfig): SimState {
  const config = validateConfig(input);
  if (requiresRestart(state.config, config)) throw new Error('Fleet and route geometry changes require a new run.');
  const changed = (Object.keys(config) as (keyof SimConfig)[]).filter((key) => state.config[key] !== config[key]);
  if (!changed.length) return state;
  return append({ ...state, config }, {
    kind: 'intervention', title: 'Operating settings changed',
    detail: changed.map((key) => `${key}: ${state.config[key]} → ${config[key]}`).join(' · '),
  });
}

export function gradeRoad(state: SimState): SimState {
  return append({ ...state, wetness: Math.max(0, state.wetness - 0.25), config: { ...state.config, roughness: Math.max(0, state.config.roughness - 30) } }, {
    kind: 'intervention', title: 'Road treatment applied', detail: 'Simulation intervention: roughness reduced by up to 30 points; surface wetness reduced by up to 25 points. This is a model assumption, not a real-world treatment guarantee.',
  });
}

export function effectiveSpeed(state: SimState) {
  const c = state.config;
  const traction = 1 - state.wetness * (c.surface === 'clay' ? 0.62 : 0.38);
  const condition = (1 - c.roughness / 220) * (1 - c.grade / 45) * (0.55 + c.health / 220);
  return clamp(c.maxSpeed * traction * condition, 3, c.maxSpeed);
}

export function metrics(state: SimState) {
  const windowSeconds = Math.min(600, state.time);
  const recentTonnes = state.deliveries.filter((d) => d.time > state.time - 600).reduce((sum, d) => sum + d.tonnes, 0);
  return {
    production: windowSeconds ? recentTonnes * 3600 / windowSeconds : 0,
    averageSpeed: state.trucks.reduce((sum, t) => sum + t.speed, 0) / state.trucks.length,
    roadQueue: state.trucks.filter((t) => t.phase === 'road-queue').length,
    loadingQueue: state.trucks.filter((t) => t.phase === 'waiting').length,
    utilization: state.time ? state.loaderBusySeconds / state.time * 100 : 0,
    fuelUsed: state.trucks.reduce((sum, t) => sum + t.fuelUsed, 0),
    totalCycles: state.trucks.reduce((sum, t) => sum + t.cycles, 0),
    loadedTonnes: state.trucks.reduce((sum, t) => sum + t.payload, 0),
  };
}

/** Exactly one simulated second. Immutable snapshots make rewind independent of playback direction. */
export function step(input: SimState): SimState {
  if (input.time >= MAX_SECONDS) return input;
  const time = input.time + 1;
  const c = input.config;
  const wetness = clamp(input.wetness + c.rainfall / 21000 - (c.drainage / 100) * 0.0012 * (0.3 + input.wetness), 0, 1);
  let state: SimState = { ...input, time, wetness, trucks: input.trucks.map((t) => ({ ...t, speed: 0, phaseSeconds: t.phaseSeconds + 1 })), deliveries: input.deliveries.filter((d) => d.time > time - 600) };
  const speed = effectiveSpeed(state);
  const dumpPosition = c.roadLength / 2;
  const gatePosition = c.roadLength * 0.28;
  let justDelivered = 0;

  // Ordered updates preserve following distance without random traffic jumps.
  const outbound = state.trucks.filter((t) => t.phase === 'hauling' || t.phase === 'road-queue').sort((a, b) => b.distance - a.distance);
  let leaderDistance = state.trucks.some((t) => t.phase === 'dumping') ? dumpPosition : Infinity;
  for (const truck of outbound) {
    const variation = 0.94 + ((Number(truck.id.slice(2)) * 17 + c.seed) % 13) / 100;
    let next = Math.min(dumpPosition, truck.distance + speed * variation * 0.86 / 3.6, leaderDistance - GAP);
    if (c.bottleneck && truck.distance < gatePosition && next >= gatePosition) {
      if (time < state.gateAvailableAt) next = Math.min(next, gatePosition - 0.1);
      else state.gateAvailableAt = time + 65 + wetness * 90 + (18 - c.roadWidth) * 3;
    }
    next = Math.max(truck.distance, next);
    truck.speed = (next - truck.distance) * 3.6;
    truck.distance = next;
    truck.phase = truck.speed < 0.15 ? 'road-queue' : 'hauling';
    if (next >= dumpPosition) { truck.phase = 'dumping'; truck.phaseSeconds = 0; truck.speed = 0; }
    leaderDistance = next;
  }

  for (const truck of state.trucks) {
    if (truck.phase === 'loading') {
      state.loaderBusySeconds += 1;
      truck.payload = Math.min(c.truckCapacity, truck.payload + c.loaderRate * (0.5 + c.health / 200) / 3600);
      if (truck.payload >= c.truckCapacity - 1e-8) { truck.payload = c.truckCapacity; truck.phase = 'hauling'; truck.phaseSeconds = 0; }
    } else if (truck.phase === 'dumping' && truck.phaseSeconds >= c.dumpTime) {
      justDelivered += truck.payload;
      state.deliveries = [...state.deliveries, { time, tonnes: truck.payload }];
      truck.payload = 0;
      truck.cycles += 1;
      truck.phase = 'returning';
      truck.phaseSeconds = 0;
    }
  }

  const waiting = state.trucks.filter((t) => t.phase === 'waiting').sort((a, b) => a.arrivedAt - b.arrivedAt || a.id.localeCompare(b.id));
  waiting.forEach((truck, index) => { truck.distance = c.roadLength - GAP * (index + 1); });
  const inbound = state.trucks.filter((t) => t.phase === 'returning').sort((a, b) => b.distance - a.distance);
  let returnLeader = c.roadLength - GAP * waiting.length;
  for (const truck of inbound) {
    const previous = truck.distance;
    truck.distance = Math.max(previous, Math.min(c.roadLength, returnLeader - GAP, previous + speed / 3.6));
    truck.speed = (truck.distance - previous) * 3.6;
    const queueTail = c.roadLength - GAP * (waiting.length + 1);
    if (truck.distance >= queueTail - 0.1) {
      truck.phase = 'waiting'; truck.speed = 0; truck.arrivedAt = time; truck.phaseSeconds = 0;
      waiting.push(truck);
    }
    returnLeader = truck.distance;
  }

  const loaderClear = !state.trucks.some((t) => t.phase === 'loading' || ((t.phase === 'hauling' || t.phase === 'road-queue') && t.distance < GAP));
  if (loaderClear && waiting.length) {
    const next = waiting[0];
    next.phase = 'loading'; next.phaseSeconds = 0; next.distance = 0;
  }

  for (const truck of state.trucks) {
    const working = ['hauling', 'returning', 'loading'].includes(truck.phase);
    const burn = working ? 18 + truck.payload / c.truckCapacity * 13 + c.grade * 0.4 : 5;
    truck.fuelUsed += burn / 3600;
    const targetTemperature = working ? 82 + c.grade * 0.6 + (100 - c.health) * 0.1 : 73;
    truck.temperature += (targetTemperature - truck.temperature) * 0.007;
  }
  state.delivered += justDelivered;
  if (input.wetness < 0.5 && wetness >= 0.5) state = append(state, { kind: 'environment', title: 'Wet surface threshold reached', detail: `Modeled wetness passed 50%; configured rainfall is ${c.rainfall} mm/hr. The traction model now limits haul speed to ${speed.toFixed(1)} km/h.` });
  const q = metrics(state).roadQueue;
  if (q >= 3 && metrics(input).roadQueue < 3) state = append(state, { kind: 'operation', title: 'Road queue building', detail: `${q} trucks are stopped along the haul route. Inspect the road restriction, surface condition, and dump service time.` });
  if (justDelivered > 0 && (input.delivered === 0 || Math.floor(state.delivered / 100) > Math.floor(input.delivered / 100))) state = append(state, { kind: 'operation', title: input.delivered === 0 ? 'First load delivered' : 'Production milestone', detail: `${state.delivered.toFixed(0)} tonnes delivered. Throughput is calculated from completed unloads, not a scripted production value.` });
  return state;
}

export function advance(state: SimState, seconds: number) {
  const count = Math.min(MAX_SECONDS - state.time, Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0)));
  let result = state;
  for (let i = 0; i < count; i++) result = step(result);
  return result;
}

export function sampleFrame(frames: readonly SimState[], time: number) {
  if (!frames.length) throw new Error('No simulation frames available.');
  const target = Math.max(0, Number.isFinite(time) ? time : 0);
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) { const middle = Math.ceil((lo + hi) / 2); if (frames[middle].time <= target) lo = middle; else hi = middle - 1; }
  return frames[lo];
}
