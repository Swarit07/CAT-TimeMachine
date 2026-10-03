import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { RefObject } from 'react';
import type { SimConfig, SimState } from '../simulator/model';
import { routeDimensions, routePoint } from '../simulator/route';

export function seeded(seed: number, index: number) {
  const n = Math.sin(index * 127.1 + seed * 31.7) * 43758.5453;
  return n - Math.floor(n);
}

function makeSoilTexture(seed: number) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(128, 128);
  for (let i = 0; i < image.data.length / 4; i++) {
    const n = seeded(seed, i) * 45;
    image.data[i * 4] = 169 + n; image.data[i * 4 + 1] = 152 + n; image.data[i * 4 + 2] = 120 + n; image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(28, 28); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeRoad(length: number, width: number) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const segments = 200;
  for (let i = 0; i <= segments; i++) {
    const p = routePoint(i / segments * length, length);
    const nx = Math.cos(p.heading), nz = -Math.sin(p.heading);
    for (const side of [-1, 1]) { positions.push(p.x + nx * width / 2 * side, 0.22, p.z + nz * width / 2 * side); uv.push((side + 1) / 2, i / 10); }
    if (i < segments) { const n = i * 2; indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

export const Terrain = memo(function Terrain({ config, frameRef }: { config: SimConfig; frameRef: RefObject<SimState> }) {
  const { a, b } = routeDimensions(config.roadLength);
  const soil = useMemo(() => makeSoilTexture(config.seed), [config.seed]);
  const road = useMemo(() => makeRoad(config.roadLength, config.roadWidth), [config.roadLength, config.roadWidth]);
  const ground = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(a * 3.5, a * 3.1, 80, 80);
    geometry.rotateX(-Math.PI / 2);
    const positions = geometry.attributes.position;
    const colors: number[] = [];
    const color = new THREE.Color();
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), z = positions.getZ(i);
      const radius = Math.sqrt((x / a) ** 2 + (z / b) ** 2);
      const outside = Math.max(0, radius - 1.22);
      const ripple = Math.sin(x * .023 + config.seed) * Math.cos(z * .037) * 0.5 + .5;
      const hill = Math.min(28, outside * 16) * (0.3 + ripple * 0.7);
      positions.setY(i, radius < 1.17 ? -0.02 : hill - .02);
      color.set(radius > 1.4 ? '#727558' : radius < .75 ? '#8e805d' : '#a08f68');
      color.multiplyScalar(0.9 + seeded(config.seed, i) * .16);
      colors.push(color.r, color.g, color.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals(); return geometry;
  }, [a, b, config.seed]);
  const roadMaterial = useRef<THREE.MeshStandardMaterial>(null);
  const dry = useMemo(() => new THREE.Color('#9d8e71'), []);
  const wet = useMemo(() => new THREE.Color('#4c463b'), []);
  useFrame(() => { if (roadMaterial.current) { roadMaterial.current.color.lerpColors(dry, wet, frameRef.current.wetness); roadMaterial.current.roughness = 1 - frameRef.current.wetness * .45; } });
  useEffect(() => () => ground.dispose(), [ground]);
  useEffect(() => () => road.dispose(), [road]);
  useEffect(() => () => soil.dispose(), [soil]);

  return <group>
    <mesh geometry={ground} receiveShadow><meshStandardMaterial map={soil} vertexColors roughness={1} /></mesh>
    <mesh geometry={road} receiveShadow><meshStandardMaterial ref={roadMaterial} color="#9d8e71" map={soil} side={THREE.DoubleSide} roughness={1} /></mesh>
    <mesh position={[-a, .05, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><circleGeometry args={[config.roadWidth * 1.8, 48]} /><meshStandardMaterial color="#7f7257" roughness={1} /></mesh>
    <mesh position={[a, .06, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><circleGeometry args={[config.roadWidth * 1.8, 48]} /><meshStandardMaterial color="#9a8b69" roughness={1} /></mesh>
    <group position={[-a + 23, 0, -11]}>
      {[0, 1, 2].map((i) => <mesh key={i} position={[i * 5, 4 + i * 1.1, i * 4]} rotation={[0, i, 0]} castShadow receiveShadow><coneGeometry args={[13 - i, 9 + i * 2, 9]} /><meshStandardMaterial color={i === 1 ? '#93805a' : '#ac9671'} flatShading roughness={1} /></mesh>)}
    </group>
    <group position={[a - 25, 0, 7]}>
      {[0, 1, 2].map((i) => <mesh key={i} position={[i * 7, 5, i * 4]} castShadow receiveShadow><coneGeometry args={[14, 10, 12]} /><meshStandardMaterial color="#b4a07b" roughness={1} flatShading /></mesh>)}
    </group>
    <SiteDetails config={config} />
  </group>;
});

const SiteDetails = memo(function SiteDetails({ config }: { config: SimConfig }) {
  const { a, b } = routeDimensions(config.roadLength);
  const rocks = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    if (!rocks.current) return;
    const object = new THREE.Object3D();
    for (let i = 0; i < 160; i++) {
      const angle = seeded(config.seed, i * 4) * Math.PI * 2;
      const radius = .25 + seeded(config.seed, i * 4 + 1) * .52;
      const size = .4 + seeded(config.seed, i * 4 + 2) * 1.8;
      object.position.set(Math.cos(angle) * a * radius, size * .4, Math.sin(angle) * b * radius);
      object.scale.set(size * 1.2, size * .6, size); object.rotation.set(i, i * .7, i * .15); object.updateMatrix();
      rocks.current.setMatrixAt(i, object.matrix);
    }
    rocks.current.instanceMatrix.needsUpdate = true;
  }, [a, b, config.seed]);
  return <group>
    <instancedMesh ref={rocks} args={[undefined, undefined, 160]} castShadow receiveShadow><dodecahedronGeometry args={[1, 0]} /><meshStandardMaterial color="#817f6b" roughness={1} /></instancedMesh>
    {Array.from({ length: 30 }, (_, i) => {
      const point = routePoint(i / 30 * config.roadLength, config.roadLength);
      const offset = config.roadWidth / 2 + 1;
      return <group key={i} position={[point.x + Math.cos(point.heading) * offset, 0, point.z - Math.sin(point.heading) * offset]}>
        <mesh position={[0, .75, 0]} castShadow><cylinderGeometry args={[.16, .16, 1.5, 5]} /><meshStandardMaterial color="#ddd1a8" /></mesh>
        <mesh position={[0, 1.35, 0]}><boxGeometry args={[.27, .32, .27]} /><meshStandardMaterial color="#e4a44e" /></mesh>
      </group>;
    })}
    <group position={[0, 0, -b * .55]}>
      <mesh position={[0, 2.2, 0]} castShadow receiveShadow><boxGeometry args={[15, 4.4, 5.5]} /><meshStandardMaterial color="#b8c2bd" roughness={.8} /></mesh>
      <mesh position={[0, 4.5, 0]} castShadow><boxGeometry args={[15.7, .3, 6.2]} /><meshStandardMaterial color="#526568" /></mesh>
      {[-5, 0, 5].map((x) => <mesh key={x} position={[x, 2.7, 2.78]}><boxGeometry args={[2.7, 1.5, .1]} /><meshStandardMaterial color="#435a60" metalness={.35} roughness={.3} /></mesh>)}
      <mesh position={[12, 1.5, 0]} castShadow><boxGeometry args={[6, 3, 4]} /><meshStandardMaterial color="#b57845" roughness={.9} /></mesh>
    </group>
  </group>;
});
