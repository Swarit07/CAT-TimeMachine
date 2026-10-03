import { Component, memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { rainAt } from '../simulator/model';
import type { SimConfig } from '../simulator/model';
import type { FocusTarget } from '../simulator/assistant';
import type { Motion } from '../simulator/useSimulator';
import { elevationAlong, nodes, segmentTable, segments } from '../simulator/site';
import { Dust, Excavator, Fleet, fleetPose } from './Machines';
import { phaseColor, phaseLabels } from '../simulator/phases';
import type { Anchors, DustEmitter } from './Machines';
import { Protests, PRODUCT_PILE, siteBounds, Terrain, WASTE_PILE } from './Terrain';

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
  view: { name: ViewName; nonce: number; focus?: FocusTarget | null };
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

/** Site scale used for camera limits, fog, shadows, sky, and rain. */
const bounds = siteBounds();
export const SITE_RADIUS = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + 80;
const site = new THREE.Vector3(bounds.cx, 0, bounds.cz);

const pt = (x: number, z: number, y = 0) => new THREE.Vector3(x, y, z);
const at = (id: keyof typeof nodes, dx = 0, dz = 0) => pt(nodes[id].x + dx, nodes[id].z + dz, nodes[id].y);

/** Frame a set of plan points from a three-quarter angle, leaving room at the top for the measurement tiles. */
function fit(outline: THREE.Vector3[], aspect: number, elevation: number, yaw: number) {
  const target = outline.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / outline.length);
  const probe = new THREE.PerspectiveCamera(38, aspect, 1, 20000);
  const direction = new THREE.Vector3(Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation), Math.cos(yaw) * Math.cos(elevation));
  const v = new THREE.Vector3();
  let d = 100;
  const place = () => { probe.position.copy(target).addScaledVector(direction, d); probe.lookAt(target); probe.updateMatrixWorld(); };
  for (let pass = 0; pass < 3; pass++) {
    d = 100;
    for (let step = 0; step < 80; step++) {
      place();
      if (outline.every((p) => { v.copy(p).project(probe); return Math.abs(v.x) < 0.9 && v.y > -0.86 && v.y < 0.5; })) break;
      d *= 1.05;
    }
    let low = Infinity, high = -Infinity;
    for (const p of outline) { v.copy(p).project(probe); low = Math.min(low, v.y); high = Math.max(high, v.y); }
    const offset = (low + high) / 2 + 0.18;
    if (Math.abs(offset) < 0.04) break;
    target.addScaledVector(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), offset * d * Math.tan(THREE.MathUtils.degToRad(19)) / Math.sin(elevation));
  }
  place();
  return { position: probe.position.clone(), target };
}

/** A close framing of one place or road, asked for by the assistant. */
function focusView(focus: FocusTarget, config: SimConfig, aspect: number) {
  if (focus.kind === 'segment') {
    const length = config.roads[focus.id].length;
    const p = segmentTable(focus.id, length).points;
    return fit([p[0], p[Math.floor(p.length / 2)], p.at(-1)!].map((q) => pt(q.x, q.z, elevationAlong(focus.id, length, q.d))), aspect, 0.72, 0.35);
  }
  const id = focus.kind === 'node' ? focus.id : 'pit-junction';
  if (id === 'crusher') return fit([at('crusher', -40, -30), at('crusher', 60, 40), pt(PRODUCT_PILE.x, PRODUCT_PILE.z, nodes.crusher.y)], aspect, 0.62, 0.3);
  if (id === 'waste') return fit([at('waste', -30, -20), pt(WASTE_PILE.x, WASTE_PILE.z, nodes.waste.y), at('waste', 50, 10)], aspect, 0.62, 0.3);
  return fit([at(id, -55, -45), at(id, 55, 45)], aspect, 0.66, 0.4);
}

function viewFor(name: ViewName, config: SimConfig, aspect: number, focus?: FocusTarget | null) {
  if (focus && focus.kind !== 'truck') return focusView(focus, config, aspect);
  if (name === 'loading') return fit([at('north'), at('west'), at('pit-junction'), at('north', -60, -40), at('west', -60, 40)], aspect, 0.62, 0.5);
  if (name === 'haul') {
    const length = config.roads['narrow-cut'].length;
    const cut = segmentTable('narrow-cut', length).points;
    return fit([cut[0], cut[Math.floor(cut.length / 2)], cut.at(-1)!].map((p) => pt(p.x, p.z, elevationAlong('narrow-cut', length, p.d))), aspect, 0.55, -0.6);
  }
  if (name === 'dump') return fit([at('crusher', -60), pt(PRODUCT_PILE.x + 30, PRODUCT_PILE.z + 30, nodes.crusher.y), at('crusher', 0, -50), at('cut-top', 80, 30)], aspect, 0.55, 0.3);
  const outline = [...Object.values(nodes).map((n) => pt(n.x, n.z, n.y)), pt(PRODUCT_PILE.x, PRODUCT_PILE.z, nodes.crusher.y), pt(WASTE_PILE.x, WASTE_PILE.z, nodes.waste.y)];
  for (const seg of segments) { const length = config.roads[seg.id].length; const t = segmentTable(seg.id, length).points; const p = t[Math.floor(t.length / 2)]; outline.push(pt(p.x, p.z, elevationAlong(seg.id, length, p.d))); }
  return fit(outline, aspect, 0.82, 0.18);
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
  useEffect(() => { followRef.current = follow; controls.enabled = !follow; }, [follow, controls]);
  const userMoved = useRef(false);
  useEffect(() => {
    const stop = () => { tween.current = null; userMoved.current = true; if (followRef.current) onFollowEnd(); };
    controls.addEventListener('start', stop);
    return () => { controls.removeEventListener('start', stop); controls.dispose(); };
  }, [controls, onFollowEnd]);
  useEffect(() => { controls.maxDistance = SITE_RADIUS * 4; (camera as THREE.PerspectiveCamera).far = SITE_RADIUS * 14; camera.updateProjectionMatrix(); }, [camera, controls]);
  /** A narrow stage needs the camera further away to fit the site, so zoom-out always reaches the requested framing. */
  const allow = (goal: { position: THREE.Vector3; target: THREE.Vector3 }) => {
    controls.maxDistance = Math.max(SITE_RADIUS * 4, goal.position.distanceTo(goal.target) * 1.15);
    const perspective = camera as THREE.PerspectiveCamera;
    const far = Math.max(SITE_RADIUS * 14, controls.maxDistance * 4);
    if (perspective.far !== far) { perspective.far = far; perspective.updateProjectionMatrix(); }
  };

  // Camera moves are short, eased tweens; reduced motion snaps directly.
  const first = useRef(true);
  useEffect(() => {
    const goal = viewFor(view.name, config, size.width / Math.max(1, size.height), view.focus);
    allow(goal);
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
  }, [view.nonce, view.name, segments.map((seg) => config.roads[seg.id].length).join('|')]);

  // Keep a requested framing when the stage is resized, unless the person has taken the camera.
  useEffect(() => {
    if (first.current || userMoved.current || followRef.current) return;
    const handle = window.setTimeout(() => {
      const goal = viewFor(view.name, config, size.width / Math.max(1, size.height), view.focus);
      allow(goal);
      tween.current = { fromP: camera.position.clone(), fromT: controls.target.clone(), toP: goal.position, toT: goal.target, t: 0, duration: reducedMotion ? 0.001 : 0.5 };
    }, 150);
    return () => window.clearTimeout(handle);
  }, [size.width, size.height]);

  useFrame((_, delta) => {
    const motion = motionRef.current;
    if (follow && selected && motion) {
      const index = motion.to.trucks.findIndex((t) => t.id === selected);
      if (index >= 0) {
        const p = fleetPose(motion, index);
        const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
        // In the narrow cut the rock walls and ridge rise close beside the road: look down from straight behind and above them.
        const truck = motion.to.trucks[index], inCut = truck.route?.[truck.leg]?.seg === 'narrow-cut';
        const back = inCut ? 22 : 30, side = inCut ? 0 : 14, up = inCut ? 38 : 19;
        lookAhead.target.set(p.x + fx * 6, p.y + 3, p.z + fz * 6);
        lookAhead.position.set(p.x - fx * back + fz * side, p.y + up, p.z - fz * back - fx * side);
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
function Atmosphere({ motionRef, economy, lampsRef }: { motionRef: RefObject<Motion>; economy: boolean; lampsRef: RefObject<THREE.MeshBasicMaterial | null> }) {
  const { scene, gl, camera } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const a = SITE_RADIUS;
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
    // The room scene is only needed to bake the environment map; the baked render target lives until cleanup.
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    scene.environment = target.texture;
    scene.environmentIntensity = 0.35;
    return () => { if (scene.environment === target.texture) scene.environment = null; target.dispose(); };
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
    const rain = clamp(rainAt(to.config, to.time) / 14, 0, 1);
    const distance = a * 2;
    sun.current.position.set(site.x + Math.sin(azimuth) * Math.cos(elevation) * distance, Math.sin(elevation) * distance, site.z + Math.cos(azimuth) * Math.cos(elevation) * distance * 0.8);
    sun.current.target.position.copy(site);
    sun.current.target.updateMatrixWorld();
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
    const viewing = Math.max(a * 0.8, camera.position.distanceTo(site));
    fog.near = viewing * (1.05 - rain * 0.4);
    fog.far = viewing * (3.2 - rain * 1.3);
    if (lampsRef.current) lampsRef.current.color.setScalar(dusk > 0.55 || rain > 0.6 ? 1.6 : 0.55);
  });

  return <>
    <mesh scale={a * 7} position={[site.x, 0, site.z]} renderOrder={-1} material={dome}><sphereGeometry args={[1, 32, 16]} /></mesh>
    <hemisphereLight ref={hemi} args={['#dbe7ee', '#7a6748', 0.8]} />
    <directionalLight ref={sun} castShadow={!economy} intensity={2.4}
      shadow-mapSize-width={3072} shadow-mapSize-height={3072}
      shadow-camera-left={-a * 1.15} shadow-camera-right={a * 1.15} shadow-camera-top={a * 1.0} shadow-camera-bottom={-a * 1.0}
      shadow-camera-near={1} shadow-camera-far={a * 5} shadow-bias={-0.0004} shadow-normalBias={0.35} />
  </>;
}

/** Wall-clock rain streaks around the operation; intensity follows the rain falling in the current hour. */
function Rain({ motionRef, economy, reducedMotion }: { motionRef: RefObject<Motion>; economy: boolean; reducedMotion: boolean }) {
  const MAX = economy ? 900 : 2400;
  const lines = useRef<THREE.LineSegments>(null);
  const field = useMemo(() => {
    const seeds = new Float32Array(MAX * 3);
    for (let i = 0; i < MAX; i++) seeds.set([site.x + (Math.random() - 0.5) * SITE_RADIUS * 2.4, Math.random() * 100 - 30, site.z + (Math.random() - 0.5) * SITE_RADIUS * 2], i * 3);
    return seeds;
  }, [MAX]);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 6), 3).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [MAX]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame((_, delta) => {
    const to = motionRef.current?.to;
    if (!lines.current || !to) return;
    const count = Math.floor(clamp(rainAt(to.config, to.time) / 16, 0, 1) * MAX);
    lines.current.visible = count > 0;
    if (!count) return;
    const fall = reducedMotion ? 4 : 34;
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      let y = field[i * 3 + 1] - delta * fall;
      if (y < -30) y += 100;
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
      // The selected truck, then the job's core places, machines, and trucks; other place names give way.
      const priority = id === selected ? 3 : el.dataset.kind === 'core' ? 2.6 : el.dataset.kind === 'machine' ? 2.5 : truck ? 2 : 1;
      items.push({ el, x, y, depth: v.z, priority });
    }
    items.sort((p, q) => q.priority - p.priority || p.depth - q.depth);
    // Measure everything before writing styles so the label pass never forces extra layout.
    const sizes = items.map((item) => [item.el.offsetWidth || 60, item.el.offsetHeight || 22]);
    placed.length = 0;
    items.forEach((item, i) => {
      const [w, h] = sizes[i];
      // Kept whole inside the stage: a place near the edge keeps its label readable rather than cut off.
      const x = Math.min(size.width - w / 2 - 6, Math.max(w / 2 + 6, item.x)), y = Math.max(h + 6, item.y);
      const box = { x: x - w / 2, y: y - h, w, h };
      const overlaps = placed.some((p) => box.x < p.x + p.w + 4 && box.x + box.w + 4 > p.x && box.y < p.y + p.h + 3 && box.y + box.h + 3 > p.y);
      const show = !overlaps || item.priority >= 3;
      item.el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -100%)`;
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
  const idKey = config.trucks.map((t) => t.id).join(',');
  const truckIds = useMemo(() => idKey.split(','), [idKey]);
  const webgl = useMemo(() => {
    try { const canvas = document.createElement('canvas'); return !!(canvas.getContext('webgl2')); } catch { return false; }
  }, []);
  if (!webgl) return <SceneUnavailable />;

  return <div className="scene-root">
    <SceneBoundary>
      <Canvas shadows={economy ? false : 'percentage'} dpr={economy ? 1 : [1, 1.75]} gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 38, near: 1, far: SITE_RADIUS * 14, position: [site.x + SITE_RADIUS * 0.6, SITE_RADIUS * 1.2, site.z + SITE_RADIUS * 1.8] }}
        onPointerMissed={() => onSelect(null)} aria-label="3D view of the simulated haul operation">
        <Atmosphere motionRef={motionRef} economy={economy} lampsRef={lamps} />
        <Terrain config={config} motionRef={motionRef} anchors={anchors} lampsRef={lamps} />
        <Protests config={config} motionRef={motionRef} anchors={anchors} />
        <Excavator id="north" motionRef={motionRef} anchors={anchors} />
        <Excavator id="west" motionRef={motionRef} anchors={anchors} />
        <Fleet motionRef={motionRef} fleetSize={config.trucks.length} selected={selected} hovered={hovered} onSelect={onSelect} anchors={anchors} dust={dust} economy={economy} />
        <Dust emitter={dust} />
        <Rain motionRef={motionRef} economy={economy} reducedMotion={reducedMotion} />
        <CameraRig config={config} motionRef={motionRef} view={props.view} follow={props.follow} selected={selected} onFollowEnd={props.onFollowEnd} reducedMotion={reducedMotion} />
        <LabelProjector anchors={anchors} layer={layer} motionRef={motionRef} selected={selected} />
        <Stats onStats={props.onStats} onLowFps={props.onLowFps} economy={economy} />
      </Canvas>
    </SceneBoundary>
    <div className={`scene-labels ${labels ? '' : 'is-hidden'}`} ref={layer} aria-hidden={!labels}>
      {truckIds.map((id) => <button key={id} type="button" data-anchor={id} className={`scene-label truck ${selected === id ? 'is-selected' : ''}`} onClick={() => onSelect(id)} tabIndex={-1}>
        <i /><b>{id}</b><span data-status />
      </button>)}
      <span data-anchor="E-north" data-kind="machine" className="scene-label machine"><b>E-01</b><span>North excavator</span></span>
      <span data-anchor="E-west" data-kind="machine" className="scene-label machine"><b>E-02</b><span>West excavator</span></span>
      <span data-anchor="north" data-kind="core" className="scene-label zone">North pit</span>
      <span data-anchor="west" data-kind="core" className="scene-label zone">West face</span>
      <span data-anchor="crusher" data-kind="core" className="scene-label zone">Primary crusher</span>
      <span data-anchor="product" className="scene-label zone">Product stockpile</span>
      <span data-anchor="waste" data-kind="core" className="scene-label zone">Waste dump</span>
      <span data-anchor="ready" data-kind="core" className="scene-label zone">Ready line · service bay</span>
      <span data-anchor="soft-spot" className="scene-label zone warn">Soft spot</span>
      <span data-anchor="grader" data-kind="machine" className="scene-label machine"><b>G-01</b><span>Motor grader</span></span>
      <span data-anchor="ring" className="scene-label zone">Ring road</span>
      {(config.protests ?? []).map((id) => <span key={id} data-anchor={`protest-${id}`} className="scene-label zone warn protest">Protest sit-in · road blocked</span>)}
      <span data-anchor="narrow-cut" className={`scene-label zone ${config.roads['narrow-cut'].open ? '' : 'warn'}`}>{config.roads['narrow-cut'].open ? 'Narrow cut · single lane' : 'Narrow cut · closed'}</span>
    </div>
  </div>;
});
