import { Component, memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import type { SimConfig, SimState } from '../simulator/model';
import { routeDimensions, routePoint } from '../simulator/route';
import { HaulTruck, Excavator } from './Machines';
import { seeded, Terrain } from './Terrain';

export interface SceneStats { fps: number; calls: number; triangles: number }
interface Props {
  config: SimConfig;
  frameRef: RefObject<SimState>;
  selected: string | null;
  onSelect: (id: string) => void;
  follow: boolean;
  labels: boolean;
  economy: boolean;
  resetCamera: number;
  playing: boolean;
  onStats: (value: SceneStats) => void;
}

class SceneBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() {
    return this.state.error ? <div className="sim-scene-error"><strong>3D rendering is unavailable.</strong><p>Simulation controls and telemetry still work. Open this app in a browser with WebGL 2 enabled.</p><a href="?view=prototype">Open the saved 2D prototype</a></div> : this.props.children;
  }
}

function Rig({ config, frameRef, follow, selected, resetCamera, onStats }: Props) {
  const { camera, gl } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const count = useRef({ frames: 0, seconds: 0 });
  const desired = useRef(new THREE.Vector3());
  const look = useRef(new THREE.Vector3());
  const { a, b } = routeDimensions(config.roadLength);
  useEffect(() => {
    if (!follow) { camera.position.set(a * 1.28, a * .95, b * 2.9); camera.lookAt(0, 0, 0); controls.current?.target.set(0, 0, 0); controls.current?.update(); }
  }, [camera, a, b, resetCamera, follow]);
  useFrame((_, delta) => {
    if (follow && selected) {
      const truck = frameRef.current.trucks.find((t) => t.id === selected);
      if (truck && controls.current) {
        const point = routePoint(truck.distance, config.roadLength);
        look.current.set(point.x, 3, point.z);
        desired.current.set(point.x + 24, 21, point.z + 27);
        camera.position.lerp(desired.current, 1 - Math.exp(-delta * 5));
        controls.current.target.lerp(look.current, 1 - Math.exp(-delta * 8)); controls.current.update();
      }
    }
    count.current.frames += 1; count.current.seconds += delta;
    if (count.current.seconds >= 1) {
      onStats({ fps: Math.round(count.current.frames / count.current.seconds), calls: gl.info.render.calls, triangles: gl.info.render.triangles });
      count.current = { frames: 0, seconds: 0 };
    }
  });
  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={.08} minDistance={16} maxDistance={a * 5} minPolarAngle={.13} maxPolarAngle={Math.PI / 2 - .045} enabled={!follow} />;
}

function Weather({ frameRef, config }: { frameRef: RefObject<SimState>; config: SimConfig }) {
  const lines = useRef<THREE.LineSegments>(null);
  const { a, b } = routeDimensions(config.roadLength);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(1000 * 6), 3)); return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => {
    if (!lines.current) return;
    const frame = frameRef.current;
    lines.current.visible = frame.config.rainfall > 0;
    const count = Math.floor(frame.config.rainfall / 40 * 1000);
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      const x = (seeded(config.seed, i * 3) - .5) * a * 2.7;
      const z = (seeded(config.seed, i * 3 + 1) - .5) * b * 2.7;
      const y = (seeded(config.seed, i * 3 + 2) * 95 - frame.time * 13.7 % 95 + 95) % 95;
      positions.setXYZ(i * 2, x, y, z); positions.setXYZ(i * 2 + 1, x - .7, y - 5, z);
    }
    geometry.setDrawRange(0, count * 2); positions.needsUpdate = true;
  });
  return <lineSegments ref={lines} geometry={geometry} frustumCulled={false}><lineBasicMaterial color="#c4d9dd" transparent opacity={.4} depthWrite={false} /></lineSegments>;
}

export const World = memo(function World(props: Props) {
  const { config, frameRef, selected, onSelect, labels, economy, playing } = props;
  const { a } = routeDimensions(config.roadLength);
  const rainy = config.rainfall > 5;
  const evening = config.startHour > 16;
  const sky = rainy ? '#889b9f' : evening ? '#bdad95' : '#b8cad0';
  const gate = routePoint(config.roadLength * .28, config.roadLength);
  return <SceneBoundary>
    <Canvas shadows={!economy} dpr={economy ? 1 : [1, 1.5]} camera={{ fov: 44, near: .5, far: 4000, position: [a * 1.28, a * .95, a * 1.56] }} gl={{ antialias: true, powerPreference: 'high-performance' }} fallback={<div className="sim-scene-error">This browser does not support WebGL 2. The simulator controls still work.</div>}>
      <color attach="background" args={[sky]} /><fog attach="fog" args={[sky, a * 2.4, a * 5.4]} />
      <hemisphereLight args={['#dce9e9', '#796744', rainy ? 2 : 2.4]} />
      <directionalLight position={[-a * .4, a * 1.1, a * .55]} color={evening ? '#ffd3a4' : '#fff0d0'} intensity={rainy ? 1.15 : 3} castShadow={!economy} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-camera-left={-a * 1.25} shadow-camera-right={a * 1.25} shadow-camera-top={a * 1.1} shadow-camera-bottom={-a * 1.1} shadow-camera-far={a * 4} shadow-bias={-.0005} shadow-normalBias={.12} />
      <Terrain config={config} frameRef={frameRef} />
      <Excavator key={config.roadLength} frameRef={frameRef} labels={labels} />
      {Array.from({ length: config.fleetSize }, (_, i) => { const id = `T-${String(i + 1).padStart(2, '0')}`; return <HaulTruck key={id} id={id} frameRef={frameRef} selected={selected === id} onSelect={onSelect} labels={labels} playing={playing} />; })}
      <Weather frameRef={frameRef} config={config} />
      {labels && <>
        <Html position={[-a + 5, 15, -30]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}><span className="sim-zone-label">01 / LOADING ZONE</span></Html>
        <Html position={[a - 10, 17, 28]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}><span className="sim-zone-label">02 / DUMP ZONE</span></Html>
        <Html position={[gate.x, 6, gate.z + 14]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}><span className="sim-zone-label">EAST HAUL ROAD{config.bottleneck ? ' / RESTRICTED' : ''}</span></Html>
      </>}
      {config.bottleneck && <group position={[gate.x, .3, gate.z]} rotation={[0, gate.heading, 0]}>
        {[-1, 1].map((side) => <mesh key={side} position={[side * (config.roadWidth / 2 - 1), .65, 0]} castShadow><boxGeometry args={[2, 1.3, 4]} /><meshStandardMaterial color="#da7835" /></mesh>)}
      </group>}
      <Rig {...props} />
    </Canvas>
  </SceneBoundary>;
});
