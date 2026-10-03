/**
 * Synthetic quarry layout shared by the engine and the 3D scene.
 * Coordinates are metres on a flat plan (x east, z south). The layout is illustrative, not a surveyed site.
 */
export type NodeId = 'north' | 'west' | 'ready' | 'pit-junction' | 'cut-top' | 'south-bend' | 'crusher' | 'waste';
export type LoaderId = 'north' | 'west';
export type SegmentId = 'north-access' | 'west-access' | 'ready-line' | 'narrow-cut' | 'crusher-approach' | 'ring-south' | 'ring-east' | 'waste-haul';
export type NodeKind = 'loader' | 'junction' | 'crusher' | 'waste' | 'ready';

export interface SiteNode { id: NodeId; label: string; kind: NodeKind; x: number; z: number }
export interface SegmentSpec {
  id: SegmentId;
  label: string;
  from: NodeId;
  to: NodeId;
  defaultLength: number;
  defaultSpeed: number;
  width: number;
  /** Which side of the straight line the road curves toward when it is longer than the direct distance. */
  bend: 1 | -1;
  narrow?: boolean;
}
export interface Leg { seg: SegmentId; dir: 1 | -1 }

export const nodes: Record<NodeId, SiteNode> = {
  north: { id: 'north', label: 'North pit', kind: 'loader', x: -400, z: -240 },
  west: { id: 'west', label: 'West face', kind: 'loader', x: -480, z: 176 },
  ready: { id: 'ready', label: 'Ready line', kind: 'ready', x: -96, z: 112 },
  'pit-junction': { id: 'pit-junction', label: 'Pit junction', kind: 'junction', x: -192, z: -16 },
  'cut-top': { id: 'cut-top', label: 'Cut junction', kind: 'junction', x: 144, z: -144 },
  'south-bend': { id: 'south-bend', label: 'South bend', kind: 'junction', x: 64, z: 304 },
  crusher: { id: 'crusher', label: 'Primary crusher', kind: 'crusher', x: 416, z: 16 },
  waste: { id: 'waste', label: 'Waste dump', kind: 'waste', x: 288, z: -400 },
};

export const segments: SegmentSpec[] = [
  { id: 'north-access', label: 'North pit access', from: 'north', to: 'pit-junction', defaultLength: 340, defaultSpeed: 25, width: 13, bend: 1 },
  { id: 'west-access', label: 'West face access', from: 'west', to: 'pit-junction', defaultLength: 380, defaultSpeed: 25, width: 13, bend: -1 },
  { id: 'ready-line', label: 'Ready line spur', from: 'ready', to: 'pit-junction', defaultLength: 180, defaultSpeed: 20, width: 12, bend: 1 },
  { id: 'narrow-cut', label: 'Narrow cut', from: 'pit-junction', to: 'cut-top', defaultLength: 380, defaultSpeed: 25, width: 7, bend: 1, narrow: true },
  { id: 'crusher-approach', label: 'Crusher approach', from: 'cut-top', to: 'crusher', defaultLength: 340, defaultSpeed: 30, width: 14, bend: -1 },
  { id: 'ring-south', label: 'South ring road', from: 'pit-junction', to: 'south-bend', defaultLength: 480, defaultSpeed: 30, width: 14, bend: -1 },
  { id: 'ring-east', label: 'East ring road', from: 'south-bend', to: 'crusher', defaultLength: 530, defaultSpeed: 30, width: 14, bend: -1 },
  { id: 'waste-haul', label: 'Waste haul road', from: 'cut-top', to: 'waste', defaultLength: 350, defaultSpeed: 25, width: 13, bend: 1 },
];

export const segmentById = Object.fromEntries(segments.map((s) => [s.id, s])) as Record<SegmentId, SegmentSpec>;
export const loaderIds: LoaderId[] = ['north', 'west'];
export const segmentIds = segments.map((s) => s.id);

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

/** World position and heading at `distance` metres along a leg in its direction of travel. */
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
  return { x, z, heading };
}

export interface RoadSettings { length: number; open: boolean; speed: number }

/**
 * Shortest open route by estimated travel time. With `avoidCut`, the narrow cut is used only when no other open route exists.
 * Returns null when the destination cannot be reached on open roads.
 */
export function findRoute(from: NodeId, to: NodeId, roads: Record<SegmentId, RoadSettings>, avoidCut: boolean): Leg[] | null {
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
      const road = roads[seg.id];
      if (!road.open) continue;
      const dir: 1 | -1 | 0 = seg.from === current ? 1 : seg.to === current ? -1 : 0;
      if (!dir) continue;
      const next = dir === 1 ? seg.to : seg.from;
      if (!open.has(next)) continue;
      const cost = dist.get(current)! + road.length / Math.max(1, road.speed / 3.6) + (seg.narrow && avoidCut ? 100000 : 0);
      if (!dist.has(next) || cost < dist.get(next)!) { dist.set(next, cost); prev.set(next, { seg: seg.id, dir, node: current }); }
    }
  }
  if (!prev.has(to)) return null;
  const legs: Leg[] = [];
  for (let n: NodeId = to; n !== from;) { const p = prev.get(n)!; legs.unshift({ seg: p.seg, dir: p.dir }); n = p.node; }
  return legs;
}

export function routeLength(legs: Leg[], roads: Record<SegmentId, RoadSettings>) {
  return legs.reduce((sum, leg) => sum + roads[leg.seg].length, 0);
}

export function describeRoute(legs: Leg[]) {
  const named = legs.map((l) => segmentById[l.seg]).filter((s) => s.id !== 'north-access' && s.id !== 'west-access' && s.id !== 'ready-line');
  if (named.some((s) => s.narrow)) return 'via the narrow cut';
  if (named.some((s) => s.id === 'ring-south' || s.id === 'ring-east')) return 'via the ring road';
  return '';
}
