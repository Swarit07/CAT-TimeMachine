import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GRADING, SOFT_SPOT } from '../simulator/equipment';
import type { SurfaceId } from '../simulator/equipment';
import type { SimConfig } from '../simulator/model';
import type { Motion } from '../simulator/useSimulator';
import { elevationAlong, nodes, segmentById, segments, segmentTable, serviceSlot, tipPoints } from '../simulator/site';
import type { SegmentId } from '../simulator/site';
import { grainTexture, noise2, PartBuilder, roadTexture, seeded } from './geometry';
import type { Anchors } from './Machines';

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };
export const ROAD_Y = 0.16;
type Shape = Record<SegmentId, { length: number; open: boolean }>;

/** Site extents in plan. */
export function siteBounds() {
  const xs = Object.values(nodes).map((n) => n.x), zs = Object.values(nodes).map((n) => n.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), cx: (Math.min(...xs) + Math.max(...xs)) / 2, cz: (Math.min(...zs) + Math.max(...zs)) / 2 };
}

/** Faces sit at the foot of quarry benches that rise away from the pit junction. */
export function faceDirection(id: 'north' | 'west') {
  const n = nodes[id], j = nodes['pit-junction'];
  const dx = n.x - j.x, dz = n.z - j.z, len = Math.hypot(dx, dz);
  return { x: dx / len, z: dz / len };
}

/** Road elevation at a point of a segment's table, matching the engine's grade exactly. */
const roadY = (id: SegmentId, length: number, d: number) => elevationAlong(id, length, d);

/** Plant layout relative to the crusher node: tipping hopper, crusher house, conveyor, and product stockpile. */
export const CRUSHER_HOPPER = tipPoints.crusher;
export const PRODUCT_PILE = { x: nodes.crusher.x + 95, z: nodes.crusher.z + 70 };
export const WASTE_PILE = tipPoints.waste;
/** Level working pads under the plant, stockpiles, and site compound, at the elevation of the node they serve. */
const PADS = [
  { x: CRUSHER_HOPPER.x + 20, z: CRUSHER_HOPPER.z, r: 45, y: nodes.crusher.y }, { x: PRODUCT_PILE.x, z: PRODUCT_PILE.z, r: 60, y: nodes.crusher.y },
  { x: WASTE_PILE.x, z: WASTE_PILE.z, r: 75, y: nodes.waste.y }, { x: nodes.ready.x + 40, z: nodes.ready.z + 45, r: 60, y: nodes.ready.y },
  // The ready line's turning area, with every place around it.
  { x: nodes.ready.x, z: nodes.ready.z, r: 48, y: nodes.ready.y },
];
/** The service shelter spans the two service bays on the ready line. */
const SHELTER = (() => {
  const a = serviceSlot(0), b = serviceSlot(1);
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, heading: Math.atan2(Math.sin(a.heading) + Math.sin(b.heading), Math.cos(a.heading) + Math.cos(b.heading)) };
})();
/** Declared, illustrative stockpile geometry assumptions. */
export const BULK_DENSITY = 1.6;
export const REPOSE_DEGREES = 37;

/**
 * Synthetic terrain built around the road profiles: the ground under every road is at the road's elevation, so the
 * grades the engine uses are the grades on screen. Hills rise away from the roads; benches rise behind each face.
 */
function heightField(roads: Shape, seed: number) {
  const tracks = segments.map((seg) => {
    const length = roads[seg.id].length;
    const table = segmentTable(seg.id, length);
    const pts: { x: number; z: number; y: number }[] = [];
    for (let i = 0; i < table.points.length; i += 2) { const p = table.points[i]; pts.push({ x: p.x, z: p.z, y: roadY(seg.id, length, p.d) }); }
    return { id: seg.id, pts };
  });
  const anchors = [...Object.values(nodes).map((n) => ({ x: n.x, z: n.z, r: 30, y: n.y })), ...PADS];
  const cut = segmentTable('narrow-cut', roads['narrow-cut'].length);
  const mid = cut.points[Math.floor(cut.points.length / 2)];
  const a = cut.points[0], b = cut.points.at(-1)!;
  const span = Math.hypot(b.x - a.x, b.z - a.z);
  const cutDir = { x: (b.x - a.x) / span, z: (b.z - a.z) / span };
  return (x: number, z: number) => {
    let near = Infinity, nearCut = Infinity, nearOther = Infinity, wsum = 0, ysum = 0;
    for (const track of tracks) {
      let best = Infinity, by = 0;
      for (const s of track.pts) { const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < best) { best = d; by = s.y; } }
      const d = Math.sqrt(best);
      const w = 1 / (d + 4) ** 3;
      wsum += w; ysum += w * by;
      if (d < near) near = d;
      if (track.id === 'narrow-cut') nearCut = d; else if (d < nearOther) nearOther = d;
    }
    for (const p of anchors) {
      const d = Math.max(0, Math.hypot(p.x - x, p.z - z) - p.r);
      const w = 1 / (d + 4) ** 3;
      wsum += w; ysum += w * p.y;
      if (d < near) near = d;
    }
    const base = ysum / wsum;
    let rel = smooth(35, 170, near) * (6 + 22 * noise2(seed, x / 160 + 4, z / 160)) + smooth(30, 120, near) * noise2(seed + 5, x / 30, z / 30) * 2.5;
    const along = (x - mid.x) * cutDir.x + (z - mid.z) * cutDir.z;
    // The ridge the cut passes through never covers another road.
    const ridge = 16 * (1 - smooth(40, 130, Math.abs(along))) * smooth(7, 16, nearCut) * smooth(14, 45, nearOther);
    rel = Math.max(rel, ridge * (1 - smooth(140, 260, Math.hypot(x - mid.x, z - mid.z))));
    let y = base + rel;
    for (const id of ['north', 'west'] as const) {
      const f = faceDirection(id), n = nodes[id];
      const d = (x - n.x) * f.x + (z - n.z) * f.z - 26;
      const lateral = Math.abs((x - n.x) * -f.z + (z - n.z) * f.x);
      if (d > -2 && lateral < 150) {
        const level = Math.max(0, Math.floor(d / 16));
        const benches = d > 0 ? Math.min(4, level + smooth(0, 0.3, d / 16 - level)) * 6 : 0;
        y = Math.max(y, n.y + benches * (1 - smooth(90, 150, lateral)));
      }
    }
    return { y, rel: y - base, near };
  };
}

const Ground = memo(function Ground({ roads, seed, motionRef }: { roads: Shape; seed: number; motionRef: RefObject<Motion> }) {
  const grain = useMemo(() => grainTexture(seed, 140), [seed]);
  const geometry = useMemo(() => {
    const bounds = siteBounds();
    const g = new THREE.PlaneGeometry(2600, 2200, 200, 170);
    g.rotateX(-Math.PI / 2);
    g.translate(bounds.cx, 0, bounds.cz);
    const height = heightField(roads, seed);
    const p = g.attributes.position;
    const colors = new Float32Array(p.count * 3);
    const c = new THREE.Color(), pad = new THREE.Color('#a08a68'), padDark = new THREE.Color('#978162'), grass = new THREE.Color('#7f8156'), olive = new THREE.Color('#5f6a44'), rock = new THREE.Color('#8f7158'), benchTop = new THREE.Color('#a28a6c');
    const heights = new Float32Array(p.count), rels = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) { const h = height(p.getX(i), p.getZ(i)); heights[i] = h.y; rels[i] = h.rel; }
    const cols = 201;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = heights[i], rel = rels[i];
      const border = Math.max(Math.abs(x - bounds.cx) / 1300, Math.abs(z - bounds.cz) / 1100);
      p.setY(i, y * (1 - smooth(0.8, 0.98, border)));
      const slope = Math.abs(heights[Math.min(p.count - 1, i + 1)] - y) + Math.abs(heights[Math.min(p.count - 1, i + cols)] - y);
      const n = noise2(seed + 11, x / 90, z / 90);
      c.copy(pad).lerp(padDark, n);
      c.lerp(slope > 3.2 && rel > 3 ? rock : rel > 3 ? benchTop : grass, smooth(1, 6, rel) * 0.9);
      c.lerp(olive, smooth(10, 26, rel) * (0.3 + n * 0.5) * (slope > 2.2 ? 0.2 : 1));
      c.multiplyScalar(0.96 + seeded(seed, i) * 0.06);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }, [roads, seed]);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!material.current || !to) return;
    // Open ground darkens a little with the average modeled road wetness.
    let mean = 0;
    for (const seg of segments) mean += to.roads[seg.id].wetness / segments.length;
    material.current.color.setScalar(1 - mean * 0.18);
  });
  // Each resource is released with its own dependencies: a road-length change rebuilds the geometry but keeps the texture.
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => grain.dispose(), [grain]);
  const bounds = siteBounds();
  return <group>
    <mesh geometry={geometry} receiveShadow><meshStandardMaterial ref={material} map={grain} vertexColors roughness={0.97} metalness={0} /></mesh>
    {/* A wide plain ring carries the ground into the fog so the terrain never shows an edge. It starts where the
        terrain has faded to level ground, so it never covers the pit, which lies below that level. */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[bounds.cx, -0.08, bounds.cz]}><ringGeometry args={[1150, 4500, 96, 1]} /><meshStandardMaterial color="#6a6c47" roughness={1} /></mesh>
  </group>;
});

/** Distance from either end of a segment within which berms and posts are left out (junctions and bays). */
const END_CLEARANCE = 26;

function normalAt(points: { x: number; z: number }[], i: number) {
  const q = points[Math.min(points.length - 1, i + 1)], o = points[Math.max(0, i - 1)];
  const dx = q.x - o.x, dz = q.z - o.z, len = Math.hypot(dx, dz) || 1;
  return { nx: -dz / len, nz: dx / len, tx: dx / len, tz: dz / len };
}

/** Running surface for one segment, optionally only between two distances along it. */
function buildRoadSurface(id: SegmentId, length: number, lift: number, from = 0, to = Infinity, widen = 0) {
  const seg = segmentById[id];
  const table = segmentTable(id, length);
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  let count = 0;
  table.points.forEach((p, i) => {
    if (p.d < from || p.d > to) return;
    const { nx, nz } = normalAt(table.points, i);
    const y = roadY(id, length, p.d) + ROAD_Y + lift;
    const half = seg.width / 2 + widen;
    for (const side of [-1, 1]) { positions.push(p.x + nx * half * side, y, p.z + nz * half * side); uv.push((side + 1) / 2, p.d / seg.width); }
    if (count > 0) { const n = (count - 1) * 2; indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
    count++;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function buildBerms(roads: Shape) {
  const positions: number[] = [], indices: number[] = [];
  for (const seg of segments) {
    if (seg.narrow) continue;
    const length = roads[seg.id].length;
    const table = segmentTable(seg.id, length);
    for (const side of [-1, 1]) {
      let previous = -1;
      table.points.forEach((p, i) => {
        if (p.d < END_CLEARANCE || p.d > table.length - END_CLEARANCE) { previous = -1; return; }
        if (i % 2) return;
        const { nx, nz } = normalAt(table.points, i);
        const y = roadY(seg.id, length, p.d);
        const base = positions.length / 3;
        for (const [offset, height] of [[seg.width / 2 + 0.6, 0.02], [seg.width / 2 + 1.7, 1.2], [seg.width / 2 + 2.9, 0.02]]) positions.push(p.x + nx * side * offset, y + height, p.z + nz * side * offset);
        if (previous >= 0) indices.push(previous, base, previous + 1, base, base + 1, previous + 1, previous + 1, base + 1, previous + 2, base + 1, base + 2, previous + 2);
        previous = base;
      });
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const surfaceColor: Record<SurfaceId, string> = { rock: '#d3cdc1', gravel: '#d9c8a6', clay: '#c9a07a' };
const wetColor: Record<SurfaceId, string> = { rock: '#5f5d58', gravel: '#5d5446', clay: '#5e4230' };

/** One mesh per road so each shows its own surface and wetness; closed roads turn rust-red. */
const RoadSurfaces = memo(function RoadSurfaces({ roads, seed, motionRef }: { roads: Shape; seed: number; motionRef: RefObject<Motion> }) {
  const texture = useMemo(() => roadTexture(seed), [seed]);
  const meshes = useMemo(() => segments.map((seg) => ({ id: seg.id, geometry: buildRoadSurface(seg.id, roads[seg.id].length, segments.indexOf(seg) * 0.004) })), [roads]);
  const berms = useMemo(() => buildBerms(roads), [roads]);
  const materials = useMemo(() => segments.map(() => new THREE.MeshStandardMaterial({ map: texture, roughness: 0.94, metalness: 0 })), [texture]);
  const colors = useMemo(() => ({ dry: Object.fromEntries(Object.entries(surfaceColor).map(([k, v]) => [k, new THREE.Color(v)])), wet: Object.fromEntries(Object.entries(wetColor).map(([k, v]) => [k, new THREE.Color(v)])), closed: new THREE.Color('#86604f') }), []);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to) return;
    segments.forEach((seg, i) => {
      const m = materials[i], set = to.config.roads[seg.id], w = to.roads[seg.id].wetness;
      if (!set.open) { m.color.copy(colors.closed); m.roughness = 1; m.envMapIntensity = 0.1; return; }
      m.color.copy(colors.dry[set.surface]).lerp(colors.wet[set.surface], Math.min(1, w * 1.1));
      m.roughness = 0.94 - w * 0.62;
      m.envMapIntensity = 0.15 + w * 1.1;
    });
  });
  useEffect(() => () => { meshes.forEach((m) => m.geometry.dispose()); berms.dispose(); }, [meshes, berms]);
  useEffect(() => () => { materials.forEach((m) => m.dispose()); texture.dispose(); }, [materials, texture]);
  return <group>
    {meshes.map((m, i) => <mesh key={m.id} geometry={m.geometry} material={materials[i]} receiveShadow />)}
    <mesh geometry={berms} castShadow receiveShadow><meshStandardMaterial color="#9a8462" roughness={1} flatShading side={THREE.DoubleSide} /></mesh>
  </group>;
});

/** Barriers at both ends of a closed road, rock walls along the narrow cut, and its direction signals. */
const RoadFurniture = memo(function RoadFurniture({ roads, seed, anchors, motionRef }: { roads: Shape; seed: number; anchors: Anchors; motionRef: RefObject<Motion> }) {
  const parts = useMemo(() => {
    const barriers = new PartBuilder();
    let any = false;
    for (const seg of segments) {
      if (roads[seg.id].open) continue;
      any = true;
      const length = roads[seg.id].length;
      const table = segmentTable(seg.id, length);
      for (const at of [18, table.length - 18]) {
        const i = table.points.findIndex((p) => p.d >= at);
        const p = table.points[i];
        const y = roadY(seg.id, length, p.d);
        const { nx, nz, tx, tz } = normalAt(table.points, i);
        for (let k = -1; k <= 1; k++) {
          const off = k * seg.width / 3;
          barriers.box([seg.width / 3.4, 1.1, 0.9], [p.x + nx * off, y + 0.7, p.z + nz * off], k === 0 ? '#e6542e' : '#ece7da', [0, Math.atan2(tx, tz) + Math.PI / 2, 0]);
        }
      }
    }
    const walls = new PartBuilder();
    const cutLength = roads['narrow-cut'].length;
    const cut = segmentTable('narrow-cut', cutLength);
    const width = segmentById['narrow-cut'].width;
    cut.points.forEach((p, i) => {
      if (i % 4 || p.d < 50 || p.d > cut.length - 50) return;
      const { nx, nz, tx, tz } = normalAt(cut.points, i);
      const mid = 1 - Math.abs(p.d / cut.length - 0.5) * 2;
      const y = roadY('narrow-cut', cutLength, p.d);
      for (const side of [-1, 1]) {
        const h = 5 + mid * 9 + seeded(seed, i * 2 + side) * 4;
        const w = 9 + seeded(seed, i + side * 7) * 5;
        const tone = ['#8f7158', '#9a8169', '#857766', '#a08a70'][Math.floor(seeded(seed, i * 3 + side) * 4)];
        walls.taper([w, h, 13], [p.x + nx * side * (width / 2 + 2.5 + w * 0.35), y + h / 2 - 0.5, p.z + nz * side * (width / 2 + 2.5 + w * 0.35)], tone, [0.35 + seeded(seed, i) * 0.25, 0.75], [0, Math.atan2(tx, tz) + (seeded(seed, i + 9) - 0.5) * 0.5, 0]);
      }
    });
    return { barriers: any ? barriers.build() : null, walls: walls.build() };
  }, [roads, seed]);
  useEffect(() => () => { parts.barriers?.dispose(); parts.walls.dispose(); }, [parts]);

  const cutLength = roads['narrow-cut'].length;
  const cut = useMemo(() => segmentTable('narrow-cut', cutLength), [cutLength]);
  const ends = [cut.points[4], cut.points[cut.points.length - 5]];
  const lampA = useRef<THREE.MeshBasicMaterial>(null), lampB = useRef<THREE.MeshBasicMaterial>(null);
  useEffect(() => {
    const mid = cut.points[Math.floor(cut.points.length / 2)];
    anchors.set('narrow-cut', new THREE.Vector3(mid.x, roadY('narrow-cut', cutLength, mid.d) + 24, mid.z));
    return () => { anchors.delete('narrow-cut'); };
  }, [anchors, cut, cutLength]);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to) return;
    const open = to.config.roads['narrow-cut'].open;
    // Each signal is green when entry from its side is allowed: the cut is free or already flowing that way.
    ([[lampA, 1], [lampB, -1]] as const).forEach(([lamp, dir]) => {
      lamp.current?.color.set(!open ? '#3a1712' : to.cutDirection === 0 || to.cutDirection === dir ? '#57e07a' : '#ff5a3c');
    });
  });
  return <group>
    {parts.barriers && <mesh geometry={parts.barriers} castShadow><meshStandardMaterial vertexColors roughness={0.8} /></mesh>}
    <mesh geometry={parts.walls} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={1} flatShading /></mesh>
    {ends.map((p, i) => {
      const { nx, nz } = normalAt(cut.points, i ? cut.points.length - 5 : 4);
      return <group key={i} position={[p.x + nx * (CUT_HALF + 2), roadY('narrow-cut', cutLength, p.d), p.z + nz * (CUT_HALF + 2)]}>
        <mesh position={[0, 2.6, 0]} castShadow><cylinderGeometry args={[0.14, 0.14, 5.2, 6]} /><meshStandardMaterial color="#3b3d3a" /></mesh>
        <mesh position={[0, 5.4, 0]}><boxGeometry args={[0.9, 0.9, 0.9]} /><meshStandardMaterial color="#222322" /></mesh>
        <mesh position={[0, 5.4, 0]}><sphereGeometry args={[0.55, 14, 10]} /><meshBasicMaterial ref={i ? lampB : lampA} color="#57e07a" toneMapped={false} /></mesh>
      </group>;
    })}
  </group>;
});
const CUT_HALF = segmentById['narrow-cut'].width / 2;

/** A scheduled soft spot (dark, rutted patch with cones) and the motor grader while it works. */
const RoadWork = memo(function RoadWork({ roads, issue, anchors, motionRef }: { roads: Shape; issue: SegmentId | null; anchors: Anchors; motionRef: RefObject<Motion> }) {
  const patch = useMemo(() => {
    if (!issue) return null;
    const length = roads[issue].length;
    return buildRoadSurface(issue, length, 0.035, length / 2 - SOFT_SPOT.length / 2, length / 2 + SOFT_SPOT.length / 2, -0.6);
  }, [roads, issue]);
  const cones = useMemo(() => {
    if (!issue) return null;
    const length = roads[issue].length, seg = segmentById[issue];
    const table = segmentTable(issue, length);
    const b = new PartBuilder();
    for (const d of [length / 2 - SOFT_SPOT.length / 2 - 4, length / 2 + SOFT_SPOT.length / 2 + 4]) {
      const i = table.points.findIndex((p) => p.d >= d);
      const p = table.points[Math.max(0, i)];
      const { nx, nz } = normalAt(table.points, Math.max(0, i));
      for (const side of [-1, 1]) {
        const o = (seg.width / 2 + 0.8) * side, y = roadY(issue, length, p.d);
        b.cylinder(0.05, 0.42, 1.1, 10, [p.x + nx * o, y + 0.7, p.z + nz * o], '#ff7a1a').cylinder(0.3, 0.3, 0.16, 10, [p.x + nx * o, y + 0.6, p.z + nz * o], '#f4efe4');
      }
    }
    return b.build();
  }, [roads, issue]);
  const grader = useMemo(() => new PartBuilder()
    .box([2.5, 1.0, 9], [0, 1.25, 0], '#e3a52c').box([2.3, 1.6, 2.4], [0, 2.6, -2.4], '#e3a52c').box([2.1, 1.0, 2.0], [0, 3.6, -2.4], '#22343a')
    .box([3.8, 0.7, 0.25], [0, 0.55, 0.6], '#3a3c3a').box([2.2, 1.3, 2.6], [0, 1.6, 3.4], '#c58a1f')
    .cylinder(0.75, 0.75, 0.6, 14, [-1.2, 0.75, -3.4], '#1f201e', [0, 0, Math.PI / 2]).cylinder(0.75, 0.75, 0.6, 14, [1.2, 0.75, -3.4], '#1f201e', [0, 0, Math.PI / 2])
    .cylinder(0.75, 0.75, 0.6, 14, [-1.2, 0.75, 3.6], '#1f201e', [0, 0, Math.PI / 2]).cylinder(0.75, 0.75, 0.6, 14, [1.2, 0.75, 3.6], '#1f201e', [0, 0, Math.PI / 2])
    .build(), []);
  useEffect(() => () => { patch?.dispose(); cones?.dispose(); }, [patch, cones]);
  useEffect(() => () => grader.dispose(), [grader]);
  useEffect(() => () => { anchors.delete('soft-spot'); anchors.delete('grader'); }, [anchors]);
  const patchMesh = useRef<THREE.Mesh>(null), coneMesh = useRef<THREE.Mesh>(null), graderMesh = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const motion = motionRef.current;
    if (!motion) return;
    const to = motion.to;
    const soft = !!issue && to.roads[issue].softSpot;
    if (patchMesh.current) patchMesh.current.visible = soft;
    if (coneMesh.current) coneMesh.current.visible = soft;
    if (soft && issue) { const length = roads[issue].length, p = segmentTable(issue, length).points; const m = p[Math.floor(p.length / 2)]; anchors.set('soft-spot', (anchors.get('soft-spot') ?? new THREE.Vector3()).set(m.x, roadY(issue, length, m.d) + 9, m.z)); }
    else anchors.delete('soft-spot');
    const working = segments.find((s) => to.roads[s.id].grading);
    if (!graderMesh.current) return;
    graderMesh.current.visible = !!working;
    if (!working) { anchors.delete('grader'); return; }
    const g = to.roads[working.id].grading!;
    const length = roads[working.id].length;
    const time = to.time - 1 + motion.alpha;
    const progress = Math.max(0, Math.min(1, (time - g.start - GRADING.setup) / Math.max(1, g.until - g.start - GRADING.setup)));
    const pass = progress * GRADING.passes;
    const forward = Math.floor(pass) % 2 === 0;
    const d = (forward ? pass % 1 : 1 - (pass % 1)) * (length - 20) + 10;
    const table = segmentTable(working.id, length);
    const i = Math.max(1, Math.min(table.points.length - 2, table.points.findIndex((p) => p.d >= d)));
    const { nx, nz, tx, tz } = normalAt(table.points, i);
    const p = table.points[i], off = segmentById[working.id].width / 2 - 2;
    graderMesh.current.position.set(p.x + nx * off, roadY(working.id, length, p.d) + ROAD_Y, p.z + nz * off);
    graderMesh.current.rotation.set(0, Math.atan2(tx, tz) + (forward ? 0 : Math.PI), 0);
    anchors.set('grader', (anchors.get('grader') ?? new THREE.Vector3()).set(graderMesh.current.position.x, graderMesh.current.position.y + 7, graderMesh.current.position.z));
  });
  return <group>
    {patch && <mesh ref={patchMesh} geometry={patch} visible={false} receiveShadow><meshStandardMaterial color="#3f2d20" roughness={0.35} metalness={0} /></mesh>}
    {cones && <mesh ref={coneMesh} geometry={cones} visible={false} castShadow><meshStandardMaterial vertexColors roughness={0.6} /></mesh>}
    <mesh ref={graderMesh} geometry={grader} visible={false} castShadow><meshStandardMaterial vertexColors roughness={0.55} metalness={0.1} /></mesh>
  </group>;
});

const Delineators = memo(function Delineators({ roads }: { roads: Shape }) {
  const poles = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const points = useMemo(() => {
    const result: [number, number, number][] = [];
    for (const seg of segments) {
      if (seg.narrow) continue;
      const length = roads[seg.id].length;
      const table = segmentTable(seg.id, length);
      for (let d = END_CLEARANCE; d < table.length - END_CLEARANCE; d += 26) {
        const i = table.points.findIndex((p) => p.d >= d);
        const { nx, nz } = normalAt(table.points, i);
        const y = roadY(seg.id, length, table.points[i].d);
        for (const side of [-1, 1]) { const o = (seg.width / 2 + 4.2) * side; result.push([table.points[i].x + nx * o, y, table.points[i].z + nz * o]); }
      }
    }
    return result.slice(0, 400);
  }, [roads]);
  useEffect(() => {
    const o = new THREE.Object3D();
    points.forEach(([x, y, z], i) => {
      o.position.set(x, y + 0.8, z); o.updateMatrix(); poles.current?.setMatrixAt(i, o.matrix);
      o.position.set(x, y + 1.5, z); o.updateMatrix(); caps.current?.setMatrixAt(i, o.matrix);
    });
    for (const mesh of [poles.current, caps.current]) if (mesh) { mesh.count = points.length; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }
  }, [points]);
  return <group>
    <instancedMesh ref={poles} args={[undefined, undefined, 400]} castShadow><cylinderGeometry args={[0.11, 0.13, 1.6, 6]} /><meshStandardMaterial color="#e8e2d2" roughness={0.6} /></instancedMesh>
    <instancedMesh ref={caps} args={[undefined, undefined, 400]}><boxGeometry args={[0.28, 0.28, 0.28]} /><meshStandardMaterial color="#ffb347" emissive="#ff9a2e" emissiveIntensity={0.35} roughness={0.4} /></instancedMesh>
  </group>;
});

const Scatter = memo(function Scatter({ roads, seed }: { roads: Shape; seed: number }) {
  const rocks = useRef<THREE.InstancedMesh>(null);
  const trees = useRef<THREE.InstancedMesh>(null);
  const shrubs = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const height = heightField(roads, seed);
    const bounds = siteBounds();
    const o = new THREE.Object3D(), c = new THREE.Color();
    let r = 0, t = 0, s = 0;
    for (let i = 0; i < 2600 && (r < 220 || t < 420 || s < 300); i++) {
      const x = bounds.cx + (seeded(seed, i * 5) - 0.5) * 2300;
      const z = bounds.cz + (seeded(seed, i * 5 + 1) - 0.5) * 1950;
      const h = height(x, z);
      const near = h.near;
      if (near < 24) continue;
      const y = h.y;
      const size = seeded(seed, i * 5 + 2);
      if (rocks.current && r < 220 && seeded(seed, i * 5 + 3) < 0.35) {
        const k = 0.6 + size * 2.4;
        o.position.set(x, y + k * 0.25, z); o.scale.set(k * 1.3, k * 0.7, k); o.rotation.set(i, i * 0.7, i * 0.2); o.updateMatrix();
        rocks.current.setMatrixAt(r, o.matrix); c.set('#8a8270').multiplyScalar(0.85 + size * 0.3); rocks.current.setColorAt(r, c); r++;
      } else if (trees.current && t < 420 && near > 90 && h.rel > 4) {
        const k = 0.7 + size * 0.9;
        o.position.set(x, y + 3.6 * k, z); o.scale.set(k, k, k); o.rotation.set(0, i, 0); o.updateMatrix();
        trees.current.setMatrixAt(t, o.matrix); c.set(size > 0.5 ? '#4f5d36' : '#5d6a3c').multiplyScalar(0.85 + seeded(seed, i) * 0.3); trees.current.setColorAt(t, c); t++;
      } else if (shrubs.current && s < 300 && near > 40) {
        const k = 0.8 + size * 1.5;
        o.position.set(x, y + k * 0.35, z); o.scale.set(k, k * 0.7, k); o.rotation.set(0, i, 0); o.updateMatrix();
        shrubs.current.setMatrixAt(s, o.matrix); c.set('#7b7a4c').multiplyScalar(0.8 + size * 0.3); shrubs.current.setColorAt(s, c); s++;
      }
    }
    const finish = (mesh: THREE.InstancedMesh | null, count: number) => { if (!mesh) return; mesh.count = count; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere(); };
    finish(rocks.current, r); finish(trees.current, t); finish(shrubs.current, s);
  }, [roads, seed]);
  return <group>
    <instancedMesh ref={rocks} args={[undefined, undefined, 220]} castShadow receiveShadow><dodecahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></instancedMesh>
    <instancedMesh ref={trees} args={[undefined, undefined, 420]} castShadow><coneGeometry args={[2.4, 8, 7]} /><meshStandardMaterial roughness={0.95} flatShading /></instancedMesh>
    <instancedMesh ref={shrubs} args={[undefined, undefined, 300]} castShadow receiveShadow><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></instancedMesh>
  </group>;
});

const Plant = memo(function Plant({ motionRef, lampsRef }: { motionRef: RefObject<Motion>; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  const parts = useMemo(() => {
    const h = CRUSHER_HOPPER, c = nodes.crusher, cy = c.y;
    const b = new PartBuilder()
      .box([14, 6, 20], [h.x + 4, cy + 3, h.z], '#77746c')
      .taper([12, 6, 14], [h.x + 2, cy + 9, h.z], '#d7a33a', [1.45, 1.3])
      .box([16, 16, 14], [h.x + 22, cy + 8, h.z], '#cfcac0').box([16.6, 0.6, 14.6], [h.x + 22, cy + 16.3, h.z], '#6e7472')
      .box([3, 3, 3], [h.x + 22, cy + 18, h.z - 3], '#e3a52c')
      .box([16, 0.5, 16], [c.x - 4, cy + 0.3, c.z], '#7a6a52')
      .beam([h.x + 30, cy + 12, h.z], [PRODUCT_PILE.x, cy + 22, PRODUCT_PILE.z], [2.2, 1.6], '#8a8c86')
      .beam([h.x + 30, cy, h.z + 3], [h.x + 30, cy + 12, h.z + 1], [0.6, 0.6], '#5c5e59')
      .beam([(h.x + 30 + PRODUCT_PILE.x) / 2, cy, (h.z + PRODUCT_PILE.z) / 2], [(h.x + 30 + PRODUCT_PILE.x) / 2, cy + 17, (h.z + PRODUCT_PILE.z) / 2], [0.6, 0.6], '#5c5e59');
    const r = nodes.ready, ry = r.y;
    b.cylinder(44, 44, 0.2, 48, [r.x, ry + 0.18, r.z], '#7f735f');
    const ox = r.x + 70, oz = r.z + 62;
    // Site office, containers, a fuel tank, and an open-sided service shelter at the ready line.
    b.box([16, 3.6, 5.4], [ox, ry + 1.9, oz], '#d9d6cc').box([16.6, 0.3, 6], [ox, ry + 3.85, oz], '#6e7472')
      .box([2.6, 1.4, 0.08], [ox - 5, ry + 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox, ry + 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox + 5, ry + 2.2, oz + 2.72], '#3a4a50')
      .box([12, 2.6, 2.5], [ox + 14, ry + 1.35, oz - 1.4], '#3f6f8c').box([12, 2.6, 2.5], [ox + 14, ry + 1.35, oz + 1.4], '#b8613a')
      .cylinder(1.6, 1.6, 7.5, 16, [ox - 15, ry + 1.9, oz], '#cfcfc6', [0, 0, Math.PI / 2]);
    // Open-sided shelter over the two service bays: posts outside both trucks, roof above the cab and canopy.
    const { x: sx, z: sz, heading: sh } = SHELTER;
    const fx = Math.sin(sh), fz = Math.cos(sh), at = (along: number, across: number): [number, number] => [sx + fx * along + fz * across, sz + fz * along - fx * across];
    for (const [along, across] of [[-8, -10], [-8, 10], [8, -10], [8, 10]]) { const [x, z] = at(along, across); b.box([0.5, 7, 0.5], [x, ry + 3.5, z], '#5c5e59'); }
    b.box([21, 0.4, 17], [sx, ry + 7.1, sz], '#b8b3a8', [0, sh, 0]);
    const [ex, ez] = at(8.5, 0);
    b.box([21.4, 0.25, 0.3], [ex, ry + 6.6, ez], '#e3a52c', [0, sh, 0]);
    const lamps = new PartBuilder();
    const towers: [number, number, number][] = [[nodes.north.x + 40, nodes.north.z + 34, nodes.north.y], [nodes.west.x + 44, nodes.west.z - 30, nodes.west.y], [c.x - 30, c.z + 44, cy], [nodes.waste.x - 34, nodes.waste.z + 20, nodes.waste.y]];
    for (const [x, z, y] of towers) {
      b.box([2.2, 1.0, 3.6], [x, y + 0.7, z], '#e2a33a').cylinder(0.16, 0.2, 9, 6, [x, y + 5.6, z], '#bfc2bb').box([3.2, 0.25, 0.25], [x, y + 9.9, z], '#3c3e3b');
      for (const dx of [-1.1, 0, 1.1]) lamps.box([0.85, 0.65, 0.3], [x + dx, y + 10.35, z], '#fff1c7');
    }
    return { plant: b.build(), lamps: lamps.build() };
  }, []);
  const product = useRef<THREE.Mesh>(null), waste = useRef<THREE.Mesh>(null), buffer = useRef<THREE.Mesh>(null);
  const cone = useMemo(() => {
    const g = new THREE.ConeGeometry(1, 1, 16, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); const k = 1 + (seeded(7, i) - 0.5) * 0.14 * (y < 0.45 ? 1 : 0); p.setXYZ(i, p.getX(i) * k, y + 0.5, p.getZ(i) * k); }
    g.computeVertexNormals();
    return g;
  }, []);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to) return;
    // Cone volume from tonnes at the declared bulk density and angle of repose (illustrative, not surveyed).
    const slope = Math.tan(THREE.MathUtils.degToRad(REPOSE_DEGREES));
    const pile = (mesh: THREE.Mesh | null, tonnes: number, existing: number) => {
      if (!mesh) return;
      const radius = Math.cbrt((tonnes / BULK_DENSITY + existing) * 3 / (Math.PI * slope));
      mesh.scale.set(radius, radius * slope, radius);
    };
    pile(product.current, to.crusher.processed, 300);
    pile(waste.current, to.wasteReceived, 600);
    if (buffer.current) { const f = to.crusher.buffer / to.config.bufferCapacity; buffer.current.visible = f > 0.01; buffer.current.scale.set(6, Math.max(0.2, f * 4), 6); }
  });
  useEffect(() => () => { parts.plant.dispose(); parts.lamps.dispose(); cone.dispose(); }, [parts, cone]);
  return <group>
    <mesh geometry={parts.plant} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={0.75} metalness={0.1} /></mesh>
    <mesh geometry={parts.lamps}><meshBasicMaterial ref={lampsRef} vertexColors toneMapped={false} /></mesh>
    <mesh ref={buffer} geometry={cone} position={[CRUSHER_HOPPER.x + 2, nodes.crusher.y + 9.5, CRUSHER_HOPPER.z]}><meshStandardMaterial color="#9b7d58" roughness={1} flatShading /></mesh>
    <mesh ref={product} geometry={cone} position={[PRODUCT_PILE.x, nodes.crusher.y, PRODUCT_PILE.z]} castShadow receiveShadow><meshStandardMaterial color="#b6ab98" roughness={1} flatShading /></mesh>
    <mesh ref={waste} geometry={cone} position={[WASTE_PILE.x, nodes.waste.y, WASTE_PILE.z]} castShadow receiveShadow><meshStandardMaterial color="#8e7553" roughness={1} flatShading /></mesh>
  </group>;
});

const lengthKey = (config: SimConfig) => segments.map((s) => config.roads[s.id].length).join('|');
const openKey = (config: SimConfig) => segments.map((s) => (config.roads[s.id].open ? 1 : 0)).join('');

export const Terrain = memo(function Terrain({ config, motionRef, anchors, lampsRef }: { config: SimConfig; motionRef: RefObject<Motion>; anchors: Anchors; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  // Geometry is rebuilt only when road lengths or open/closed state change, never for speeds or weather.
  const lengths = lengthKey(config), opens = openKey(config);
  const shape = useMemo(() => Object.fromEntries(segments.map((s, i) => [s.id, { length: Number(lengths.split('|')[i]), open: true }])) as Shape, [lengths]);
  const roads = useMemo(() => Object.fromEntries(segments.map((s, i) => [s.id, { ...shape[s.id], open: opens[i] === '1' }])) as Shape, [shape, opens]);
  useEffect(() => {
    const n = nodes;
    anchors.set('north', new THREE.Vector3(n.north.x, n.north.y + 30, n.north.z));
    anchors.set('west', new THREE.Vector3(n.west.x, n.west.y + 30, n.west.z));
    anchors.set('crusher', new THREE.Vector3(CRUSHER_HOPPER.x + 22, n.crusher.y + 30, CRUSHER_HOPPER.z));
    anchors.set('product', new THREE.Vector3(PRODUCT_PILE.x, n.crusher.y + 32, PRODUCT_PILE.z));
    anchors.set('waste', new THREE.Vector3(WASTE_PILE.x, n.waste.y + 28, WASTE_PILE.z));
    anchors.set('ready', new THREE.Vector3(n.ready.x + 20, n.ready.y + 12, n.ready.z + 4));
    const length = shape['ring-south'].length;
    const ring = segmentTable('ring-south', length).points;
    const mid = ring[Math.floor(ring.length * 0.6)];
    anchors.set('ring', new THREE.Vector3(mid.x, roadY('ring-south', length, mid.d) + 16, mid.z));
  }, [anchors, shape]);
  return <group>
    <Ground roads={shape} seed={config.seed} motionRef={motionRef} />
    <RoadSurfaces roads={roads} seed={config.seed} motionRef={motionRef} />
    <RoadFurniture roads={roads} seed={config.seed} anchors={anchors} motionRef={motionRef} />
    <RoadWork roads={shape} issue={config.issue?.segment ?? null} anchors={anchors} motionRef={motionRef} />
    <Delineators roads={shape} />
    <Scatter roads={shape} seed={config.seed} />
    <Plant motionRef={motionRef} lampsRef={lampsRef} />
  </group>;
});

/** A protest sit-in: people gather on the shoulder, then sit across the road once the trucks on it have cleared. */
const Crowd = memo(function Crowd({ id, length, motionRef, anchors }: { id: SegmentId; length: number; motionRef: RefObject<Motion>; anchors: Anchors }) {
  const seg = segmentById[id];
  const place = useMemo(() => {
    const table = segmentTable(id, length);
    const i = Math.floor(table.points.length / 2);
    const { nx, nz, tx, tz } = normalAt(table.points, i);
    const p = table.points[i];
    return { x: p.x, z: p.z, y: roadY(id, length, p.d) + ROAD_Y, nx, nz, heading: Math.atan2(tx, tz) };
  }, [id, length]);
  const people = useMemo(() => {
    const b = new PartBuilder();
    let n = 0;
    const rand = () => seeded(id.length * 97 + length, n++);
    const shirts = ['#c8452f', '#2f5d8a', '#e2c044', '#3f7d4e', '#7a4b8c', '#d9d4c7', '#e07b2c', '#30343a'];
    const across = Math.max(5, seg.width - 2);
    const rows = 3, perRow = Math.round(across / 1.15);
    for (let r = 0; r < rows; r++) for (let k = 0; k < perRow; k++) {
      const x = -across / 2 + (k + 0.5) * (across / perRow) + (rand() - 0.5) * 0.3;
      const z = (r - 1) * 1.6 + (rand() - 0.5) * 0.4;
      const shirt = shirts[Math.floor(rand() * shirts.length)];
      b.box([0.5, 0.25, 0.9], [x, 0.14, z + 0.35], '#2c3440')
        .cylinder(0.22, 0.26, 0.7, 7, [x, 0.6, z], shirt)
        .cylinder(0.14, 0.14, 0.26, 8, [x, 1.1, z], '#c9a07a');
    }
    // Hand-made signs and a banner across the front row, facing the traffic; no lettering.
    for (const x of [-across / 2 + 1, -0.6, across / 2 - 1.2]) b.box([0.06, 1.6, 0.06], [x, 1.1, -2.2], '#7a5b3a').box([1.1, 0.75, 0.05], [x, 2.0, -2.2], x < 0 ? '#f1ece0' : '#e8c64a');
    b.box([across * 0.8, 0.9, 0.05], [0, 0.95, -2.6], '#b8322a');
    return b.build();
  }, [id, length, seg.width]);
  useEffect(() => () => people.dispose(), [people]);
  useEffect(() => () => { anchors.delete(`protest-${id}`); }, [anchors, id]);
  const group = useRef<THREE.Group>(null);
  const offset = useRef(seg.width / 2 + 6);
  useFrame((_, delta) => {
    const motion = motionRef.current, g = group.current;
    if (!motion || !g) return;
    const busy = motion.to.trucks.some((t) => (t.phase === 'hauling' || t.phase === 'returning') && t.route?.[t.leg]?.seg === id);
    const goal = busy ? seg.width / 2 + 6 : 0;
    offset.current += (goal - offset.current) * (1 - Math.exp(-delta * 1.5));
    g.position.set(place.x + place.nx * offset.current, place.y, place.z + place.nz * offset.current);
    anchors.set(`protest-${id}`, (anchors.get(`protest-${id}`) ?? new THREE.Vector3()).set(g.position.x, place.y + 9, g.position.z));
  });
  return <group ref={group} rotation={[0, place.heading, 0]}>
    <mesh geometry={people} castShadow><meshStandardMaterial vertexColors roughness={0.8} /></mesh>
  </group>;
});

export const Protests = memo(function Protests({ config, motionRef, anchors }: { config: SimConfig; motionRef: RefObject<Motion>; anchors: Anchors }) {
  return <group>{(config.protests ?? []).map((id) => <Crowd key={id} id={id} length={config.roads[id].length} motionRef={motionRef} anchors={anchors} />)}</group>;
});
