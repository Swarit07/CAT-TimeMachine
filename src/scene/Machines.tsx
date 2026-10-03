import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { drawnPose, modelOf } from '../simulator/engine';
import type { Motion } from '../simulator/useSimulator';
import { nodes } from '../simulator/site';
import type { LoaderId } from '../simulator/site';
import { PartBuilder, softSprite } from './geometry';
import { BED_PIVOT, buildTruck, GLASS, GREY, IRON, PAINT, PAINT_DARK, STEEL, WHEEL_RADIUS, WHEELS } from './truckGeometry';

export const MAX_FLEET = 10;
export type Anchors = Map<string, THREE.Vector3>;

const ROAD_Y = 0.16;
const oreColor = new THREE.Color('#a3896a'), wasteColor = new THREE.Color('#6f5a43');

interface FleetProps {
  motionRef: RefObject<Motion>;
  fleetSize: number;
  selected: string | null;
  hovered: RefObject<string | null>;
  onSelect: (id: string) => void;
  anchors: Anchors;
  dust: RefObject<DustEmitter | null>;
  economy: boolean;
}

const m = new THREE.Matrix4(), bedM = new THREE.Matrix4(), tmp = new THREE.Matrix4(), loadM = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), euler = new THREE.Euler(0, 0, 0, 'YXZ');
const identity = new THREE.Quaternion(), loadOffset = new THREE.Vector3(0, 0.25, 3.85), loadScale = new THREE.Vector3(1, 1, 1);
const xAxis = new THREE.Vector3(1, 0, 0);
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const angleLerp = (a: number, b: number, t: number) => { const d = ((b - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI; return a + d * t; };

/** Blended pose of one truck for this animation frame (used by the follow camera). */
export function fleetPose(motion: Motion, index: number) {
  const b = motion.to.trucks[index];
  const a = motion.from.trucks[index]?.id === b.id ? motion.from.trucks[index] : b;
  const pb = drawnPose(b, motion.to), pa = a === b ? pb : drawnPose(a, motion.from);
  const k = Math.hypot(pb.x - pa.x, pb.z - pa.z) < 40 ? motion.alpha : 1;
  return { x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k, z: pa.z + (pb.z - pa.z) * k, heading: angleLerp(pa.heading, pb.heading, k) };
}

export const Fleet = memo(function Fleet({ motionRef, fleetSize, selected, hovered, onSelect, anchors, dust, economy }: FleetProps) {
  const parts = useMemo(buildTruck, []);
  const body = useRef<THREE.InstancedMesh>(null);
  const bed = useRef<THREE.InstancedMesh>(null);
  const load = useRef<THREE.InstancedMesh>(null);
  const lights = useRef<THREE.InstancedMesh>(null);
  const wheels = useRef<THREE.InstancedMesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const hoverRing = useRef<THREE.Mesh>(null);
  const paint = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.12, envMapIntensity: 0.9 }), []);
  const rubber = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.05 }), []);
  const soil = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }), []);
  const glow = useMemo(() => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), []);
  const spin = useRef<number[]>([]);
  useEffect(() => () => { Object.values(parts).forEach((g) => g.dispose()); [paint, rubber, soil, glow].forEach((mat) => mat.dispose()); }, [parts, paint, rubber, soil, glow]);

  useFrame((state, delta) => {
    const motion = motionRef.current;
    if (!motion || !body.current || !bed.current || !load.current || !lights.current || !wheels.current) return;
    const { from, to, alpha } = motion;
    const count = Math.min(MAX_FLEET, to.trucks.length);
    for (let i = 0; i < count; i++) {
      const b = to.trucks[i];
      const a = from.trucks[i] && from.trucks[i].id === b.id ? from.trucks[i] : b;
      const pb = drawnPose(b, to), pa = a === b ? pb : drawnPose(a, from);
      // Blend neighbouring seconds; a jump longer than a second of travel snaps instead of gliding across the site.
      const near = Math.hypot(pb.x - pa.x, pb.z - pa.z) < 40;
      const k = near ? alpha : 1;
      const px = pa.x + (pb.x - pa.x) * k, pz = pa.z + (pb.z - pa.z) * k, py = pa.y + (pb.y - pa.y) * k;
      const heading = angleLerp(pa.heading, pb.heading, k);
      const pitch = pa.pitch + (pb.pitch - pa.pitch) * k;
      const tilt = pa.tilt + (pb.tilt - pa.tilt) * k;
      const fill = pa.fill + (pb.fill - pa.fill) * k;
      const speed = a.speed + (b.speed - a.speed) * k;
      q.setFromEuler(euler.set(-pitch, heading, 0));
      s.setScalar(modelOf(b).drawScale);
      m.compose(v.set(px, py + ROAD_Y, pz), q, s);
      body.current.setMatrixAt(i, m);
      lights.current.setMatrixAt(i, m);
      bedM.copy(m).multiply(tmp.makeTranslation(BED_PIVOT.x, BED_PIVOT.y, BED_PIVOT.z)).multiply(tmp.makeRotationAxis(xAxis, -tilt));
      bed.current.setMatrixAt(i, bedM);
      if (fill > 0.02) { loadScale.y = Math.max(0.05, Math.min(1, fill)); load.current.setMatrixAt(i, loadM.copy(bedM).multiply(tmp.compose(loadOffset, identity, loadScale))); }
      else load.current.setMatrixAt(i, hidden);
      load.current.setColorAt(i, b.material === 'waste' ? wasteColor : oreColor);
      spin.current[i] = (spin.current[i] ?? 0) + speed / 3.6 * delta * (to.time !== from.time ? 1 : 0) / WHEEL_RADIUS;
      for (let w = 0; w < WHEELS.length; w++) {
        tmp.makeRotationAxis(xAxis, spin.current[i]).setPosition(WHEELS[w][0], WHEEL_RADIUS, WHEELS[w][1]);
        wheels.current.setMatrixAt(i * WHEELS.length + w, bedM.copy(m).multiply(tmp));
      }
      let anchor = anchors.get(b.id);
      if (!anchor) { anchor = new THREE.Vector3(); anchors.set(b.id, anchor); }
      anchor.set(px, py + 9.8, pz);
      // Dust only where this truck's road is dry enough to raise it.
      const wet = b.route && b.route[b.leg] ? to.roads[b.route[b.leg].seg].wetness : 0;
      if (!economy && dust.current && wet < 0.38 && speed > 6 && Math.random() < delta * speed * 0.28) {
        const back = -4.4, side = (Math.random() - 0.5) * 4.6;
        dust.current.emit(px + Math.sin(heading) * back + Math.cos(heading) * side, py + 0.8, pz + Math.cos(heading) * back - Math.sin(heading) * side, 3.2 + speed / 10, 0.3 * (1 - wet * 2));
      }
      if (!economy && dust.current && tilt > 0.4 && Math.random() < delta * 6) {
        dust.current.emit(px - Math.sin(heading) * 9 + (Math.random() - 0.5) * 5, py + 1.5, pz - Math.cos(heading) * 9 + (Math.random() - 0.5) * 5, 7, 0.38);
      }
    }
    for (const mesh of [body.current, bed.current, load.current, lights.current]) { mesh.count = count; mesh.instanceMatrix.needsUpdate = true; mesh.boundingSphere = null; }
    if (load.current.instanceColor) load.current.instanceColor.needsUpdate = true;
    wheels.current.count = count * WHEELS.length;
    wheels.current.instanceMatrix.needsUpdate = true;
    // Only truck anchors are owned here; zone and machine anchors belong to their own components.
    for (const [id] of anchors) if (/^T-\d+$/.test(id) && !to.trucks.some((t) => t.id === id)) anchors.delete(id);

    const place = (mesh: THREE.Mesh | null, id: string | null, pulse: boolean) => {
      if (!mesh) return;
      const anchor = id ? anchors.get(id) : undefined;
      mesh.visible = !!anchor;
      if (anchor) {
        mesh.position.set(anchor.x, anchor.y - 9.8 + ROAD_Y + 0.08, anchor.z);
        const k = pulse ? 1 + Math.sin(state.clock.elapsedTime * 3.2) * 0.05 : 1;
        mesh.scale.setScalar(k);
      }
    };
    place(ring.current, selected, true);
    place(hoverRing.current, hovered.current && hovered.current !== selected ? hovered.current : null, false);
  });

  const idFor = (event: ThreeEvent<PointerEvent | MouseEvent>) => {
    const index = event.instanceId;
    const to = motionRef.current?.to;
    return index !== undefined && to?.trucks[index] ? to.trucks[index].id : null;
  };

  const capacity = fleetSize;
  return <group>
    <instancedMesh ref={body} args={[parts.body, paint, MAX_FLEET]} count={capacity} castShadow receiveShadow frustumCulled={false}
      onClick={(event) => { const id = idFor(event); if (id) { event.stopPropagation(); onSelect(id); } }}
      onPointerMove={(event) => { const id = idFor(event); if (id) { event.stopPropagation(); hovered.current = id; document.body.style.cursor = 'pointer'; } }}
      onPointerOut={() => { hovered.current = null; document.body.style.cursor = ''; }} />
    <instancedMesh ref={bed} args={[parts.bed, paint, MAX_FLEET]} count={capacity} castShadow receiveShadow frustumCulled={false}
      onClick={(event) => { const id = idFor(event); if (id) { event.stopPropagation(); onSelect(id); } }} />
    <instancedMesh ref={load} args={[parts.load, soil, MAX_FLEET]} count={capacity} castShadow frustumCulled={false} />
    <instancedMesh ref={lights} args={[parts.lights, glow, MAX_FLEET]} count={capacity} frustumCulled={false} />
    <instancedMesh ref={wheels} args={[parts.wheel, rubber, MAX_FLEET * WHEELS.length]} count={capacity * WHEELS.length} castShadow frustumCulled={false} />
    <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={2}><ringGeometry args={[7.4, 8.1, 64]} /><meshBasicMaterial color="#ffc85a" transparent opacity={0.95} depthWrite={false} toneMapped={false} /></mesh>
    <mesh ref={hoverRing} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={2}><ringGeometry args={[7.4, 7.8, 64]} /><meshBasicMaterial color="#fff1cf" transparent opacity={0.55} depthWrite={false} toneMapped={false} /></mesh>
  </group>;
});

function buildExcavator() {
  const base = new PartBuilder()
    .box([1.05, 1.15, 6.6], [-2.0, 0.6, 0], IRON).box([1.05, 1.15, 6.6], [2.0, 0.6, 0], IRON)
    .box([3.2, 0.7, 3.2], [0, 1.05, 0], STEEL)
    .cylinder(1.1, 1.1, 0.5, 18, [0, 1.55, 0], STEEL);
  for (let i = 0; i < 15; i++) { base.box([1.12, 0.12, 0.3], [-2.0, 1.2, -3.1 + i * 0.44], '#4a4a44'); base.box([1.12, 0.12, 0.3], [2.0, 1.2, -3.1 + i * 0.44], '#4a4a44'); }
  for (const z of [-2.7, 2.7]) { base.cylinder(0.55, 0.55, 1.1, 12, [-2.0, 0.6, z], '#55564f', [0, 0, Math.PI / 2]); base.cylinder(0.55, 0.55, 1.1, 12, [2.0, 0.6, z], '#55564f', [0, 0, Math.PI / 2]); }
  const upper = new PartBuilder()
    .box([4.4, 1.25, 5.0], [0, 2.4, -0.5], PAINT)
    .box([4.4, 1.35, 1.25], [0, 2.45, -3.45], '#b9831f')
    .box([2.4, 1.0, 2.4], [1.0, 3.5, -1.6], PAINT_DARK)
    .box([0.9, 0.12, 2.2], [1.0, 4.05, -1.6], GREY)
    .box([1.7, 2.1, 2.0], [-1.25, 4.05, 1.0], PAINT)
    .box([1.45, 1.35, 0.06], [-1.25, 4.35, 2.02], GLASS)
    .box([0.06, 1.35, 1.7], [-2.11, 4.35, 1.0], GLASS)
    .box([1.85, 0.12, 2.15], [-1.25, 5.15, 1.0], PAINT_DARK)
    .cylinder(0.12, 0.12, 1.4, 6, [1.6, 4.3, -2.4], '#4d4e4a')
    .box([1.2, 1.1, 1.4], [0.55, 3.0, 1.55], PAINT_DARK)
    .build();
  const boom = new PartBuilder()
    .beam([0, 0, 0], [0, 4.6, 4.0], [0.95, 1.15], PAINT)
    .beam([0, 4.6, 4.0], [0, 4.1, 7.6], [0.85, 1.0], PAINT)
    .beam([0.62, -0.6, 0.4], [0.62, 3.3, 3.4], [0.26, 0.26], '#c8ccc6')
    .beam([-0.62, -0.6, 0.4], [-0.62, 3.3, 3.4], [0.26, 0.26], '#c8ccc6')
    .beam([0, 5.15, 4.3], [0, 4.7, 7.9], [0.22, 0.22], '#c8ccc6')
    .build();
  const stick = new PartBuilder().beam([0, 0, 0], [0, -4.4, 1.1], [0.62, 0.75], PAINT_DARK).build();
  const bucket = new PartBuilder()
    .taper([1.9, 1.2, 1.6], [0, -0.55, 0.55], STEEL, [1, 1.35])
    .box([1.95, 0.12, 0.5], [0, -1.18, 1.1], '#5c5c55')
    .box([0.18, 0.16, 0.45], [-0.7, -1.2, 1.45], '#77776c').box([0.18, 0.16, 0.45], [-0.23, -1.2, 1.45], '#77776c')
    .box([0.18, 0.16, 0.45], [0.23, -1.2, 1.45], '#77776c').box([0.18, 0.16, 0.45], [0.7, -1.2, 1.45], '#77776c')
    .build();
  const scoop = new PartBuilder().taper([1.6, 0.8, 1.3], [0, -0.35, 0.6], '#8e7553', [0.6, 0.7]).build();
  return { base: base.build(), upper, boom, stick, bucket, scoop };
}

/** Excavator stands beside the loading bay of its face, with the bench face behind it. */
export function excavatorPlacement(id: LoaderId) {
  const n = nodes[id], j = nodes['pit-junction'];
  const dx = j.x - n.x, dz = j.z - n.z, len = Math.hypot(dx, dz);
  const d = { x: dx / len, z: dz / len }, side = { x: -d.z, z: d.x };
  const x = n.x + side.x * 15 - d.x * 6, z = n.z + side.z * 15 - d.z * 6;
  return { x, y: n.y, z, toTruck: Math.atan2(n.x - x, n.z - z), toFace: Math.atan2(-d.x, -d.z) };
}

/** Tracked hydraulic excavator whose dig-swing-dump cycle follows its loader's actual bucket passes. */
export const Excavator = memo(function Excavator({ id, motionRef, anchors }: { id: LoaderId; motionRef: RefObject<Motion>; anchors: Anchors }) {
  const parts = useMemo(buildExcavator, []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.12 }), []);
  const soil = useMemo(() => new THREE.MeshStandardMaterial({ color: '#9a7f5a', roughness: 1, flatShading: true }), []);
  useEffect(() => () => { Object.values(parts).forEach((g) => g.dispose()); material.dispose(); soil.dispose(); }, [parts, material, soil]);
  const upper = useRef<THREE.Group>(null);
  const boom = useRef<THREE.Group>(null);
  const stick = useRef<THREE.Group>(null);
  const bucket = useRef<THREE.Group>(null);
  const scoop = useRef<THREE.Mesh>(null);
  const place = useMemo(() => excavatorPlacement(id), [id]);
  const pose = useRef({ yaw: place.toTruck, boom: -0.15, stick: 0.2, bucket: 0.2 });

  useEffect(() => { anchors.set(`E-${id}`, new THREE.Vector3(place.x, place.y + 12, place.z)); return () => { anchors.delete(`E-${id}`); }; }, [anchors, id, place]);

  useFrame((_, delta) => {
    const motion = motionRef.current;
    if (!motion || !upper.current || !boom.current || !stick.current || !bucket.current) return;
    const { to, alpha } = motion;
    const loader = to.loaders[id];
    let target = { yaw: place.toTruck - 0.12, boom: -0.32, stick: 0.35, bucket: 0.35 }, carrying = false;
    if (loader.loading && loader.spotted && loader.reserved > 1e-9) {
      // Position within the current pass: the bucket dumps into the truck as the pass completes.
      const cycle = Math.min(0.999, (loader.timer + alpha) / to.config.faces[id].passSeconds);
      const toward = (x: number, y: number, t: number) => x + (y - x) * (t * t * (3 - 2 * t));
      const face = place.toFace, load = place.toTruck;
      if (cycle < 0.3) { const t = cycle / 0.3; target = { yaw: face, boom: toward(-0.05, -0.42, t), stick: toward(-0.25, 0.75, t), bucket: toward(-0.7, 1.1, t) }; carrying = t > 0.6; }
      else if (cycle < 0.55) { const t = (cycle - 0.3) / 0.25; target = { yaw: toward(face, load, t), boom: toward(-0.42, 0.12, t), stick: toward(0.75, 0.35, t), bucket: 1.1 }; carrying = true; }
      else if (cycle < 0.72) { const t = (cycle - 0.55) / 0.17; target = { yaw: load, boom: 0.12, stick: toward(0.35, 0.05, t), bucket: toward(1.1, -0.9, t) }; carrying = t < 0.45; }
      else { const t = (cycle - 0.72) / 0.28; target = { yaw: toward(load, face, t), boom: toward(0.12, -0.05, t), stick: toward(0.05, -0.25, t), bucket: toward(-0.9, -0.7, t) }; }
    }
    const k = 1 - Math.exp(-delta * 9);
    const p = pose.current;
    const dyaw = ((target.yaw - p.yaw) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    p.yaw += dyaw * k;
    p.boom += (target.boom - p.boom) * k;
    p.stick += (target.stick - p.stick) * k;
    p.bucket += (target.bucket - p.bucket) * k;
    upper.current.rotation.y = p.yaw;
    boom.current.rotation.x = p.boom;
    stick.current.rotation.x = p.stick;
    bucket.current.rotation.x = p.bucket;
    if (scoop.current) scoop.current.visible = carrying;
  });

  return <group position={[place.x, place.y + 0.05, place.z]}>
    <mesh geometry={parts.base} material={material} castShadow receiveShadow rotation={[0, place.toTruck, 0]} />
    <group ref={upper}>
      <mesh geometry={parts.upper} material={material} castShadow receiveShadow />
      <group ref={boom} position={[0.55, 3.05, 2.1]}>
        <mesh geometry={parts.boom} material={material} castShadow />
        <group ref={stick} position={[0, 4.1, 7.6]}>
          <mesh geometry={parts.stick} material={material} castShadow />
          <group ref={bucket} position={[0, -4.4, 1.1]}>
            <mesh geometry={parts.bucket} material={material} castShadow />
            <mesh ref={scoop} geometry={parts.scoop} material={soil} visible={false} />
          </group>
        </group>
      </group>
    </group>
  </group>;
});

const DUST_MAX = 420;
export interface DustEmitter { emit: (x: number, y: number, z: number, size: number, opacity: number) => void }

/** Pooled soft particles for haul-road dust and tipping plumes. One draw call. */
export const Dust = memo(function Dust({ emitter }: { emitter: RefObject<DustEmitter | null> }) {
  const { gl, camera } = useThree();
  const state = useMemo(() => ({
    position: new Float32Array(DUST_MAX * 3), velocity: new Float32Array(DUST_MAX * 3),
    size: new Float32Array(DUST_MAX), alpha: new Float32Array(DUST_MAX), age: new Float32Array(DUST_MAX).fill(99), life: new Float32Array(DUST_MAX).fill(1),
    base: new Float32Array(DUST_MAX), peak: new Float32Array(DUST_MAX), next: 0,
  }), []);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(state.position, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(state.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(state.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [state]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { map: { value: softSprite() }, color: { value: new THREE.Color('#d8c3a0') }, scale: { value: 600 } },
    vertexShader: 'attribute float aSize; attribute float aAlpha; uniform float scale; varying float vAlpha; void main(){ vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * scale / max(1.0, -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D map; uniform vec3 color; varying float vAlpha; void main(){ float a = texture2D(map, gl_PointCoord).a * vAlpha; if (a < 0.01) discard; gl_FragColor = vec4(color, a); }',
  }), []);
  useEffect(() => () => { geometry.dispose(); (material.uniforms.map.value as THREE.Texture).dispose(); material.dispose(); }, [geometry, material]);

  useEffect(() => {
    emitter.current = {
      emit(x, y, z, size, opacity) {
        const i = state.next; state.next = (state.next + 1) % DUST_MAX;
        state.position.set([x, y, z], i * 3);
        state.velocity.set([(Math.random() - 0.5) * 1.6, 0.9 + Math.random() * 1.1, (Math.random() - 0.5) * 1.6], i * 3);
        state.age[i] = 0; state.life[i] = 2.2 + Math.random() * 1.6; state.base[i] = size; state.peak[i] = opacity;
      },
    };
    return () => { emitter.current = null; };
  }, [emitter, state]);

  useFrame((_, delta) => {
    const perspective = camera as THREE.PerspectiveCamera;
    material.uniforms.scale.value = gl.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2));
    for (let i = 0; i < DUST_MAX; i++) {
      if (state.age[i] >= state.life[i]) { state.alpha[i] = 0; continue; }
      state.age[i] += delta;
      const t = state.age[i] / state.life[i];
      state.position[i * 3] += state.velocity[i * 3] * delta;
      state.position[i * 3 + 1] += state.velocity[i * 3 + 1] * delta;
      state.position[i * 3 + 2] += state.velocity[i * 3 + 2] * delta;
      state.size[i] = state.base[i] * (1 + t * 2.4);
      state.alpha[i] = state.peak[i] * Math.min(1, t * 6) * (1 - t) * (1 - t);
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aSize.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
  });
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />;
});
