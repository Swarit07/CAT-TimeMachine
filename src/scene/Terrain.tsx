import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SimConfig } from '../simulator/model';
import type { Motion } from '../simulator/useSimulator';
import { routeDimensions, routePoint } from '../simulator/route';
import { grainTexture, noise2, PartBuilder, roadTexture, seeded } from './geometry';
import type { Anchors } from './Machines';
import { excavatorX } from './Machines';

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };
export const ROAD_Y = 0.14;

/** Terrain height: a flat working pad, quarry benches behind the loader, and rolling ground beyond the loop. */
function heightAt(x: number, z: number, a: number, b: number, seed: number, digLine: number) {
  const r = Math.sqrt((x / a) ** 2 + (z / b) ** 2);
  const outer = smooth(1.2, 2.0, r);
  let h = outer * (5 + 15 * noise2(seed, x / 70 + 10, z / 70)) + outer * noise2(seed + 7, x / 18, z / 18) * 2.2;
  const d = digLine - x;
  if (d > -2) {
    const lateral = smooth(b * 1.25, b * 0.6, Math.abs(z));
    const span = 14, rise = 5.5;
    const level = Math.max(0, Math.floor(d / span));
    const riser = smooth(0, 0.32, d / span - level);
    const benches = d > 0 ? Math.min(4, level + riser) * rise : 0;
    h = Math.max(h, benches * lateral + noise2(seed + 2, x / 9, z / 9) * 0.6 * lateral * (d > 0 ? 1 : 0));
  }
  // Ease back to ground level near the terrain border so it meets the far skirt without a cliff.
  const border = Math.max(Math.abs(x) / (a * 3.1), Math.abs(z) / (a * 2.5));
  return h * (1 - smooth(0.78, 0.98, border));
}

const Ground = memo(function Ground({ config, motionRef }: { config: SimConfig; motionRef: RefObject<Motion> }) {
  const { a, b } = routeDimensions(config.roadLength);
  const digLine = excavatorX(config.roadLength) - 11;
  const grain = useMemo(() => grainTexture(config.seed, 90), [config.seed]);
  const geometry = useMemo(() => {
    const width = a * 6.2, depth = a * 5;
    const g = new THREE.PlaneGeometry(width, depth, 240, 200);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const colors = new Float32Array(p.count * 3);
    const c = new THREE.Color(), pad = new THREE.Color('#a68e69'), padDark = new THREE.Color('#8f7956'), worn = new THREE.Color('#7d6a4f'), grass = new THREE.Color('#8f8a5c'), olive = new THREE.Color('#6c7146'), rock = new THREE.Color('#8f6d4f'), benchTop = new THREE.Color('#a88d6b');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      p.setY(i, heightAt(x, z, a, b, config.seed, digLine));
    }
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
      const r = Math.sqrt((x / a) ** 2 + (z / b) ** 2);
      const slope = Math.abs(heightAt(x + 2, z, a, b, config.seed, digLine) - y) + Math.abs(heightAt(x, z + 2, a, b, config.seed, digLine) - y);
      const n = noise2(config.seed + 11, x / 25, z / 25);
      c.copy(pad).lerp(padDark, n * 0.8);
      // Compacted, darker ground where trucks turn at the loading face and the tipping area.
      const zone = Math.max(1 - Math.hypot(x + a, z) / 34, 1 - Math.hypot(x - a - 8, z) / 38, 0);
      if (zone > 0) c.lerp(worn, smooth(0, 0.6, zone) * 0.7);
      const outer = smooth(1.2, 1.8, r);
      if (outer > 0) c.lerp(grass, outer).lerp(olive, smooth(1.6, 2.4, r) * (0.4 + n * 0.6));
      const inQuarry = x < digLine + 4 && Math.abs(z) < b * 1.2;
      if (inQuarry) c.lerp(slope > 1.6 ? rock : benchTop, Math.min(1, 0.4 + slope * 0.3));
      c.multiplyScalar(0.92 + seeded(config.seed, i) * 0.12);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }, [a, b, config.seed, digLine]);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(() => {
    const wet = motionRef.current?.to.wetness ?? 0;
    if (material.current) material.current.color.setScalar(1 - wet * 0.22);
  });
  useEffect(() => () => { geometry.dispose(); grain.dispose(); }, [geometry, grain]);
  return <group>
    <mesh geometry={geometry} receiveShadow><meshStandardMaterial ref={material} map={grain} vertexColors roughness={0.97} metalness={0} /></mesh>
    {/* A wide, plain skirt carries the ground into the fog so the terrain never shows an edge. */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.06, 0]}><planeGeometry args={[a * 24, a * 24]} /><meshStandardMaterial color="#6a6c47" roughness={1} /></mesh>
  </group>;
});

function gapAt(distance: number, length: number) {
  const nearLoader = Math.min(distance, length - distance) < 30;
  const nearDump = Math.abs(distance - length / 2) < 30;
  return nearLoader || nearDump;
}

function buildRoad(length: number, width: number) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const segments = 320;
  for (let i = 0; i <= segments; i++) {
    const d = i / segments * length;
    const p = routePoint(d, length);
    const nx = Math.cos(p.heading), nz = -Math.sin(p.heading);
    for (const side of [-1, 1]) { positions.push(p.x + nx * width / 2 * side, ROAD_Y, p.z + nz * width / 2 * side); uv.push((side + 1) / 2, d / width); }
    if (i < segments) { const n = i * 2; indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Safety windrows along both road edges, opened at the loading and tipping areas. */
function buildBerms(length: number, width: number) {
  const positions: number[] = [], indices: number[] = [];
  const segments = 320;
  for (const side of [-1, 1]) {
    let previous = -1;
    for (let i = 0; i <= segments; i++) {
      const d = i / segments * length;
      if (gapAt(d, length)) { previous = -1; continue; }
      const p = routePoint(d, length);
      const nx = Math.cos(p.heading) * side, nz = -Math.sin(p.heading) * side;
      const base = positions.length / 3;
      for (const [offset, height] of [[width / 2 + 0.5, 0.02], [width / 2 + 1.6, 1.15], [width / 2 + 2.8, 0.02]]) positions.push(p.x + nx * offset, height, p.z + nz * offset);
      if (previous >= 0) {
        // Wind each pair of faces so they point outward for either side.
        if (side > 0) indices.push(previous, base, previous + 1, base, base + 1, previous + 1, previous + 1, base + 1, previous + 2, base + 1, base + 2, previous + 2);
        else indices.push(previous, previous + 1, base, base, previous + 1, base + 1, previous + 1, previous + 2, base + 1, base + 1, previous + 2, base + 2);
      }
      previous = base;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const Road = memo(function Road({ config, motionRef }: { config: SimConfig; motionRef: RefObject<Motion> }) {
  const texture = useMemo(() => roadTexture(config.seed), [config.seed]);
  const road = useMemo(() => buildRoad(config.roadLength, config.roadWidth), [config.roadLength, config.roadWidth]);
  const berms = useMemo(() => buildBerms(config.roadLength, config.roadWidth), [config.roadLength, config.roadWidth]);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  const dry = useMemo(() => new THREE.Color('#d9c8a6'), []);
  const wet = useMemo(() => new THREE.Color('#5d5446'), []);
  const clay = useMemo(() => new THREE.Color('#d2ad86'), []);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to || !material.current) return;
    const w = to.wetness;
    material.current.color.copy(to.config.surface === 'clay' ? clay : dry).lerp(wet, Math.min(1, w * 1.15));
    material.current.roughness = 0.94 - w * 0.68;
    material.current.envMapIntensity = 0.15 + w * 1.1;
  });
  useEffect(() => () => { road.dispose(); berms.dispose(); texture.dispose(); }, [road, berms, texture]);
  return <group>
    <mesh geometry={road} receiveShadow><meshStandardMaterial ref={material} map={texture} roughness={0.94} metalness={0} /></mesh>
    <mesh geometry={berms} castShadow receiveShadow><meshStandardMaterial color="#9a8462" roughness={1} flatShading side={THREE.DoubleSide} /></mesh>
  </group>;
});

/** Instanced roadside delineators: two draw calls for every post on the loop. */
const Delineators = memo(function Delineators({ config }: { config: SimConfig }) {
  const poles = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const points = useMemo(() => {
    const result: [number, number][] = [];
    const count = Math.floor(config.roadLength / 18);
    for (let i = 0; i < count; i++) {
      const d = i / count * config.roadLength;
      if (gapAt(d, config.roadLength)) continue;
      const p = routePoint(d, config.roadLength);
      for (const side of [-1, 1]) { const o = (config.roadWidth / 2 + 3.6) * side; result.push([p.x + Math.cos(p.heading) * o, p.z - Math.sin(p.heading) * o]); }
    }
    return result;
  }, [config.roadLength, config.roadWidth]);
  useEffect(() => {
    const o = new THREE.Object3D();
    points.forEach(([x, z], i) => {
      o.position.set(x, 0.8, z); o.updateMatrix(); poles.current?.setMatrixAt(i, o.matrix);
      o.position.set(x, 1.5, z); o.updateMatrix(); caps.current?.setMatrixAt(i, o.matrix);
    });
    for (const mesh of [poles.current, caps.current]) if (mesh) { mesh.count = points.length; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }
  }, [points]);
  return <group>
    <instancedMesh ref={poles} args={[undefined, undefined, 200]} castShadow><cylinderGeometry args={[0.11, 0.13, 1.6, 6]} /><meshStandardMaterial color="#e8e2d2" roughness={0.6} /></instancedMesh>
    <instancedMesh ref={caps} args={[undefined, undefined, 200]}><boxGeometry args={[0.28, 0.28, 0.28]} /><meshStandardMaterial color="#ffb347" emissive="#ff9a2e" emissiveIntensity={0.35} roughness={0.4} /></instancedMesh>
  </group>;
});

/** Static, deterministic scatter of rocks, shrubs, and trees beyond the working area. */
const Scatter = memo(function Scatter({ config }: { config: SimConfig }) {
  const { a, b } = routeDimensions(config.roadLength);
  const digLine = excavatorX(config.roadLength) - 11;
  const rocks = useRef<THREE.InstancedMesh>(null);
  const trees = useRef<THREE.InstancedMesh>(null);
  const shrubs = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    let r = 0, t = 0, s = 0;
    for (let i = 0; i < 1400 && (r < 180 || t < 320 || s < 260); i++) {
      const x = (seeded(config.seed, i * 5) - 0.5) * a * 5.6;
      const z = (seeded(config.seed, i * 5 + 1) - 0.5) * a * 4.6;
      const radius = Math.sqrt((x / a) ** 2 + (z / b) ** 2);
      const y = heightAt(x, z, a, b, config.seed, digLine);
      const size = seeded(config.seed, i * 5 + 2);
      const quarry = x < digLine + 6 && Math.abs(z) < b * 1.15;
      if (rocks.current && r < 180 && (quarry || (radius > 1.28 && radius < 2.2)) && seeded(config.seed, i * 5 + 3) < 0.55) {
        const k = 0.5 + size * 2.1;
        o.position.set(x, y + k * 0.25, z); o.scale.set(k * 1.3, k * 0.7, k); o.rotation.set(i, i * 0.7, i * 0.2); o.updateMatrix();
        rocks.current.setMatrixAt(r, o.matrix); c.set(quarry ? '#8b7660' : '#8a8676').multiplyScalar(0.85 + size * 0.3); rocks.current.setColorAt(r, c); r++;
      } else if (trees.current && t < 320 && radius > 1.7 && !quarry) {
        const k = 0.7 + size * 0.8;
        o.position.set(x, y + 3.6 * k, z); o.scale.set(k, k, k); o.rotation.set(0, i, 0); o.updateMatrix();
        trees.current.setMatrixAt(t, o.matrix); c.set(size > 0.5 ? '#4f5d36' : '#5d6a3c').multiplyScalar(0.85 + seeded(config.seed, i) * 0.3); trees.current.setColorAt(t, c); t++;
      } else if (shrubs.current && s < 260 && radius > 1.32 && !quarry) {
        const k = 0.8 + size * 1.4;
        o.position.set(x, y + k * 0.35, z); o.scale.set(k, k * 0.7, k); o.rotation.set(0, i, 0); o.updateMatrix();
        shrubs.current.setMatrixAt(s, o.matrix); c.set('#7b7a4c').multiplyScalar(0.8 + size * 0.3); shrubs.current.setColorAt(s, c); s++;
      }
    }
    const finish = (mesh: THREE.InstancedMesh | null, count: number) => { if (!mesh) return; mesh.count = count; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere(); };
    finish(rocks.current, r); finish(trees.current, t); finish(shrubs.current, s);
  }, [a, b, config.seed, digLine]);
  return <group>
    <instancedMesh ref={rocks} args={[undefined, undefined, 180]} castShadow receiveShadow><dodecahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></instancedMesh>
    <instancedMesh ref={trees} args={[undefined, undefined, 320]} castShadow><coneGeometry args={[2.4, 8, 7]} /><meshStandardMaterial roughness={0.95} flatShading /></instancedMesh>
    <instancedMesh ref={shrubs} args={[undefined, undefined, 260]} castShadow receiveShadow><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></instancedMesh>
  </group>;
});

/** Site compound: office, containers, fuel, light towers, and parked utility vehicles merged into one mesh. */
const Compound = memo(function Compound({ config, lampsRef }: { config: SimConfig; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  const { a, b } = routeDimensions(config.roadLength);
  const parts = useMemo(() => {
    const ox = -a * 0.12, oz = -b * 0.38;
    const site = new PartBuilder()
      .box([16, 3.6, 5.4], [ox, 1.9, oz], '#d9d6cc').box([16.6, 0.3, 6], [ox, 3.85, oz], '#6e7472')
      .box([2.6, 1.4, 0.08], [ox - 5, 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox, 2.2, oz + 2.72], '#3a4a50').box([2.6, 1.4, 0.08], [ox + 5, 2.2, oz + 2.72], '#3a4a50')
      .box([1.1, 2.3, 0.08], [ox + 7.2, 1.25, oz + 2.72], '#5a5f5c')
      .box([12, 2.6, 2.5], [ox + 14, 1.35, oz - 1.4], '#3f6f8c').box([12, 2.6, 2.5], [ox + 14, 1.35, oz + 1.4], '#b8613a')
      .cylinder(1.6, 1.6, 7.5, 16, [ox - 15, 1.9, oz], '#cfcfc6', [0, 0, Math.PI / 2])
      .box([1.2, 0.6, 5], [ox - 15, 0.3, oz], '#55575a');
    for (let i = 0; i < 3; i++) {
      const px = ox + 2 + i * 4.2, pz = oz + 9;
      site.box([2.1, 1.0, 5.2], [px, 0.95, pz], i === 1 ? '#e8e5dc' : '#d4d1c6').box([1.9, 0.8, 2.2], [px, 1.85, pz + 0.6], i === 1 ? '#e8e5dc' : '#d4d1c6')
        .box([1.7, 0.5, 0.06], [px, 1.95, pz + 1.72], '#32424a').box([0.12, 0.25, 0.12], [px - 0.5, 2.35, pz + 0.4], '#f59a2e');
    }
    const towers: [number, number][] = [[-a + 26, b * 0.42], [a - 26, -b * 0.42], [a * 0.18, b * 0.5], [excavatorX(config.roadLength) + 2, -b * 0.42]];
    const lamps = new PartBuilder();
    for (const [x, z] of towers) {
      site.box([2.2, 1.0, 3.6], [x, 0.7, z], '#e2a33a').cylinder(0.16, 0.2, 9, 6, [x, 5.6, z], '#bfc2bb').box([3.2, 0.25, 0.25], [x, 9.9, z], '#3c3e3b');
      for (const dx of [-1.1, 0, 1.1]) lamps.box([0.85, 0.65, 0.3], [x + dx, 10.35, z], '#fff1c7');
    }
    return { site: site.build(), lamps: lamps.build() };
  }, [a, b, config.roadLength]);
  useEffect(() => () => { parts.site.dispose(); parts.lamps.dispose(); }, [parts]);
  return <group>
    <mesh geometry={parts.site} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={0.7} metalness={0.1} /></mesh>
    <mesh geometry={parts.lamps}><meshBasicMaterial ref={lampsRef} vertexColors toneMapped={false} /></mesh>
  </group>;
});

/** Material delivered to the tipping area accumulates into a visible stockpile. */
const Stockpiles = memo(function Stockpiles({ config, motionRef }: { config: SimConfig; motionRef: RefObject<Motion> }) {
  const { a } = routeDimensions(config.roadLength);
  const pile = useRef<THREE.Mesh>(null);
  const shape = useMemo(() => {
    const g = new THREE.ConeGeometry(1, 1, 14, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k = 1 + (seeded(config.seed, i) - 0.5) * 0.16 * (y < 0.45 ? 1 : 0);
      p.setXYZ(i, p.getX(i) * k, y + 0.5, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  }, [config.seed]);
  const face = useMemo(() => {
    const builder = new PartBuilder();
    for (let i = 0; i < 9; i++) {
      const k = 1.6 + seeded(config.seed, i + 40) * 2.4;
      builder.taper([k * 2, k * 1.1, k * 1.8], [(seeded(config.seed, i + 50) - 0.5) * 9, k * 0.55, (seeded(config.seed, i + 60) - 0.5) * 22], '#9a7d5a', [0.4, 0.5], [0, seeded(config.seed, i) * 3, 0]);
    }
    return builder.build();
  }, [config.seed]);
  useFrame(() => {
    const delivered = motionRef.current?.to.delivered ?? 0;
    if (!pile.current) return;
    const radius = Math.min(21, 8 + Math.sqrt(delivered) * 0.42);
    pile.current.scale.set(radius, radius * 0.48, radius * 0.9);
  });
  useEffect(() => () => { shape.dispose(); face.dispose(); }, [shape, face]);
  return <group>
    <mesh ref={pile} geometry={shape} position={[a + 19, 0, 2]} castShadow receiveShadow><meshStandardMaterial color="#9b7d58" roughness={1} flatShading /></mesh>
    <mesh geometry={face} position={[excavatorX(config.roadLength) - 9, 0, 0]} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={1} flatShading /></mesh>
  </group>;
});

/** Road restriction: barriers narrow the east section; the signal shows the generated gate state. */
const Restriction = memo(function Restriction({ config, motionRef, anchors }: { config: SimConfig; motionRef: RefObject<Motion>; anchors: Anchors }) {
  const gate = routePoint(config.roadLength * 0.28, config.roadLength);
  const red = useRef<THREE.MeshBasicMaterial>(null);
  const green = useRef<THREE.MeshBasicMaterial>(null);
  useEffect(() => {
    if (!config.bottleneck) return;
    anchors.set('gate', new THREE.Vector3(gate.x - Math.cos(gate.heading) * (config.roadWidth / 2 + 6), 9, gate.z + Math.sin(gate.heading) * (config.roadWidth / 2 + 6)));
    return () => { anchors.delete('gate'); };
  }, [anchors, gate.x, gate.z, gate.heading, config.roadWidth, config.bottleneck]);
  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to || !red.current || !green.current) return;
    const closed = to.config.bottleneck && to.time < to.gateAvailableAt;
    red.current.color.set(closed ? '#ff5a3c' : '#3a1712');
    green.current.color.set(closed ? '#0f2a17' : '#57e07a');
  });
  if (!config.bottleneck) return null;
  const side = config.roadWidth / 2 - 0.6;
  return <group position={[gate.x, ROAD_Y, gate.z]} rotation={[0, gate.heading, 0]}>
    {[-1, 1].map((s) => <group key={s}>
      {[-3, 0, 3].map((z) => <mesh key={z} position={[s * side, 0.55, z]} castShadow receiveShadow><boxGeometry args={[0.8, 1.1, 2.8]} /><meshStandardMaterial color={z === 0 ? '#e6542e' : '#e9e4d8'} roughness={0.8} /></mesh>)}
    </group>)}
    <mesh position={[-(side + 3.2), 2.6, 0]} castShadow><cylinderGeometry args={[0.14, 0.14, 5.2, 6]} /><meshStandardMaterial color="#3b3d3a" /></mesh>
    <mesh position={[-(side + 3.2), 5.4, 0]} castShadow><boxGeometry args={[0.7, 1.6, 0.7]} /><meshStandardMaterial color="#222322" /></mesh>
    <mesh position={[-(side + 3.2), 5.8, 0.36]}><sphereGeometry args={[0.22, 12, 8]} /><meshBasicMaterial ref={red} color="#3a1712" toneMapped={false} /></mesh>
    <mesh position={[-(side + 3.2), 5.05, 0.36]}><sphereGeometry args={[0.22, 12, 8]} /><meshBasicMaterial ref={green} color="#57e07a" toneMapped={false} /></mesh>
  </group>;
});

export const Terrain = memo(function Terrain({ config, motionRef, anchors, lampsRef }: { config: SimConfig; motionRef: RefObject<Motion>; anchors: Anchors; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  return <group>
    <Ground config={config} motionRef={motionRef} />
    <Road config={config} motionRef={motionRef} />
    <Delineators config={config} />
    <Scatter config={config} />
    <Compound config={config} lampsRef={lampsRef} />
    <Stockpiles config={config} motionRef={motionRef} />
    <Restriction config={config} motionRef={motionRef} anchors={anchors} />
  </group>;
});
