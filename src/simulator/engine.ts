import { ACCEL, GRADING, gradingSeconds, loadPlan, SOFT_SPOT, speedCap, surfaces, tipSeconds, truckModels, WEAR_PER_PASS, wetnessStep, fuelRate } from './equipment.ts';
import type { RoadCondition, SpeedCap, TruckModel } from './equipment.ts';
import { diffConfig, duration, emptyQueues, emptyTime, rainAt, requiresRestart, shiftSeconds, simClock, validateConfig } from './model.ts';
import type { LoaderState, Material, RoadState, SimConfig, SimEvent, SimState, SimTruck, TruckPhase, TruckTime, WaitReason } from './model.ts';
import { findRoute, legGrade, loaderIds, nodes, pointOnLeg, segmentById, segments } from './site.ts';
import type { EdgeCost, Leg, LoaderId, NodeId, SegmentId } from './site.ts';

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
/** Minimum following distance between trucks travelling the same way on a segment, in metres. */
export const GAP = 16;
/** A side waiting at the narrow cut longer than this gets the next turn, in seconds. */
export const CUT_FAIRNESS = 90;
/** Trucks leave the ready line this many seconds apart at shift start. */
export const DISPATCH_STAGGER = 15;
/** Consecutive seconds with no movement, loading, tipping, or processing before a stall is recorded. */
export const STALL_SECONDS = 120;
/** A queued truck must be this close to the bay before it is served (spotting). */
const SPOT_TOLERANCE = 0.5;
const MAX_EVENTS = 260;
export const WASTE_BAYS = 2;
const CUT: SegmentId = 'narrow-cut';
const segmentOrder = new Map(segments.map((s, i) => [s.id, i]));

/**
 * Operating model for a quarry shift: an approximation for comparing assumptions, not calibrated to any site
 * and not certified vehicle dynamics. The assumptions catalog lists every constant and where it came from.
 */
export function createRun(input: SimConfig): SimState {
  const config = validateConfig(input);
  const loader = (id: LoaderId): LoaderState => ({ id, ore: config.faces[id].ore, waste: config.faces[id].waste, reserved: 0, loading: null, passes: 0, timer: 0, spotted: false, exhausted: false, busySeconds: 0 });
  const roads = Object.fromEntries(segments.map((s) => [s.id, { wetness: 0, condition: config.roads[s.id].condition, softSpot: false, repaired: false, grading: null, loadedPasses: 0 } satisfies RoadState])) as Record<SegmentId, RoadState>;
  const scheduled = [
    ...config.trucks.filter((t) => t.serviceAt !== null).map((t) => `${t.id} service at ${simClock(t.serviceAt! * 60, config)}`),
    ...config.trucks.filter((t) => t.availableFrom > 0).map((t) => `${t.id} joins at ${simClock(t.availableFrom * 60, config)}`),
    ...(config.rain.some((r) => r > 0) ? [`rain: ${config.weather}`] : []),
    ...(config.issue ? [`soft spot on ${segmentById[config.issue.segment].label} at ${simClock(config.issue.at * 60, config)}`] : []),
  ];
  return {
    time: 0, config, status: 'running', stalledSince: -1, cutDirection: 0, progress: [[0, 0]], queues: emptyQueues(),
    loaders: { north: loader('north'), west: loader('west') }, roads,
    crusher: { buffer: 0, incoming: 0, processed: 0, unloading: null, received: 0, busySeconds: 0 },
    wasteReceived: 0, wasteUnloading: [],
    trucks: config.trucks.map((spec, i) => ({
      id: spec.id, index: i, model: spec.model, phase: (spec.availableFrom > 0 ? 'unavailable' : 'unassigned') as TruckPhase, assignment: spec.face,
      material: null, payload: 0, route: null, leg: 0, offset: 0, destination: null, node: 'ready' as NodeId, phaseSeconds: 0, speed: 0, velocity: 0, limit: null, grade: 0, resistance: 0,
      wait: null, waitSince: 0, arrivedAt: 0, cycles: 0, tonnes: 0, fuelUsed: 0, plan: null, service: 'none', serviceStart: 0, time: emptyTime(),
    })),
    events: [{
      id: 'start', time: 0, kind: 'operation', title: 'Shift started',
      detail: `Target ${config.target.toLocaleString()} t processed by ${simClock(shiftSeconds(config), config)}. ${config.trucks.length} trucks. ${scheduled.length ? `Scheduled: ${scheduled.join('; ')}.` : 'Nothing scheduled.'} All values are simulated.`,
    }],
  };
}

function append(state: SimState, event: Omit<SimEvent, 'id' | 'time'>, at = state.time): SimState {
  const sequence = state.events.reduce((max, e) => Math.max(max, Number(e.id.split(':').at(-1)) || 0), 0);
  const entry: SimEvent = { ...event, id: `event:${sequence + 1}`, time: clamp(Math.floor(at), 0, state.time) };
  const events = [...state.events];
  let index = events.length;
  while (index > 0 && events[index - 1].time > entry.time) index -= 1;
  events.splice(index, 0, entry);
  return { ...state, events: events.slice(-MAX_EVENTS) };
}

export function addNote(state: SimState, note: string, at = state.time): SimState {
  const clean = note.trim().slice(0, 400);
  return clean ? append(state, { kind: 'note', title: 'Superintendent note', detail: clean }, at) : state;
}

export function applyConfig(state: SimState, input: SimConfig): SimState {
  const config = validateConfig(input);
  if (requiresRestart(state.config, config)) throw new Error('Job, fleet, inventory, road construction, and weather changes require a new run.');
  const changes = diffConfig(state.config, config);
  if (!changes.length) return state;
  const closed = changes.filter((c) => c.key.endsWith('.open') && c.to === 'closed').map((c) => c.label);
  const opened = changes.filter((c) => c.key.endsWith('.open') && c.to === 'open').map((c) => c.label);
  const service = changes.filter((c) => c.key.endsWith('.service'));
  const title = changes.length === 1 && changes[0].key === 'name' ? 'Scenario renamed'
    : closed.length ? `Road closed: ${closed.join(', ')}` : opened.length ? `Road reopened: ${opened.join(', ')}`
      : service.length === changes.length ? `Service rescheduled: ${service.map((c) => c.label.replace(' service', '')).join(', ')}` : 'Operating decision changed';
  return append({ ...state, config, stalledSince: -1 }, { kind: 'intervention', title, detail: changes.map((c) => `${c.label}: ${c.from} → ${c.to}`).join(' · ') });
}

/** Whether a grader can start on a road now, and why not. */
export function gradingBlocked(state: SimState, seg: SegmentId): string | null {
  if (state.status !== 'running') return 'The shift has ended.';
  const busy = (Object.entries(state.roads) as [SegmentId, RoadState][]).find(([, r]) => r.grading);
  if (busy) return `The grader is working on ${segmentById[busy[0]].label} until ${simClock(busy[1].grading!.until, state.config)}.`;
  if (state.roads[seg].condition <= GRADING.condition && !state.roads[seg].softSpot && state.roads[seg].wetness < 0.05) return `${segmentById[seg].label} is already in good condition.`;
  return null;
}

/** Send the motor grader to a road. Traffic is slowed while it works; the road improves only when it finishes. */
export function startGrading(state: SimState, seg: SegmentId): SimState {
  const blocked = gradingBlocked(state, seg);
  if (blocked) throw new Error(blocked);
  const seconds = gradingSeconds(state.config.roads[seg].length);
  const roads = { ...state.roads, [seg]: { ...state.roads[seg], grading: { start: state.time, until: state.time + seconds } } };
  return append({ ...state, roads, stalledSince: -1 }, {
    kind: 'intervention', title: `Grading started: ${segmentById[seg].label}`,
    detail: `Motor grader working for about ${Math.round(seconds / 60)} min (modeled). Traffic is limited to ${GRADING.trafficSpeed} km/h until it finishes; then the condition resets to ${GRADING.condition}/100, standing water is reduced, and any soft spot is repaired.`,
  });
}

export function markBranch(state: SimState, discardedSeconds: number): SimState {
  return append(state, {
    kind: 'operation', title: 'Branched from recorded history',
    detail: `Simulation resumed from ${simClock(state.time, state.config, true)}. ${duration(discardedSeconds)} of later history was replaced by a new simulated path.`,
  });
}

export const legEnd = (leg: Leg): NodeId => leg.dir === 1 ? segmentById[leg.seg].to : segmentById[leg.seg].from;
export const isTravelling = (t: SimTruck) => (t.phase === 'hauling' || t.phase === 'returning') && t.route !== null && t.route.length > 0;
const isQueuedOrServed = (t: SimTruck) => t.phase === 'approaching' || t.phase === 'loading' || t.phase === 'waiting-unload' || t.phase === 'unloading';
const onLeg = (t: SimTruck, seg: SegmentId, dir: 1 | -1) => t.route !== null && t.route[t.leg]?.seg === seg && t.route[t.leg].dir === dir;
const remaining = (l: LoaderState) => l.ore + l.waste;
const legLength = (config: SimConfig, t: SimTruck) => t.route && t.route[t.leg] ? config.roads[t.route[t.leg].seg].length : 0;
/** True when a truck has reached the service point at the end of its final leg (or is standing at the node). */
const atBay = (config: SimConfig, t: SimTruck) => !t.route || !t.route[t.leg] || t.offset >= legLength(config, t) - SPOT_TOLERANCE;
const isLoader = (n: NodeId | null): n is LoaderId => n === 'north' || n === 'west';
export const desiredLoader = (t: SimTruck, config: SimConfig): LoaderId => config.trucks[t.index]?.face ?? 'north';
export const modelOf = (t: SimTruck): TruckModel => truckModels[t.model];
export const densityOf = (config: SimConfig, material: Material) => material === 'waste' ? config.wasteDensity : config.oreDensity;

/** Road state a truck experiences `along` metres from the segment's start node. */
export function roadCondition(state: SimState, seg: SegmentId, along?: number): RoadCondition {
  const set = state.config.roads[seg], r = state.roads[seg];
  const softSpot = r.softSpot && along !== undefined && Math.abs(along - set.length / 2) <= SOFT_SPOT.length / 2;
  return { surface: set.surface, posted: set.speed, condition: r.condition, wetness: r.wetness, grading: !!r.grading, softSpot };
}

/** Speed cap for a truck at its current position on a leg. */
export function capAt(state: SimState, t: SimTruck, leg: Leg, offset: number): SpeedCap {
  const length = state.config.roads[leg.seg].length;
  const along = leg.dir === 1 ? offset : length - offset;
  return speedCap(modelOf(t), t.payload, roadCondition(state, leg.seg, along), legGrade(leg, length));
}

/** Expected seconds to drive a segment one way at cruising speed (ignores acceleration and traffic). */
export function legSeconds(state: SimState, model: TruckModel, payload: number, seg: SegmentId, dir: 1 | -1) {
  const length = state.config.roads[seg].length;
  const grade = legGrade({ seg, dir }, length);
  const base = roadCondition(state, seg);
  const cruise = speedCap(model, payload, base, grade).speed;
  if (!state.roads[seg].softSpot) return length / cruise;
  const spot = Math.min(SOFT_SPOT.length, length);
  return (length - spot) / cruise + spot / speedCap(model, payload, { ...base, softSpot: true }, grade).speed;
}

/** Edge costs for the configured routing rule, for this truck at its current payload. */
function routeCost(state: SimState, t: SimTruck): EdgeCost {
  const c = state.config;
  if (c.routing === 'fastest') { const model = modelOf(t); return (seg, dir) => legSeconds(state, model, t.payload, seg.id, dir); }
  if (c.routing === 'avoid-cut') return (seg) => c.roads[seg.id].length + (seg.narrow ? 1e6 : 0);
  return (seg) => c.roads[seg.id].length;
}
export const planRoute = (state: SimState, t: SimTruck, from: NodeId, to: NodeId) => findRoute(from, to, state.config.roads, routeCost(state, t));

/** Truck position in 3D, shared by the scene and the tests. */
export function truckPose(truck: SimTruck, config: SimConfig) {
  if (truck.route && truck.route[truck.leg]) return pointOnLeg(truck.route[truck.leg], config.roads[truck.route[truck.leg].seg].length, truck.offset);
  const n = nodes[truck.node];
  return { x: n.x, z: n.z, y: n.y, heading: 0, grade: 0 };
}

/** The wettest road right now. */
export function wettest(state: SimState) {
  let best: { seg: SegmentId; wetness: number } = { seg: segments[0].id, wetness: -1 };
  for (const seg of segments) if (state.roads[seg.id].wetness > best.wetness) best = { seg: seg.id, wetness: state.roads[seg.id].wetness };
  return best;
}

export function metrics(state: SimState) {
  const c = state.config;
  const window = Math.min(600, state.time);
  let before = state.progress[0];
  for (const p of state.progress) if (p[0] <= state.time - window) before = p;
  const rateWindow = state.time - before[0];
  const queue = { loader: 0, crusher: 0, waste: 0, road: 0, blocked: 0 };
  let moving = 0, carried = 0, unavailable = 0;
  const fleetTime = emptyTime();
  for (const t of state.trucks) {
    carried += t.payload;
    if (t.phase === 'approaching') queue.loader += 1;
    if (t.phase === 'waiting-unload') queue[t.destination === 'waste' ? 'waste' : 'crusher'] += 1;
    if (isTravelling(t) && (t.wait === 'cut' || t.wait === 'traffic')) queue.road += 1;
    if (t.wait === 'no-route' || t.wait === 'no-material') queue.blocked += 1;
    if (t.speed > 0.1) moving += 1;
    if (t.phase === 'unavailable') unavailable += 1;
    for (const key of Object.keys(fleetTime) as (keyof TruckTime)[]) fleetTime[key] += t.time[key];
  }
  const inventory = loaderIds.reduce((sum, id) => sum + remaining(state.loaders[id]) + state.loaders[id].reserved, 0);
  return {
    processed: state.crusher.processed,
    target: c.target,
    progress: Math.min(1, state.crusher.processed / c.target),
    delivered: state.crusher.received,
    waste: state.wasteReceived,
    buffer: state.crusher.buffer,
    processRate: rateWindow > 0 ? (state.crusher.processed - before[1]) * 3600 / rateWindow : 0,
    crusherBusy: state.time ? state.crusher.busySeconds / state.time * 100 : 0,
    loaderBusy: { north: state.time ? state.loaders.north.busySeconds / state.time * 100 : 0, west: state.time ? state.loaders.west.busySeconds / state.time * 100 : 0 },
    queue, moving, carried, inventory, unavailable, fleetTime,
    rain: rainAt(c, state.time),
    wettest: wettest(state),
    remainingTime: Math.max(0, shiftSeconds(c) - state.time),
    totalCycles: state.trucks.reduce((sum, t) => sum + t.cycles, 0),
    fuelUsed: state.trucks.reduce((sum, t) => sum + t.fuelUsed, 0),
  };
}

/** Where every tonne from the starting inventories is now. `accounted` must always equal `start`. */
export function materialBalance(state: SimState) {
  const faces = loaderIds.reduce((sum, id) => sum + remaining(state.loaders[id]) + state.loaders[id].reserved, 0);
  const carried = state.trucks.reduce((sum, t) => sum + t.payload, 0);
  const f = state.config.faces;
  return { start: f.north.ore + f.north.waste + f.west.ore + f.west.waste, faces, carried, buffer: state.crusher.buffer, processed: state.crusher.processed, waste: state.wasteReceived,
    accounted: faces + carried + state.crusher.buffer + state.crusher.processed + state.wasteReceived };
}

const listText = (items: string[]) => items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;

/** Exactly one simulated second. Inputs are never mutated, so recorded history stays intact. */
export function step(input: SimState): SimState {
  if (input.status !== 'running') return input;
  const time = input.time + 1;
  const c = input.config;
  const rain = rainAt(c, input.time);
  const roads = {} as Record<SegmentId, RoadState>;
  for (const seg of segments) {
    const r = input.roads[seg.id], set = c.roads[seg.id];
    roads[seg.id] = { ...r, wetness: wetnessStep(r.wetness, rain, set.surface, set.drainage) };
  }
  const trucks: SimTruck[] = input.trucks.map((t) => ({ ...t, time: { ...t.time }, phaseSeconds: t.phaseSeconds + 1 }));
  const byId = new Map(trucks.map((t) => [t.id, t]));
  const loaders = { north: { ...input.loaders.north }, west: { ...input.loaders.west } };
  const crusher = { ...input.crusher };
  const queues = { ...input.queues };
  let wasteReceived = input.wasteReceived;
  let wasteUnloading = [...input.wasteUnloading];
  let state: SimState = { ...input, time, trucks, loaders, crusher, roads, queues };
  const notes: Omit<SimEvent, 'id' | 'time'>[] = [];
  let activity = false;
  const recent = (title: string, within = 600) => state.events.some((e) => e.title === title && time - e.time < within) || notes.some((n) => n.title === title);

  const setWait = (t: SimTruck, reason: WaitReason) => { if (t.wait !== reason) { t.wait = reason; t.waitSince = time; } };
  /** A truck may start a road only when the last truck to start it the same way has pulled clear. */
  const canEnter = (leg: Leg, self: SimTruck) => !trucks.some((o) => o !== self && onLeg(o, leg.seg, leg.dir) && o.offset < GAP);
  /** Plan and start a trip. Returns false (leaving the truck where it is) when the first road is not clear yet. */
  const depart = (t: SimTruck, from: NodeId, to: NodeId, phase: 'hauling' | 'returning') => {
    const route = planRoute(state, t, from, to);
    if (route && route.length && !canEnter(route[0], t)) { setWait(t, 'traffic'); return false; }
    t.node = from; t.destination = to; t.phase = phase; t.phaseSeconds = 0; t.leg = 0; t.offset = 0;
    t.route = route;
    setWait(t, route ? null : 'no-route');
    return true;
  };
  const noRoute = (detail: string) => { if (!recent('No open route')) notes.push({ kind: 'operation', title: 'No open route', detail }); };

  // 0. Scheduled road problem; grading finishes.
  if (c.issue && time >= c.issue.at * 60) {
    const r = roads[c.issue.segment];
    if (!r.softSpot && !r.repaired) {
      roads[c.issue.segment] = { ...r, softSpot: true };
      notes.push({ kind: 'environment', title: `Soft spot on ${segmentById[c.issue.segment].label}`, detail: `A ${SOFT_SPOT.length} m soft, rutted patch near the middle of the road: modeled +${SOFT_SPOT.rolling} points of rolling resistance and a ${SOFT_SPOT.speed} km/h crawl through it until the road is graded.` });
    }
  }
  for (const seg of segments) {
    const r = roads[seg.id];
    if (!r.grading || time < r.grading.until) continue;
    roads[seg.id] = { ...r, grading: null, condition: Math.min(r.condition, GRADING.condition), wetness: r.wetness * GRADING.wetnessKept, softSpot: false, repaired: r.repaired || r.softSpot };
    notes.push({ kind: 'operation', title: `Grading finished: ${seg.label}`, detail: `Condition ${Math.round(r.condition)} → ${Math.min(Math.round(r.condition), GRADING.condition)}/100; wetness ${Math.round(r.wetness * 100)}% → ${Math.round(r.wetness * GRADING.wetnessKept * 100)}%${r.softSpot ? '; soft spot repaired' : ''}.` });
  }

  // 1. The crusher processes from its receiving buffer into the product stockpile.
  const processed = Math.min(crusher.buffer, c.crusherRate / 3600);
  if (processed > 0) { crusher.buffer -= processed; crusher.processed += processed; crusher.busySeconds += 1; activity = true; }

  // 2. Finish tipping: spotting, the model's published hoist raise and lower times, and discharge.
  for (const t of trucks) {
    if (t.phase !== 'unloading' || t.phaseSeconds < tipSeconds(modelOf(t), c.tipSpot)) continue;
    activity = true;
    if (t.destination === 'crusher') { crusher.incoming -= t.payload; crusher.buffer += t.payload; crusher.received += t.payload; crusher.unloading = null; }
    else { wasteReceived += t.payload; wasteUnloading = wasteUnloading.filter((id) => id !== t.id); }
    t.tonnes += t.payload; t.payload = 0; t.material = null; t.plan = null; t.cycles += 1;
    t.phase = 'unassigned'; t.phaseSeconds = 0; t.node = t.destination ?? t.node; setWait(t, null);
  }

  // 3. Loading: the truck exchange, then whole bucket passes that move reserved tonnes from the face into the body.
  for (const id of loaderIds) {
    const l = loaders[id];
    if (!l.loading) continue;
    const t = byId.get(l.loading)!;
    const face = c.faces[id];
    if (l.reserved > 1e-9) {
      activity = true;
      l.busySeconds += 1;
      l.timer += 1;
      if (!l.spotted) { if (l.timer >= face.spotSeconds) { l.spotted = true; l.timer = 0; } }
      else if (l.timer >= face.passSeconds) {
        const amount = Math.min(t.plan?.perPass ?? l.reserved, l.reserved);
        t.payload += amount; l.reserved -= amount; l.passes += 1; l.timer = 0;
      }
    }
    if (l.reserved <= 1e-9) {
      // A loaded truck keeps the bay until its road out is clear.
      l.reserved = 0;
      if (!depart(t, id, t.material === 'waste' ? 'waste' : 'crusher', 'hauling')) continue;
      l.loading = null; l.passes = 0; l.timer = 0; l.spotted = false;
      if (!t.route) noRoute(`${t.id} is loaded at ${nodes[id].label} but has no open road to the ${t.material === 'waste' ? 'waste dump' : 'crusher'}.`);
    }
  }

  // 4. Serve the truck at the front of each loader queue. A face strips its unsuitable material before its ore.
  for (const id of loaderIds) {
    const l = loaders[id];
    const queue = trucks.filter((t) => t.phase === 'approaching' && t.destination === id).sort((a, b) => a.arrivedAt - b.arrivedAt || a.index - b.index);
    if (!l.exhausted && remaining(l) <= 1e-9 && !l.loading) {
      l.exhausted = true;
      notes.push({ kind: 'operation', title: `${nodes[id].label} face exhausted`, detail: `No material remains at ${nodes[id].label}.${queue.length ? ` ${queue.length} queued truck${queue.length > 1 ? 's need' : ' needs'} a new assignment.` : ''}` });
    }
    if (l.exhausted) { for (const t of queue) { t.phase = 'unassigned'; t.phaseSeconds = 0; t.node = id; t.route = null; setWait(t, 'no-material'); } continue; }
    if (l.loading || !queue.length || !atBay(c, queue[0])) continue;
    const t = queue[0];
    const material: Material = l.waste > 1e-9 ? 'waste' : 'ore';
    const plan = loadPlan(modelOf(t), c.faces[id], densityOf(c, material), material === 'waste' ? l.waste : l.ore);
    if (material === 'waste') l.waste -= plan.payload; else l.ore -= plan.payload;
    l.reserved = plan.payload; l.loading = t.id; l.passes = 0; l.timer = 0; l.spotted = false;
    t.phase = 'loading'; t.phaseSeconds = 0; t.material = material; t.plan = plan; setWait(t, null);
  }

  // 5. Tipping: one crusher pocket that needs room in the receiving buffer, and two waste bays.
  const waitingAt = (node: NodeId) => trucks.filter((t) => t.phase === 'waiting-unload' && t.destination === node).sort((a, b) => a.arrivedAt - b.arrivedAt || a.index - b.index);
  const crusherQueue = waitingAt('crusher');
  for (const t of crusherQueue) setWait(t, 'unload');
  if (!crusher.unloading && crusherQueue.length && atBay(c, crusherQueue[0])) {
    const t = crusherQueue[0];
    if (crusher.buffer + crusher.incoming + t.payload <= c.bufferCapacity + 1e-9) {
      crusher.unloading = t.id; crusher.incoming += t.payload;
      t.phase = 'unloading'; t.phaseSeconds = 0; setWait(t, null);
    } else setWait(t, 'buffer');
  }
  for (const t of waitingAt('waste')) {
    if (wasteUnloading.length >= WASTE_BAYS || !atBay(c, t)) { setWait(t, 'unload'); continue; }
    wasteUnloading = [...wasteUnloading, t.id];
    t.phase = 'unloading'; t.phaseSeconds = 0; setWait(t, null);
  }

  // 6. Availability: late starts, scheduled service falling due (or being moved), and returning from service.
  for (const t of trucks) {
    const spec = c.trucks[t.index];
    if (t.phase === 'unavailable') {
      if (t.service === 'in') {
        if (time >= t.serviceStart + spec.serviceMinutes * 60) {
          t.service = 'done'; t.phase = 'unassigned'; t.phaseSeconds = 0;
          notes.push({ kind: 'operation', title: `${t.id} back from service`, detail: `${spec.serviceMinutes} min of scheduled service at the service bay, plus the drive there.` });
        }
      } else if (time >= spec.availableFrom * 60) {
        t.phase = 'unassigned'; t.phaseSeconds = 0;
        if (spec.availableFrom > 0) notes.push({ kind: 'operation', title: `${t.id} joined the shift`, detail: `${modelOf(t).label} assigned to ${nodes[spec.face].label}.` });
      }
      continue;
    }
    const due = spec.serviceAt !== null && time >= spec.serviceAt * 60;
    if (t.service === 'none' && due) {
      t.service = 'due';
      const busy = t.payload > 0 || t.phase === 'loading' || t.phase === 'approaching';
      notes.push({ kind: 'operation', title: `${t.id} due for service`, detail: `Scheduled ${spec.serviceMinutes} min service at the service bay. ${busy ? 'It finishes its current load first.' : 'It is heading there now.'}` });
    } else if (t.service === 'due' && !due) {
      t.service = 'none';
      notes.push({ kind: 'intervention', title: `${t.id} service postponed`, detail: spec.serviceAt === null ? 'The scheduled service was cancelled for this shift.' : `Now due at ${simClock(spec.serviceAt * 60, c)}.` });
      if (t.phase === 'returning' && t.destination === 'ready') t.destination = desiredLoader(t, c);
    }
    // An empty truck heading back to its face turns toward the service bay at the next junction.
    if (t.service === 'due' && t.phase === 'returning' && t.destination !== 'ready') t.destination = 'ready';
  }

  // 7. Dispatch idle trucks: to service when due, else to their assigned face (or the other face when theirs has run out).
  for (const t of trucks) {
    if (t.phase !== 'unassigned') continue;
    if (t.service === 'due') {
      if (t.node === 'ready') {
        t.phase = 'unavailable'; t.service = 'in'; t.serviceStart = time; t.phaseSeconds = 0; t.route = null; t.destination = null; setWait(t, null);
        notes.push({ kind: 'operation', title: `${t.id} in service`, detail: `Out of production for ${c.trucks[t.index].serviceMinutes} min (scheduled).` });
        continue;
      }
      if (depart(t, t.node, 'ready', 'returning') && !t.route) t.phase = 'unassigned';
      continue;
    }
    if (t.node === 'ready' && time < t.index * DISPATCH_STAGGER) continue;
    let target = desiredLoader(t, c);
    if (loaders[target].exhausted || remaining(loaders[target]) + loaders[target].reserved <= 1e-9) {
      const other: LoaderId = target === 'north' ? 'west' : 'north';
      if (c.reassign && !loaders[other].exhausted && remaining(loaders[other]) > 1e-9) target = other;
      else { setWait(t, 'no-material'); continue; }
    }
    t.assignment = target;
    if (t.node === target) { t.phase = 'approaching'; t.arrivedAt = time; t.destination = target; t.route = null; setWait(t, 'loader'); continue; }
    if (!depart(t, t.node, target, 'returning')) continue;
    if (!t.route) t.phase = 'unassigned';
  }

  // 8. Travel. Leaders move first; trucks re-plan at every junction, accelerate toward the speed the road allows,
  //    and slow for grade, surface, wetness, soft spots, graders, and the trucks ahead.
  const onCut = (t: SimTruck) => isTravelling(t) && t.route![t.leg].seg === CUT;
  let cutDirection: 1 | -1 | 0 = 0;
  for (const t of trucks) if (onCut(t)) cutDirection = t.route![t.leg].dir;
  const nextLeg = (t: SimTruck) => {
    if (!isTravelling(t) || t.offset < legLength(c, t) - 1e-6) return null;
    const node = legEnd(t.route![t.leg]);
    if (node === t.destination) return null;
    return planRoute(state, t, node, t.destination!)?.[0] ?? null;
  };
  const waiters = trucks.map((t) => ({ t, next: nextLeg(t) })).filter((w) => w.next?.seg === CUT) as { t: SimTruck; next: Leg }[];
  const overdue = (dir: 1 | -1) => waiters.some((w) => w.next.dir === dir && w.t.wait === 'cut' && time - w.t.waitSince >= CUT_FAIRNESS);
  let allowed: 1 | -1 | 0 = 0;
  if (cutDirection) allowed = overdue(cutDirection === 1 ? -1 : 1) ? 0 : cutDirection;
  else if (waiters.length) {
    const loaded = waiters.find((w) => w.t.payload > 0 && !overdue(w.next.dir === 1 ? -1 : 1));
    const oldest = [...waiters].sort((a, b) => (a.t.wait === 'cut' ? a.t.waitSince : time) - (b.t.wait === 'cut' ? b.t.waitSince : time) || a.t.index - b.t.index)[0];
    allowed = (loaded ?? oldest).next.dir;
  }
  const wear = (seg: SegmentId, t: SimTruck) => {
    const r = roads[seg];
    const mass = modelOf(t).emptyMass + t.payload;
    roads[seg] = { ...r, loadedPasses: r.loadedPasses + 1, condition: Math.min(100, r.condition + WEAR_PER_PASS * mass / 74.11 * surfaces[c.roads[seg].surface].wear * (1 + 3 * r.wetness)) };
  };

  const movers = trucks.filter((t) => t.wait !== 'no-route' && (isTravelling(t) || ((t.phase === 'approaching' || t.phase === 'waiting-unload') && t.route && !atBay(c, t))))
    .sort((a, b) => segmentOrder.get(a.route![a.leg].seg)! - segmentOrder.get(b.route![b.leg].seg)! || a.route![a.leg].dir - b.route![b.leg].dir || b.offset - a.offset || a.index - b.index);
  for (const t of movers) {
    const queued = t.phase === 'approaching' || t.phase === 'waiting-unload';
    const cap = capAt(state, t, t.route![t.leg], t.offset);
    let budget = Math.min(cap.speed, t.velocity + (t.payload > 0 ? ACCEL.loaded : ACCEL.empty));
    let moved = 0;
    let reason: WaitReason = queued ? t.wait : null;
    t.limit = cap.limit; t.grade = cap.grade; t.resistance = cap.resistance;
    while (budget > 1e-9 && t.route) {
      const leg = t.route[t.leg];
      const length = c.roads[leg.seg].length;
      let limit = length, leader: SimTruck | null = null;
      for (const o of trucks) {
        if (o === t || !onLeg(o, leg.seg, leg.dir) || o.offset <= t.offset) continue;
        if (isTravelling(o) || isQueuedOrServed(o)) { const l = o.offset - GAP; if (l < limit) { limit = l; leader = o; } }
      }
      const before = t.offset;
      const advance = Math.max(0, Math.min(budget, limit - t.offset));
      t.offset += advance; budget -= advance; moved += advance;
      const node = legEnd(leg);
      const final = node === t.destination;
      if (t.offset < length - 1e-6) {
        // Joined the back of a queue at the destination: now waiting to be served.
        if (!queued && final && t.destination !== 'ready' && leader && isQueuedOrServed(leader) && t.offset >= limit - 1e-6) {
          t.phase = isLoader(t.destination) ? 'approaching' : 'waiting-unload';
          t.arrivedAt = time; t.phaseSeconds = 0;
          reason = t.phase === 'approaching' ? 'loader' : 'unload';
        } else if (!queued && budget > 1e-9) reason = 'traffic';
        break;
      }
      if (before < length - 1e-6 && t.payload > 0) wear(leg.seg, t);
      if (queued) break;
      if (final) {
        t.node = node;
        if (t.destination === 'ready') { t.phase = 'unassigned'; t.route = null; t.leg = 0; t.offset = 0; t.phaseSeconds = 0; reason = null; t.velocity = 0; }
        else {
          t.phase = isLoader(t.destination) ? 'approaching' : 'waiting-unload';
          t.arrivedAt = time; t.phaseSeconds = 0;
          reason = t.phase === 'approaching' ? 'loader' : 'unload';
        }
        break;
      }
      const replanned = planRoute(state, t, node, t.destination!);
      if (!replanned || !replanned.length) { reason = 'no-route'; break; }
      const next = replanned[0];
      if (next.seg === CUT) {
        if (allowed !== next.dir) { reason = 'cut'; break; }
        cutDirection = next.dir;
      }
      const tail = trucks.reduce((min, o) => o !== t && onLeg(o, next.seg, next.dir) ? Math.min(min, o.offset) : min, Infinity);
      if (tail < GAP) { reason = 'traffic'; break; }
      t.route = replanned; t.leg = 0; t.offset = 0; t.node = node;
      const nextCap = capAt(state, t, next, 0);
      if (nextCap.speed < budget) budget = nextCap.speed;
    }
    t.speed = moved * 3.6;
    if (t.route) t.velocity = moved;
    if (moved > 0) activity = true;
    setWait(t, reason);
    if (reason === 'no-route' && t.route) noRoute(`${t.id} cannot reach ${nodes[t.destination!].label} on open roads and is waiting at ${nodes[legEnd(t.route[t.leg])].label}.`);
  }
  for (const t of trucks) if (!movers.includes(t)) { t.speed = 0; t.velocity = 0; if (!isTravelling(t)) t.limit = null; }

  // 9. Trucks stranded without a route retry each second, in case a road reopens.
  for (const t of trucks) {
    if (t.wait !== 'no-route' || t.phase === 'unassigned') continue;
    const from = t.route && t.route[t.leg] ? legEnd(t.route[t.leg]) : t.node;
    if (t.route && t.route[t.leg] && t.offset < legLength(c, t) - 1e-6) continue;
    const route = planRoute(state, t, from, t.destination!);
    if (route && route.length && canEnter(route[0], t)) { t.route = route; t.leg = 0; t.offset = 0; t.node = from; setWait(t, null); }
  }

  // 10. Where every truck-second went, queue time by place, and modeled fuel.
  for (const t of trucks) {
    let bucket: keyof TruckTime;
    if (t.phase === 'unavailable') bucket = 'unavailable';
    else if (t.phase === 'loading') bucket = 'loading';
    else if (t.phase === 'unloading') bucket = 'tipping';
    else if (t.wait === 'no-route' || t.wait === 'no-material') { bucket = 'blocked'; queues.blocked += 1; }
    else if (t.phase === 'approaching') { bucket = 'queueLoader'; queues[t.destination === 'west' ? 'west' : 'north'] += 1; }
    else if (t.phase === 'waiting-unload') { bucket = 'queueTip'; queues[t.destination === 'waste' ? 'waste' : 'crusher'] += 1; }
    else if ((t.phase === 'hauling' || t.phase === 'returning') && t.speed < 0.1) { bucket = 'roadWait'; queues[t.wait === 'cut' ? 'cut' : 'traffic'] += 1; }
    else if (t.phase === 'hauling') bucket = 'travelLoaded';
    else if (t.phase === 'returning') bucket = 'travelEmpty';
    else bucket = 'idle';
    t.time[bucket] += 1;
    t.fuelUsed += fuelRate(modelOf(t), t.payload, t.speed / 3.6, t.speed > 0.1 ? t.resistance : 0, t.phase !== 'unavailable');
  }

  cutDirection = 0;
  for (const t of trucks) if (onCut(t)) cutDirection = t.route![t.leg].dir;
  state = { ...state, trucks, loaders, crusher, roads, queues, wasteReceived, wasteUnloading, cutDirection };
  if (time % 60 === 0) state.progress = [...state.progress, [time, crusher.processed]];

  // 11. Weather, road condition, job outcome, and other notable conditions.
  const m = metrics(state);
  for (const fraction of [0.25, 0.5, 0.75]) if (input.crusher.processed < c.target * fraction && crusher.processed >= c.target * fraction) notes.push({ kind: 'operation', title: `${fraction * 100}% of target processed`, detail: `${Math.round(crusher.processed).toLocaleString()} of ${c.target.toLocaleString()} t have left the crusher; ${Math.round(crusher.received).toLocaleString()} t have been delivered to it.` });
  const nextRain = rainAt(c, time);
  if (time === 1 && rain > 0) notes.push({ kind: 'environment', title: 'Raining at shift start', detail: `${rain} mm/hr. Source: ${c.weather}.` });
  else if (time % 3600 === 0 && nextRain !== rain) notes.push(nextRain > 0
    ? { kind: 'environment', title: rain > 0 ? 'Rain intensity changed' : 'Rain started', detail: `${nextRain} mm/hr for the next hour. Source: ${c.weather}.` }
    : { kind: 'environment', title: 'Rain stopped', detail: 'Roads now dry at rates set by their surface and drainage.' });
  const wet = segments.filter((s) => input.roads[s.id].wetness < 0.5 && roads[s.id].wetness >= 0.5).map((s) => s.label);
  const dried = segments.filter((s) => input.roads[s.id].wetness >= 0.5 && roads[s.id].wetness < 0.5).map((s) => s.label);
  if (wet.length) notes.push({ kind: 'environment', title: `${listText(wet)} ${wet.length > 1 ? 'are' : 'is'} wet`, detail: 'Modeled surface wetness passed 50%. Wet clay adds the most rolling resistance; loaded trucks climbing grades slow most.' });
  if (dried.length) notes.push({ kind: 'environment', title: `${listText(dried)} drying`, detail: 'Modeled surface wetness fell below 50%.' });
  const rutted = segments.filter((s) => input.roads[s.id].condition < 50 && roads[s.id].condition >= 50).map((s) => s.label);
  if (rutted.length) notes.push({ kind: 'operation', title: `${listText(rutted)} rutting`, detail: 'Loaded traffic has worn the surface past 50/100. Grading would restore it.' });
  if (crusherQueue.some((t) => t.wait === 'buffer') && !recent('Crusher buffer full')) notes.push({ kind: 'operation', title: 'Crusher buffer full', detail: `The receiving buffer cannot take another load; trucks wait to tip while the crusher processes ${c.crusherRate} t/hr.` });
  const atCut = trucks.filter((t) => t.wait === 'cut').length;
  if (atCut >= 2 && !recent('Queue at the narrow cut')) notes.push({ kind: 'operation', title: 'Queue at the narrow cut', detail: `${atCut} trucks are waiting for the single-lane cut to clear.` });

  if (activity) state.stalledSince = -1;
  else if (state.stalledSince < 0) state.stalledSince = time;
  if (state.stalledSince >= 0 && time - state.stalledSince === STALL_SECONDS) {
    const stuck = trucks.filter((t) => t.wait === 'no-route');
    const reason = stuck.length ? `${stuck.length} truck${stuck.length > 1 ? 's have' : ' has'} no open route. Reopen a road or change the routing rule.`
      : trucks.every((t) => t.wait === 'no-material' || t.phase === 'unavailable') ? 'Every available truck is waiting for an assignment: its face has run out and reassignment is off or nothing remains.'
        : 'Nothing has moved, loaded, tipped, or been processed for two minutes.';
    notes.push({ kind: 'operation', title: 'Operation stalled', detail: reason });
  }

  if (crusher.processed >= c.target) { state.status = 'complete'; notes.push({ kind: 'operation', title: 'Production target reached', detail: `${c.target.toLocaleString()} t processed at ${simClock(time, c)}, ${duration(shiftSeconds(c) - time)} before the shift deadline.` }); }
  else if (time >= shiftSeconds(c)) { state.status = 'deadline'; notes.push({ kind: 'operation', title: 'Shift ended before the target', detail: `${Math.round(crusher.processed).toLocaleString()} of ${c.target.toLocaleString()} t processed (${Math.round(m.progress * 100)}%). ${Math.round(crusher.buffer)} t remained in the crusher buffer.` }); }
  else if (m.inventory <= 1e-9 && m.carried <= 1e-9 && crusher.buffer <= 1e-9) { state.status = 'exhausted'; notes.push({ kind: 'operation', title: 'Material exhausted before the target', detail: `Every face is empty. ${Math.round(crusher.processed).toLocaleString()} of ${c.target.toLocaleString()} t were processed.` }); }

  for (const n of notes) state = append(state, n);
  return state;
}

export function advance(state: SimState, seconds: number) {
  const count = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  let result = state;
  for (let i = 0; i < count && result.status === 'running'; i++) result = step(result);
  return result;
}
