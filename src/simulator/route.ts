export function routeDimensions(length: number) {
  const ratio = 0.54;
  const a = length / (Math.PI * (3 * (1 + ratio) - Math.sqrt((3 + ratio) * (1 + 3 * ratio))));
  return { a, b: a * ratio };
}

const routeCache = new Map<number, { angle: number; distance: number }[]>();
function table(length: number) {
  const cached = routeCache.get(length);
  if (cached) return cached;
  const { a, b } = routeDimensions(length);
  let previous = { x: -a, z: 0 }, distance = 0;
  const result = [{ angle: 0, distance: 0 }];
  for (let i = 1; i <= 720; i++) {
    const angle = i / 720 * Math.PI * 2;
    const point = { x: -a * Math.cos(angle), z: b * Math.sin(angle) };
    distance += Math.hypot(point.x - previous.x, point.z - previous.z);
    result.push({ angle, distance }); previous = point;
  }
  const scale = length / distance;
  result.forEach((entry) => { entry.distance *= scale; });
  if (routeCache.size > 24) routeCache.clear();
  routeCache.set(length, result);
  return result;
}

export function routePoint(distance: number, length: number) {
  const samples = table(length);
  const target = ((distance % length) + length) % length;
  let lo = 0, hi = samples.length - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (samples[mid].distance <= target) lo = mid; else hi = mid; }
  const progress = (target - samples[lo].distance) / (samples[hi].distance - samples[lo].distance);
  const angle = samples[lo].angle + (samples[hi].angle - samples[lo].angle) * progress;
  const { a, b } = routeDimensions(length);
  return { x: -a * Math.cos(angle), z: b * Math.sin(angle), heading: Math.atan2(a * Math.sin(angle), b * Math.cos(angle)) };
}
