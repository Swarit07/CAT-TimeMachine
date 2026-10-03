import { Component, memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { blendTruck } from '../simulator/engine';
import type { SimConfig } from '../simulator/model';
import type { Motion } from '../simulator/useSimulator';
import { routeDimensions, routePoint } from '../simulator/route';
import { Dust, Excavator, Fleet } from './Machines';
import { phaseColor, phaseLabels } from '../simulator/phases';
import type { Anchors, DustEmitter } from './Machines';
import { Terrain } from './Terrain';

export interface SceneStats { fps: number; frameMs: number; calls: number; triangles: number; geometries: number; textures: number }
export type ViewName = 'overview' | 'loading' | 'haul' | 'dump';

interface Props {
  config: SimConfig;
  motionRef: RefObject<Motion>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  follow: boolean;
  onFollowEnd: () => void;
  labels: boolean;
  economy: boolean;
  view: { name: ViewName; nonce: number };
  reducedMotion: boolean;
  onStats: (value: SceneStats) => void;
  onLowFps: () => void;
}

class SceneBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() {
    return this.state.error ? <SceneUnavailable /> : this.props.children;
  }
}

function SceneUnavailable() {
  return <div className="scene-error" role="status"><strong>3D view unavailable</strong><p>This browser couldn’t start WebGL. The simulation, telemetry, timeline, and memory still work. Try a current Chrome, Edge, Safari, or Firefox with hardware acceleration on.</p><a href="?view=prototype">Open the saved 2D prototype</a></div>;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

function viewFor(name: ViewName, config: SimConfig, aspect: number) {
  const { a, b } = routeDimensions(config.roadLength);
  if (name === 'loading') return { position: new THREE.Vector3(-a + 34, 30, 52), target: new THREE.Vector3(-a - 6, 3, -2) };
  if (name === 'dump') return { position: new THREE.Vector3(a - 34, 30, 50), target: new THREE.Vector3(a + 8, 3, 0) };
  if (name === 'haul') {
    const gate = routePoint(config.roadLength * 0.28, config.roadLength);
    return { position: new THREE.Vector3(gate.x + 46, 34, gate.z - 58), target: new THREE.Vector3(gate.x, 2, gate.z) };
  }
  // Fit the whole operation (loop, loading face, and tipping area) by projecting its outline,
  // leaving headroom at the top of the frame for the measurement tiles.
  const elevation = 0.6, yaw = 0.22;
  const target = new THREE.Vector3(-a * 0.03, 0, -b * 0.08);
  const outline: THREE.Vector3[] = [];
  for (let i = 0; i < 24; i++) { const t = i / 24 * Math.PI * 2; outline.push(new THREE.Vector3(Math.cos(t) * (a + 8), 0, Math.sin(t) * (b + 8))); }
  outline.push(new THREE.Vector3(-a - 40, 6, 0), new THREE.Vector3(a + 36, 8, 0));
  const probe = new THREE.PerspectiveCamera(38, aspect, 1, a * 20);
  const direction = new THREE.Vector3(Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation), Math.cos(yaw) * Math.cos(elevation));
  const v = new THREE.Vector3();
  let d = Math.max(a, b) * 1.2;
  const place = () => { probe.position.copy(target).addScaledVector(direction, d); probe.lookAt(target); probe.updateMatrixWorld(); };
  for (let pass = 0; pass < 3; pass++) {
    d = Math.max(a, b) * 1.2;
    for (let step = 0; step < 60; step++) {
      place();
      if (outline.every((p) => { v.copy(p).project(probe); return Math.abs(v.x) < 0.9 && v.y > -0.86 && v.y < 0.5; })) break;
      d *= 1.05;
    }
    // Centre the site in the free band below the tiles (tall screens leave vertical slack).
    let low = Infinity, high = -Infinity;
    for (const p of outline) { v.copy(p).project(probe); low = Math.min(low, v.y); high = Math.max(high, v.y); }
    const offset = (low + high) / 2 + 0.18;
    if (Math.abs(offset) < 0.04) break;
    target.z -= offset * d * Math.tan(THREE.MathUtils.degToRad(19)) / Math.sin(elevation);
  }
  place();
  return { position: probe.position.clone(), target };
}

function CameraRig({ config, motionRef, view, follow, selected, onFollowEnd, reducedMotion }: Pick<Props, 'config' | 'motionRef' | 'view' | 'follow' | 'selected' | 'onFollowEnd' | 'reducedMotion'>) {
  const { camera, gl, size } = useThree();
  const controls = useMemo(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.075;
    c.rotateSpeed = 0.6;
    c.zoomSpeed = 0.8;
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = Math.PI / 2 - 0.08;
    c.minDistance = 16;
    c.screenSpacePanning = false;
    return c;
  }, [camera, gl]);
  const tween = useRef<{ fromP: THREE.Vector3; fromT: THREE.Vector3; toP: THREE.Vector3; toT: THREE.Vector3; t: number; duration: number } | null>(null);
  const followRef = useRef(follow);
  const lookAhead = useMemo(() => ({ position: new THREE.Vector3(), target: new THREE.Vector3() }), []);
  const { a } = routeDimensions(config.roadLength);

  useEffect(() => { followRef.current = follow; controls.enabled = !follow; }, [follow, controls]);
  const userMoved = useRef(false);
  useEffect(() => {
    const stop = () => { tween.current = null; userMoved.current = true; if (followRef.current) onFollowEnd(); };
    controls.addEventListener('start', stop);
    return () => { controls.removeEventListener('start', stop); controls.dispose(); };
  }, [controls, onFollowEnd]);
  useEffect(() => { controls.maxDistance = a * 5; (camera as THREE.PerspectiveCamera).far = a * 16; camera.updateProjectionMatrix(); }, [a, camera, controls]);

  // Camera moves are short, eased tweens; reduced motion snaps directly.
  const first = useRef(true);
  useEffect(() => {
    const goal = viewFor(view.name, config, size.width / Math.max(1, size.height));
    if (first.current && !reducedMotion) {
      camera.position.copy(goal.position).multiplyScalar(1.6).setY(goal.position.y * 2.1);
      controls.target.copy(goal.target);
    }
    const duration = reducedMotion ? 0 : first.current ? 2.4 : 1.25;
    first.current = false;
    if (!duration) { camera.position.copy(goal.position); controls.target.copy(goal.target); controls.update(); tween.current = null; return; }
    tween.current = { fromP: camera.position.clone(), fromT: controls.target.clone(), toP: goal.position, toT: goal.target, t: 0, duration };
    userMoved.current = false;
    // Only an explicit view request or a new site layout moves the camera; condition edits do not.
  }, [view.nonce, view.name, config.roadLength, config.bottleneck]);

  // Keep a requested framing when the stage is resized, unless the person has taken the camera.
  useEffect(() => {
    if (first.current || userMoved.current || followRef.current) return;
    const handle = window.setTimeout(() => {
      const goal = viewFor(view.name, config, size.width / Math.max(1, size.height));
      tween.current = { fromP: camera.position.clone(), fromT: controls.target.clone(), toP: goal.position, toT: goal.target, t: 0, duration: reducedMotion ? 0.001 : 0.5 };
    }, 150);
    return () => window.clearTimeout(handle);
  }, [size.width, size.height]);

  useFrame((_, delta) => {
    const motion = motionRef.current;
    if (follow && selected && motion) {
      const index = motion.to.trucks.findIndex((t) => t.id === selected);
      if (index >= 0) {
        const b = motion.to.trucks[index], a0 = motion.from.trucks[index]?.id === b.id ? motion.from.trucks[index] : b;
        const truck = blendTruck(a0, b, motion.alpha, motion.to.config.roadLength);
        const p = routePoint(truck.distance, motion.to.config.roadLength);
        const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
        lookAhead.target.set(p.x + fx * 6, 3, p.z + fz * 6);
        lookAhead.position.set(p.x - fx * 30 + fz * 14, 19, p.z - fz * 30 - fx * 14);
        const k = reducedMotion ? 1 : 1 - Math.exp(-delta * 3.2);
        camera.position.lerp(lookAhead.position, k);
        controls.target.lerp(lookAhead.target, reducedMotion ? 1 : 1 - Math.exp(-delta * 5));
        tween.current = null;
      }
    } else if (tween.current) {
      const tw = tween.current;
      tw.t = Math.min(1, tw.t + delta / tw.duration);
      const k = ease(tw.t);
      camera.position.lerpVectors(tw.fromP, tw.toP, k);
      controls.target.lerpVectors(tw.fromT, tw.toT, k);
      if (tw.t >= 1) tween.current = null;
    }
    controls.update();
  });
  return null;
}

const sky = { day: new THREE.Color('#9fbfd6'), dayHorizon: new THREE.Color('#e4dccb'), dusk: new THREE.Color('#6f86a8'), duskHorizon: new THREE.Color('#f0b885'), rain: new THREE.Color('#7e8b92'), rainHorizon: new THREE.Color('#aeb2ad') };

/** Sun follows the simulated clock; rainfall dims and cools the light. */
function Atmosphere({ config, motionRef, economy, lampsRef }: { config: SimConfig; motionRef: RefObject<Motion>; economy: boolean; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  const { scene, gl, camera } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const { a, b } = routeDimensions(config.roadLength);
  const dome = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 vDir; void main(){ float h = clamp(vDir.y * 1.6 + 0.04, 0.0, 1.0); gl_FragColor = vec4(mix(horizon, top, pow(h, 0.7)), 1.0); }',
  }), []);
  const fog = useMemo(() => new THREE.Fog('#d9d3c4', a * 2.2, a * 6.5), [a]);
  useEffect(() => { scene.fog = fog; return () => { scene.fog = null; }; }, [scene, fog]);
  useEffect(() => {
    if (economy) { scene.environment = null; return; }
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.35;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); };
  }, [scene, gl, economy]);
  useEffect(() => () => dome.dispose(), [dome]);
  const top = useMemo(() => new THREE.Color(), []), horizon = useMemo(() => new THREE.Color(), []), warm = useMemo(() => new THREE.Color(), []), noon = useMemo(() => new THREE.Color('#fff2de'), []);

  useFrame(() => {
    const to = motionRef.current?.to;
    if (!to || !sun.current || !hemi.current) return;
    const hour = to.config.startHour + to.time / 3600;
    const day = clamp((hour - 5.6) / 13.8, 0, 1);
    const height = Math.sin(day * Math.PI);
    const elevation = 0.1 + height * 0.95;
    const azimuth = -1.25 + day * 2.5;
    const rain = clamp(to.config.rainfall / 28, 0, 1);
    const distance = a * 2;
    sun.current.position.set(Math.sin(azimuth) * Math.cos(elevation) * distance, Math.sin(elevation) * distance, Math.cos(azimuth) * Math.cos(elevation) * distance * 0.8 + b * 0.4);
    warm.set('#ffb977').lerp(noon, clamp(height * 1.4, 0, 1));
    sun.current.color.copy(warm);
    sun.current.intensity = (0.55 + 2.05 * height) * (1 - rain * 0.6);
    hemi.current.intensity = 0.55 + rain * 0.3 + (1 - height) * 0.15;
    const dusk = 1 - clamp(height * 1.6, 0, 1);
    top.copy(sky.day).lerp(sky.dusk, dusk).lerp(sky.rain, rain * 0.85);
    horizon.copy(sky.dayHorizon).lerp(sky.duskHorizon, dusk).lerp(sky.rainHorizon, rain * 0.85);
    dome.uniforms.top.value.copy(top);
    dome.uniforms.horizon.value.copy(horizon);
    fog.color.copy(horizon);
    // Fog follows the viewing distance, so a far phone framing or a close-up both stay legible.
    const viewing = Math.max(a * 0.8, camera.position.length());
    fog.near = viewing * (1.05 - rain * 0.4);
    fog.far = viewing * (3.2 - rain * 1.3);
    if (lampsRef.current) lampsRef.current.color.setScalar(dusk > 0.55 || rain > 0.6 ? 1.6 : 0.55);
  });

  return <>
    <mesh scale={a * 7} renderOrder={-1} material={dome}><sphereGeometry args={[1, 32, 16]} /></mesh>
    <hemisphereLight ref={hemi} args={['#dbe7ee', '#7a6748', 0.8]} />
    <directionalLight ref={sun} castShadow={!economy} intensity={2.4}
      shadow-mapSize-width={2048} shadow-mapSize-height={2048}
      shadow-camera-left={-a * 1.5} shadow-camera-right={a * 1.5} shadow-camera-top={a * 1.25} shadow-camera-bottom={-a * 1.25}
      shadow-camera-near={1} shadow-camera-far={a * 5} shadow-bias={-0.0004} shadow-normalBias={0.35} />
  </>;
}

/** Wall-clock rain streaks around the operation; intensity follows configured rainfall. */
function Rain({ config, motionRef, economy, reducedMotion }: { config: SimConfig; motionRef: RefObject<Motion>; economy: boolean; reducedMotion: boolean }) {
  const MAX = economy ? 900 : 2400;
  const { a, b } = routeDimensions(config.roadLength);
  const lines = useRef<THREE.LineSegments>(null);
  const field = useMemo(() => {
    const seeds = new Float32Array(MAX * 3);
    for (let i = 0; i < MAX; i++) seeds.set([(Math.random() - 0.5) * a * 2.8, Math.random() * 80, (Math.random() - 0.5) * b * 3.2], i * 3);
    return seeds;
  }, [MAX, a, b]);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 6), 3).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [MAX]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame((_, delta) => {
    const to = motionRef.current?.to;
    if (!lines.current || !to) return;
    const count = Math.floor(clamp(to.config.rainfall / 40, 0, 1) * MAX);
    lines.current.visible = count > 0;
    if (!count) return;
    const fall = reducedMotion ? 4 : 34;
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      let y = field[i * 3 + 1] - delta * fall;
      if (y < 0) y += 80;
      field[i * 3 + 1] = y;
      const x = field[i * 3], z = field[i * 3 + 2];
      positions.setXYZ(i * 2, x, y, z);
      positions.setXYZ(i * 2 + 1, x - 0.5, y - 3.2, z + 0.25);
    }
    geometry.setDrawRange(0, count * 2);
    positions.needsUpdate = true;
  });
  return <lineSegments ref={lines} geometry={geometry} frustumCulled={false} renderOrder={4}><lineBasicMaterial color="#d6e2e6" transparent opacity={0.36} depthWrite={false} /></lineSegments>;
}

/** Projects 3D anchors to the DOM label layer each frame and hides labels that would overlap. */
function LabelProjector({ anchors, layer, motionRef, selected }: { anchors: Anchors; layer: RefObject<HTMLDivElement | null>; motionRef: RefObject<Motion>; selected: string | null }) {
  const { camera, size } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  const placed = useMemo<{ x: number; y: number; w: number; h: number }[]>(() => [], []);
  useFrame(() => {
    const root = layer.current;
    if (!root) return;
    const motion = motionRef.current;
    const items: { el: HTMLElement; x: number; y: number; depth: number; priority: number }[] = [];
    for (const el of root.children as HTMLCollectionOf<HTMLElement>) {
      const id = el.dataset.anchor!;
      const anchor = anchors.get(id);
      if (!anchor) { el.style.opacity = '0'; el.style.visibility = 'hidden'; continue; }
      v.copy(anchor).project(camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      if (!visible) { el.style.opacity = '0'; el.style.visibility = 'hidden'; continue; }
      const x = (v.x + 1) / 2 * size.width, y = (1 - v.y) / 2 * size.height;
      const truck = motion?.to.trucks.find((t) => t.id === id);
      if (truck) {
        if (el.dataset.phase !== truck.phase) {
          el.dataset.phase = truck.phase;
          el.style.setProperty('--phase', phaseColor[truck.phase]);
          const status = el.querySelector('[data-status]');
          if (status) status.textContent = phaseLabels[truck.phase];
        }
      }
      const priority = id === selected ? 3 : truck ? 2 : el.dataset.kind === 'machine' ? 2.5 : 1;
      items.push({ el, x, y, depth: v.z, priority });
    }
    items.sort((p, q) => q.priority - p.priority || p.depth - q.depth);
    // Measure everything before writing styles so the label pass never forces extra layout.
    const sizes = items.map((item) => [item.el.offsetWidth || 60, item.el.offsetHeight || 22]);
    placed.length = 0;
    items.forEach((item, i) => {
      const [w, h] = sizes[i];
      const box = { x: item.x - w / 2, y: item.y - h, w, h };
      const overlaps = placed.some((p) => box.x < p.x + p.w + 4 && box.x + box.w + 4 > p.x && box.y < p.y + p.h + 3 && box.y + box.h + 3 > p.y);
      const show = !overlaps || item.priority >= 3;
      item.el.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0) translate(-50%, -100%)`;
      item.el.style.visibility = 'visible';
      item.el.style.opacity = show ? '1' : '0';
      item.el.style.pointerEvents = show ? '' : 'none';
      if (show) placed.push(box);
    });
  });
  return null;
}

function Stats({ onStats, onLowFps, economy }: { onStats: (s: SceneStats) => void; onLowFps: () => void; economy: boolean }) {
  const { gl } = useThree();
  const acc = useRef({ frames: 0, time: 0, slow: 0, elapsed: 0, warned: false });
  useFrame((_, delta) => {
    const s = acc.current;
    s.frames += 1; s.time += delta; s.elapsed += delta;
    if (s.time < 1) return;
    const fps = s.frames / s.time;
    onStats({ fps: Math.round(fps), frameMs: Number((s.time / s.frames * 1000).toFixed(1)), calls: gl.info.render.calls, triangles: gl.info.render.triangles, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures });
    if (!economy && s.elapsed > 6 && document.visibilityState === 'visible') {
      s.slow = fps < 38 ? s.slow + 1 : 0;
      if (s.slow >= 4 && !s.warned) { s.warned = true; onLowFps(); }
    }
    s.frames = 0; s.time = 0;
  });
  return null;
}

export const World = memo(function World(props: Props) {
  const { config, motionRef, selected, onSelect, labels, economy, reducedMotion } = props;
  const anchors = useMemo<Anchors>(() => new Map(), []);
  const layer = useRef<HTMLDivElement>(null);
  const dust = useRef<DustEmitter | null>(null);
  const hovered = useRef<string | null>(null);
  const lamps = useRef<THREE.MeshBasicMaterial | null>(null);
  const { a } = routeDimensions(config.roadLength);
  useEffect(() => {
    anchors.set('loading', new THREE.Vector3(-a - 4, 15, -16));
    anchors.set('dump', new THREE.Vector3(a + 19, 15, 2));
  }, [anchors, a]);
  const truckIds = useMemo(() => Array.from({ length: config.fleetSize }, (_, i) => `T-${String(i + 1).padStart(2, '0')}`), [config.fleetSize]);
  const webgl = useMemo(() => {
    try { const canvas = document.createElement('canvas'); return !!(canvas.getContext('webgl2')); } catch { return false; }
  }, []);
  if (!webgl) return <SceneUnavailable />;

  return <div className="scene-root">
    <SceneBoundary>
      <Canvas shadows={economy ? false : 'percentage'} dpr={economy ? 1 : [1, 1.75]} gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 38, near: 1, far: a * 16, position: [a * 0.6, a * 1.2, a * 1.8] }}
        onPointerMissed={() => onSelect(null)} aria-label="3D view of the simulated haul operation">
        <Atmosphere config={config} motionRef={motionRef} economy={economy} lampsRef={lamps} />
        <Terrain config={config} motionRef={motionRef} anchors={anchors} lampsRef={lamps} />
        <Excavator motionRef={motionRef} roadLength={config.roadLength} anchors={anchors} />
        <Fleet motionRef={motionRef} fleetSize={config.fleetSize} selected={selected} hovered={hovered} onSelect={onSelect} anchors={anchors} dust={dust} economy={economy} />
        <Dust emitter={dust} />
        <Rain config={config} motionRef={motionRef} economy={economy} reducedMotion={reducedMotion} />
        <CameraRig config={config} motionRef={motionRef} view={props.view} follow={props.follow} selected={selected} onFollowEnd={props.onFollowEnd} reducedMotion={reducedMotion} />
        <LabelProjector anchors={anchors} layer={layer} motionRef={motionRef} selected={selected} />
        <Stats onStats={props.onStats} onLowFps={props.onLowFps} economy={economy} />
      </Canvas>
    </SceneBoundary>
    <div className={`scene-labels ${labels ? '' : 'is-hidden'}`} ref={layer} aria-hidden={!labels}>
      {truckIds.map((id) => <button key={id} type="button" data-anchor={id} className={`scene-label truck ${selected === id ? 'is-selected' : ''}`} onClick={() => onSelect(id)} tabIndex={-1}>
        <i /><b>{id}</b><span data-status />
      </button>)}
      <span data-anchor="E-01" data-kind="machine" className="scene-label machine"><b>E-01</b><span>Excavator</span></span>
      <span data-anchor="loading" className="scene-label zone">Loading face</span>
      <span data-anchor="dump" className="scene-label zone">Tipping area</span>
      {config.bottleneck && <span data-anchor="gate" className="scene-label zone warn">Road restriction</span>}
    </div>
  </div>;
});
