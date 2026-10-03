import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addNote, advance, applyConfig, BAYS, capAt, createRun, densityOf, drawnOutline, drawnPose, drawnPoseBetween, GAP, gradingBlocked, isTravelling, legEnd, materialBalance, MAX_TILT, metrics, modelOf, startGrading, step, truckPose } from './engine.ts';
import { fuelRate, GRADING, loadPlan, SOFT_SPOT, speedCap, truckModels } from './equipment.ts';
import { cloneConfig, defaultConfig, diffConfig, presets, shiftSeconds, truckId } from './model.ts';
import type { FaceSpec, SimConfig, SimState, SimTruck, TruckSpec } from './model.ts';
import { bayStand, CLEARANCE, findRoute, gapBetween, lanePose, legGrade, lengthLimits, nodes, outline, reach, readySlot, roadsAt, segmentById, segmentRise, segments, segmentTable, servicePoints, serviceSlot, STAND_BLEND, TRUCK_BODY, TURN, turnPose, turnRadius, turnSpan, zones } from './site.ts';
import type { LoaderId, NodeId, SegmentId, StandArea } from './site.ts';
import { parseScenario } from './storage.ts';

const config = (patch: Partial<SimConfig> = {}): SimConfig => ({ ...cloneConfig(defaultConfig), ...patch });
const withRoads = (patch: Partial<Record<SegmentId, Partial<SimConfig['roads']['narrow-cut']>>>, base = defaultConfig) => {
  const roads = structuredClone(base.roads);
  for (const [id, value] of Object.entries(patch)) Object.assign(roads[id as SegmentId], value);
  return roads;
};
const withFaces = (patch: Partial<Record<LoaderId, Partial<FaceSpec>>>) => {
  const faces = structuredClone(defaultConfig.faces);
  for (const [id, value] of Object.entries(patch)) Object.assign(faces[id as LoaderId], value);
  return faces;
};
const withTrucks = (update: (t: TruckSpec) => Partial<TruckSpec>, base = defaultConfig) => base.trucks.map((t) => ({ ...t, ...update(t) }));
/** Ten trucks, both models, both faces. */
const tenTrucks = (): TruckSpec[] => Array.from({ length: 10 }, (_, i) => ({ id: truckId(i + 1), model: i % 3 === 2 ? '730' : '745', face: i % 2 ? 'west' : 'north', availableFrom: 0, serviceAt: i === 3 ? 120 : null, serviceMinutes: 45 }));
const finish = (state: SimState) => { let s = state; while (s.status === 'running') s = step(s); return s; };
const storm = presets.find((p) => p.id === 'wet')!.config;

/** Clear distance between two trucks' bodies as the scene draws them; negative when they overlap. */
const bodyGap = (s: SimState, a: SimTruck, b: SimTruck) => gapBetween(drawnOutline(a, drawnPose(a, s)), drawnOutline(b, drawnPose(b, s)));
/** The same, as the scene draws them `k` of the way from second `p` to second `s` (engine.drawnPoseBetween). */
function bodyGapBetween(p: SimState, s: SimState, i: number, j: number, k: number) {
  const at = (index: number) => drawnOutline(s.trucks[index], drawnPoseBetween(p.trucks[index], p, s.trucks[index], s, k));
  return gapBetween(at(i), at(j));
}
/**
 * The closest any two trucks come as drawn from second `p` to second `s`, sampled every `every` of the second. Pairs
 * more than 45 m apart at both ends are skipped: neither is drawn more than a second's travel (under 14 m) from either end.
 */
function closestBetween(p: SimState, s: SimState, every = 0.1) {
  const a = p.trucks.map((t) => drawnPose(t, p)), b = s.trucks.map((t) => drawnPose(t, s));
  let worst = { gap: Infinity, at: s.time, ids: '' };
  for (let i = 0; i < s.trucks.length; i++) for (let j = i + 1; j < s.trucks.length; j++) {
    if (Math.min(Math.hypot(a[i].x - a[j].x, a[i].z - a[j].z), Math.hypot(b[i].x - b[j].x, b[i].z - b[j].z)) > 45) continue;
    for (let k = 0; k <= 1 + 1e-9; k += every) {
      const gap = bodyGapBetween(p, s, i, j, k);
      if (gap < worst.gap) worst = { gap, at: p.time + k, ids: `${s.trucks[i].id}/${s.trucks[j].id}` };
    }
  }
  return worst;
}
/** Moving inside `node`'s zone: past a stop line toward it, or not yet out of it on the way out. Stands are not moving. */
function movingIn(s: SimState, t: SimTruck, node: NodeId) {
  const leg = t.route?.[t.leg];
  if (!leg) return false;
  const length = s.config.roads[leg.seg].length, depth = zones(s.config.roads)[node][leg.seg];
  if (depth === undefined) return false;
  if (legEnd(leg) === node) return t.offset > length - depth + 1e-6 && !(legEnd(leg) === t.destination && !isTravelling(t) && t.offset >= length - 0.5);
  return t.offset < depth - 1e-6;
}

/** A zone changes hands only between seconds: no truck enters it in the second another leaves it, as they would be drawn together. */
function assertHandover(p: SimState, s: SimState) {
  for (const node of Object.keys(nodes) as NodeId[]) {
    const ids = new Set([...p.trucks.filter((t) => movingIn(p, t, node)), ...s.trucks.filter((t) => movingIn(s, t, node))].map((t) => t.id));
    assert.ok(ids.size <= 1, `${[...ids].join(', ')} move in the ${node} zone between ${p.time} and ${s.time}`);
  }
}

/** Every physical and accounting rule the model promises, checked for one second. */
function assertInvariants(s: SimState) {
  const c = s.config;
  const balance = materialBalance(s);
  assert.ok(Math.abs(balance.accounted - balance.start) < 1e-6, `material balance at ${s.time}: ${balance.accounted} vs ${balance.start}`);
  for (const id of ['north', 'west'] as const) {
    const l = s.loaders[id];
    assert.ok(l.ore >= -1e-9 && l.waste >= -1e-9 && l.reserved >= -1e-9, `inventory at ${id}`);
    const loading = s.trucks.filter((t) => t.phase === 'loading' && t.destination === id);
    assert.ok(loading.length <= 1, `one truck loading at ${id}`);
    assert.equal(l.loading ?? null, loading[0]?.id ?? null);
  }
  const atCrusher = s.trucks.filter((t) => t.phase === 'unloading' && t.destination === 'crusher');
  assert.ok(atCrusher.length <= 1, 'one crusher pocket');
  assert.ok(s.trucks.filter((t) => t.phase === 'unloading' && t.destination === 'waste').length <= 2, 'two waste bays');
  assert.ok(s.crusher.buffer >= -1e-9 && s.crusher.buffer + s.crusher.incoming <= c.bufferCapacity + 1e-6, `buffer at ${s.time}`);
  assert.ok(s.crusher.processed <= s.crusher.received + 1e-6, 'crusher output never exceeds its input');
  assert.ok(s.crusher.processed <= c.crusherRate * s.time / 3600 + 1e-6, 'crusher never exceeds capacity');
  for (const t of s.trucks) {
    const model = truckModels[t.model];
    assert.ok(t.payload >= -1e-9 && t.payload <= model.ratedPayload + 1e-9, `payload ${t.id} within rated payload`);
    if (t.material) assert.ok(t.payload / densityOf(c, t.material) <= model.heapedVolume + 1e-6, `load volume ${t.id} within the heaped body`);
    if (t.phase === 'unavailable') assert.ok(t.payload === 0 && t.speed === 0, `${t.id} does no work while unavailable`);
    if (t.route && t.route[t.leg]) assert.ok(t.offset >= -1e-9 && t.offset <= c.roads[t.route[t.leg].seg].length + 1e-6, `offset ${t.id}`);
  }
  for (const seg of segments) {
    const r = s.roads[seg.id];
    assert.ok(r.wetness >= 0 && r.wetness <= 1 && r.condition >= 0 && r.condition <= 100, `road state ${seg.id}`);
  }
  const onCut = s.trucks.filter((t) => isTravelling(t) && t.route![t.leg].seg === 'narrow-cut');
  assert.ok(new Set(onCut.map((t) => t.route![t.leg].dir)).size <= 1, `narrow cut is one direction at a time at ${s.time}`);
  // Bays: one truck per bay, held by every truck being served and by every truck standing at a service point.
  for (const node of [...servicePoints, 'ready'] as StandArea[]) {
    const holders = s.trucks.filter((t) => t.bay?.node === node);
    assert.ok(holders.length <= BAYS[node], `${node} has at most ${BAYS[node]} bay(s) at ${s.time}`);
    assert.equal(new Set(holders.map((t) => t.bay!.slot)).size, holders.length, `${node} bays are distinct at ${s.time}`);
    assert.ok(holders.every((t) => t.bay!.slot < BAYS[node]));
  }
  for (const t of s.trucks) {
    if (t.phase === 'loading' || t.phase === 'unloading') assert.equal(t.bay?.node, t.destination, `${t.id} is served only in its bay at ${s.time}`);
    if (!t.route && t.node !== 'ready') assert.equal(t.bay?.node, t.node, `${t.id} stands in a bay at ${nodes[t.node].label} at ${s.time}`);
  }
  // Zones: inside each node's zone, at most one truck moves at a time.
  for (const node of Object.keys(nodes) as NodeId[]) {
    const moving = s.trucks.filter((t) => movingIn(s, t, node));
    assert.ok(moving.length <= 1, `${moving.map((t) => t.id).join(', ')} move in the ${node} zone together at ${s.time}`);
  }
  // Following distance on the road, for every truck travelling or queued there.
  const groups = new Map<string, number[]>();
  for (const t of s.trucks) if (t.route && t.route[t.leg] && (isTravelling(t) || t.phase === 'approaching' || t.phase === 'waiting-unload') && !(t.offset >= c.roads[t.route[t.leg].seg].length - 0.5 && !isTravelling(t))) {
    const key = `${t.route[t.leg].seg}:${t.route[t.leg].dir}`;
    groups.set(key, [...(groups.get(key) ?? []), t.offset]);
  }
  for (const [key, offsets] of groups) {
    offsets.sort((a, b) => a - b);
    for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] - offsets[i - 1] >= GAP - 1e-6, `following distance on ${key} at ${s.time}`);
  }
  // Physical space: no two truck bodies, as drawn (wheels, frame, dump-body canopy, a raised body), ever touch.
  for (let i = 0; i < s.trucks.length; i++) for (let j = i + 1; j < s.trucks.length; j++) {
    const gap = bodyGap(s, s.trucks[i], s.trucks[j]);
    assert.ok(gap > 0.1, `${s.trucks[i].id} and ${s.trucks[j].id} bodies are ${gap.toFixed(2)} m apart at ${s.time}`);
  }
}

test('every preset keeps every invariant each second and reaches a meaningful outcome', () => {
  for (const preset of presets) {
    let s = createRun(preset.config);
    while (s.status === 'running') { const p = s; s = step(s); assertInvariants(s); assertHandover(p, s); }
    assert.ok(['complete', 'deadline', 'exhausted'].includes(s.status), preset.id);
    assert.ok(s.events.some((e) => /target reached|Shift ended|exhausted/i.test(e.title)), `${preset.id} records its outcome`);
  }
});

test('identical settings and actions generate identical outcomes', () => {
  const run = () => finish(advance(startGrading(advance(applyConfig(advance(createRun(storm), 1800), { ...storm, routing: 'fastest' }), 3000), 'narrow-cut'), 600));
  assert.deepEqual(run(), run());
});

test('the outcome does not depend on how many seconds are simulated per frame', () => {
  const one = (() => { let s = createRun(storm); while (s.status === 'running') s = advance(s, 1); return s; })();
  const big = (() => { let s = createRun(storm); while (s.status === 'running') s = advance(s, 240); return s; })();
  assert.deepEqual(big, one);
});

test('stepping never mutates recorded snapshots', () => {
  const initial = createRun(defaultConfig);
  const copy = structuredClone(initial);
  const later = advance(initial, 900);
  addNote(startGrading(later, 'narrow-cut'), 'Checked the cut');
  assert.deepEqual(initial, copy);
  assert.notEqual(later.trucks, initial.trucks);
  assert.equal(later.roads['narrow-cut'].grading, null);
});

test('a delivery to the crusher is not instant processed output', () => {
  let s = createRun(defaultConfig);
  while (s.crusher.received === 0) s = step(s);
  assert.ok(s.crusher.processed < s.crusher.received, 'processed lags delivered');
  assert.ok(s.crusher.buffer > 0);
});

test('loading plans use whole passes and stop at rated payload or heaped body volume', () => {
  const north = defaultConfig.faces.north;
  const ore = loadPlan(truckModels['745'], north, 1.65);
  assert.equal(ore.passes, 6);
  assert.equal(ore.limit, 'mass');
  assert.ok(ore.payload <= 41 && ore.volume <= 26);
  const light = loadPlan(truckModels['745'], north, 1.35);
  assert.equal(light.limit, 'volume', 'light material fills the body before it reaches rated payload');
  assert.ok(light.payload < 41 && light.volume <= 26 + 1e-9);
  const small = loadPlan(truckModels['730'], north, 1.65);
  assert.ok(small.payload <= 28 && small.passes < ore.passes);
  const short = loadPlan(truckModels['745'], north, 1.65, 10);
  assert.equal(short.payload, 10);
  assert.equal(short.limit, 'face');
  assert.equal(ore.seconds, north.spotSeconds + 6 * north.passSeconds);
});

test('loaded trucks climb slower than empty ones, and steeper or softer roads slow them more', () => {
  const road = { surface: 'gravel' as const, posted: 40, condition: 0, wetness: 0, grading: false, softSpot: false };
  const m = truckModels['745'];
  const loadedUp = speedCap(m, 41, road, 6), emptyUp = speedCap(m, 0, road, 6);
  assert.ok(loadedUp.speed < emptyUp.speed);
  assert.equal(loadedUp.limit, 'power');
  assert.ok(speedCap(m, 41, road, 8).speed < loadedUp.speed);
  assert.ok(speedCap(m, 41, { ...road, surface: 'clay', wetness: 1 }, 6).speed < loadedUp.speed);
  const descent = speedCap(m, 41, { ...road, surface: 'rock' }, -10);
  assert.equal(descent.limit, 'braking', 'a steep loaded descent is retarder-limited');
  assert.ok(fuelRate(m, 41, 5, 7, true) > fuelRate(m, 0, 5, 7, true));
  assert.equal(fuelRate(m, 0, 0, 0, false), 0, 'no fuel while switched off for service');
});

test('rain slows wet clay far more than crushed rock, and loaded trucks more than empty ones', () => {
  const m = truckModels['745'];
  const ratio = (surface: 'rock' | 'clay', payload: number) => {
    const dry = speedCap(m, payload, { surface, posted: 25, condition: 20, wetness: 0, grading: false, softSpot: false }, 2.1).speed;
    return speedCap(m, payload, { surface, posted: 25, condition: 20, wetness: 1, grading: false, softSpot: false }, 2.1).speed / dry;
  };
  assert.ok(ratio('clay', 41) < ratio('rock', 41) - 0.2);
  assert.ok(ratio('clay', 41) < ratio('clay', 0));
});

test('roads wet and dry by their own surface and drainage', () => {
  let s = createRun(storm);
  s = advance(s, 3 * 3600);
  assert.ok(s.roads['narrow-cut'].wetness > s.roads['ring-south'].wetness + 0.3, 'the poorly drained clay cut is much wetter than the crushed-rock ring road');
  const cut = s.roads['narrow-cut'].wetness, ring = s.roads['ring-south'].wetness;
  s = advance(s, 1800);
  assert.ok(s.roads['ring-south'].wetness / ring < s.roads['narrow-cut'].wetness / cut, 'rock dries proportionally faster than clay');
  const dry = advance(createRun(defaultConfig), 3600);
  assert.ok(segments.every((seg) => dry.roads[seg.id].wetness === 0), 'no rain, no wetness');
});

test('a scheduled service takes the truck out after it tips, for at least the scheduled time', () => {
  let s = createRun(defaultConfig);
  const spec = defaultConfig.trucks.find((t) => t.id === 'T-04')!;
  let start = -1, end = -1;
  while (s.status === 'running') {
    s = step(s);
    const t = s.trucks.find((x) => x.id === 'T-04')!;
    if (t.phase === 'unavailable' && start < 0) { start = s.time; assert.equal(t.payload, 0); }
    if (start >= 0 && end < 0 && t.phase !== 'unavailable') end = s.time;
  }
  assert.ok(start >= spec.serviceAt! * 60, 'service starts no earlier than it is due');
  assert.ok(end - start >= spec.serviceMinutes * 60, 'the truck is out for the scheduled time');
  assert.ok(s.events.some((e) => e.title === 'T-04 due for service') && s.events.some((e) => e.title === 'T-04 back from service'));
  const t4 = s.trucks.find((x) => x.id === 'T-04')!;
  assert.ok(t4.time.unavailable >= spec.serviceMinutes * 60);
});

test('a truck that joins late does nothing before its start time', () => {
  let s = createRun(config({ trucks: withTrucks((t) => t.id === 'T-05' ? { availableFrom: 30 } : {}) }));
  for (let i = 0; i < 1799; i++) {
    s = step(s);
    const t = s.trucks.find((x) => x.id === 'T-05')!;
    assert.equal(t.phase, 'unavailable');
  }
  s = advance(s, 120);
  assert.notEqual(s.trucks.find((x) => x.id === 'T-05')!.phase, 'unavailable');
  assert.ok(s.events.some((e) => e.title === 'T-05 joined the shift'));
});

test('a soft spot slows only its stretch until the grader repairs it, and grading costs time first', () => {
  let s = createRun(config({ issue: { segment: 'narrow-cut', at: 30 } }));
  s = advance(s, 1800 + 5);
  assert.ok(s.roads['narrow-cut'].softSpot);
  let sawCrawl = false;
  for (let i = 0; i < 1200; i++) {
    s = step(s);
    for (const t of s.trucks) if (isTravelling(t) && t.route![t.leg].seg === 'narrow-cut') {
      const length = s.config.roads['narrow-cut'].length;
      const along = t.route![t.leg].dir === 1 ? t.offset : length - t.offset;
      if (Math.abs(along - length / 2) < SOFT_SPOT.length / 2 - 10) { assert.ok(capAt(s, t, t.route![t.leg], t.offset).speed <= SOFT_SPOT.speed / 3.6 + 1e-9); sawCrawl = true; }
    }
  }
  assert.ok(sawCrawl, 'trucks crossed the soft spot');
  assert.equal(gradingBlocked(s, 'narrow-cut'), null);
  s = startGrading(s, 'narrow-cut');
  assert.match(gradingBlocked(s, 'ring-east')!, /grader is working/);
  const until = s.roads['narrow-cut'].grading!.until;
  assert.ok(until - s.time >= GRADING.setup);
  while (s.time < until - 1) {
    const before = s;
    s = step(s);
    for (const t of s.trucks) {
      const was = before.trucks.find((x) => x.id === t.id)!;
      const onCut = (x: typeof t) => isTravelling(x) && x.route![x.leg].seg === 'narrow-cut';
      // A truck on the cut for the whole second moves no faster than the grader allows.
      if (onCut(t) && onCut(was) && t.route![t.leg].dir === was.route![was.leg].dir) assert.ok(t.speed <= GRADING.trafficSpeed + 1e-6, 'traffic slows past the grader');
    }
  }
  s = advance(s, 2);
  assert.equal(s.roads['narrow-cut'].softSpot, false);
  assert.ok(s.roads['narrow-cut'].condition <= GRADING.condition);
  assert.ok(s.events.some((e) => e.title === 'Grading finished: Narrow cut'));
});

test('an intervention changes what happens next without rewriting what already happened', () => {
  const base = advance(createRun(storm), 5400);
  const without = advance(base, 3600);
  const graded = advance(startGrading(base, 'narrow-cut'), 3600);
  assert.equal(base.time, 5400);
  assert.notDeepEqual(graded.roads['narrow-cut'], without.roads['narrow-cut']);
  assert.notEqual(graded.crusher.processed, without.crusher.processed);
  assert.deepEqual(base, advance(createRun(storm), 5400), 'the recorded past is unchanged');
});

test('closing the narrow cut reroutes trucks over the ring road', () => {
  let s = createRun(config({ roads: withRoads({ 'narrow-cut': { open: false } }) }));
  let ringUsed = false;
  for (let i = 0; i < 3600; i++) {
    s = step(s);
    for (const t of s.trucks) if (t.route && t.route[t.leg]) {
      assert.notEqual(t.route[t.leg].seg === 'narrow-cut' && isTravelling(t) && t.offset > 0, true, 'no truck travels a closed road');
      if (t.route[t.leg].seg === 'ring-east') ringUsed = true;
    }
  }
  assert.ok(ringUsed);
  assert.ok(s.crusher.received > 0);
});

test('closing every route to the crusher gives an explained blocked state, and reopening resumes work', () => {
  let s = advance(createRun(defaultConfig), 1200);
  s = applyConfig(s, config({ roads: withRoads({ 'narrow-cut': { open: false }, 'ring-south': { open: false } }) }));
  assert.match(s.events.at(-1)!.title, /Road closed: Narrow cut, South ring road/);
  s = advance(s, 1500);
  assert.ok(s.events.some((e) => e.title === 'No open route'), 'records that trucks have no route');
  assert.ok(s.events.some((e) => e.title === 'Operation stalled'), 'records the stall with a reason');
  assert.ok(s.trucks.some((t) => t.wait === 'no-route'));
  const stalled = s.crusher.processed;
  s = advance(applyConfig(s, config()), 900);
  assert.ok(s.crusher.processed > stalled, 'work resumes after reopening');
  assert.ok(s.trucks.every((t) => t.wait !== 'no-route'));
});

test('an exhausted face produces no more material; trucks are reassigned or wait', () => {
  let s = createRun(config({ faces: withFaces({ north: { ore: 300, waste: 0 } }) }));
  let exhaustedAt = -1;
  while (s.status === 'running') {
    s = step(s);
    if (s.loaders.north.exhausted && exhaustedAt < 0) exhaustedAt = s.time;
    if (exhaustedAt >= 0) assert.equal(s.loaders.north.ore + s.loaders.north.reserved, 0);
  }
  assert.ok(exhaustedAt > 0);
  assert.ok(s.events.some((e) => e.title === 'North pit face exhausted'));
  assert.ok(s.trucks.every((t) => t.assignment === 'west' || t.cycles > 0));
  const stuck = advance(createRun(config({ faces: withFaces({ north: { ore: 300, waste: 0 } }), reassign: false })), 3600);
  assert.ok(stuck.trucks.some((t) => t.wait === 'no-material'), 'without reassignment, trucks wait for an assignment');
});

test('runs end at the target, the shift deadline, or when material runs out', () => {
  const complete = finish(createRun(config({ target: 1000 })));
  assert.equal(complete.status, 'complete');
  assert.ok(complete.crusher.processed >= 1000);
  const deadline = finish(createRun(config({ shiftHours: 1, rain: [0], trucks: withTrucks(() => ({ serviceAt: null })) })));
  assert.equal(deadline.status, 'deadline');
  assert.equal(deadline.time, shiftSeconds(deadline.config));
  const exhausted = finish(createRun(config({ faces: withFaces({ north: { ore: 300, waste: 0 }, west: { ore: 300, waste: 0 } }), target: 5000 })));
  assert.equal(exhausted.status, 'exhausted');
  assert.ok(Math.abs(exhausted.crusher.processed - 600) < 1e-6, 'every tonne of ore was processed and nothing more');
});

test('adding trucks cannot raise processing above crusher capacity', () => {
  const trucks = Array.from({ length: 10 }, (_, i) => ({ id: `T-${String(i + 1).padStart(2, '0')}`, model: '745' as const, face: (i % 2 ? 'west' : 'north') as LoaderId, availableFrom: 0, serviceAt: null, serviceMinutes: 45 }));
  const many = finish(createRun(config({ trucks, crusherRate: 500, target: 20000, faces: withFaces({ north: { ore: 20000 }, west: { ore: 20000 } }), shiftHours: 2, rain: [0, 0] })));
  assert.ok(many.crusher.processed <= 500 * 2 + 1e-6);
  assert.ok(many.crusher.processed > 900, 'the crusher is kept busy');
  assert.ok(many.queues.crusher > 0, 'the surplus trucks queue to tip');
});

test('loaders strip unsuitable material to the waste dump before ore', () => {
  let s = createRun(defaultConfig);
  let firstWestOre = -1, wasteDoneAt = -1;
  while (s.time < 8000 && s.status === 'running') {
    s = step(s);
    const west = s.trucks.find((t) => t.phase === 'loading' && t.destination === 'west');
    if (west?.material === 'ore' && firstWestOre < 0) firstWestOre = s.time;
    if (s.loaders.west.waste === 0 && wasteDoneAt < 0) wasteDoneAt = s.time;
  }
  assert.ok(wasteDoneAt > 0 && firstWestOre >= wasteDoneAt);
  assert.ok(s.wasteReceived > 0);
});

test('routing rules: shortest distance uses the cut, avoid-cut uses the ring, fastest avoids a soaked cut', () => {
  const roads = structuredClone(defaultConfig.roads);
  const distance = (seg: { id: SegmentId }) => roads[seg.id].length;
  assert.deepEqual(findRoute('pit-junction', 'crusher', roads, distance)?.map((l) => l.seg), ['narrow-cut', 'crusher-approach']);
  assert.deepEqual(findRoute('pit-junction', 'crusher', roads, (seg) => roads[seg.id].length + (seg.narrow ? 1e6 : 0))?.map((l) => l.seg), ['ring-south', 'ring-east']);
  roads['narrow-cut'].open = false;
  roads['ring-south'].open = false;
  assert.equal(findRoute('pit-junction', 'crusher', roads, distance), null);
  let wet = advance(createRun({ ...storm, routing: 'fastest' }), 3 * 3600 - 600);
  let ring = 0;
  for (let i = 0; i < 1200; i++) { wet = step(wet); for (const t of wet.trucks) if (t.payload > 0 && isTravelling(t) && t.route![t.leg].seg === 'ring-east') ring++; }
  assert.ok(ring > 0, 'loaded trucks take the ring road while the cut is soaked');
});

test('drawn road curves have exactly the configured lengths and meet their nodes', () => {
  for (const seg of segments) {
    const [min, max] = lengthLimits(seg);
    for (const length of [min, seg.defaultLength, max]) {
      const table = segmentTable(seg.id, length);
      let arc = 0;
      for (let i = 1; i < table.points.length; i++) arc += Math.hypot(table.points[i].x - table.points[i - 1].x, table.points[i].z - table.points[i - 1].z);
      assert.ok(Math.abs(arc - length) / length < 0.01, `${seg.id} at ${length} m drew ${arc.toFixed(1)} m`);
      assert.ok(Math.hypot(table.points[0].x - nodes[seg.from].x, table.points[0].z - nodes[seg.from].z) < 1e-6);
      assert.ok(Math.hypot(table.points.at(-1)!.x - nodes[seg.to].x, table.points.at(-1)!.z - nodes[seg.to].z) < 1e-6);
    }
  }
});

test('scenario files are validated, not trusted', () => {
  const document = { version: 3, kind: 'cat-track-quarry-scenario', config: defaultConfig };
  assert.deepEqual(parseScenario(JSON.stringify(document)), defaultConfig);
  assert.throws(() => parseScenario(JSON.stringify({ version: 1, kind: 'cat-track-scenario', config: {} })), /earlier single-loop simulator/);
  assert.throws(() => parseScenario(JSON.stringify({ version: 2, kind: 'cat-track-quarry-scenario', config: {} })), /first quarry model/);
  assert.throws(() => parseScenario('{}'), /not a supported/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, trucks: withTrucks(() => ({ face: 'east' as LoaderId })) } })), /North pit or West face/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, trucks: withTrucks(() => ({ id: 'T-01' })) } })), /unique id/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, bufferCapacity: 40 } })), /at least one full 41 t payload/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, rain: [1, 2] } })), /one value for each hour/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, roads: withRoads({ 'narrow-cut': { length: 50 } }) } })), /Narrow cut length must be between/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, roads: withRoads({ 'narrow-cut': { surface: 'ice' as 'rock' } }) } })), /surface must be/);
});

test('decisions are recorded in plain language; site, fleet, and weather changes need a new run', () => {
  const changed = applyConfig(createRun(defaultConfig), config({ roads: withRoads({ 'narrow-cut': { open: false } }), trucks: withTrucks((t) => t.id === 'T-01' ? { face: 'west' } : {}) }));
  assert.match(changed.events.at(-1)!.detail, /Narrow cut: open → closed/);
  assert.match(changed.events.at(-1)!.detail, /T-01 assignment: North pit → West face/);
  const postponed = applyConfig(createRun(defaultConfig), config({ trucks: withTrucks((t) => t.id === 'T-04' ? { serviceAt: null } : {}) }));
  assert.match(postponed.events.at(-1)!.title, /Service rescheduled: T-04/);
  assert.throws(() => applyConfig(createRun(defaultConfig), config({ target: 3000 })), /new run/);
  assert.throws(() => applyConfig(createRun(defaultConfig), config({ rain: [0, 2, 0, 0] })), /new run/);
  assert.ok(diffConfig(defaultConfig, config({ roads: withRoads({ 'ring-east': { surface: 'clay' } }) }))[0].structural);
  assert.ok(diffConfig(defaultConfig, config({ trucks: withTrucks((t) => t.id === 'T-05' ? { model: '745' } : {}) }))[0].structural);
});

test('metrics summarise the job honestly', () => {
  const s = advance(createRun(defaultConfig), 3600);
  const m = metrics(s);
  assert.equal(m.processed, s.crusher.processed);
  assert.ok(m.processRate <= defaultConfig.crusherRate + 1e-6);
  assert.equal(m.target, defaultConfig.target);
  const truckSeconds = Object.values(m.fleetTime).reduce((a, b) => a + b, 0);
  assert.equal(truckSeconds, 3600 * s.trucks.length, 'every truck-second is accounted for exactly once');
  assert.ok(segmentById['narrow-cut'].narrow);
});

test('moving trucks between faces takes effect at each truck’s next dispatch', () => {
  let s = advance(createRun(defaultConfig), 900);
  assert.equal(s.trucks.filter((t) => t.assignment === 'north').length, 3);
  s = applyConfig(s, config({ trucks: withTrucks(() => ({ face: 'west' })) }));
  const cyclesAtChange = new Map(s.trucks.map((t) => [t.id, t.cycles]));
  s = advance(s, 2400);
  for (const t of s.trucks) if (t.cycles > cyclesAtChange.get(t.id)! + 1) assert.equal(t.assignment, 'west', `${t.id} moved to West face after its next dispatch`);
  assert.ok(s.trucks.every((t) => t.assignment === 'west'));
});

const reopen = (s: SimState, patch: Partial<Record<SegmentId, Partial<SimConfig['roads']['narrow-cut']>>>) => applyConfig(s, { ...s.config, roads: withRoads(patch, s.config) });
const cutDirections = (s: SimState) => new Set(s.trucks.filter((t) => isTravelling(t) && t.route![t.leg].seg === 'narrow-cut').map((t) => t.route![t.leg].dir));

test('the single-lane cut admits one direction at a time when stranded trucks resume after a reopening', () => {
  // Independent QA reproduction: close the cut and the south ring at 570 s, wait 1,500 s, reopen only the cut.
  let s = advance(createRun(defaultConfig), 570);
  s = advance(reopen(s, { 'narrow-cut': { open: false }, 'ring-south': { open: false } }), 1500);
  assert.ok(s.trucks.filter((t) => t.wait === 'no-route').length >= 2, 'trucks are stranded on both sides of the cut');
  s = reopen(s, { 'narrow-cut': { open: true } });
  for (let i = 0; i < 1800 && s.status === 'running'; i++) { s = step(s); assertInvariants(s); }
  assert.ok(s.trucks.every((t) => t.wait !== 'no-route'), 'every stranded truck resumed');
  // The same rule holds whenever the closure happens and whichever road reopens first.
  for (let closeAt = 300; closeAt <= 2400; closeAt += 150) {
    for (const order of [['narrow-cut'], ['ring-south', 'narrow-cut']] as SegmentId[][]) {
      let r = advance(createRun(defaultConfig), closeAt);
      r = reopen(r, { 'narrow-cut': { open: false }, 'ring-south': { open: false } });
      for (const seg of order) {
        for (let i = 0; i < 600 && r.status === 'running'; i++) { r = step(r); assert.ok(cutDirections(r).size <= 1, `one direction on the cut at ${r.time} (closed at ${closeAt})`); }
        r = reopen(r, { [seg]: { open: true } });
      }
      for (let i = 0; i < 900 && r.status === 'running'; i++) { r = step(r); assert.ok(cutDirections(r).size <= 1, `one direction on the cut at ${r.time} after reopening (closed at ${closeAt})`); }
    }
  }
});

test('a truck keeps its bay until it pulls clear, and trucks with no work park on the ready line', () => {
  // Independent QA reproduction: one small North pit and nothing at West. Trucks run out of work at the crusher.
  let s = createRun(config({ faces: withFaces({ north: { ore: 100 }, west: { ore: 0, waste: 0 } }) }));
  while (s.status === 'running') {
    s = step(s);
    assertInvariants(s);
    if (s.time === 840) assert.ok(bodyGap(s, s.trucks[1], s.trucks[2]) > 1, 'the trucks QA found sharing one pose are apart');
  }
  assert.equal(s.status, 'exhausted');
  assert.ok(Math.abs(s.crusher.processed + s.crusher.buffer - 100) < 1e-9, 'all 100 t reached the crusher');
});

test('when faces run out without reassignment, trucks drive back to their own places on the ready line', () => {
  let s = createRun(config({ reassign: false, faces: withFaces({ north: { ore: 600 } }) }));
  for (let i = 0; i < 5400; i++) { s = step(s); assertInvariants(s); }
  const parked = s.trucks.filter((t) => t.wait === 'no-material');
  assert.equal(parked.length, 3, 'every North pit truck has stopped for lack of material');
  assert.ok(parked.every((t) => t.node === 'ready' && !t.route && !t.bay), 'they park in their own places, holding no bay');
  assert.ok(s.events.some((e) => e.title === 'North pit face exhausted'));
});

test('blocked exits: a truck that cannot leave waits in its bay, others wait at the entrance, and all resume when a road opens', () => {
  // Close both roads out of the crusher while one truck tips and another is on its way in: the one in the pocket
  // cannot leave, and the one arriving can still reach the entrance.
  let s = createRun(defaultConfig);
  const inbound = (t: SimTruck) => t.phase === 'hauling' && t.destination === 'crusher' && t.route?.[t.leg].seg === 'crusher-approach';
  while (!(s.trucks.some((t) => t.phase === 'unloading' && t.destination === 'crusher') && s.trucks.some(inbound))) s = step(s);
  s = reopen(s, { 'crusher-approach': { open: false }, 'ring-east': { open: false } });
  let stuck = 0, waiting = 0;
  for (let i = 0; i < 1200; i++) {
    s = step(s);
    assertInvariants(s);
    stuck = Math.max(stuck, s.trucks.filter((t) => t.node === 'crusher' && !t.route && t.wait === 'no-route' && t.bay?.node === 'crusher').length);
    waiting = Math.max(waiting, s.trucks.filter((t) => t.phase === 'waiting-unload' && t.destination === 'crusher' && !t.bay).length);
  }
  assert.equal(stuck, 1, 'the truck in the pocket waits there, holding it');
  assert.ok(waiting >= 1, 'loaded trucks wait at the entrance, not in the pocket');
  const received = s.crusher.received;
  s = reopen(s, { 'crusher-approach': { open: true }, 'ring-east': { open: true } });
  for (let i = 0; i < 900; i++) { s = step(s); assertInvariants(s); }
  assert.ok(s.crusher.received > received, 'tipping resumes once a road out opens');
  assert.ok(s.trucks.every((t) => t.wait !== 'no-route'), 'every truck is moving again');

  // Close both face roads: a loaded truck waits loaded in its loading bay and leaves when the road reopens.
  let f = advance(createRun(defaultConfig), 1300);
  f = reopen(f, { 'north-access': { open: false }, 'west-access': { open: false } });
  let loadedInBay: SimTruck | undefined;
  for (let i = 0; i < 900; i++) { f = step(f); assertInvariants(f); loadedInBay ??= f.trucks.find((t) => t.phase === 'hauling' && !t.route && t.payload > 0 && t.bay?.node === t.node); }
  assert.ok(loadedInBay, 'a loaded truck with no road out waits in its loading bay');
  f = reopen(f, { 'north-access': { open: true }, 'west-access': { open: true } });
  for (let i = 0; i < 600; i++) { f = step(f); assertInvariants(f); }
  assert.ok(f.trucks.every((t) => !(t.phase === 'hauling' && !t.route)), 'loaded trucks left once the roads reopened');
});

test('QA moments: trucks waiting at the pit junction and the cut junction stand clear of each other', () => {
  // Independent QA found T-01/T-05 0.4 m apart at 2,790 s (Standard) and T-03/T-04 0.1 m apart at 10,913 s (storm).
  const standard = advance(createRun(defaultConfig), 2790);
  const wet = advance(createRun(storm), 10913);
  for (const s of [standard, wet]) for (let i = 0; i < s.trucks.length; i++) for (let j = i + 1; j < s.trucks.length; j++) {
    assert.ok(bodyGap(s, s.trucks[i], s.trucks[j]) > 0.1, `${s.trucks[i].id}/${s.trucks[j].id} at ${s.time}`);
  }
  // Trucks waiting for the cut stop at the junction's stop lines, not in the junction.
  const z = zones(defaultConfig.roads)['pit-junction'];
  for (const s of [standard, wet]) for (const t of s.trucks.filter((t) => t.wait === 'cut')) {
    const leg = t.route![t.leg];
    assert.ok(s.config.roads[leg.seg].length - t.offset >= (zones(s.config.roads)[legEnd(leg)][leg.seg] ?? 0) - 1e-6, `${t.id} waits at its stop line`);
  }
  assert.ok(Object.values(z).every((d) => d! >= 20));
});

test('all trucks servicing together: two use the service bays, the rest their own ready-line places, never overlapping', () => {
  // Independent QA reproduction: every truck due at 15 min for 15 min.
  let s = createRun(config({ trucks: withTrucks(() => ({ serviceAt: 15, serviceMinutes: 15 })) }));
  let inBays = 0, inPlaces = 0;
  while (s.status === 'running' && s.time < 4000) {
    s = step(s);
    assertInvariants(s);
    const serviced = s.trucks.filter((t) => t.service === 'in');
    inBays = Math.max(inBays, serviced.filter((t) => t.bay?.node === 'ready').length);
    inPlaces = Math.max(inPlaces, serviced.filter((t) => !t.bay).length);
  }
  assert.equal(inBays, 2, 'both service bays were used at once');
  const stall = s.events.find((e) => e.title === 'Operation stalled');
  assert.ok(!stall || stall.detail === 'Every truck is in scheduled service or not yet on shift.', `a fleet-wide service stall says so: ${stall?.detail}`);
  assert.ok(inPlaces >= 1, 'with the bays full, a truck is serviced in its own place');
  const at1500 = advance(createRun(config({ trucks: withTrucks(() => ({ serviceAt: 15, serviceMinutes: 15 })) })), 1500);
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) assert.ok(bodyGap(at1500, at1500.trucks[i], at1500.trucks[j]) > 0.1, `T-0${i + 1}/T-0${j + 1} at 1,500 s`);
});

/** Every road at its posted limit raised to the highest a scenario allows, 50 km/h. */
const at50 = (c: SimConfig): SimConfig => ({ ...c, roads: Object.fromEntries(segments.map((seg) => [seg.id, { ...c.roads[seg.id], speed: 50 }])) as SimConfig['roads'] });
const roadLengths = (pick: (limits: [number, number, number], index: number) => number) => Object.fromEntries(segments.map((seg, i) => [seg.id, { ...defaultConfig.roads[seg.id], length: pick(lengthLimits(seg), i) }])) as SimConfig['roads'];

test('as drawn between seconds too, no two trucks touch: ten trucks, closures, every road length, and 50 km/h', () => {
  const cases: { name: string; config: SimConfig; at?: [number, Partial<Record<SegmentId, Partial<SimConfig['roads']['narrow-cut']>>>][] }[] = [
    { name: 'Standard', config: defaultConfig }, { name: 'storm', config: storm },
    { name: 'ten trucks in the storm', config: { ...cloneConfig(storm), trucks: tenTrucks() } },
    { name: 'shortest roads, ten trucks, 50 km/h', config: at50(config({ roads: roadLengths(([min]) => min), trucks: tenTrucks() })) },
    { name: 'longest roads, ten trucks, 50 km/h', config: at50(config({ roads: roadLengths(([, max]) => max), trucks: tenTrucks() })) },
    { name: 'alternate shortest and longest roads, ten trucks', config: config({ roads: roadLengths(([min, max], i) => i % 2 ? min : max), trucks: tenTrucks() }) },
    { name: 'cut and ring closed then cut reopened', config: config({ trucks: tenTrucks() }), at: [[540, { 'narrow-cut': { open: false }, 'ring-south': { open: false } }], [2040, { 'narrow-cut': { open: true } }]] },
    { name: 'crusher exits closed', config: config({ trucks: tenTrucks() }), at: [[1200, { 'crusher-approach': { open: false }, 'ring-east': { open: false } }], [2400, { 'crusher-approach': { open: true }, 'ring-east': { open: true } }]] },
    // Two trucks following each other off the cut at speed: the second may not enter in the second the first leaves.
    { name: 'face roads closed and reopened, ten trucks, 50 km/h', config: at50(config({ trucks: tenTrucks() })), at: [[900, { 'north-access': { open: false }, 'west-access': { open: false } }], [2100, { 'north-access': { open: true }, 'west-access': { open: true } }]] },
    // Pulling into a ready-line place at speed, past trucks already parked there.
    { name: 'a finite job, ten trucks, 50 km/h', config: at50(config({ trucks: tenTrucks(), reassign: false, faces: withFaces({ north: { ore: 100, waste: 0 }, west: { ore: 0, waste: 0 } }) })) },
    { name: 'cut closed', config: presets.find((p) => p.id === 'cut-closed')!.config },
  ];
  for (const { name, config: start, at } of cases) {
    let s = createRun(start);
    while (s.status === 'running') {
      for (const [time, patch] of at ?? []) if (s.time === time) s = reopen(s, patch);
      const p = s;
      s = step(s);
      assertInvariants(s);
      assertHandover(p, s);
      const worst = closestBetween(p, s);
      assert.ok(worst.gap > 0, `${name}: ${worst.ids} touch at ${worst.at.toFixed(1)} s (${worst.gap.toFixed(2)} m)`);
    }
  }
});

test('QA round 3: the exact ten-truck, shortest-road, 50 km/h scenario never brings drawn trucks together', () => {
  // Independent QA of 0434f38: at 2,739.8 s returning T-06, turning off the cut onto West face access at 45 km/h, was
  // drawn cutting across T-02 waiting at that road's stop line. The exact scenario file, imported and run in full.
  const imported = parseScenario(readFileSync(new URL('./fixtures/collision-0434f38.scenario.json', import.meta.url), 'utf8'));
  let s = createRun(imported), passes = 0;
  const z = zones(imported.roads)['pit-junction'], span = turnSpan('pit-junction', 'narrow-cut', 'west-access', imported.roads);
  const westLength = imported.roads['west-access'].length, cutLength = imported.roads['narrow-cut'].length;
  while (s.status === 'running') {
    const p = s;
    s = step(s);
    assertInvariants(s);
    assertHandover(p, s);
    const worst = closestBetween(p, s, p.time === 2739 ? 0.01 : 0.05);
    assert.ok(worst.gap > 0, `${worst.ids} touch at ${worst.at.toFixed(2)} s (${worst.gap.toFixed(2)} m)`);
    // The situation QA found: a truck turning off the cut onto West face access, another waiting at its stop line.
    const turning = s.trucks.some((t) => { const leg = t.route?.[t.leg]; return !!leg && ((leg.seg === 'narrow-cut' && leg.dir === -1 && t.route![t.leg + 1]?.seg === 'west-access' && t.offset > cutLength - span) || (leg.seg === 'west-access' && leg.dir === -1 && t.route![t.leg - 1]?.seg === 'narrow-cut' && t.offset < span)); });
    const waiting = s.trucks.some((t) => { const leg = t.route?.[t.leg]; return !!leg && leg.seg === 'west-access' && leg.dir === 1 && Math.abs(t.offset - (westLength - z['west-access']!)) < 1e-6 && t.speed === 0; });
    if (turning && waiting) passes += 1;
  }
  assert.ok(passes > 0, 'the run includes trucks turning off the cut past a truck waiting on West face access');
  assert.equal(s.status, 'deadline');
  const balance = materialBalance(s);
  assert.ok(Math.abs(balance.accounted - balance.start) < 1e-6);
});

test('every turn through every junction clears trucks at and beyond its stop lines, and every stand, at any road length', () => {
  const imported = parseScenario(readFileSync(new URL('./fixtures/collision-0434f38.scenario.json', import.meta.url), 'utf8'));
  const stands = [bayStand('crusher', 0), bayStand('waste', 0), bayStand('waste', 1), serviceSlot(0), serviceSlot(1), ...Array.from({ length: 10 }, (_, i) => readySlot(i))].map((st) => outline(st));
  for (const [which, roads] of [['shortest', roadLengths(([min]) => min)], ['default', defaultConfig.roads], ['longest', roadLengths(([, max]) => max)], ['QA scenario', imported.roads]] as const) {
    const z = zones(roads);
    for (const node of Object.keys(nodes) as NodeId[]) {
      const ends = roadsAt[node];
      if (ends.length < 2) continue;
      // Trucks in either lane of every road here, from its stop line out, pitched by their road.
      const waiting = ends.flatMap((seg) => {
        const into = segmentById[seg].to === node ? 1 : -1;
        return Array.from({ length: 31 }, (_, i) => z[node][seg]! + i).flatMap((d) => [true, false].map((inbound) => {
          const grade = legGrade({ seg, dir: (inbound ? into : -into) as 1 | -1 }, roads[seg].length);
          return { where: `${seg} ${d} m ${inbound ? 'in' : 'out'}`, o: outline(lanePose(seg, roads[seg].length, node, d, inbound), 1, 0, Math.atan(grade / 100)) };
        }));
      });
      for (const from of ends) for (const to of ends) if (from !== to) {
        const span = turnSpan(node, from, to, roads);
        assert.ok(span >= TURN && z[node][from]! > span && z[node][to]! > span, `the ${from} → ${to} turn starts inside the ${node} zone (${which})`);
        if (which !== 'longest') assert.ok(turnRadius(node, from, to, roads) >= 4, `${from} → ${to} at ${node} bends no tighter than 4 m (${which})`);
        for (let u = 0; u <= 2 * span + 1e-9; u += 0.25) {
          const pose = turnPose(node, from, to, roads, u), body = outline(pose, 1, 0, Math.atan(pose.grade / 100));
          for (const w of waiting) assert.ok(gapBetween(body, w.o) >= CLEARANCE, `${from} → ${to} at ${node}, ${u} m in, reaches a truck on ${w.where} (${which})`);
          for (const st of stands) assert.ok(gapBetween(body, st) >= CLEARANCE, `${from} → ${to} at ${node} reaches a stand (${which})`);
        }
      }
    }
  }
});

test('a truck is drawn on one continuous path through every junction turn', () => {
  const template = createRun(defaultConfig).trucks[0];
  for (const roads of [roadLengths(([min]) => min), defaultConfig.roads, roadLengths(([, max]) => max)]) {
    const c = config({ roads });
    for (const node of Object.keys(nodes) as NodeId[]) for (const from of roadsAt[node]) for (const to of roadsAt[node]) {
      if (from === to || roadsAt[node].length < 2) continue;
      const route = [{ seg: from, dir: segmentById[from].to === node ? 1 : -1 }, { seg: to, dir: segmentById[to].from === node ? 1 : -1 }] as SimTruck['route'];
      const span = turnSpan(node, from, to, roads), length = roads[from].length;
      const truck = (leg: number, offset: number): SimTruck => ({ ...template, route, leg, offset, node, destination: 'crusher', bay: null, phase: 'returning' });
      const path = [
        ...Array.from({ length: Math.round((span + 4) * 4) + 1 }, (_, i) => truck(0, length - span - 4 + i / 4)),
        ...Array.from({ length: Math.round((span + 4) * 4) + 1 }, (_, i) => truck(1, i / 4)),
      ].map((t) => truckPose(t, c));
      for (let i = 1; i < path.length; i++) {
        const step = Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
        const turn = Math.abs(((path[i].heading - path[i - 1].heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
        assert.ok(step <= 0.3 && turn <= 0.3, `${from} → ${to} at ${node}: ${step.toFixed(2)} m and ${turn.toFixed(2)} rad in a quarter metre`);
      }
    }
  }
});

test('the layout keeps stands, entrances, and manoeuvres clear of each other and of the roads, at any road length', () => {
  const template = createRun(defaultConfig).trucks[0];
  const fake = (patch: Partial<SimTruck>): SimTruck => ({ ...template, route: null, leg: 0, offset: 0, bay: null, destination: null, ...patch });
  for (const which of [0, 1, 'default'] as const) {
    const c = config({ roads: Object.fromEntries(segments.map((seg) => [seg.id, { ...defaultConfig.roads[seg.id], length: which === 'default' ? seg.defaultLength : lengthLimits(seg)[which] }])) as SimConfig['roads'] });
    const z = zones(c.roads);
    const body = (t: SimTruck) => outline(truckPose(t, c), modelOf(t).drawScale);
    // Every stand: each face's loading position, the crusher pocket, both dump bays, both service bays, and ten places.
    const stands = [
      ...(['north', 'west', 'crusher'] as const).map((node) => ({ node, t: fake({ node, bay: { node, slot: 0 } }) })),
      ...[0, 1].map((slot) => ({ node: 'waste' as StandArea, t: fake({ node: 'waste', bay: { node: 'waste', slot } }) })),
      ...[0, 1].map((slot) => ({ node: 'ready' as StandArea, t: fake({ node: 'ready', bay: { node: 'ready', slot } }) })),
      ...Array.from({ length: 10 }, (_, index) => ({ node: 'ready' as StandArea, t: fake({ node: 'ready', index }) })),
    ].map((x) => ({ ...x, o: body(x.t) }));
    const lane = (seg: SegmentId, node: NodeId, d: number, inbound: boolean) => outline(lanePose(seg, c.roads[seg].length, node, d, inbound));
    for (let i = 0; i < stands.length; i++) for (let j = i + 1; j < stands.length; j++) assert.ok(gapBetween(stands[i].o, stands[j].o) >= CLEARANCE, `stands ${i}/${j} (${which})`);
    for (const [i, st] of stands.entries()) {
      // Clear of every lane of every road. Near a dead end, its own road's last metres are the way into its stands.
      for (const seg of segments) for (let d = 0; d <= c.roads[seg.id].length; d += 1) for (const inbound of [true, false]) {
        const end = seg.from;
        const fromStand = st.node === seg.from ? d : st.node === seg.to ? c.roads[seg.id].length - d : Infinity;
        if (roadsAt[st.node].length === 1 && fromStand < z[st.node][seg.id]!) continue;
        assert.ok(gapBetween(st.o, lane(seg.id, end, d, inbound)) >= CLEARANCE, `stand ${i} at ${st.node} and ${seg.id} ${d} m from ${end} (${which})`);
      }
      // Its manoeuvres in from, and out onto, each road: clear of every other stand there and of every entrance there.
      for (const seg of roadsAt[st.node]) {
        const length = c.roads[seg].length, dir = segmentById[seg].to === st.node ? 1 : -1;
        const entrances = roadsAt[st.node].map((other) => lane(other, st.node, z[st.node][other]!, true));
        for (let k = 0; k <= 1; k += 0.05) {
          const inbound = fake({ ...st.t, route: [{ seg, dir }], destination: st.node, offset: length - STAND_BLEND[st.node as StandArea] * (1 - k), phase: 'returning' });
          const outbound = fake({ ...st.t, route: [{ seg, dir: dir === 1 ? -1 : 1 }], destination: 'north', offset: STAND_BLEND[st.node as StandArea] * k, phase: 'returning' });
          for (const m of [body(inbound), body(outbound)]) {
            for (const other of stands) if (other !== st && other.node === st.node) assert.ok(gapBetween(m, other.o) >= 0.2, `manoeuvre at ${st.node} passes stand (${which})`);
            for (const e of entrances) assert.ok(gapBetween(m, e) >= CLEARANCE, `manoeuvre at ${st.node} reaches the entrance (${which})`);
          }
        }
      }
    }
    // Zones never meet on a road: a truck is never in two at once.
    for (const seg of segments) assert.ok(z[seg.from][seg.id]! + z[seg.to][seg.id]! + GAP <= c.roads[seg.id].length, `zones on ${seg.id} (${which})`);
  }
});

test('junction zones follow the road geometry: compact by default, longer for sharp turns and where lengthened roads leave side by side', () => {
  const z = zones(defaultConfig.roads);
  for (const node of ['pit-junction', 'cut-top', 'south-bend'] as const) for (const d of Object.values(z[node])) assert.ok(d! >= 20 && d! <= 36, `${node} zone ${d} m`);
  assert.ok(z['pit-junction']['narrow-cut']! > z['pit-junction']['west-access']!, 'the sharp turn between the cut and North pit access needs more room');
  const lengthened = config({ roads: withRoads({ 'north-access': { length: 440 }, 'narrow-cut': { length: 460 } }) });
  const long = zones(lengthened.roads)['pit-junction'];
  assert.ok(long['north-access']! > 60 && long['narrow-cut']! > 60, 'the two roads run side by side out of the junction');
  let s = createRun({ ...lengthened, rain: storm.rain, weather: storm.weather });
  for (let i = 0; i < 3600; i++) { s = step(s); assertInvariants(s); }
  assert.ok(s.crusher.processed > 0);
});

test('the clearance body contains the drawn truck at every grade, body angle, and wheel turn, and fits it closely', async () => {
  const THREE = await import('three');
  const { BED_PIVOT, buildTruck, WHEEL_RADIUS, WHEELS } = await import('../scene/truckGeometry.ts');
  const parts = buildTruck();
  const points = (g: InstanceType<typeof THREE.BufferGeometry>) => { const p = g.getAttribute('position') as InstanceType<typeof THREE.BufferAttribute>; return Array.from({ length: p.count }, (_, i) => new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i))); };
  const [chassis, lights, wheel, bed, load] = [parts.body, parts.lights, parts.wheel, parts.bed, parts.load].map(points);
  const x = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3();
  // As Fleet draws it at the origin facing +z: pitched by the grade, the body raised about its hinge, the wheels turned.
  const steepest = Math.max(...segments.map((seg) => Math.atan(Math.abs(segmentRise(seg.id)) / lengthLimits(seg)[0])));
  for (const pitch of [-steepest, -steepest / 2, 0, steepest / 2, steepest]) {
    const base = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-pitch, 0, 0, 'YXZ'));
    let front = -Infinity, rear = -Infinity, half = 0;
    const extend = (ps: InstanceType<typeof THREE.Vector3>[], m: InstanceType<typeof THREE.Matrix4>) => { for (const p of ps) { v.copy(p).applyMatrix4(m); front = Math.max(front, v.z); rear = Math.max(rear, -v.z); half = Math.max(half, Math.abs(v.x)); } };
    extend([...chassis, ...lights], base);
    for (let spin = 0; spin < Math.PI * 2; spin += Math.PI / 12) for (const [wx, wz] of WHEELS) extend(wheel, base.clone().multiply(new THREE.Matrix4().makeRotationAxis(x, spin).setPosition(wx, WHEEL_RADIUS, wz)));
    const fixed = { front, rear, half };
    for (let tilt = 0; tilt <= MAX_TILT + 1e-9; tilt += 0.04) {
      ({ front, rear, half } = fixed);
      const raised = base.clone().multiply(new THREE.Matrix4().makeTranslation(BED_PIVOT.x, BED_PIVOT.y, BED_PIVOT.z)).multiply(new THREE.Matrix4().makeRotationAxis(x, -tilt));
      extend(bed, raised);
      for (const fill of [0.05, 1]) extend(load, raised.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(0, 0.25, 3.85), new THREE.Quaternion(), new THREE.Vector3(1, fill, 1))));
      const r = reach(tilt, pitch), where = `pitch ${pitch.toFixed(3)}, body ${tilt.toFixed(2)} rad`;
      assert.ok(front <= r.front && rear <= r.rear && half <= TRUCK_BODY.half + 1e-6, `drawn truck ${front.toFixed(3)} ahead, ${rear.toFixed(3)} behind, ${half.toFixed(3)} across exceeds the body at ${where}`);
      assert.ok(r.front - front < 0.01 && r.rear - rear < 0.01, `body is within a centimetre of the drawn truck at ${where}`);
    }
  }
  // Level, body down: the dimensions the assumptions catalog quotes.
  assert.ok(Math.abs(TRUCK_BODY.front - 6.25) < 0.01 && Math.abs(TRUCK_BODY.rear - 4.8) < 0.01);
  Object.values(parts).forEach((g) => g.dispose());
});

test('fleet changes are compared truck by truck, so swapping two trucks’ models is a change', () => {
  const swapped = config({ trucks: withTrucks((t) => t.id === 'T-02' ? { model: '730' } : t.id === 'T-05' ? { model: '745' } : {}) });
  const diff = diffConfig(defaultConfig, swapped);
  assert.deepEqual(diff.map((d) => [d.label, d.from, d.to, d.structural]), [['T-02 model', 'Cat 745', 'Cat 730', true], ['T-05 model', 'Cat 730', 'Cat 745', true]]);
  assert.throws(() => applyConfig(createRun(defaultConfig), swapped), /new run/);
  const added = diffConfig(defaultConfig, config({ trucks: [...defaultConfig.trucks, { ...defaultConfig.trucks[0], id: 'T-06' }] }));
  assert.ok(added.some((d) => d.label === 'T-06' && d.to === 'Cat 745 at North pit' && d.structural));
  const removed = diffConfig(defaultConfig, config({ trucks: defaultConfig.trucks.filter((t) => t.id !== 'T-03') }));
  assert.ok(removed.some((d) => d.label === 'T-03' && d.to === 'removed' && d.structural));
  const reordered = diffConfig(defaultConfig, config({ trucks: [...defaultConfig.trucks].reverse() }));
  assert.ok(reordered.some((d) => d.key === 'trucks.order' && d.structural));
});
