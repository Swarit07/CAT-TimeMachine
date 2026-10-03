import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Vec = [number, number, number];

export function seeded(seed: number, index: number) {
  const n = Math.sin(index * 127.1 + seed * 31.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Smooth value noise for terrain variation; deterministic per seed. */
export function noise2(seed: number, x: number, z: number) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const h = (i: number, j: number) => seeded(seed, i * 157 + j * 311);
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const color = new THREE.Color();
function paint(geometry: THREE.BufferGeometry, hex: string, shade = 1) {
  color.set(hex).multiplyScalar(shade);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { colors[i * 3] = color.r; colors[i * 3 + 1] = color.g; colors[i * 3 + 2] = color.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Collects simple primitives into one vertex-coloured geometry: one draw call per moving part. */
export class PartBuilder {
  private parts: THREE.BufferGeometry[] = [];

  private add(geometry: THREE.BufferGeometry, position: Vec, hex: string, rotation?: Vec, shade?: number) {
    if (rotation) geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation)));
    geometry.translate(...position);
    this.parts.push(paint(geometry, hex, shade));
    return this;
  }

  box(size: Vec, position: Vec, hex: string, rotation?: Vec, shade?: number) {
    return this.add(new THREE.BoxGeometry(...size), position, hex, rotation, shade);
  }

  cylinder(radiusTop: number, radiusBottom: number, height: number, segments: number, position: Vec, hex: string, rotation?: Vec) {
    return this.add(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), position, hex, rotation);
  }

  /** A box whose ends are scaled, useful for hoppers, booms, and tapered housings. */
  taper(size: Vec, position: Vec, hex: string, topScale: [number, number], rotation?: Vec) {
    const geometry = new THREE.BoxGeometry(...size);
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * topScale[0]); p.setZ(i, p.getZ(i) * topScale[1]); }
    geometry.computeVertexNormals();
    return this.add(geometry, position, hex, rotation);
  }

  beam(from: Vec, to: Vec, thickness: [number, number], hex: string) {
    const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to);
    const direction = end.clone().sub(start);
    const geometry = new THREE.BoxGeometry(thickness[0], direction.length(), thickness[1]);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    const middle = start.add(end).multiplyScalar(0.5);
    geometry.translate(middle.x, middle.y, middle.z);
    this.parts.push(paint(geometry, hex));
    return this;
  }

  build() {
    const merged = mergeGeometries(this.parts, false);
    this.parts.forEach((g) => g.dispose());
    this.parts = [];
    if (!merged) throw new Error('Could not build machine geometry.');
    merged.computeBoundingSphere();
    return merged;
  }
}

export function canvasTexture(size: number, draw: (context: CanvasRenderingContext2D, size: number) => void, repeat: [number, number]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(...repeat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Fine grain for soil and gravel, centred on mid-grey so vertex colours carry the hue. */
export function grainTexture(seed: number, repeat: number) {
  return canvasTexture(256, (context, size) => {
    const image = context.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const x = i % size, y = Math.floor(i / size);
      const coarse = noise2(seed, x / 18, y / 18) * 26 + noise2(seed + 3, x / 6, y / 6) * 14;
      const fine = seeded(seed, i) * 30;
      const value = 196 + coarse + fine - 35;
      image.data[i * 4] = value + 6; image.data[i * 4 + 1] = value + 2; image.data[i * 4 + 2] = value - 6; image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [repeat, repeat]);
}

/** Haul-road surface: compacted fines with two worn wheel tracks along its length. */
export function roadTexture(seed: number) {
  return canvasTexture(256, (context, size) => {
    const image = context.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const x = i % size, y = Math.floor(i / size);
      const u = x / size;
      const track = Math.exp(-(((u - 0.3) / 0.075) ** 2)) + Math.exp(-(((u - 0.7) / 0.075) ** 2));
      const crown = 1 - Math.abs(u - 0.5) * 0.25;
      const grain = seeded(seed, i) * 26 + noise2(seed, x / 10, y / 22) * 22;
      const value = (205 - track * 34) * crown + grain - 20;
      image.data[i * 4] = value + 8; image.data[i * 4 + 1] = value; image.data[i * 4 + 2] = value - 12; image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [1, 1]);
}

export function softSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
