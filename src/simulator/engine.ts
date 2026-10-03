import { ACCEL, GRADING, gradingSeconds, loadPlan, SOFT_SPOT, speedCap, surfaces, tipSeconds, truckModels, WEAR_PER_PASS, wetnessStep, fuelRate } from './equipment.ts';
import type { RoadCondition, SpeedCap, TruckModel } from './equipment.ts';
import { diffConfig, duration, emptyQueues, emptyTime, EVENT_LIMITS, rainAt, requiresRestart, shiftSeconds, simClock, validateConfig } from './model.ts';
import type { LoaderState, Material, RoadState, SimConfig, SimEvent, SimState, SimTruck, TruckPhase, TruckTime, WaitReason } from './model.ts';
import { accessRoad, bayStand, findRoute, isServicePoint, isStandArea, LANE, legGrade, loaderIds, nodes, outline, pointOnLeg, readySlot, SERVICE_BAYS, segmentById, segments, STAND_BLEND, tipPoints, turnPose, turnSpan, zones } from './site.ts';
import type { EdgeCost, Leg, LoaderId, NodeId, SegmentId, ServicePoint, Stand, StandArea } from './site.ts';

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
/** Bays at each place: one loading position per face, one crusher pocket, the dump's bays, and the service bays. */
export const BAYS: Record<StandArea, number> = { north: 1, west: 1, crusher: 1, waste: WASTE_BAYS, ready: SERVICE_BAYS };
export { LANE };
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
      wait: null, waitSince: 0, arrivedAt: 0, cycles: 0, tonnes: 0, fuelUsed: 0, plan: null, service: 'none', serviceStart: 0, bay: null, time: emptyTime(),
    })),
    events: [{
      id: 'start', time: 0, kind: 'operation', title: 'Shift started',
      detail: `Target ${config.target.toLocaleString()} t processed by ${simClock(shiftSeconds(config), config)}. ${config.trucks.length} trucks. ${scheduled.length ? `Scheduled: ${scheduled.join('; ')}.` : 'Nothing scheduled.'} All values are simulated.`,
    }],
  };
}

/** Shorten text to `max` characters, ending with an ellipsis when anything was cut. */
export const clip = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

function append(state: SimState, event: Omit<SimEvent, 'id' | 'time'>, at = state.time): SimState {
  const sequence = state.events.reduce((max, e) => Math.max(max, Number(e.id.split(':').at(-1)) || 0), 0);
  const entry: SimEvent = { ...event, title: clip(event.title, EVENT_LIMITS.title), detail: clip(event.detail, EVENT_LIMITS.detail), id: `event:${sequence + 1}`, time: clamp(Math.floor(at), 0, state.time) };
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

/** Changes listed in full while they fit an event's detail, then counted: “… · and 12 more changes”. */
export function listChanges(lines: string[]) {
  const shown: string[] = [];
  const more = (n: number) => n ? `and ${n} more change${n > 1 ? 's' : ''}` : '';
  for (const line of lines) {
    const left = lines.length - shown.length - 1;
    if ([...shown, line, more(left)].filter(Boolean).join(' · ').length > EVENT_LIMITS.detail) break;
    shown.push(line);
  }
  return [...shown, more(lines.length - shown.length)].filter(Boolean).join(' · ');
}

export function applyConfig(state: SimState, input: SimConfig): SimState {
  const config = validateConfig(input);
  if (requiresRestart(state.config, config)) throw new Error('Job, fleet, inventory, road construction, and weather changes require a new run.');
  const changes = diffConfig(state.config, config);
  if (!changes.length) return state;
  const closed = changes.filter((c) => c.key.endsWith('.open') && c.to === 'closed').map((c) => c.label);
  const opened = changes.filter((c) => c.key.endsWith('.open') && c.to === 'open').map((c) => c.label);
  const service = changes.filter((c) => c.key.endsWith('.service'));
  const protest = changes.find((c) => c.key === 'protests');
  const title = changes.length === 1 && changes[0].key === 'name' ? 'Scenario renamed'
    : protest && closed.length ? `Protest sit-in blocks ${closed.join(', ')}` : protest && opened.length ? `Protest cleared: ${opened.join(', ')} reopened`
    : closed.length ? `Road closed: ${closed.join(', ')}` : opened.length ? `Road reopened: ${opened.join(', ')}`
      : service.length === changes.length ? `Service rescheduled: ${service.map((c) => c.label.replace(' service', '')).join(', ')}` : 'Operating decision changed';
  return append({ ...state, config, stalledSince: -1 }, { kind: 'intervention', title, detail: listChanges(changes.map((c) => `${c.label}: ${c.from} → ${c.to}`)) });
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

export const legStart = (leg: Leg): NodeId => leg.dir === 1 ? segmentById[leg.seg].from : segmentById[leg.seg].to;

/** Where a truck in a bay stands. A face's loading position is the end of its road, facing out (it reverses in). */
function bayPose(config: SimConfig, bay: NonNullable<SimTruck['bay']>): Stand {
  if (bay.node === 'crusher' || bay.node === 'waste' || bay.node === 'ready') return bayStand(bay.node, bay.slot);
  const seg = accessRoad[bay.node];
  const n = nodes[bay.node];
  return { x: n.x, z: n.z, y: n.y, heading: pointOnLeg({ seg, dir: 1 }, config.roads[seg].length, 0).heading };
}

/** Where a truck stands off the road at `node`: its bay, or its own place on the ready line. */
function standAt(truck: SimTruck, config: SimConfig, node: NodeId): Stand {
  if (truck.bay && truck.bay.node === node) return bayPose(config, truck.bay);
  if (node === 'ready') return readySlot(truck.index);
  const n = nodes[node];
  return { x: n.x, z: n.z, y: n.y, heading: 0 };
}
/** Whether a truck is heading for a stand at the end of `leg`: a bay it holds there, or the ready line. */
const headingForStand = (truck: SimTruck, end: NodeId) => (truck.bay !== null && truck.bay.node === end) || (end === 'ready' && truck.destination === 'ready');

/**
 * Between a stand and the lane, `k` from 0 (at `a`) to 1 (at `b`): a curve that bends through the node's turning area,
 * so a truck leaves or reaches its stand along the line to the node, clear of neighbouring stands. It turns in the
 * middle of the manoeuvre, nearest the node, and not while it is still beside the lanes or other stands.
 */
const manoeuvre = (a: Stand, b: Stand, via: { x: number; z: number }, k: number) => {
  const t = clamp(k, 0, 1), u = 1 - t, s = t * t * (3 - 2 * t);
  const r = clamp((t - 0.2) / 0.6, 0, 1), turn = r * r * (3 - 2 * r);
  const d = ((b.heading - a.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  return { x: u * u * a.x + 2 * u * t * via.x + t * t * b.x, z: u * u * a.z + 2 * u * t * via.z + t * t * b.z, y: a.y + (b.y - a.y) * s, heading: a.heading + d * turn };
};

/**
 * Where a truck physically is, shared by the scene and the tests. On a two-way road it keeps to the right-hand
 * lane; the single-lane cut is driven down the middle. Through a junction it follows the turn from its lane on one
 * road into its lane on the next, over the metres either side of the node its turn needs (`turnPose`), on the route it
 * committed to at the stop line. Off the road it stands in a bay or its place on the ready line, and over the last
 * (or first) STAND_BLEND metres of the road it moves between the lane and that stand.
 */
export function truckPose(truck: SimTruck, config: SimConfig) {
  const leg = truck.route?.[truck.leg];
  if (!leg) return { ...standAt(truck, config, truck.node), grade: 0 };
  const length = config.roads[leg.seg].length;
  const p = pointOnLeg(leg, length, truck.offset);
  const lane = segmentById[leg.seg].narrow ? 0 : LANE;
  const road = { x: p.x - Math.cos(p.heading) * lane, z: p.z + Math.sin(p.heading) * lane, y: p.y, heading: p.heading };
  const end = legEnd(leg), start = legStart(leg);
  if (isStandArea(end) && headingForStand(truck, end) && truck.offset > length - STAND_BLEND[end]) {
    const k = (truck.offset - (length - STAND_BLEND[end])) / STAND_BLEND[end];
    return { ...manoeuvre(road, standAt(truck, config, end), nodes[end], k), grade: p.grade * (1 - clamp(k, 0, 1)) };
  }
  if (truck.leg === 0 && isStandArea(start) && truck.node === start && truck.offset < STAND_BLEND[start]) {
    const k = truck.offset / STAND_BLEND[start];
    return { ...manoeuvre(standAt(truck, config, start), road, nodes[start], k), grade: p.grade * clamp(k, 0, 1) };
  }
  const next = truck.route![truck.leg + 1], previous = truck.leg > 0 ? truck.route![truck.leg - 1] : undefined;
  const into = next ? turnSpan(end, leg.seg, next.seg, config.roads) : 0, out = previous ? turnSpan(start, previous.seg, leg.seg, config.roads) : 0;
  if (next && truck.offset > length - into) return { ...turnPose(end, leg.seg, next.seg, config.roads, truck.offset - (length - into)), y: p.y };
  if (previous && truck.offset < out) return { ...turnPose(start, previous.seg, leg.seg, config.roads, out + truck.offset), y: p.y };
  return { ...road, grade: p.grade };
}

const smooth = (edge0: number, edge1: number, x: number) => { const t = clamp((x - edge0) / (edge1 - edge0), 0, 1); return t * t * (3 - 2 * t); };
/** How far a tipping truck's body is raised, 0 to 1 of the drawn hoist angle. */
export const MAX_TILT = 0.92;

/**
 * The pose the scene draws: truckPose, plus the tipping manoeuvre. A tipping truck reverses straight back from its
 * bay (which faces away from the hopper or the dump edge) toward the tip point, raises the body, and pulls forward
 * again. `tilt` is the body angle in radians and `fill` the share of a full load shown in the body.
 */
export function drawnPose(t: SimTruck, state: SimState) {
  const c = state.config;
  const pose = truckPose(t, c);
  let { x, z } = pose;
  const { y, heading } = pose;
  const model = modelOf(t);
  let tilt = 0, fill = t.payload / model.ratedPayload;
  if (t.phase === 'unloading' && (t.destination === 'crusher' || t.destination === 'waste')) {
    const progress = Math.min(1, t.phaseSeconds / tipSeconds(model, c.tipSpot));
    const tip = tipPoints[t.destination];
    const turn = smooth(0, 0.2, progress) * (1 - smooth(0.88, 1, progress));
    const back = turn * Math.max(0, Math.hypot(tip.x - x, tip.z - z) - 12);
    x -= Math.sin(heading) * back; z -= Math.cos(heading) * back;
    const tipping = clamp((progress - 0.22) / 0.62, 0, 1);
    tilt = Math.sin(tipping * Math.PI) * MAX_TILT;
    fill *= 1 - smooth(0.32, 0.68, tipping);
  }
  return { x, y, z, heading, pitch: Math.atan(pose.grade / 100), tilt, fill };
}

/** The ground outline of a truck as drawn: pitched by the grade, and with a raised body reaching further back. */
export const drawnOutline = (t: SimTruck, pose: { x: number; z: number; heading: number; tilt: number; pitch: number }) => outline(pose, modelOf(t).drawScale, pose.tilt, pose.pitch);

const sameLeg = (a: Leg | undefined, b: Leg | undefined) => !!a && !!b && a.seg === b.seg && a.dir === b.dir;
const angleLerp = (a: number, b: number, k: number) => a + (((b - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI) * k;

/**
 * Where the scene draws a truck `k` (0 to 1) of the way from one second (`a`, in `from`) to the next (`b`, in `to`).
 * A truck driving its route is drawn along it, through any junction turn and stand manoeuvre, so between seconds it
 * is exactly where the engine's path puts it, at any speed. Otherwise (standing, loading, tipping, or a change of
 * trip) the two poses are blended, and a jump further than a second of travel snaps.
 */
export function drawnPoseBetween(a: SimTruck, from: SimState, b: SimTruck, to: SimState, k: number) {
  const pb = drawnPose(b, to);
  if (a === b || k >= 1) return pb;
  const w = Math.max(0, k), route = b.route;
  if (route?.[b.leg] && a.route?.[a.leg] && (b.leg === a.leg || b.leg === a.leg + 1) && sameLeg(a.route[a.leg], route[a.leg])) {
    const first = to.config.roads[route[a.leg].seg].length;
    const travelled = b.leg === a.leg ? b.offset - a.offset : first - a.offset + b.offset;
    if (travelled > 1e-9 && travelled < 40) {
      const d = a.offset + travelled * w;
      return drawnPose(d <= first ? { ...b, leg: a.leg, offset: d, node: a.node } : { ...b, offset: d - first }, to);
    }
  }
  // Pulling into its place on the ready line, where the route ends with the trip: along the rest of the last leg.
  const last = a.route?.[a.leg];
  if (last && !route && b.node === legEnd(last)) {
    const travelled = to.config.roads[last.seg].length - a.offset;
    if (travelled > 1e-9 && travelled < 40) return drawnPose({ ...a, offset: a.offset + travelled * w }, to);
  }
  const pa = drawnPose(a, from);
  const m = Math.hypot(pb.x - pa.x, pb.z - pa.z) < 40 ? w : 1;
  const mix = (x: number, y: number) => x + (y - x) * m;
  return { x: mix(pa.x, pb.x), y: mix(pa.y, pb.y), z: mix(pa.z, pb.z), heading: angleLerp(pa.heading, pb.heading, m), pitch: mix(pa.pitch, pb.pitch), tilt: mix(pa.tilt, pb.tilt), fill: mix(pa.fill, pb.fill) };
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

  // Zones (site.zones). Every node has a stop line on each road that meets it. Inside a node's zone one truck moves at
  // a time, so trucks waiting on different roads, crossing, entering, or leaving a stand never meet there.
  const zone = zones(c.roads);
  const stopLine = (leg: Leg) => c.roads[leg.seg].length - zone[legEnd(leg)][leg.seg]!;
  /** Standing in its bay or place: no road to follow, or arrived at the end of the road to its destination. */
  const atStand = (t: SimTruck) => !t.route || !t.route[t.leg] || (!isTravelling(t) && legEnd(t.route[t.leg]) === t.destination && atBay(c, t));
  /** Moving in `node`'s zone: past a stop line toward the node, or not yet clear of the zone on the way out. */
  const inZone = (o: SimTruck, node: NodeId) => {
    const leg = o.route?.[o.leg];
    if (!leg || atStand(o)) return false;
    if (legEnd(leg) === node && o.offset > stopLine(leg) + 1e-6) return true;
    return legStart(leg) === node && o.offset < zone[node][leg.seg]! - 1e-6;
  };
  // A truck that was in a zone when this second began is drawn there for part of it, so its zone is not free to
  // anyone else until the next second, whenever it leaves during this one.
  const startedIn = new Map((Object.keys(nodes) as NodeId[]).map((node) => [node, new Set(input.trucks.filter((o) => inZone(o, node)).map((o) => o.id))]));
  const zoneFree = (node: NodeId, self: SimTruck) => !trucks.some((o) => o !== self && (inZone(o, node) || startedIn.get(node)!.has(o.id)));
  const atStopLine = (o: SimTruck, node: NodeId) => { const leg = o.route?.[o.leg]; return !!leg && legEnd(leg) === node && Math.abs(o.offset - stopLine(leg)) < 1e-6; };
  /** Past its stop line and so committed to the road after it: the route it holds is the one it committed to there. */
  const committedTo = (t: SimTruck, node: NodeId) => {
    const leg = t.route?.[t.leg];
    if (!leg) return false;
    if (legEnd(leg) === node) return true;
    const next = t.route![t.leg + 1];
    return !!next && legEnd(next) === node && t.offset > stopLine(leg) + 1e-6;
  };

  // The single-lane cut runs one way at a time. Every truck standing at a stop line whose next road is the cut is
  // waiting for it, including trucks stranded there that can continue now a road has reopened. A side waiting
  // CUT_FAIRNESS seconds gets the next turn; otherwise loaded trucks go first. Decided once per second, before
  // anyone moves, and applied to every entry: at junctions and on departure. A truck past its stop line with the
  // cut next is already committed to it.
  let cutAllowed: 1 | -1 | 0 | null = null;
  const allowedOnCut = (): 1 | -1 | 0 => {
    if (cutAllowed !== null) return cutAllowed;
    let direction: 1 | -1 | 0 = 0;
    for (const t of trucks) {
      const leg = t.route?.[t.leg];
      if (!leg || !isTravelling(t)) continue;
      if (leg.seg === CUT) direction = leg.dir;
      const next = t.route![t.leg + 1];
      if (next?.seg === CUT && t.offset > stopLine(leg) + 1e-6) direction = next.dir;
    }
    const nextLeg = (t: SimTruck) => {
      if (!isTravelling(t)) return null;
      const node = legEnd(t.route![t.leg]);
      if (node === t.destination || !atStopLine(t, node)) return null;
      return planRoute(state, t, node, t.destination!)?.[0] ?? null;
    };
    const waiters = trucks.map((t) => ({ t, next: nextLeg(t) })).filter((w) => w.next?.seg === CUT) as { t: SimTruck; next: Leg }[];
    const overdue = (dir: 1 | -1) => waiters.some((w) => w.next.dir === dir && w.t.wait === 'cut' && time - w.t.waitSince >= CUT_FAIRNESS);
    if (direction) cutAllowed = overdue(direction === 1 ? -1 : 1) ? 0 : direction;
    else if (waiters.length) {
      const loaded = waiters.find((w) => w.t.payload > 0 && !overdue(w.next.dir === 1 ? -1 : 1));
      const oldest = [...waiters].sort((a, b) => (a.t.wait === 'cut' ? a.t.waitSince : time) - (b.t.wait === 'cut' ? b.t.waitSince : time) || a.t.index - b.t.index)[0];
      cutAllowed = (loaded ?? oldest).next.dir;
    } else cutAllowed = 0;
    return cutAllowed;
  };
  /** The one admission rule for starting a road: the cut's direction, then following distance. Null when allowed. */
  const mayStart = (leg: Leg, t: SimTruck): WaitReason => leg.seg === CUT && allowedOnCut() !== leg.dir ? 'cut' : canEnter(leg, t) ? null : 'traffic';

  const queuedFor = (o: SimTruck, node: NodeId) => (o.phase === 'approaching' || o.phase === 'waiting-unload') && o.destination === node;
  /**
   * The one rule for taking a bay: one must be free, and no truck that reached this service point's entrance earlier
   * may still be waiting there (a truck still on its way counts from now). The truck keeps the bay until it has
   * pulled clear of the zone on its way out.
   */
  const canClaimBay = (t: SimTruck, node: ServicePoint) => {
    if (t.bay?.node === node) return true;
    if (trucks.filter((o) => o.bay?.node === node).length >= BAYS[node]) return false;
    const since = queuedFor(t, node) ? t.arrivedAt : time;
    return !trucks.some((o) => o !== t && o.bay?.node !== node && queuedFor(o, node) && atStopLine(o, node) && (o.arrivedAt < since || (o.arrivedAt === since && o.index < t.index)));
  };
  const takeBay = (t: SimTruck, node: StandArea) => {
    const held = trucks.filter((o) => o.bay?.node === node);
    let slot = 0;
    while (held.some((o) => o.bay!.slot === slot)) slot += 1;
    t.bay = { node, slot };
  };
  const claimBay = (t: SimTruck, node: ServicePoint) => {
    if (!canClaimBay(t, node)) return false;
    if (t.bay?.node !== node) takeBay(t, node);
    return true;
  };
  /** Whether a truck has pulled clear of `node`'s zone on its way out (or is elsewhere). */
  const clearOf = (t: SimTruck, node: NodeId) => {
    const leg = t.route?.[t.leg];
    if (!leg) return t.node !== node;
    if (legEnd(leg) === node) return false;
    return !(t.leg === 0 && legStart(leg) === node && t.offset < zone[node][leg.seg]!);
  };

  /** What, other than another truck moving in the zone, stops `t` entering `node`'s zone now, and where it would go. */
  const blockedAt = (t: SimTruck, node: NodeId): { reason: WaitReason; next: Leg[] | null } => {
    if (node === t.destination) return { reason: isServicePoint(node) && !canClaimBay(t, node) ? isLoader(node) ? 'loader' : 'unload' : null, next: null };
    const next = planRoute(state, t, node, t.destination!);
    if (!next || !next.length) return { reason: 'no-route', next: null };
    return { reason: mayStart(next[0], t), next };
  };
  /**
   * The one rule for entering a zone from its stop line: nothing else blocks the truck, no other truck is moving in
   * the zone, and no truck that has waited longer at one of its stop lines could go but for the zone. When allowed,
   * commits the route through the node (or takes the bay) and returns null; otherwise returns why the truck waits.
   */
  const enter = (t: SimTruck, node: NodeId, since: number): WaitReason => {
    const want = blockedAt(t, node);
    if (want.reason) return want.reason;
    const busy: WaitReason = node === t.destination && isServicePoint(node) ? isLoader(node) ? 'loader' : 'unload' : 'junction';
    if (!zoneFree(node, t)) return busy;
    for (const o of trucks) {
      if (o === t || !atStopLine(o, node) || !(o.arrivedAt < since || (o.arrivedAt === since && o.index < t.index))) continue;
      if (!blockedAt(o, node).reason) return busy;
    }
    if (want.next) t.route = [...t.route!.slice(0, t.leg + 1), ...want.next];
    else if (isServicePoint(node)) claimBay(t, node);
    // Due for service: a free service bay, or with both busy, the truck's own place on the ready line.
    else if (node === 'ready' && t.service === 'due' && trucks.filter((o) => o.bay?.node === 'ready').length < BAYS.ready) takeBay(t, 'ready');
    return null;
  };

  /**
   * Plan and start a trip from a stand. A truck with no open road stays where it is, keeping its bay or place, and
   * waits. Returns false, changing nothing else, while the first road or the zone may not be entered yet.
   */
  const depart = (t: SimTruck, from: NodeId, to: NodeId, phase: 'hauling' | 'returning') => {
    const route = planRoute(state, t, from, to);
    const blocked = route && route.length ? mayStart(route[0], t) ?? (zoneFree(from, t) ? null : 'junction') : null;
    if (blocked) { setWait(t, blocked); return false; }
    t.node = from; t.destination = to; t.phase = phase; t.phaseSeconds = 0; t.leg = 0; t.offset = 0; t.velocity = 0;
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
      // A loaded truck keeps the bay until it has pulled clear; with no open road out it waits in the bay, loaded.
      l.reserved = 0;
      if (!depart(t, id, t.material === 'waste' ? 'waste' : 'crusher', 'hauling')) continue;
      l.loading = null; l.passes = 0; l.timer = 0; l.spotted = false;
      if (!t.route) noRoute(`${t.id} is loaded at ${nodes[id].label} but has no open road to the ${t.material === 'waste' ? 'waste dump' : 'crusher'}. It waits in the loading bay.`);
    }
  }

  // 4. Serve the truck at the front of each loader queue. A face strips its unsuitable material before its ore.
  for (const id of loaderIds) {
    const l = loaders[id];
    const queue = trucks.filter((t) => queuedFor(t, id)).sort((a, b) => a.arrivedAt - b.arrivedAt || a.index - b.index);
    if (!l.exhausted && remaining(l) <= 1e-9 && !l.loading) {
      l.exhausted = true;
      notes.push({ kind: 'operation', title: `${nodes[id].label} face exhausted`, detail: `No material remains at ${nodes[id].label}.${queue.length ? ` ${queue.length} queued truck${queue.length > 1 ? 's need' : ' needs'} a new assignment.` : ''}` });
    }
    if (l.exhausted) {
      // Trucks enter the empty face's bay in turn; there each gets a new assignment or heads for the ready line.
      for (const t of queue) if (atStand(t)) { t.phase = 'unassigned'; t.phaseSeconds = 0; t.node = id; t.route = null; t.leg = 0; t.offset = 0; setWait(t, 'no-material'); }
      continue;
    }
    if (l.loading) continue;
    for (const t of queue) if (!t.route) claimBay(t, id);
    const t = queue.find((q) => q.bay?.node === id && atStand(q));
    if (!t) continue;
    const material: Material = l.waste > 1e-9 ? 'waste' : 'ore';
    const plan = loadPlan(modelOf(t), c.faces[id], densityOf(c, material), material === 'waste' ? l.waste : l.ore);
    if (material === 'waste') l.waste -= plan.payload; else l.ore -= plan.payload;
    l.reserved = plan.payload; l.loading = t.id; l.passes = 0; l.timer = 0; l.spotted = false;
    t.phase = 'loading'; t.phaseSeconds = 0; t.material = material; t.plan = plan; setWait(t, null);
  }

  // 5. Tipping: one crusher pocket that needs room in the receiving buffer, and two waste bays.
  const waitingAt = (node: NodeId) => trucks.filter((t) => t.phase === 'waiting-unload' && t.destination === node).sort((a, b) => a.arrivedAt - b.arrivedAt || a.index - b.index);
  const crusherQueue = waitingAt('crusher');
  for (const t of crusherQueue) { setWait(t, 'unload'); if (!t.route) claimBay(t, 'crusher'); }
  const tipper = crusherQueue.find((t) => t.bay?.node === 'crusher' && atStand(t));
  if (!crusher.unloading && tipper) {
    if (crusher.buffer + crusher.incoming + tipper.payload <= c.bufferCapacity + 1e-9) {
      crusher.unloading = tipper.id; crusher.incoming += tipper.payload;
      tipper.phase = 'unloading'; tipper.phaseSeconds = 0; setWait(tipper, null);
    } else setWait(tipper, 'buffer');
  }
  for (const t of waitingAt('waste')) {
    if (!t.route) claimBay(t, 'waste');
    if (wasteUnloading.length >= WASTE_BAYS || t.bay?.node !== 'waste' || !atStand(t)) { setWait(t, 'unload'); continue; }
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
          notes.push({ kind: 'operation', title: `${t.id} back from service`, detail: `${spec.serviceMinutes} min of scheduled service at the ready line, plus the drive there.` });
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
      const busy = t.payload > 0 || t.phase === 'loading' || t.phase === 'approaching' || (t.phase === 'returning' && committedTo(t, t.destination!));
      notes.push({ kind: 'operation', title: `${t.id} due for service`, detail: `Scheduled ${spec.serviceMinutes} min service at the ready line. ${busy ? 'It finishes its current load first.' : 'It is heading there now.'}` });
    } else if (t.service === 'due' && !due) {
      t.service = 'none';
      notes.push({ kind: 'intervention', title: `${t.id} service postponed`, detail: spec.serviceAt === null ? 'The scheduled service was cancelled for this shift.' : `Now due at ${simClock(spec.serviceAt * 60, c)}.` });
      if (t.phase === 'returning' && t.destination === 'ready' && !committedTo(t, 'ready')) t.destination = desiredLoader(t, c);
    }
    // An empty truck heading back to its face turns toward the service bay at its next stop line, unless it is
    // already committed to the road into the face (then it services after this load).
    if (t.service === 'due' && t.phase === 'returning' && t.destination !== 'ready' && !committedTo(t, t.destination!)) t.destination = 'ready';
  }

  // 7. Dispatch idle trucks: to service when due, else to their assigned face (or the other face when theirs has run out).
  for (const t of trucks) {
    if (t.phase !== 'unassigned') continue;
    if (t.service === 'due') {
      if (t.node === 'ready' && !t.route) {
        t.phase = 'unavailable'; t.service = 'in'; t.serviceStart = time; t.phaseSeconds = 0; t.route = null; t.destination = null; setWait(t, null);
        notes.push({ kind: 'operation', title: `${t.id} in service`, detail: `Out of production for ${c.trucks[t.index].serviceMinutes} min (scheduled), ${t.bay ? 'in a service bay' : 'in its own place on the ready line: both service bays are busy'}.` });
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
      else {
        // Nothing to load: park in its place on the ready line, freeing its bay. With no road there it waits where it is.
        if (t.node === 'ready') setWait(t, 'no-material');
        else if (depart(t, t.node, 'ready', 'returning') && !t.route) t.phase = 'unassigned';
        continue;
      }
    }
    t.assignment = target;
    if (t.node === target && !t.route) { t.phase = 'approaching'; t.arrivedAt = time; t.destination = target; setWait(t, 'loader'); continue; }
    if (!depart(t, t.node, target, 'returning')) continue;
    if (!t.route) t.phase = 'unassigned';
  }
  // A loaded truck waiting in its bay for a road leaves as soon as one opens, under the same admission rules.
  for (const t of trucks) if (t.phase === 'hauling' && !t.route && planRoute(state, t, t.node, t.destination!)) depart(t, t.node, t.destination!, 'hauling');

  // 8. Travel. Leaders move first; trucks accelerate toward the speed the road allows and slow for grade, surface,
  //    wetness, soft spots, graders, and the trucks ahead. At a node's stop line a truck enters the zone only under
  //    `enter`; through a junction it then follows the route it committed to at the stop line.
  allowedOnCut();
  const onCut = (t: SimTruck) => isTravelling(t) && t.route![t.leg].seg === CUT;
  const wear = (seg: SegmentId, t: SimTruck) => {
    const r = roads[seg];
    const mass = modelOf(t).emptyMass + t.payload;
    roads[seg] = { ...r, loadedPasses: r.loadedPasses + 1, condition: Math.min(100, r.condition + WEAR_PER_PASS * mass / 74.11 * surfaces[c.roads[seg].surface].wear * (1 + 3 * r.wetness)) };
  };

  // Stranded trucks are included: each second they ask again at their stop line, under the same rules as everyone else.
  const movers = trucks.filter((t) => (isTravelling(t) || t.phase === 'approaching' || t.phase === 'waiting-unload') && t.route && t.route[t.leg] && !atStand(t))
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
      const node = legEnd(leg);
      const final = node === t.destination;
      const stop = stopLine(leg);
      let limit = length, leader: SimTruck | null = null, held = false;
      for (const o of trucks) {
        if (o === t || !onLeg(o, leg.seg, leg.dir) || o.offset <= t.offset || atStand(o)) continue;
        if (o.offset - GAP < limit) { limit = o.offset - GAP; leader = o; }
      }
      // At the stop line: enter the node's zone, or wait there.
      if (t.offset <= stop + 1e-6 && t.offset + budget >= stop - 1e-6 && limit >= stop - 1e-6) {
        const waiting = t.offset >= stop - 1e-6;
        const blocked = enter(t, node, waiting ? t.arrivedAt : time);
        if (blocked) { limit = stop; leader = null; held = true; reason = blocked; if (!waiting) t.arrivedAt = time; }
      }
      const before = t.offset;
      const advance = Math.max(0, Math.min(budget, limit - t.offset));
      t.offset += advance; budget -= advance; moved += advance;
      if (t.offset < length - 1e-6) {
        // Held at the entrance of its destination, or behind a truck already queued there: now waiting to be served.
        if (!queued && final && isServicePoint(node) && t.offset >= limit - 1e-6 && (held || (leader && isQueuedOrServed(leader)))) {
          t.phase = isLoader(node) ? 'approaching' : 'waiting-unload';
          t.arrivedAt = time; t.phaseSeconds = 0;
          reason = t.phase === 'approaching' ? 'loader' : 'unload';
        } else if (!held && !queued && budget > 1e-9) reason = 'traffic';
        break;
      }
      if (before < length - 1e-6 && t.payload > 0) wear(leg.seg, t);
      if (final) {
        t.node = node;
        if (node === 'ready') { t.phase = 'unassigned'; t.route = null; t.leg = 0; t.offset = 0; t.phaseSeconds = 0; reason = null; t.velocity = 0; }
        else {
          if (!queued) { t.phase = isLoader(node) ? 'approaching' : 'waiting-unload'; t.arrivedAt = time; t.phaseSeconds = 0; }
          reason = t.phase === 'approaching' ? 'loader' : 'unload';
        }
        break;
      }
      // Through the node on the road committed to at the stop line.
      if (!t.route[t.leg + 1]) { reason = 'no-route'; break; }
      t.leg += 1; t.offset = 0; t.node = node;
      const nextCap = capAt(state, t, t.route[t.leg], 0);
      if (nextCap.speed < budget) budget = nextCap.speed;
    }
    t.speed = moved * 3.6;
    if (t.route) t.velocity = moved;
    if (moved > 0) activity = true;
    const stranded = t.wait === 'no-route';
    setWait(t, reason);
    if (reason === 'no-route' && !stranded && t.route) noRoute(`${t.id} cannot reach ${nodes[t.destination!].label} on open roads and is waiting before ${nodes[legEnd(t.route[t.leg])].label}.`);
  }
  for (const t of trucks) if (!movers.includes(t)) { t.speed = 0; t.velocity = 0; if (!isTravelling(t)) t.limit = null; }

  // 9. A bay is released once its truck has pulled clear of the zone on its way out.
  for (const t of trucks) if (t.bay && clearOf(t, t.bay.node)) t.bay = null;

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

  let cutDirection: 1 | -1 | 0 = 0;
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
      : trucks.every((t) => t.phase === 'unavailable') ? 'Every truck is in scheduled service or not yet on shift.'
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
