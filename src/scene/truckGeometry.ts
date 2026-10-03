import * as THREE from 'three';
import { PartBuilder } from './geometry.ts';

export const PAINT = '#e3a52c', PAINT_DARK = '#c58a1f', STEEL = '#3a3c3a', IRON = '#262725', GLASS = '#22343a', GREY = '#8a8c86';
export const WHEEL_RADIUS = 1.32;
export const BED_PIVOT = new THREE.Vector3(0, 2.75, -4.35);
export const WHEELS: [number, number][] = [[-2.55, 2.85], [2.55, 2.85], [-1.72, -2.65], [-2.72, -2.65], [1.72, -2.65], [2.72, -2.65]];

/** Generic rigid-frame haul truck. Local +z is forward; origin on the ground. No manufacturer branding. */
export function buildTruck() {
  const body = new PartBuilder()
    .box([2.3, 0.8, 9.2], [0, 1.65, -0.2], IRON)
    .box([4.4, 0.85, 1.0], [0, 1.45, -2.65], IRON)
    .box([5.1, 0.42, 1.1], [0, 2.25, 4.45], PAINT_DARK)
    .box([2.7, 1.7, 2.7], [0, 2.95, 3.15], PAINT)
    .box([2.3, 1.35, 0.14], [0, 2.85, 4.55], '#1d1e1c')
    .box([5.2, 0.24, 2.4], [0, 3.92, 3.35], PAINT)
    .box([1.95, 1.75, 2.05], [-1.5, 4.95, 3.25], PAINT)
    .box([1.7, 0.95, 0.06], [-1.5, 5.25, 4.29], GLASS)
    .box([0.06, 0.95, 1.65], [-2.49, 5.25, 3.25], GLASS)
    .box([0.06, 0.95, 1.65], [-0.51, 5.25, 3.25], GLASS)
    .box([2.15, 0.14, 2.25], [-1.5, 5.89, 3.25], PAINT_DARK)
    .box([0.7, 1.05, 0.7], [1.55, 4.5, 2.7], GREY)
    .cylinder(0.14, 0.14, 1.3, 6, [1.55, 5.6, 2.7], '#4d4e4a')
    .box([5.0, 0.06, 0.06], [0, 4.85, 4.5], PAINT_DARK)
    .box([0.06, 0.9, 0.06], [2.45, 4.4, 4.5], PAINT_DARK)
    .box([0.06, 0.9, 0.06], [-2.45, 4.4, 4.5], PAINT_DARK)
    .box([0.75, 0.08, 2.5], [2.25, 3.1, 4.75], GREY, [0.9, 0, 0])
    .box([1.35, 0.22, 2.7], [-2.55, 2.95, 2.85], PAINT)
    .box([1.35, 0.22, 2.7], [2.55, 2.95, 2.85], PAINT)
    .box([0.5, 1.6, 0.5], [-1.15, 2.3, 2.85], GREY)
    .box([0.5, 1.6, 0.5], [1.15, 2.3, 2.85], GREY)
    .box([0.35, 0.35, 0.35], [-1.5, 6.07, 3.25], '#e7782d')
    .build();
  // Open-topped dump body: floor, flared side walls, bulkhead, and canopy over the cab.
  const bed = new PartBuilder()
    .box([5.3, 0.32, 8.1], [0, 0.0, 3.85], PAINT_DARK)
    .box([5.0, 0.06, 7.8], [0, 0.19, 3.85], '#8a6a36')
    .box([0.22, 2.25, 8.1], [-2.72, 1.2, 3.85], PAINT, [0, 0, 0.1])
    .box([0.22, 2.25, 8.1], [2.72, 1.2, 3.85], PAINT, [0, 0, -0.1])
    .box([0.42, 0.24, 8.2], [-2.86, 2.32, 3.85], PAINT_DARK)
    .box([0.42, 0.24, 8.2], [2.86, 2.32, 3.85], PAINT_DARK)
    .box([5.9, 2.7, 0.3], [0, 1.5, 7.85], PAINT)
    .box([5.9, 0.24, 2.9], [0, 2.95, 9.15], PAINT_DARK)
    .box([0.16, 2.0, 0.22], [-3.0, 1.15, 1.6], PAINT_DARK).box([0.16, 2.0, 0.22], [3.0, 1.15, 1.6], PAINT_DARK)
    .box([0.16, 2.0, 0.22], [-3.0, 1.15, 4.0], PAINT_DARK).box([0.16, 2.0, 0.22], [3.0, 1.15, 4.0], PAINT_DARK)
    .box([0.16, 2.0, 0.22], [-3.0, 1.15, 6.4], PAINT_DARK).box([0.16, 2.0, 0.22], [3.0, 1.15, 6.4], PAINT_DARK)
    .box([5.4, 0.5, 0.4], [0, 0.35, -0.05], STEEL)
    .build();
  // Hollow-bed interior is suggested by a darker floor; the load sits on top of it.
  const load = new PartBuilder().taper([5.0, 1.7, 7.3], [0, 0.85, 0], '#8e7553', [0.62, 0.8]).build();
  const lights = new PartBuilder()
    .box([0.55, 0.28, 0.08], [-1.75, 3.35, 4.56], '#fff3cf').box([0.55, 0.28, 0.08], [1.75, 3.35, 4.56], '#fff3cf')
    .box([0.3, 0.3, 0.3], [-1.5, 6.07, 3.25], '#ffb347')
    .build();
  const wheel = new PartBuilder()
    .cylinder(WHEEL_RADIUS, WHEEL_RADIUS, 0.92, 22, [0, 0, 0], '#1f201e', [0, 0, Math.PI / 2])
    .cylinder(WHEEL_RADIUS * 0.9, WHEEL_RADIUS * 0.9, 0.96, 22, [0, 0, 0], '#2a2b28', [0, 0, Math.PI / 2])
    .cylinder(0.72, 0.72, 0.98, 10, [0, 0, 0], '#b9892e', [0, 0, Math.PI / 2])
    .box([0.98, 0.16, 0.5], [0, WHEEL_RADIUS - 0.04, 0], '#1a1a18')
    .build();
  return { body, bed, load, lights, wheel };
}
