import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNote, advance, applyConfig, createRun, GAP, gradeRoad, isTravelling, materialBalance, metrics, step } from './engine.ts';
import { defaultConfig, defaultRoads, diffConfig, presets, shiftSeconds } from './model.ts';
import type { SimConfig, SimState } from './model.ts';
import { findRoute, lengthLimits, nodes, segmentById, segments, segmentTable } from './site.ts';
import { parseScenario } from './storage.ts';

const config = (patch: Partial<SimConfig> = {}): SimConfig => ({ ...defaultConfig, roads: defaultRoads(), ...patch });
const withRoads = (patch: Partial<Record<keyof SimConfig['roads'], Partial<SimConfig['roads']['narrow-cut']>>>) => {
  const roads = defaultRoads();
  for (const [id, value] of Object.entries(patch)) Object.assign(roads[id as keyof typeof roads], value);
  return roads;
};
const finish = (state: SimState) => { let s = state; while (s.status === 'running') s = step(s); return s; };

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
    assert.ok(t.payload >= -1e-9 && t.payload <= c.payload + 1e-9, `payload ${t.id}`);
    if (t.route && t.route[t.leg]) assert.ok(t.offset >= -1e-9 && t.offset <= c.roads[t.route[t.leg].seg].length + 1e-6, `offset ${t.id}`);
  }
  const onCut = s.trucks.filter((t) => isTravelling(t) && t.route![t.leg].seg === 'narrow-cut');
  assert.ok(new Set(onCut.map((t) => t.route![t.leg].dir)).size <= 1, `narrow cut is one direction at a time at ${s.time}`);
  const groups = new Map<string, number[]>();
  for (const t of s.trucks) if (t.route && t.route[t.leg] && t.phase !== 'unassigned') {
    const key = `${t.route[t.leg].seg}:${t.route[t.leg].dir}`;
    groups.set(key, [...(groups.get(key) ?? []), t.offset]);
  }
  for (const [key, offsets] of groups) {
    offsets.sort((a, b) => a - b);
    for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] - offsets[i - 1] >= GAP - 1e-6, `following distance on ${key} at ${s.time}`);
  }
}

test('every preset keeps every invariant each second and reaches a meaningful outcome', () => {
  for (const preset of presets) {
    let s = createRun(preset.config);
    while (s.status === 'running') { s = step(s); assertInvariants(s); }
    assert.ok(['complete', 'deadline', 'exhausted'].includes(s.status), preset.id);
    assert.ok(s.events.some((e) => /target reached|Shift ended|exhausted/i.test(e.title)), `${preset.id} records its outcome`);
  }
});

test('identical settings and actions generate identical outcomes', () => {
  const run = () => finish(advance(applyConfig(advance(createRun(defaultConfig), 1800), config({ roads: withRoads({ 'narrow-cut': { open: false } }) })), 600));
  assert.deepEqual(run(), run());
});

test('stepping never mutates recorded snapshots', () => {
  const initial = createRun(defaultConfig);
  const copy = structuredClone(initial);
  const later = advance(initial, 900);
  addNote(gradeRoad(later), 'Checked the cut');
  assert.deepEqual(initial, copy);
  assert.notEqual(later.trucks, initial.trucks);
});

test('a delivery to the crusher is not instant processed output', () => {
  let s = createRun(defaultConfig);
  while (s.crusher.received === 0) s = step(s);
  assert.ok(s.crusher.processed < s.crusher.received, 'processed lags delivered');
  assert.ok(s.crusher.buffer > 0);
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
  const small = config({ northOre: 300, northWaste: 0 });
  let s = createRun(small);
  let exhaustedAt = -1;
  while (s.status === 'running') {
    s = step(s);
    if (s.loaders.north.exhausted && exhaustedAt < 0) exhaustedAt = s.time;
    if (exhaustedAt >= 0) assert.equal(s.loaders.north.ore + s.loaders.north.reserved, 0);
  }
  assert.ok(exhaustedAt > 0);
  assert.ok(s.events.some((e) => e.title === 'North pit face exhausted'));
  assert.ok(s.trucks.every((t) => t.assignment === 'west' || t.cycles > 0));
  const stuck = advance(createRun(config({ northOre: 300, northWaste: 0, reassign: false })), 3600);
  assert.ok(stuck.trucks.some((t) => t.wait === 'no-material'), 'without reassignment, trucks wait for an assignment');
});

test('runs end at the target, the shift deadline, or when material runs out', () => {
  const complete = finish(createRun(config({ target: 1000 })));
  assert.equal(complete.status, 'complete');
  assert.ok(complete.crusher.processed >= 1000);
  const deadline = finish(createRun(config({ shiftHours: 1 })));
  assert.equal(deadline.status, 'deadline');
  assert.equal(deadline.time, shiftSeconds(deadline.config));
  const exhausted = finish(createRun(config({ northOre: 300, westOre: 300, northWaste: 0, westWaste: 0, target: 5000 })));
  assert.equal(exhausted.status, 'exhausted');
  assert.ok(Math.abs(exhausted.crusher.processed - 600) < 1e-6, 'every tonne of ore was processed and nothing more');
});

test('adding trucks cannot raise processing above crusher capacity', () => {
  const many = finish(createRun(config({ fleetSize: 10, northTrucks: 5, crusherRate: 500, target: 20000, northOre: 20000, westOre: 20000, shiftHours: 2 })));
  assert.ok(many.crusher.processed <= 500 * 2 + 1e-6);
  assert.ok(many.crusher.processed > 900, 'the crusher is kept busy');
});

test('loaders strip unsuitable material to the waste dump before ore', () => {
  let s = createRun(defaultConfig);
  let firstWestOre = -1, wasteDoneAt = -1;
  while (s.time < 6000 && s.status === 'running') {
    s = step(s);
    const west = s.trucks.find((t) => t.phase === 'loading' && t.destination === 'west');
    if (west?.material === 'ore' && firstWestOre < 0) firstWestOre = s.time;
    if (s.loaders.west.waste === 0 && wasteDoneAt < 0) wasteDoneAt = s.time;
  }
  assert.ok(wasteDoneAt > 0 && firstWestOre >= wasteDoneAt);
  assert.ok(s.wasteReceived > 0);
});

test('routing picks the fastest open route and honours the avoid-cut rule', () => {
  const roads = defaultRoads();
  assert.deepEqual(findRoute('pit-junction', 'crusher', roads, false)?.map((l) => l.seg), ['narrow-cut', 'crusher-approach']);
  assert.deepEqual(findRoute('pit-junction', 'crusher', roads, true)?.map((l) => l.seg), ['ring-south', 'ring-east']);
  roads['narrow-cut'].open = false;
  roads['ring-south'].open = false;
  assert.equal(findRoute('pit-junction', 'crusher', roads, false), null);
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
  const document = { version: 2, kind: 'cat-track-quarry-scenario', config: defaultConfig };
  assert.deepEqual(parseScenario(JSON.stringify(document)), defaultConfig);
  assert.throws(() => parseScenario(JSON.stringify({ version: 1, kind: 'cat-track-scenario', config: {} })), /earlier single-loop simulator/);
  assert.throws(() => parseScenario('{}'), /not a supported/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, northTrucks: 7 } })), /cannot exceed/);
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, bufferCapacity: 20, payload: 30 } })), /between|at least one full payload/);
  const roads = defaultRoads(); roads['narrow-cut'].length = 50;
  assert.throws(() => parseScenario(JSON.stringify({ ...document, config: { ...defaultConfig, roads } })), /Narrow cut length must be between/);
});

test('condition changes are recorded in plain language and job changes need a new run', () => {
  const changed = applyConfig(createRun(defaultConfig), config({ roads: withRoads({ 'narrow-cut': { open: false } }), northTrucks: 2 }));
  assert.match(changed.events.at(-1)!.detail, /Narrow cut: open → closed/);
  assert.match(changed.events.at(-1)!.detail, /Trucks on North pit: 3 trucks → 2 trucks/);
  assert.throws(() => applyConfig(createRun(defaultConfig), config({ target: 3000 })), /new run/);
  assert.ok(diffConfig(defaultConfig, config({ roads: withRoads({ 'ring-east': { length: 600 } }) }))[0].structural);
});

test('metrics summarise the job honestly', () => {
  const s = advance(createRun(defaultConfig), 3600);
  const m = metrics(s);
  assert.equal(m.processed, s.crusher.processed);
  assert.ok(m.processRate <= defaultConfig.crusherRate + 1e-6);
  assert.equal(m.target, defaultConfig.target);
  assert.ok(segmentById['narrow-cut'].narrow);
});

test('moving trucks between faces takes effect at each truck’s next dispatch', () => {
  let s = advance(createRun(defaultConfig), 900);
  const loadingNorth = s.trucks.filter((t) => t.assignment === 'north').length;
  assert.equal(loadingNorth, 3);
  s = applyConfig(s, config({ northTrucks: 0 }));
  const cyclesAtChange = new Map(s.trucks.map((t) => [t.id, t.cycles]));
  s = advance(s, 2400);
  for (const t of s.trucks) if (t.cycles > cyclesAtChange.get(t.id)! + 1) assert.equal(t.assignment, 'west', `${t.id} moved to West face after its next dispatch`);
  assert.ok(s.trucks.every((t) => t.assignment === 'west'));
});
