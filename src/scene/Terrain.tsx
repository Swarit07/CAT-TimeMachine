import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SimConfig } from '../simulator/model';
import type { Motion } from '../simulator/useSimulator';
import { nodes, segmentById, segments, segmentTable } from '../simulator/site';
import type { RoadSettings, SegmentId } from '../simulator/site';
import { grainTexture, noise2, PartBuilder, roadTexture, seeded } from './geometry';
import type { Anchors } from './Machines';

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };
export const ROAD_Y = 0.16;
type Roads = Record<SegmentId, RoadSettings>;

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

function roadSamples(roads: Roads) {
  const samples: { x: number; z: number; seg: SegmentId }[] = [];
  for (const seg of segments) {
    const table = segmentTable(seg.id, roads[seg.id].length);
    for (let i = 0; i < table.points.length; i += 4) samples.push({ x: table.points[i].x, z: table.points[i].z, seg: seg.id });
  }
  return samples;
}

/** Synthetic terrain: flat working areas along roads, hills beyond, a ridge the cut passes through, benches behind each face. */
function heightField(roads: Roads, seed: number) {
  const samples = roadSamples(roads);
  const cut = segmentTable('narrow-cut', roads['narrow-cut'].length);
  const mid = cut.points[Math.floor(cut.points.length / 2)];
  const a = cut.points[0], b = cut.points.at(-1)!;
  const span = Math.hypot(b.x - a.x, b.z - a.z);
  const cutDir = { x: (b.x - a.x) / span, z: (b.z - a.z) / span };
  return (x: number, z: number) => {
    let near = Infinity, nearCut = Infinity, nearOther = Infinity;
    for (const s of samples) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < near) near = d;
      if (s.seg === 'narrow-cut') { if (d < nearCut) nearCut = d; }
      else if (d < nearOther) nearOther = d;
    }
    near = Math.sqrt(near); nearCut = Math.sqrt(nearCut); nearOther = Math.sqrt(nearOther);
    for (const n of Object.values(nodes)) near = Math.min(near, Math.hypot(n.x - x, n.z - z) - 30);
    for (const pad of PADS) near = Math.min(near, Math.hypot(pad.x - x, pad.z - z) - pad.r);
    let h = smooth(35, 170, near) * (6 + 22 * noise2(seed, x / 160 + 4, z / 160)) + smooth(30, 120, near) * noise2(seed + 5, x / 30, z / 30) * 2.5;
    const along = (x - mid.x) * cutDir.x + (z - mid.z) * cutDir.z;
    // The ridge never covers another road.
    const ridge = 16 * (1 - smooth(40, 130, Math.abs(along))) * smooth(7, 16, nearCut) * smooth(14, 45, nearOther);
    h = Math.max(h, ridge * (1 - smooth(140, 260, Math.hypot(x - mid.x, z - mid.z))));
    for (const id of ['north', 'west'] as const) {
      const f = faceDirection(id), n = nodes[id];
      const d = (x - n.x) * f.x + (z - n.z) * f.z - 26;
      const lateral = Math.abs((x - n.x) * -f.z + (z - n.z) * f.x);
      if (d > -2 && lateral < 150) {
        const level = Math.max(0, Math.floor(d / 16));
        const benches = d > 0 ? Math.min(4, level + smooth(0, 0.3, d / 16 - level)) * 6 : 0;
        h = Math.max(h, benches * (1 - smooth(90, 150, lateral)));
      }
    }
    return h;
  };
}

const Ground = memo(function Ground({ roads, seed, motionRef }: { roads: Roads; seed: number; motionRef: RefObject<Motion> }) {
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
    const heights = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) heights[i] = height(p.getX(i), p.getZ(i));
    const cols = 201;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = heights[i];
      const border = Math.max(Math.abs(x - bounds.cx) / 1300, Math.abs(z - bounds.cz) / 1100);
      p.setY(i, y * (1 - smooth(0.8, 0.98, border)));
      const slope = Math.abs(heights[Math.min(p.count - 1, i + 1)] - y) + Math.abs(heights[Math.min(p.count - 1, i + cols)] - y);
      const n = noise2(seed + 11, x / 90, z / 90);
      c.copy(pad).lerp(padDark, n);
      c.lerp(slope > 3.2 && y > 3 ? rock : y > 3 ? benchTop : grass, smooth(1, 6, y) * 0.9);
      c.lerp(olive, smooth(10, 26, y) * (0.3 + n * 0.5) * (slope > 2.2 ? 0.2 : 1));
      c.multiplyScalar(0.96 + seeded(seed, i) * 0.06);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }, [roads, seed]);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(() => { if (material.current) material.current.color.setScalar(1 - (motionRef.current?.to.wetness ?? 0) * 0.22); });
  useEffect(() => () => { geometry.dispose(); grain.dispose(); }, [geometry, grain]);
  const bounds = siteBounds();
  return <group>
    <mesh geometry={geometry} receiveShadow><meshStandardMaterial ref={material} map={grain} vertexColors roughness={0.97} metalness={0} /></mesh>
    {/* A wide plain skirt carries the ground into the fog so the terrain never shows an edge. */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[bounds.cx, -0.08, bounds.cz]}><planeGeometry args={[9000, 9000]} /><meshStandardMaterial color="#6a6c47" roughness={1} /></mesh>
  </group>;
});

/** Distance from either end of a segment within which berms and posts are left out (junctions and bays). */
const END_CLEARANCE = 26;

function normalAt(points: { x: number; z: number }[], i: number) {
  const q = points[Math.min(points.length - 1, i + 1)], o = points[Math.max(0, i - 1)];
  const dx = q.x - o.x, dz = q.z - o.z, len = Math.hypot(dx, dz) || 1;
  return { nx: -dz / len, nz: dx / len, tx: dx / len, tz: dz / len };
}

function buildRoadSurface(roads: Roads, closed: boolean) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  segments.forEach((seg, k) => {
    if (roads[seg.id].open === closed) return;
    const table = segmentTable(seg.id, roads[seg.id].length);
    const base = positions.length / 3;
    const y = ROAD_Y + k * 0.004;
    table.points.forEach((p, i) => {
      const { nx, nz } = normalAt(table.points, i);
      for (const side of [-1, 1]) { positions.push(p.x + nx * seg.width / 2 * side, y, p.z + nz * seg.width / 2 * side); uv.push((side + 1) / 2, p.d / seg.width); }
      if (i < table.points.length - 1) { const n = base + i * 2; indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function buildBerms(roads: Roads) {
  const positions: number[] = [], indices: number[] = [];
  for (const seg of segments) {
    if (seg.narrow) continue;
    const table = segmentTable(seg.id, roads[seg.id].length);
    for (const side of [-1, 1]) {
      let previous = -1;
      table.points.forEach((p, i) => {
        if (p.d < END_CLEARANCE || p.d > table.length - END_CLEARANCE) { previous = -1; return; }
        if (i % 2) return;
        const { nx, nz } = normalAt(table.points, i);
        const base = positions.length / 3;
        for (const [offset, height] of [[seg.width / 2 + 0.6, 0.02], [seg.width / 2 + 1.7, 1.2], [seg.width / 2 + 2.9, 0.02]]) positions.push(p.x + nx * side * offset, height, p.z + nz * side * offset);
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

const RoadSurfaces = memo(function RoadSurfaces({ roads, seed, motionRef }: { roads: Roads; seed: number; motionRef: RefObject<Motion> }) {
  const texture = useMemo(() => roadTexture(seed), [seed]);
  const open = useMemo(() => buildRoadSurface(roads, false), [roads]);
  const closed = useMemo(() => buildRoadSurface(roads, true), [roads]);
  const berms = useMemo(() => buildBerms(roads), [roads]);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  const dry = useMemo(() => new THREE.Color('#d9c8a6'), []), wet = useMemo(() => new THREE.Color('#5d5446'), []), clay = useMemo(() => new THREE.Color('#d2ad86'), []);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to || !material.current) return;
    const w = to.wetness;
    material.current.color.copy(to.config.surface === 'clay' ? clay : dry).lerp(wet, Math.min(1, w * 1.15));
    material.current.roughness = 0.94 - w * 0.68;
    material.current.envMapIntensity = 0.15 + w * 1.1;
  });
  useEffect(() => () => { open.dispose(); closed.dispose(); berms.dispose(); texture.dispose(); }, [open, closed, berms, texture]);
  return <group>
    <mesh geometry={open} receiveShadow><meshStandardMaterial ref={material} map={texture} roughness={0.94} metalness={0} /></mesh>
    <mesh geometry={closed} receiveShadow><meshStandardMaterial map={texture} color="#86604f" roughness={1} /></mesh>
    <mesh geometry={berms} castShadow receiveShadow><meshStandardMaterial color="#9a8462" roughness={1} flatShading side={THREE.DoubleSide} /></mesh>
  </group>;
});

/** Barriers at both ends of a closed road, rock walls along the narrow cut, and its direction signals. */
const RoadFurniture = memo(function RoadFurniture({ roads, seed, anchors, motionRef }: { roads: Roads; seed: number; anchors: Anchors; motionRef: RefObject<Motion> }) {
  const parts = useMemo(() => {
    const barriers = new PartBuilder();
    let any = false;
    for (const seg of segments) {
      if (roads[seg.id].open) continue;
      any = true;
      const table = segmentTable(seg.id, roads[seg.id].length);
      for (const at of [18, table.length - 18]) {
        const i = table.points.findIndex((p) => p.d >= at);
        const p = table.points[i];
        const { nx, nz, tx, tz } = normalAt(table.points, i);
        for (let k = -1; k <= 1; k++) {
          const off = k * seg.width / 3;
          barriers.box([seg.width / 3.4, 1.1, 0.9], [p.x + nx * off, 0.7, p.z + nz * off], k === 0 ? '#e6542e' : '#ece7da', [0, Math.atan2(tx, tz) + Math.PI / 2, 0]);
        }
      }
    }
    const walls = new PartBuilder();
    const cut = segmentTable('narrow-cut', roads['narrow-cut'].length);
    const width = segmentById['narrow-cut'].width;
    cut.points.forEach((p, i) => {
      if (i % 4 || p.d < 50 || p.d > cut.length - 50) return;
      const { nx, nz, tx, tz } = normalAt(cut.points, i);
      const mid = 1 - Math.abs(p.d / cut.length - 0.5) * 2;
      for (const side of [-1, 1]) {
        const h = 5 + mid * 9 + seeded(seed, i * 2 + side) * 4;
        const w = 9 + seeded(seed, i + side * 7) * 5;
        const tone = ['#8f7158', '#9a8169', '#857766', '#a08a70'][Math.floor(seeded(seed, i * 3 + side) * 4)];
        walls.taper([w, h, 13], [p.x + nx * side * (width / 2 + 2.5 + w * 0.35), h / 2 - 0.5, p.z + nz * side * (width / 2 + 2.5 + w * 0.35)], tone, [0.35 + seeded(seed, i) * 0.25, 0.75], [0, Math.atan2(tx, tz) + (seeded(seed, i + 9) - 0.5) * 0.5, 0]);
      }
    });
    return { barriers: any ? barriers.build() : null, walls: walls.build() };
  }, [roads, seed]);
  useEffect(() => () => { parts.barriers?.dispose(); parts.walls.dispose(); }, [parts]);

  const cut = useMemo(() => segmentTable('narrow-cut', roads['narrow-cut'].length), [roads]);
  const ends = [cut.points[4], cut.points[cut.points.length - 5]];
  const lampA = useRef<THREE.MeshBasicMaterial>(null), lampB = useRef<THREE.MeshBasicMaterial>(null);
  useEffect(() => {
    const mid = cut.points[Math.floor(cut.points.length / 2)];
    anchors.set('narrow-cut', new THREE.Vector3(mid.x, 24, mid.z));
    return () => { anchors.delete('narrow-cut'); };
  }, [anchors, cut]);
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
      return <group key={i} position={[p.x + nx * (CUT_HALF + 2), 0, p.z + nz * (CUT_HALF + 2)]}>
        <mesh position={[0, 2.6, 0]} castShadow><cylinderGeometry args={[0.14, 0.14, 5.2, 6]} /><meshStandardMaterial color="#3b3d3a" /></mesh>
        <mesh position={[0, 5.4, 0]}><boxGeometry args={[0.9, 0.9, 0.9]} /><meshStandardMaterial color="#222322" /></mesh>
        <mesh position={[0, 5.4, 0]}><sphereGeometry args={[0.55, 14, 10]} /><meshBasicMaterial ref={i ? lampB : lampA} color="#57e07a" toneMapped={false} /></mesh>
      </group>;
    })}
  </group>;
});
const CUT_HALF = segmentById['narrow-cut'].width / 2;

const Delineators = memo(function Delineators({ roads }: { roads: Roads }) {
  const poles = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const points = useMemo(() => {
    const result: [number, number][] = [];
    for (const seg of segments) {
      if (seg.narrow) continue;
      const table = segmentTable(seg.id, roads[seg.id].length);
      for (let d = END_CLEARANCE; d < table.length - END_CLEARANCE; d += 26) {
        const i = table.points.findIndex((p) => p.d >= d);
        const { nx, nz } = normalAt(table.points, i);
        for (const side of [-1, 1]) { const o = (seg.width / 2 + 4.2) * side; result.push([table.points[i].x + nx * o, table.points[i].z + nz * o]); }
      }
    }
    return result.slice(0, 400);
  }, [roads]);
  useEffect(() => {
    const o = new THREE.Object3D();
    points.forEach(([x, z], i) => {
      o.position.set(x, 0.8, z); o.updateMatrix(); poles.current?.setMatrixAt(i, o.matrix);
      o.position.set(x, 1.5, z); o.updateMatrix(); caps.current?.setMatrixAt(i, o.matrix);
    });
    for (const mesh of [poles.current, caps.current]) if (mesh) { mesh.count = points.length; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }
  }, [points]);
  return <group>
    <instancedMesh ref={poles} args={[undefined, undefined, 400]} castShadow><cylinderGeometry args={[0.11, 0.13, 1.6, 6]} /><meshStandardMaterial color="#e8e2d2" roughness={0.6} /></instancedMesh>
    <instancedMesh ref={caps} args={[undefined, undefined, 400]}><boxGeometry args={[0.28, 0.28, 0.28]} /><meshStandardMaterial color="#ffb347" emissive="#ff9a2e" emissiveIntensity={0.35} roughness={0.4} /></instancedMesh>
  </group>;
});

const Scatter = memo(function Scatter({ roads, seed }: { roads: Roads; seed: number }) {
  const rocks = useRef<THREE.InstancedMesh>(null);
  const trees = useRef<THREE.InstancedMesh>(null);
  const shrubs = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const height = heightField(roads, seed);
    const samples = roadSamples(roads);
    const bounds = siteBounds();
    const o = new THREE.Object3D(), c = new THREE.Color();
    let r = 0, t = 0, s = 0;
    for (let i = 0; i < 2600 && (r < 220 || t < 420 || s < 300); i++) {
      const x = bounds.cx + (seeded(seed, i * 5) - 0.5) * 2300;
      const z = bounds.cz + (seeded(seed, i * 5 + 1) - 0.5) * 1950;
      let near = Infinity;
      for (const p of samples) near = Math.min(near, Math.hypot(p.x - x, p.z - z));
      for (const n of Object.values(nodes)) near = Math.min(near, Math.hypot(n.x - x, n.z - z) - 40);
      for (const pad of PADS) near = Math.min(near, Math.hypot(pad.x - x, pad.z - z) - pad.r);
      if (near < 24) continue;
      const y = height(x, z);
      const size = seeded(seed, i * 5 + 2);
      if (rocks.current && r < 220 && seeded(seed, i * 5 + 3) < 0.35) {
        const k = 0.6 + size * 2.4;
        o.position.set(x, y + k * 0.25, z); o.scale.set(k * 1.3, k * 0.7, k); o.rotation.set(i, i * 0.7, i * 0.2); o.updateMatrix();
        rocks.current.setMatrixAt(r, o.matrix); c.set('#8a8270').multiplyScalar(0.85 + size * 0.3); rocks.current.setColorAt(r, c); r++;
      } else if (trees.current && t < 420 && near > 90 && y > 4) {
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

/** Plant layout relative to the crusher node: tipping hopper, crusher house, conveyor, and product stockpile. */
export const CRUSHER_HOPPER = { x: nodes.crusher.x + 22, z: nodes.crusher.z };
export const PRODUCT_PILE = { x: nodes.crusher.x + 95, z: nodes.crusher.z + 70 };
export const WASTE_PILE = { x: nodes.waste.x + 34, z: nodes.waste.z - 30 };
/** Level working pads under the plant, stockpiles, and site compound. */
const PADS = [
  { x: CRUSHER_HOPPER.x + 20, z: CRUSHER_HOPPER.z, r: 45 }, { x: PRODUCT_PILE.x, z: PRODUCT_PILE.z, r: 60 },
  { x: WASTE_PILE.x, z: WASTE_PILE.z, r: 75 }, { x: nodes.ready.x + 40, z: nodes.ready.z + 45, r: 60 },
];
/** Declared, illustrative stockpile geometry assumptions. */
export const BULK_DENSITY = 1.6;
export const REPOSE_DEGREES = 37;

const Plant = memo(function Plant({ motionRef, lampsRef }: { motionRef: RefObject<Motion>; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  const parts = useMemo(() => {
    const h = CRUSHER_HOPPER, c = nodes.crusher;
    const b = new PartBuilder()
      .box([14, 6, 20], [h.x + 4, 3, h.z], '#77746c')
      .taper([12, 6, 14], [h.x + 2, 9, h.z], '#d7a33a', [1.45, 1.3])
      .box([16, 16, 14], [h.x + 22, 8, h.z], '#cfcac0').box([16.6, 0.6, 14.6], [h.x + 22, 16.3, h.z], '#6e7472')
      .box([3, 3, 3], [h.x + 22, 18, h.z - 3], '#e3a52c')
      .box([16, 0.5, 16], [c.x - 4, 0.3, c.z], '#7a6a52')
      .beam([h.x + 30, 12, h.z], [PRODUCT_PILE.x, 22, PRODUCT_PILE.z], [2.2, 1.6], '#8a8c86')
      .beam([h.x + 30, 0, h.z + 3], [h.x + 30, 12, h.z + 1], [0.6, 0.6], '#5c5e59')
      .beam([(h.x + 30 + PRODUCT_PILE.x) / 2, 0, (h.z + PRODUCT_PILE.z) / 2], [(h.x + 30 + PRODUCT_PILE.x) / 2, 17, (h.z + PRODUCT_PILE.z) / 2], [0.6, 0.6], '#5c5e59');
    const r = nodes.ready;
    b.box([64, 0.2, 30], [r.x + 4, 0.18, r.z + 30], '#7f735f');
    const ox = r.x + 70, oz = r.z + 62;
    b.box([16, 3.6, 5.4], [ox, 1.9, oz], '#d9d6cc').box([16.6, 0.3, 6], [ox, 3.85, oz], '#6e7472')
      .box([2.6, 1.4, 0.08], [ox - 5, 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox, 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox + 5, 2.2, oz + 2.72], '#3a4a50')
      .box([12, 2.6, 2.5], [ox + 14, 1.35, oz - 1.4], '#3f6f8c').box([12, 2.6, 2.5], [ox + 14, 1.35, oz + 1.4], '#b8613a')
      .cylinder(1.6, 1.6, 7.5, 16, [ox - 15, 1.9, oz], '#cfcfc6', [0, 0, Math.PI / 2]);
    const lamps = new PartBuilder();
    const towers: [number, number][] = [[nodes.north.x + 40, nodes.north.z + 34], [nodes.west.x + 44, nodes.west.z - 30], [c.x - 30, c.z + 44], [nodes.waste.x - 34, nodes.waste.z + 20]];
    for (const [x, z] of towers) {
      b.box([2.2, 1.0, 3.6], [x, 0.7, z], '#e2a33a').cylinder(0.16, 0.2, 9, 6, [x, 5.6, z], '#bfc2bb').box([3.2, 0.25, 0.25], [x, 9.9, z], '#3c3e3b');
      for (const dx of [-1.1, 0, 1.1]) lamps.box([0.85, 0.65, 0.3], [x + dx, 10.35, z], '#fff1c7');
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
    <mesh ref={buffer} geometry={cone} position={[CRUSHER_HOPPER.x + 2, 9.5, CRUSHER_HOPPER.z]}><meshStandardMaterial color="#9b7d58" roughness={1} flatShading /></mesh>
    <mesh ref={product} geometry={cone} position={[PRODUCT_PILE.x, 0, PRODUCT_PILE.z]} castShadow receiveShadow><meshStandardMaterial color="#b6ab98" roughness={1} flatShading /></mesh>
    <mesh ref={waste} geometry={cone} position={[WASTE_PILE.x, 0, WASTE_PILE.z]} castShadow receiveShadow><meshStandardMaterial color="#8e7553" roughness={1} flatShading /></mesh>
  </group>;
});

const lengthKey = (config: SimConfig) => segments.map((s) => config.roads[s.id].length).join('|');
const openKey = (config: SimConfig) => segments.map((s) => (config.roads[s.id].open ? 1 : 0)).join('');

export const Terrain = memo(function Terrain({ config, motionRef, anchors, lampsRef }: { config: SimConfig; motionRef: RefObject<Motion>; anchors: Anchors; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  // Geometry is rebuilt only when road lengths or open/closed state change, never for speeds or weather.
  const lengths = lengthKey(config), opens = openKey(config);
  const shape = useMemo(() => Object.fromEntries(segments.map((s, i) => [s.id, { length: Number(lengths.split('|')[i]), open: true, speed: 0 }])) as Roads, [lengths]);
  const roads = useMemo(() => Object.fromEntries(segments.map((s, i) => [s.id, { ...shape[s.id], open: opens[i] === '1' }])) as Roads, [shape, opens]);
  useEffect(() => {
    anchors.set('north', new THREE.Vector3(nodes.north.x, 30, nodes.north.z));
    anchors.set('west', new THREE.Vector3(nodes.west.x, 30, nodes.west.z));
    anchors.set('crusher', new THREE.Vector3(CRUSHER_HOPPER.x + 22, 30, CRUSHER_HOPPER.z));
    anchors.set('product', new THREE.Vector3(PRODUCT_PILE.x, 32, PRODUCT_PILE.z));
    anchors.set('waste', new THREE.Vector3(WASTE_PILE.x, 28, WASTE_PILE.z));
    anchors.set('ready', new THREE.Vector3(nodes.ready.x + 4, 12, nodes.ready.z + 30));
    const ring = segmentTable('ring-south', shape['ring-south'].length).points;
    const mid = ring[Math.floor(ring.length * 0.6)];
    anchors.set('ring', new THREE.Vector3(mid.x, 16, mid.z));
  }, [anchors, shape]);
  return <group>
    <Ground roads={shape} seed={config.seed} motionRef={motionRef} />
    <RoadSurfaces roads={roads} seed={config.seed} motionRef={motionRef} />
    <RoadFurniture roads={roads} seed={config.seed} anchors={anchors} motionRef={motionRef} />
    <Delineators roads={shape} />
    <Scatter roads={shape} seed={config.seed} />
    <Plant motionRef={motionRef} lampsRef={lampsRef} />
  </group>;
});
