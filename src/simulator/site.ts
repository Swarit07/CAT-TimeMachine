import type { SurfaceId } from './equipment.ts';

/**
 * Synthetic quarry layout shared by the engine and the 3D scene.
 * Coordinates are metres in plan (x east, z south) with elevation y relative to the ready line's datum.
 * Roads climb linearly between node elevations, so a segment's grade is its rise over its configured length.
 * The layout and elevations are illustrative, not a surveyed site.
 */
export type NodeId = 'north' | 'west' | 'ready' | 'pit-junction' | 'cut-top' | 'south-bend' | 'crusher' | 'waste';
export type LoaderId = 'north' | 'west';
export type SegmentId = 'north-access' | 'west-access' | 'ready-line' | 'narrow-cut' | 'crusher-approach' | 'ring-south' | 'ring-east' | 'waste-haul';
export type NodeKind = 'loader' | 'junction' | 'crusher' | 'waste' | 'ready';

export interface SiteNode { id: NodeId; label: string; kind: NodeKind; x: number; z: number; y: number }
export interface SegmentSpec {
  id: SegmentId;
  label: string;
  from: NodeId;
  to: NodeId;
  defaultLength: number;
  defaultSpeed: number;
  defaultSurface: SurfaceId;
  defaultDrainage: number;
  defaultCondition: number;
  width: number;
  /** Which side of the straight line the road curves toward when it is longer than the direct distance. */
  bend: 1 | -1;
  narrow?: boolean;
}
export interface Leg { seg: SegmentId; dir: 1 | -1 }

export const nodes: Record<NodeId, SiteNode> = {
  north: { id: 'north', label: 'North pit', kind: 'loader', x: -400, z: -240, y: -22 },
  west: { id: 'west', label: 'West face', kind: 'loader', x: -480, z: 176, y: -14 },
  ready: { id: 'ready', label: 'Ready line & service bay', kind: 'ready', x: -96, z: 112, y: -6 },
  'pit-junction': { id: 'pit-junction', label: 'Pit junction', kind: 'junction', x: -192, z: -16, y: -8 },
  'cut-top': { id: 'cut-top', label: 'Cut junction', kind: 'junction', x: 144, z: -144, y: 0 },
  'south-bend': { id: 'south-bend', label: 'South bend', kind: 'junction', x: 64, z: 304, y: -2 },
  crusher: { id: 'crusher', label: 'Primary crusher', kind: 'crusher', x: 416, z: 16, y: 4 },
  waste: { id: 'waste', label: 'Waste dump', kind: 'waste', x: 288, z: -400, y: 14 },
};

export const segments: SegmentSpec[] = [
  { id: 'north-access', label: 'North pit access', from: 'north', to: 'pit-junction', defaultLength: 340, defaultSpeed: 25, width: 14, bend: -1, defaultSurface: 'gravel', defaultDrainage: 50, defaultCondition: 20 },
  { id: 'west-access', label: 'West face access', from: 'west', to: 'pit-junction', defaultLength: 380, defaultSpeed: 25, width: 14, bend: -1, defaultSurface: 'gravel', defaultDrainage: 50, defaultCondition: 20 },
  { id: 'ready-line', label: 'Ready line spur', from: 'ready', to: 'pit-junction', defaultLength: 180, defaultSpeed: 20, width: 14, bend: -1, defaultSurface: 'gravel', defaultDrainage: 60, defaultCondition: 15 },
  { id: 'narrow-cut', label: 'Narrow cut', from: 'pit-junction', to: 'cut-top', defaultLength: 380, defaultSpeed: 25, width: 7, bend: -1, narrow: true, defaultSurface: 'clay', defaultDrainage: 30, defaultCondition: 25 },
  { id: 'crusher-approach', label: 'Crusher approach', from: 'cut-top', to: 'crusher', defaultLength: 340, defaultSpeed: 30, width: 14, bend: -1, defaultSurface: 'rock', defaultDrainage: 80, defaultCondition: 15 },
  { id: 'ring-south', label: 'South ring road', from: 'pit-junction', to: 'south-bend', defaultLength: 560, defaultSpeed: 30, width: 14, bend: -1, defaultSurface: 'rock', defaultDrainage: 70, defaultCondition: 20 },
  { id: 'ring-east', label: 'East ring road', from: 'south-bend', to: 'crusher', defaultLength: 600, defaultSpeed: 30, width: 14, bend: 1, defaultSurface: 'rock', defaultDrainage: 70, defaultCondition: 20 },
  { id: 'waste-haul', label: 'Waste haul road', from: 'cut-top', to: 'waste', defaultLength: 350, defaultSpeed: 25, width: 14, bend: -1, defaultSurface: 'clay', defaultDrainage: 40, defaultCondition: 30 },
];

export const segmentById = Object.fromEntries(segments.map((s) => [s.id, s])) as Record<SegmentId, SegmentSpec>;
export const loaderIds: LoaderId[] = ['north', 'west'];
export const segmentIds = segments.map((s) => s.id);

/** Places where trucks are loaded or tip. Each has bays, entered one truck at a time. */
export type ServicePoint = LoaderId | 'crusher' | 'waste';
export const servicePoints: ServicePoint[] = ['north', 'west', 'crusher', 'waste'];
export const isServicePoint = (n: NodeId | null): n is ServicePoint => n === 'north' || n === 'west' || n === 'crusher' || n === 'waste';
/** Places with stands where trucks park or are served: the service points and the ready line. */
export type StandArea = ServicePoint | 'ready';
export const isStandArea = (n: NodeId | null): n is StandArea => isServicePoint(n) || n === 'ready';
/** The road that serves a loading face, leaving the face in its forward direction. */
export const accessRoad: Record<LoaderId, SegmentId> = { north: 'north-access', west: 'west-access' };

/** A position and heading in plan. Heading uses the pointOnLeg convention (forward = sin, cos). */
export interface Pose { x: number; z: number; heading: number }
/** A truck's standing position off the road. */
export interface Stand extends Pose { y: number }
type Point = { x: number; z: number };
export type Outline = [Point, Point, Point, Point];

/**
 * Plan outline of the generic haul truck as the scene draws it at Cat 745 scale, in metres from its origin (on the
 * ground, centred across the truck): ± `half` across, `front` ahead and `rear` behind. These are the extents of the
 * drawn wheels, frame, and dump-body canopy, checked against the scene geometry by a test; with the body fully raised
 * its tail reaches `tippedRear` behind. Other models are drawn at their `drawScale`. Not a manufacturer dimension.
 */
export const TRUCK_BODY = { front: 6.25, rear: 4.8, half: 3.225, tippedRear: 6.45 } as const;
/** Clear space the layout keeps between truck bodies, metres. */
export const CLEARANCE = 0.5;
/** Distance from a two-way road's centreline to the middle of each lane (keep right): a body width plus clearance apart. */
export const LANE = 3.5;

/** The four corners of a truck body at `pose`; `raised` (0 to 1) is how far its dump body is tipped. */
export function outline(pose: Pose, scale = 1, raised = 0): Outline {
  const fx = Math.sin(pose.heading), fz = Math.cos(pose.heading);
  const f = TRUCK_BODY.front * scale, h = TRUCK_BODY.half * scale;
  const r = (TRUCK_BODY.rear + (TRUCK_BODY.tippedRear - TRUCK_BODY.rear) * Math.max(0, Math.min(1, raised))) * scale;
  const at = (a: number, b: number) => ({ x: pose.x + fx * a + fz * b, z: pose.z + fz * a - fx * b });
  return [at(f, h), at(f, -h), at(-r, -h), at(-r, h)];
}

/** Clear distance between two bodies along their best separating axis: negative when they overlap, by that much. */
export function gapBetween(a: Outline, b: Outline) {
  let best = -Infinity;
  for (const poly of [a, b]) for (let i = 0; i < 4; i++) {
    const p = poly[i], q = poly[(i + 1) % 4];
    const nx = q.z - p.z, nz = p.x - q.x, l = Math.hypot(nx, nz);
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (const c of a) { const v = (c.x * nx + c.z * nz) / l; amin = Math.min(amin, v); amax = Math.max(amax, v); }
    for (const c of b) { const v = (c.x * nx + c.z * nz) / l; bmin = Math.min(bmin, v); bmax = Math.max(bmax, v); }
    best = Math.max(best, bmin - amax, amin - bmax);
  }
  return best;
}

const unit = (x: number, z: number) => { const l = Math.hypot(x, z); return { x: x / l, z: z / l }; };
/** Where tipping trucks reverse to: the crusher hopper and the dump edge. Shared with the scene's plant and stockpile. */
export const tipPoints = { crusher: { x: nodes.crusher.x + 28, z: nodes.crusher.z }, waste: { x: nodes.waste.x + 34, z: nodes.waste.z - 30 } };
const toDump = unit(tipPoints.waste.x - nodes.waste.x, tipPoints.waste.z - nodes.waste.z);
/** Side-by-side spacing of the two dump bays, metres. */
export const DUMP_BAY_SPACING = 14;
/** Service bays under the shelter at the ready line. */
export const SERVICE_BAYS = 2;

/**
 * The ready line: places around the turning area at the end of the spur, nose in, each truck on its own place. The
 * first SERVICE_BAYS places are the service bays under the shelter. Illustrative layout, not a surveyed site.
 */
const READY_RADIUS = 34, READY_FIRST = -5 * Math.PI / 180, READY_STEP = 15.5 * Math.PI / 180;
function readyPlace(place: number): Stand {
  const n = nodes.ready, angle = READY_FIRST + place * READY_STEP;
  return { x: n.x + Math.sin(angle) * READY_RADIUS, z: n.z + Math.cos(angle) * READY_RADIUS, y: n.y, heading: angle + Math.PI };
}
/** Ready-line parking: one place per truck index. */
export const readySlot = (index: number): Stand => readyPlace(SERVICE_BAYS + index);
/** A service bay under the shelter. */
export const serviceSlot = (slot: number): Stand => readyPlace(slot);

/**
 * Bays, in plan. Illustrative layout, not a surveyed site. The crusher pocket sits in front of the hopper, clear of
 * traffic passing through the plant junction; the dump has
 * bays side by side; a face's loading position is the end of its road, facing out (the truck reverses in), and the
 * service bays are on the ready line.
 */
export function bayStand(node: 'crusher' | 'waste' | 'ready', slot: number): Stand {
  if (node === 'ready') return serviceSlot(slot);
  if (node === 'crusher') return { x: nodes.crusher.x + 18, z: nodes.crusher.z, y: nodes.crusher.y, heading: -Math.PI / 2 };
  const side = (slot - 0.5) * DUMP_BAY_SPACING;
  return { x: nodes.waste.x + toDump.x * 14 - toDump.z * side, z: nodes.waste.z + toDump.z * 14 + toDump.x * side, y: nodes.waste.y, heading: Math.atan2(-toDump.x, -toDump.z) };
}

/** Metres of road over which a truck moves between its lane and a stand at this place. */
export const STAND_BLEND: Record<StandArea, number> = { north: 16, west: 16, crusher: 16, waste: 16, ready: 24 };
/**
 * Where a truck waits to enter a service point or the ready line, metres before the node: the stand blend, a body
 * length, and clearance, so a waiting truck is clear of every manoeuvre into or out of a stand. Checked by a test.
 */
export const STAND_STOP: Record<StandArea, number> = { north: 30, west: 30, crusher: 30, waste: 30, ready: 38 };

export function chord(seg: SegmentSpec) {
  const a = nodes[seg.from], b = nodes[seg.to];
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** Allowed configured lengths: from just above the direct distance to a gentle detour. */
export function lengthLimits(seg: SegmentSpec): [number, number, number] {
  const c = chord(seg);
  return [Math.ceil(c * 1.04 / 10) * 10, Math.floor(c * 1.8 / 10) * 10, 10];
}

interface Table { points: { x: number; z: number; d: number }[]; length: number }
const tables = new Map<string, Table>();

function bezier(seg: SegmentSpec, bulge: number, samples: number) {
  const a = nodes[seg.from], b = nodes[seg.to];
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
  const cx = mx + (-dz / len) * bulge * seg.bend, cz = mz + (dx / len) * bulge * seg.bend;
  const points: { x: number; z: number; d: number }[] = [];
  let d = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples, u = 1 - t;
    const x = u * u * a.x + 2 * u * t * cx + t * t * b.x;
    const z = u * u * a.z + 2 * u * t * cz + t * t * b.z;
    if (i) d += Math.hypot(x - points[i - 1].x, z - points[i - 1].z);
    points.push({ x, z, d });
  }
  return { points, length: d };
}

/** Curve whose arc length equals the configured length, so drawn distance and simulated distance agree. */
export function segmentTable(id: SegmentId, length: number): Table {
  const key = `${id}:${length}`;
  const cached = tables.get(key);
  if (cached) return cached;
  const seg = segmentById[id];
  let lo = 0, hi = chord(seg) * 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(seg, mid, 96).length < length) lo = mid; else hi = mid;
  }
  const curve = bezier(seg, (lo + hi) / 2, 160);
  // Normalise residual numerical error so the table ends exactly at the configured length.
  const scale = length / curve.length;
  curve.points.forEach((p) => { p.d *= scale; });
  const table = { points: curve.points, length };
  if (tables.size > 200) tables.clear();
  tables.set(key, table);
  return table;
}

/** Rise from a segment's start node to its end node, metres. */
export const segmentRise = (id: SegmentId) => nodes[segmentById[id].to].y - nodes[segmentById[id].from].y;
/** Grade in the direction of travel, % (positive is uphill). */
export const legGrade = (leg: Leg, length: number) => segmentRise(leg.seg) / length * 100 * leg.dir;
/** Road elevation `along` metres from the segment's start node. */
export const elevationAlong = (id: SegmentId, length: number, along: number) => nodes[segmentById[id].from].y + segmentRise(id) * Math.max(0, Math.min(1, along / length));

/** World position, elevation, and heading at `distance` metres along a leg in its direction of travel. */
export function pointOnLeg(leg: Leg, length: number, distance: number) {
  const table = segmentTable(leg.seg, length);
  const along = Math.max(0, Math.min(length, leg.dir === 1 ? distance : length - distance));
  const pts = table.points;
  let lo = 0, hi = pts.length - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (pts[mid].d <= along) lo = mid; else hi = mid; }
  const a = pts[lo], b = pts[hi];
  const t = b.d > a.d ? (along - a.d) / (b.d - a.d) : 0;
  const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
  const heading = Math.atan2((b.x - a.x) * leg.dir, (b.z - a.z) * leg.dir);
  return { x, z, y: elevationAlong(leg.seg, length, along), heading, grade: legGrade(leg, length) };
}

/** A truck in its lane `distance` metres from `node` along a road that meets it, heading into the node or away from it. */
export function lanePose(seg: SegmentId, length: number, node: NodeId, distance: number, inbound: boolean): Pose {
  const away = pointOnLeg({ seg, dir: segmentById[seg].from === node ? 1 : -1 }, length, distance);
  const heading = inbound ? away.heading + Math.PI : away.heading;
  const lane = segmentById[seg].narrow ? 0 : LANE;
  return { x: away.x - Math.cos(heading) * lane, z: away.z + Math.sin(heading) * lane, heading };
}

/** Roads meeting at each node. */
export const roadsAt = Object.fromEntries((Object.keys(nodes) as NodeId[]).map((n) => [n, segments.filter((s) => s.from === n || s.to === n).map((s) => s.id)])) as Record<NodeId, SegmentId[]>;

/**
 * Never stop closer to a node than this, metres: clear of another truck turning through the node, including as the
 * scene draws it between simulated seconds.
 */
const MIN_STOP = 20;
/** How far each node's zone reaches back along each road that meets it, metres. */
export type Zones = Record<NodeId, Partial<Record<SegmentId, number>>>;
const zoneCache = new Map<string, Zones>();

/**
 * Each node's zone, in metres back along each road that meets it. Trucks stop at its edge and move inside it one at
 * a time, so trucks waiting on different roads, crossing, entering, or leaving a stand never meet; a leaving truck
 * frees it at the same distance out. Where roads meet, the zone reaches the distance beyond which a truck in either
 * lane of that road is at least CLEARANCE from a truck anywhere in either lane of every other road there, so it
 * follows the configured lengths (roads that leave a junction side by side give it a longer zone). At a service point
 * or the ready line it is at least STAND_STOP, clear of every manoeuvre into and out of the stands.
 */
export function zones(roads: Record<SegmentId, { length: number }>): Zones {
  const key = segmentIds.map((id) => roads[id].length).join('|');
  const cached = zoneCache.get(key);
  if (cached) return cached;
  const result = {} as Zones;
  const CELL = 16, near = 2 * Math.hypot(TRUCK_BODY.front, TRUCK_BODY.half);
  for (const node of Object.keys(nodes) as NodeId[]) {
    const ends = roadsAt[node];
    const extent: Partial<Record<SegmentId, number>> = {};
    if (ends.length > 1) {
      // Bodies in both lanes every metre along every road here, indexed by grid cell.
      const samples = new Map<SegmentId, { d: number; p: Pose; o: Outline }[]>();
      const grid = new Map<string, { id: SegmentId; p: Pose; o: Outline }[]>();
      for (const id of ends) {
        const list: { d: number; p: Pose; o: Outline }[] = [];
        for (let d = 0; d <= roads[id].length; d += 1) for (const inbound of [true, false]) {
          const p = lanePose(id, roads[id].length, node, d, inbound), o = outline(p);
          list.push({ d, p, o });
          const cell = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
          if (!grid.has(cell)) grid.set(cell, []);
          grid.get(cell)!.push({ id, p, o });
        }
        samples.set(id, list);
      }
      for (const id of ends) {
        let reach = 0;
        // Furthest first: the first body that touches another road's body sets the zone.
        for (const a of [...samples.get(id)!].reverse()) {
          const cx = Math.floor(a.p.x / CELL), cz = Math.floor(a.p.z / CELL);
          let hit = false;
          for (let i = -1; i <= 1 && !hit; i++) for (let j = -1; j <= 1 && !hit; j++) {
            for (const b of grid.get(`${cx + i},${cz + j}`) ?? []) {
              if (b.id === id || Math.abs(a.p.x - b.p.x) > near || Math.abs(a.p.z - b.p.z) > near) continue;
              if (gapBetween(a.o, b.o) < CLEARANCE) { hit = true; break; }
            }
          }
          if (hit) { reach = a.d; break; }
        }
        extent[id] = Math.ceil(reach) + 1;
      }
    }
    result[node] = Object.fromEntries(ends.map((id) => {
      const shared = extent[id] ?? 0;
      return [id, Math.max(isStandArea(node) ? STAND_STOP[node] : MIN_STOP, shared)];
    }));
  }
  if (zoneCache.size > 50) zoneCache.clear();
  zoneCache.set(key, result);
  return result;
}

export interface RoadSettings {
  length: number;
  open: boolean;
  /** Posted speed limit, km/h. */
  speed: number;
  surface: SurfaceId;
  /** Crown and ditch effectiveness, %. */
  drainage: number;
  /** Starting surface condition: 0 smooth, 100 badly rutted. */
  condition: number;
}

/** Cost of travelling a segment in a direction (seconds or metres). Infinity skips the segment. */
export type EdgeCost = (seg: SegmentSpec, dir: 1 | -1) => number;

/** Cheapest open route by `cost`. Returns null when the destination cannot be reached on open roads. */
export function findRoute(from: NodeId, to: NodeId, roads: Record<SegmentId, { open: boolean }>, cost: EdgeCost): Leg[] | null {
  if (from === to) return [];
  const dist = new Map<NodeId, number>([[from, 0]]);
  const prev = new Map<NodeId, Leg & { node: NodeId }>();
  const open = new Set<NodeId>(Object.keys(nodes) as NodeId[]);
  while (open.size) {
    let current: NodeId | null = null;
    for (const n of open) if (dist.has(n) && (current === null || dist.get(n)! < dist.get(current)! || (dist.get(n) === dist.get(current) && n < current))) current = n;
    if (current === null) break;
    open.delete(current);
    if (current === to) break;
    for (const seg of segments) {
      if (!roads[seg.id].open) continue;
      const dir: 1 | -1 | 0 = seg.from === current ? 1 : seg.to === current ? -1 : 0;
      if (!dir) continue;
      const next = dir === 1 ? seg.to : seg.from;
      if (!open.has(next)) continue;
      const step = cost(seg, dir);
      if (!Number.isFinite(step)) continue;
      const total = dist.get(current)! + step;
      if (!dist.has(next) || total < dist.get(next)!) { dist.set(next, total); prev.set(next, { seg: seg.id, dir, node: current }); }
    }
  }
  if (!prev.has(to)) return null;
  const legs: Leg[] = [];
  for (let n: NodeId = to; n !== from;) { const p = prev.get(n)!; legs.unshift({ seg: p.seg, dir: p.dir }); n = p.node; }
  return legs;
}

export function routeLength(legs: Leg[], roads: Record<SegmentId, { length: number }>) {
  return legs.reduce((sum, leg) => sum + roads[leg.seg].length, 0);
}

export function describeRoute(legs: Leg[]) {
  const named = legs.map((l) => segmentById[l.seg]).filter((s) => s.id !== 'north-access' && s.id !== 'west-access' && s.id !== 'ready-line');
  if (named.some((s) => s.narrow)) return 'via the narrow cut';
  if (named.some((s) => s.id === 'ring-south' || s.id === 'ring-east')) return 'via the ring road';
  return '';
}
