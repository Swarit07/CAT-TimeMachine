import { memo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { SimState } from '../simulator/model';
import { routeDimensions, routePoint } from '../simulator/route';

function Box({ position, size, color, metal = 0 }: { position: [number, number, number]; size: [number, number, number]; color: string; metal?: number }) {
  return <mesh position={position} castShadow receiveShadow><boxGeometry args={size} /><meshStandardMaterial color={color} metalness={metal} roughness={metal ? .45 : .8} /></mesh>;
}

export const HaulTruck = memo(function HaulTruck({ id, frameRef, selected, onSelect, labels, playing }: { id: string; frameRef: RefObject<SimState>; selected: boolean; onSelect: (id: string) => void; labels: boolean; playing: boolean }) {
  const group = useRef<THREE.Group>(null);
  const bed = useRef<THREE.Group>(null);
  const load = useRef<THREE.Mesh>(null);
  const wheels = useRef<THREE.Group>(null);
  const target = useRef(new THREE.Vector3());
  useFrame((_, delta) => {
    const frame = frameRef.current;
    const truck = frame.trucks.find((t) => t.id === id);
    if (!truck || !group.current) return;
    const p = routePoint(truck.distance, frame.config.roadLength);
    target.current.set(p.x, .32, p.z);
    if (playing) group.current.position.lerp(target.current, 1 - Math.exp(-delta * 18));
    else group.current.position.copy(target.current);
    group.current.rotation.y = p.heading;
    if (bed.current) bed.current.rotation.x = truck.phase === 'dumping' ? -Math.sin(Math.min(1, truck.phaseSeconds / frame.config.dumpTime) * Math.PI) * .72 : 0;
    if (load.current) { load.current.visible = truck.payload > .1; load.current.scale.y = Math.max(.01, truck.payload / frame.config.truckCapacity); }
    if (wheels.current) wheels.current.children.forEach((wheel) => { wheel.rotation.x = truck.distance / 1.35; });
  });
  return <group ref={group} onClick={(event) => { event.stopPropagation(); onSelect(id); }}>
    {selected && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, .05, 0]}><ringGeometry args={[7, 7.3, 48]} /><meshBasicMaterial color="#ffd269" transparent opacity={.9} side={THREE.DoubleSide} /></mesh>}
    <Box position={[0, 2, 0]} size={[3.7, .85, 9.6]} color="#3c4140" metal={.3} />
    <Box position={[0, 2.8, 2.8]} size={[4.3, 1, 4]} color="#c88926" />
    <Box position={[-.65, 4.6, 3.5]} size={[2.65, 2.7, 2.8]} color="#d49b39" />
    <Box position={[-.65, 4.9, 4.94]} size={[2.25, 1.45, .1]} color="#293f44" metal={.35} />
    <Box position={[-2.02, 4.9, 3.5]} size={[.08, 1.4, 2.1]} color="#324b50" metal={.35} />
    <Box position={[-.65, 6.08, 3.45]} size={[3, .25, 3.15]} color="#e7ad4c" />
    <Box position={[1.5, 4, 3.2]} size={[1.5, 1.5, 3.2]} color="#bd8226" />
    <Box position={[0, 2.55, 5.2]} size={[5, .4, .4]} color="#434a48" metal={.3} />
    {[-1.7, 1.7].map((x) => <Box key={x} position={[x, 3.05, 4.85]} size={[.65, .32, .12]} color="#fff0c3" />)}
    <group ref={wheels}>{[-2.5, 2.5].flatMap((x) => [-3.6, -1, 3.1].map((z) => <group key={`${x}-${z}`} position={[x, 1.38, z]}>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[1.35, 1.35, 1.25, 16]} /><meshStandardMaterial color="#242724" roughness={1} /></mesh>
      <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[.69, .69, 1.31, 12]} /><meshStandardMaterial color="#9e7837" metalness={.3} roughness={.7} /></mesh>
      <Box position={[0, 1.24, 0]} size={[1.27, .14, .3]} color="#3b3b31" />
    </group>))}</group>
    <group ref={bed} position={[0, 3, -5.2]}>
      <Box position={[0, .15, 2.9]} size={[4.8, .4, 6.1]} color="#be872c" />
      <Box position={[-2.3, 1.1, 2.9]} size={[.28, 1.8, 6.1]} color="#d69c39" />
      <Box position={[2.3, 1.1, 2.9]} size={[.28, 1.8, 6.1]} color="#d69c39" />
      <Box position={[0, 1.3, 5.9]} size={[4.8, 2.2, .28]} color="#cc9438" />
      <Box position={[0, .7, 0]} size={[4.8, 1, .25]} color="#bf882b" />
      <mesh ref={load} position={[0, .9, 2.8]} castShadow><boxGeometry args={[4.1, 1.4, 5.3]} /><meshStandardMaterial color="#958060" roughness={1} /></mesh>
    </group>
    {labels && <Html position={[0, 8, 0]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}><span className={`sim-machine-label ${selected ? 'selected' : ''}`}>{id}</span></Html>}
  </group>;
});

function Beam({ a, b, thickness, color }: { a: [number, number, number]; b: [number, number, number]; thickness: number; color: string }) {
  const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
  const direction = end.clone().sub(start);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  return <mesh position={start.add(end).multiplyScalar(.5)} quaternion={q} castShadow><boxGeometry args={[thickness, direction.length(), thickness]} /><meshStandardMaterial color={color} roughness={.65} metalness={.15} /></mesh>;
}

export const Excavator = memo(function Excavator({ frameRef, labels }: { frameRef: RefObject<SimState>; labels: boolean }) {
  const upper = useRef<THREE.Group>(null);
  const arm = useRef<THREE.Group>(null);
  const { a } = routeDimensions(frameRef.current.config.roadLength);
  useFrame(() => {
    const frame = frameRef.current;
    const loading = frame.trucks.some((t) => t.phase === 'loading');
    if (upper.current) upper.current.rotation.y = -Math.PI / 2 + (loading ? Math.sin(frame.time * .14) * .4 : .2);
    if (arm.current) arm.current.rotation.x = loading ? Math.sin(frame.time * .23) * .1 : -.12;
  });
  return <group position={[-a + 14, .15, -4]}>
    {[-2.65, 2.65].map((x) => <group key={x}>
      <Box position={[x, 1.05, 0]} size={[1.75, 2.1, 9.5]} color="#33362e" metal={.3} />
      {Array.from({ length: 13 }, (_, i) => <Box key={i} position={[x, 2.12, i * .7 - 4.2]} size={[1.84, .18, .46]} color="#5a5b48" />)}
      {[-3.4, -1.7, 0, 1.7, 3.4].map((z) => <mesh key={z} position={[x, 1.1, z]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[.8, .8, 1.85, 12]} /><meshStandardMaterial color="#817954" metalness={.3} /></mesh>)}
    </group>)}
    <Box position={[0, 2.15, 0]} size={[5.8, .8, 5]} color="#4b5041" />
    <group ref={upper}>
      <Box position={[0, 3.5, -.9]} size={[6, 1.8, 6]} color="#d09431" />
      <Box position={[-1.8, 5, .8]} size={[2.7, 3.2, 3.5]} color="#db9d3e" />
      <Box position={[-1.8, 5.4, 2.58]} size={[2.3, 2.1, .1]} color="#2b4348" metal={.25} />
      <Box position={[-3.18, 5.4, .8]} size={[.08, 2.1, 2.9]} color="#334a4e" metal={.25} />
      <Box position={[1.4, 4, -2]} size={[2.6, 2.1, 3.5]} color="#bb8225" />
      <group ref={arm} position={[1.1, 4.1, 1.5]}>
        <Beam a={[0, 0, 0]} b={[0, 5.6, 5.5]} thickness={1.2} color="#dfa239" />
        <Beam a={[0, 5.6, 5.5]} b={[0, .2, 11.4]} thickness={.85} color="#d3952d" />
        <Beam a={[.72, .6, 1.2]} b={[.72, 4.5, 5]} thickness={.25} color="#bcc3bf" />
        <Beam a={[.6, 5, 5.8]} b={[.6, 1.8, 9.8]} thickness={.23} color="#bcc3bf" />
        <Box position={[0, -.3, 11.4]} size={[2.8, 1.2, 2.8]} color="#766d49" metal={.45} />
        {[-1, -.5, 0, .5, 1].map((x) => <Box key={x} position={[x, -.85, 12.6]} size={[.25, .3, 1]} color="#8c825e" metal={.45} />)}
      </group>
    </group>
    {labels && <Html position={[0, 10, 0]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}><span className="sim-machine-label loader">E-17 / LOADER</span></Html>}
  </group>;
});
