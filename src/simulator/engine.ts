import { diffConfig, duration, requiresRestart, shiftSeconds, simClock, validateConfig } from './model.ts';
import type { LoaderState, Material, SimConfig, SimEvent, SimState, SimTruck, TruckPhase, WaitReason } from './model.ts';
import { findRoute, loaderIds, nodes, pointOnLeg, segmentById, segments } from './site.ts';
import type { Leg, LoaderId, NodeId, SegmentId } from './site.ts';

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
const MAX_EVENTS = 220;
const WASTE_BAYS = 2;
const CUT: SegmentId = 'narrow-cut';
const segmentOrder = new Map(segments.map((s, i) => [s.id, i]));

/**
 * Illustrative operating model for a quarry shift. Not calibrated to any Caterpillar machine or site;
 * the in-app assumptions describe what each setting does.
 */
export function createRun(input: SimConfig): SimState {
  const config = validateConfig(input);
  const loader = (id: LoaderId): LoaderState => ({ id, ore: id === 'north' ? config.northOre : config.westOre, waste: id === 'north' ? config.northWaste : config.westWaste, reserved: 0, loading: null, exhausted: false, busySeconds: 0 });
  return {
    time: 0, config, wetness: 0.08, status: 'running', stalledSince: -1, cutDirection: 0, progress: [[0, 0]],
    loaders: { north: loader('north'), west: loader('west') },
    crusher: { buffer: 0, incoming: 0, processed: 0, unloading: null, received: 0, busySeconds: 0 },
    wasteReceived: 0, wasteUnloading: [],
    trucks: Array.from({ length: config.fleetSize }, (_, i) => ({
      id: `T-${String(i + 1).padStart(2, '0')}`, index: i, phase: 'unassigned' as TruckPhase, assignment: i < config.northTrucks ? 'north' as LoaderId : 'west' as LoaderId,
      material: null, payload: 0, route: null, leg: 0, offset: 0, destination: null, node: 'ready' as NodeId, phaseSeconds: 0, speed: 0,
      wait: null, waitSince: 0, arrivedAt: 0, cycles: 0, fuelUsed: 0, temperature: 72,
      loadedSeconds: 0, emptySeconds: 0, waitingSeconds: 0, serviceSeconds: 0,
    })),
    events: [{ id: 'start', time: 0, kind: 'operation', title: 'Shift started', detail: `Target ${config.target.toLocaleString()} t processed by ${simClock(shiftSeconds(config), config)}. ${config.fleetSize} trucks: ${config.northTrucks} on North pit, ${config.fleetSize - config.northTrucks} on West face. All values are simulated.` }],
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
  if (requiresRestart(state.config, config)) throw new Error('Job, fleet, inventory, and road-length changes require a new run.');
  const changes = diffConfig(state.config, config);
  if (!changes.length) return state;
  const closed = changes.filter((c) => c.key.endsWith('.open') && c.to === 'closed').map((c) => c.label);
  const opened = changes.filter((c) => c.key.endsWith('.open') && c.to === 'open').map((c) => c.label);
  const title = changes.length === 1 && changes[0].key === 'name' ? 'Scenario renamed'
    : closed.length ? `Road closed: ${closed.join(', ')}` : opened.length ? `Road reopened: ${opened.join(', ')}` : 'Operating conditions changed';
  return append({ ...state, config, stalledSince: -1 }, { kind: 'intervention', title, detail: changes.map((c) => `${c.label}: ${c.from} → ${c.to}`).join(' · ') });
}

export function gradeRoad(state: SimState): SimState {
  return append({ ...state, wetness: Math.max(0, state.wetness - 0.25), config: { ...state.config, roughness: Math.max(0, state.config.roughness - 30) } }, {
    kind: 'intervention', title: 'Road treatment applied', detail: 'Modeled grading and drainage across the haul roads: roughness reduced by up to 30 points and surface wetness by up to 25 points. A model assumption, not a real-world treatment guarantee.',
  });
}

export function markBranch(state: SimState, discardedSeconds: number): SimState {
  return append(state, {
    kind: 'operation', title: 'Branched from recorded history',
    detail: `Simulation resumed from ${simClock(state.time, state.config, true)}. ${duration(discardedSeconds)} of later history was replaced by a new simulated path.`,
  });
}

/** Interim site-wide road condition factor (rain and roughness). Segment-level conditions arrive in a later checkpoint. */
export function conditionFactor(config: SimConfig, wetness: number) {
  const traction = 1 - wetness * (config.surface === 'clay' ? 0.55 : 0.33);
  return traction * (1 - config.roughness / 250);
}

/** Metres per simulated second on a segment. Loaded trucks travel at 88% of the empty speed in this interim model. */
export function travelSpeed(state: SimState, seg: SegmentId, loaded: boolean) {
  return Math.max(1, state.config.roads[seg].speed / 3.6 * conditionFactor(state.config, state.wetness) * (loaded ? 0.88 : 1));
}

export const legEnd = (leg: Leg): NodeId => leg.dir === 1 ? segmentById[leg.seg].to : segmentById[leg.seg].from;
export const isTravelling = (t: SimTruck) => (t.phase === 'hauling' || t.phase === 'returning') && t.route !== null && t.route.length > 0;
const isQueuedOrServed = (t: SimTruck) => t.phase === 'approaching' || t.phase === 'loading' || t.phase === 'waiting-unload' || t.phase === 'unloading';
const onLeg = (t: SimTruck, seg: SegmentId, dir: 1 | -1) => t.route !== null && t.route[t.leg]?.seg === seg && t.route[t.leg].dir === dir;
const remaining = (l: LoaderState) => l.ore + l.waste;
const legLength = (config: SimConfig, t: SimTruck) => t.route && t.route[t.leg] ? config.roads[t.route[t.leg].seg].length : 0;
/** True when a truck has reached the service point at the end of its final leg (or is standing at the node). */
const atBay = (config: SimConfig, t: SimTruck) => !t.route || !t.route[t.leg] || t.offset >= legLength(config, t) - SPOT_TOLERANCE;
export const desiredLoader = (t: SimTruck, config: SimConfig): LoaderId => t.index < config.northTrucks ? 'north' : 'west';

/** Truck position in the plan, shared by the scene and the tests. */
export function truckPose(truck: SimTruck, config: SimConfig) {
  if (truck.route && truck.route[truck.leg]) return pointOnLeg(truck.route[truck.leg], config.roads[truck.route[truck.leg].seg].length, truck.offset);
  const n = nodes[truck.node];
  return { x: n.x, z: n.z, heading: 0 };
}

export function metrics(state: SimState) {
  const c = state.config;
  const window = Math.min(600, state.time);
  let before = state.progress[0];
  for (const p of state.progress) if (p[0] <= state.time - window) before = p;
  const rateWindow = state.time - before[0];
  const queue = { loader: 0, crusher: 0, waste: 0, road: 0, blocked: 0 };
  let moving = 0, carried = 0;
  for (const t of state.trucks) {
    carried += t.payload;
    if (t.phase === 'approaching') queue.loader += 1;
    if (t.phase === 'waiting-unload') queue[t.destination === 'waste' ? 'waste' : 'crusher'] += 1;
    if (isTravelling(t) && (t.wait === 'cut' || t.wait === 'traffic')) queue.road += 1;
    if (t.wait === 'no-route' || t.wait === 'no-material') queue.blocked += 1;
    if (t.speed > 0.1) moving += 1;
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
    queue, moving, carried, inventory,
    remainingTime: Math.max(0, shiftSeconds(c) - state.time),
    totalCycles: state.trucks.reduce((sum, t) => sum + t.cycles, 0),
    fuelUsed: state.trucks.reduce((sum, t) => sum + t.fuelUsed, 0),
  };
}

/** Where every tonne from the starting inventories is now. `accounted` must always equal `start`. */
export function materialBalance(state: SimState) {
  const faces = loaderIds.reduce((sum, id) => sum + remaining(state.loaders[id]) + state.loaders[id].reserved, 0);
  const carried = state.trucks.reduce((sum, t) => sum + t.payload, 0);
  const c = state.config;
  return { start: c.northOre + c.northWaste + c.westOre + c.westWaste, faces, carried, buffer: state.crusher.buffer, processed: state.crusher.processed, waste: state.wasteReceived,
    accounted: faces + carried + state.crusher.buffer + state.crusher.processed + state.wasteReceived };
}

/** Exactly one simulated second. Inputs are never mutated, so recorded history stays intact. */
export function step(input: SimState): SimState {
  if (input.status !== 'running') return input;
  const time = input.time + 1;
  const c = input.config;
  const wetness = clamp(input.wetness + c.rainfall / 21000 - (c.drainage / 100) * 0.0012 * (0.3 + input.wetness), 0, 1);
  const trucks: SimTruck[] = input.trucks.map((t) => ({ ...t, phaseSeconds: t.phaseSeconds + 1 }));
  const byId = new Map(trucks.map((t) => [t.id, t]));
  const loaders = { north: { ...input.loaders.north }, west: { ...input.loaders.west } };
  const crusher = { ...input.crusher };
  let wasteReceived = input.wasteReceived;
  let wasteUnloading = [...input.wasteUnloading];
  let state: SimState = { ...input, time, wetness, trucks, loaders, crusher };
  const notes: Omit<SimEvent, 'id' | 'time'>[] = [];
  const avoidCut = c.routing === 'avoid-cut';
  let activity = false;

  const setWait = (t: SimTruck, reason: WaitReason) => { if (t.wait !== reason) { t.wait = reason; t.waitSince = time; } };
  /** A truck may start a road only when the last truck to start it the same way has pulled clear. */
  const canEnter = (leg: Leg, self: SimTruck) => !trucks.some((o) => o !== self && onLeg(o, leg.seg, leg.dir) && o.offset < GAP);
  /** Plan and start a trip. Returns false (leaving the truck where it is) when the first road is not clear yet. */
  const depart = (t: SimTruck, from: NodeId, to: NodeId, phase: 'hauling' | 'returning') => {
    const route = findRoute(from, to, c.roads, avoidCut);
    if (route && route.length && !canEnter(route[0], t)) { setWait(t, 'traffic'); return false; }
    t.node = from; t.destination = to; t.phase = phase; t.phaseSeconds = 0; t.leg = 0; t.offset = 0;
    t.route = route;
    setWait(t, route ? null : 'no-route');
    return true;
  };

  // 1. The crusher processes from its receiving buffer into the product stockpile.
  const processed = Math.min(crusher.buffer, c.crusherRate / 3600);
  if (processed > 0) { crusher.buffer -= processed; crusher.processed += processed; crusher.busySeconds += 1; activity = true; }

  // 2. Finish tipping.
  for (const t of trucks) {
    if (t.phase !== 'unloading' || t.phaseSeconds < c.unloadTime) continue;
    activity = true;
    if (t.destination === 'crusher') { crusher.incoming -= t.payload; crusher.buffer += t.payload; crusher.received += t.payload; crusher.unloading = null; }
    else { wasteReceived += t.payload; wasteUnloading = wasteUnloading.filter((id) => id !== t.id); }
    t.payload = 0; t.material = null; t.cycles += 1;
    t.phase = 'unassigned'; t.phaseSeconds = 0; t.node = t.destination ?? t.node; setWait(t, null);
  }

  // 3. Loading: the tonnes reserved at load start move from the face into the truck.
  for (const id of loaderIds) {
    const l = loaders[id];
    if (!l.loading) continue;
    const t = byId.get(l.loading)!;
    const amount = Math.min(l.reserved, (id === 'north' ? c.northRate : c.westRate) / 3600);
    if (amount > 0) { t.payload += amount; l.reserved -= amount; l.busySeconds += 1; activity = true; }
    if (l.reserved <= 1e-9) {
      // A loaded truck keeps the bay until its road out is clear.
      l.reserved = 0;
      if (!depart(t, id, t.material === 'waste' ? 'waste' : 'crusher', 'hauling')) continue;
      l.loading = null;
      if (!t.route && !state.events.some((e) => e.title === 'No open route' && time - e.time < 600) && !notes.some((n) => n.title === 'No open route')) notes.push({ kind: 'operation', title: 'No open route', detail: `${t.id} is loaded at ${nodes[id].label} but has no open road to the ${t.material === 'waste' ? 'waste dump' : 'crusher'}.` });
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
    if (l.exhausted) { for (const t of queue) { t.phase = 'unassigned'; t.phaseSeconds = 0; t.node = id; setWait(t, 'no-material'); } continue; }
    if (l.loading || !queue.length || !atBay(c, queue[0])) continue;
    const t = queue[0];
    const material: Material = l.waste > 1e-9 ? 'waste' : 'ore';
    const reserve = Math.min(c.payload, material === 'waste' ? l.waste : l.ore);
    if (material === 'waste') l.waste -= reserve; else l.ore -= reserve;
    l.reserved = reserve; l.loading = t.id;
    t.phase = 'loading'; t.phaseSeconds = 0; t.material = material; setWait(t, null);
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

  // 6. Dispatch idle trucks to their assigned face, or to the other face when theirs has run out.
  for (const t of trucks) {
    if (t.phase !== 'unassigned') continue;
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

  // 7. Travel and queue creep. Leaders move first; trucks re-plan the best open route at every junction.
  const onCut = (t: SimTruck) => isTravelling(t) && t.route![t.leg].seg === CUT;
  let cutDirection: 1 | -1 | 0 = 0;
  for (const t of trucks) if (onCut(t)) cutDirection = t.route![t.leg].dir;
  const nextLeg = (t: SimTruck) => {
    if (!isTravelling(t) || t.offset < legLength(c, t) - 1e-6 || t.leg >= t.route!.length - 1) return null;
    return findRoute(legEnd(t.route![t.leg]), t.destination!, c.roads, avoidCut)?.[0] ?? null;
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

  const movers = trucks.filter((t) => t.wait !== 'no-route' && (isTravelling(t) || ((t.phase === 'approaching' || t.phase === 'waiting-unload') && t.route && !atBay(c, t))))
    .sort((a, b) => segmentOrder.get(a.route![a.leg].seg)! - segmentOrder.get(b.route![b.leg].seg)! || a.route![a.leg].dir - b.route![b.leg].dir || b.offset - a.offset || a.index - b.index);
  for (const t of movers) {
    const queued = t.phase === 'approaching' || t.phase === 'waiting-unload';
    let budget = travelSpeed(state, t.route![t.leg].seg, t.payload > 0);
    let moved = 0;
    let reason: WaitReason = queued ? t.wait : null;
    while (budget > 1e-9 && t.route) {
      const leg = t.route[t.leg];
      const length = c.roads[leg.seg].length;
      let limit = length, leader: SimTruck | null = null;
      for (const o of trucks) {
        if (o === t || !onLeg(o, leg.seg, leg.dir) || o.offset <= t.offset) continue;
        if (isTravelling(o) || isQueuedOrServed(o)) { const l = o.offset - GAP; if (l < limit) { limit = l; leader = o; } }
      }
      const advance = Math.max(0, Math.min(budget, limit - t.offset));
      t.offset += advance; budget -= advance; moved += advance;
      const last = t.leg === t.route.length - 1;
      if (t.offset < length - 1e-6) {
        // Joined the back of a queue at the destination: now waiting to be served.
        if (!queued && last && leader && isQueuedOrServed(leader) && t.offset >= limit - 1e-6) {
          t.phase = t.destination === 'north' || t.destination === 'west' ? 'approaching' : 'waiting-unload';
          t.arrivedAt = time; t.phaseSeconds = 0;
          reason = t.phase === 'approaching' ? 'loader' : 'unload';
        } else if (!queued && budget > 1e-9) reason = 'traffic';
        break;
      }
      if (queued) break;
      const node = legEnd(leg);
      if (last) {
        t.node = node;
        t.phase = t.destination === 'north' || t.destination === 'west' ? 'approaching' : 'waiting-unload';
        t.arrivedAt = time; t.phaseSeconds = 0;
        reason = t.phase === 'approaching' ? 'loader' : 'unload';
        break;
      }
      const replanned = findRoute(node, t.destination!, c.roads, avoidCut);
      if (!replanned || !replanned.length) { reason = 'no-route'; break; }
      const next = replanned[0];
      if (next.seg === CUT) {
        if (allowed !== next.dir) { reason = 'cut'; break; }
        cutDirection = next.dir;
      }
      const tail = trucks.reduce((min, o) => o !== t && onLeg(o, next.seg, next.dir) ? Math.min(min, o.offset) : min, Infinity);
      if (tail < GAP) { reason = 'traffic'; break; }
      t.route = replanned; t.leg = 0; t.offset = 0; t.node = node;
    }
    t.speed = moved * 3.6;
    if (moved > 0) activity = true;
    setWait(t, reason);
    if (reason === 'no-route' && !state.events.some((e) => e.title === 'No open route' && time - e.time < 600) && !notes.some((n) => n.title === 'No open route')) {
      notes.push({ kind: 'operation', title: 'No open route', detail: `${t.id} cannot reach ${nodes[t.destination!].label} on open roads and is waiting at ${nodes[legEnd(t.route![t.leg])].label}.` });
    }
  }
  for (const t of trucks) if (!movers.includes(t)) t.speed = 0;

  // 8. Trucks stranded without a route retry each second, in case a road reopens.
  for (const t of trucks) {
    if (t.wait !== 'no-route' || t.phase === 'unassigned') continue;
    const from = t.route && t.route[t.leg] ? legEnd(t.route[t.leg]) : t.node;
    if (t.route && t.route[t.leg] && t.offset < legLength(c, t) - 1e-6) continue;
    const route = findRoute(from, t.destination!, c.roads, avoidCut);
    if (route && route.length && canEnter(route[0], t)) { t.route = route; t.leg = 0; t.offset = 0; t.node = from; setWait(t, null); }
  }

  // 9. Time accounting and illustrative fuel/temperature.
  for (const t of trucks) {
    const working = t.speed > 0.1 || t.phase === 'loading';
    t.fuelUsed += (working ? 18 + t.payload / c.payload * 13 : 5) / 3600;
    t.temperature += ((working ? 84 : 73) - t.temperature) * 0.007;
    if (t.speed > 0.1) { if (t.payload > 0) t.loadedSeconds += 1; else t.emptySeconds += 1; }
    else if (t.phase === 'loading' || t.phase === 'unloading') t.serviceSeconds += 1;
    else t.waitingSeconds += 1;
  }

  cutDirection = 0;
  for (const t of trucks) if (onCut(t)) cutDirection = t.route![t.leg].dir;
  state = { ...state, trucks, loaders, crusher, wasteReceived, wasteUnloading, cutDirection };
  if (time % 60 === 0) state.progress = [...state.progress, [time, crusher.processed]];

  // 10. Job outcome and notable conditions.
  const m = metrics(state);
  for (const fraction of [0.25, 0.5, 0.75]) if (input.crusher.processed < c.target * fraction && crusher.processed >= c.target * fraction) notes.push({ kind: 'operation', title: `${fraction * 100}% of target processed`, detail: `${Math.round(crusher.processed).toLocaleString()} of ${c.target.toLocaleString()} t have left the crusher; ${Math.round(crusher.received).toLocaleString()} t have been delivered to it.` });
  if (input.wetness < 0.5 && wetness >= 0.5) notes.push({ kind: 'environment', title: 'Wet surface threshold reached', detail: `Modeled wetness passed 50% with ${c.rainfall} mm/hr of rain (site-wide approximation).` });
  if (input.wetness >= 0.5 && wetness < 0.5) notes.push({ kind: 'environment', title: 'Haul roads drying', detail: 'Modeled wetness fell below 50%.' });
  const recent = (title: string) => state.events.some((e) => e.title === title && time - e.time < 600);
  if (crusherQueue.some((t) => t.wait === 'buffer') && !recent('Crusher buffer full')) notes.push({ kind: 'operation', title: 'Crusher buffer full', detail: `The receiving buffer cannot take another ${c.payload} t load; trucks wait to tip while the crusher processes ${c.crusherRate} t/hr.` });
  const atCut = trucks.filter((t) => t.wait === 'cut').length;
  if (atCut >= 2 && !recent('Queue at the narrow cut')) notes.push({ kind: 'operation', title: 'Queue at the narrow cut', detail: `${atCut} trucks are waiting for the single-lane cut to clear.` });

  if (activity) state.stalledSince = -1;
  else if (state.stalledSince < 0) state.stalledSince = time;
  if (state.stalledSince >= 0 && time - state.stalledSince === STALL_SECONDS) {
    const noRoute = trucks.filter((t) => t.wait === 'no-route');
    const reason = noRoute.length ? `${noRoute.length} truck${noRoute.length > 1 ? 's have' : ' has'} no open route. Reopen a road or change the routing rule.`
      : trucks.every((t) => t.wait === 'no-material') ? 'Every truck is waiting for an assignment: its face has run out and reassignment is off or nothing remains.'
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
