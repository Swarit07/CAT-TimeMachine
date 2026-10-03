import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNote, advance, applyConfig, createRun, effectiveSpeed, gradeRoad, metrics, sampleFrame, step } from './engine.ts';
import { defaultConfig, MAX_SECONDS, presets, requiresRestart, validateConfig } from './model.ts';
import { routePoint } from './route.ts';
import { parseScenario } from './storage.ts';

test('identical settings and actions generate identical recorded outcomes', () => {
  const run = () => advance(applyConfig(advance(createRun(defaultConfig), 600), { ...defaultConfig, rainfall: 30 }), 600);
  assert.deepEqual(run(), run());
});

test('stepping and interventions preserve earlier snapshots', () => {
  const initial = createRun(defaultConfig);
  const copy = structuredClone(initial);
  const later = advance(initial, 300);
  addNote(gradeRoad(later), 'Road inspected');
  assert.deepEqual(initial, copy);
  assert.notEqual(later.trucks, initial.trucks);
});

test('every preset completes deliveries and respects physical bounds for an hour', () => {
  for (const config of [...presets.map((preset) => preset.config), { ...defaultConfig, fleetSize: 10, roadLength: 400, loaderRate: 900, dumpTime: 120 }]) {
    let state = createRun(config);
    for (let second = 0; second < MAX_SECONDS; second++) {
      state = step(state);
      assert.ok(state.wetness >= 0 && state.wetness <= 1);
      assert.ok(state.trucks.filter((truck) => truck.phase === 'loading').length <= 1);
      assert.ok(state.trucks.filter((truck) => truck.phase === 'dumping').length <= 1);
      for (const truck of state.trucks) {
        assert.ok(truck.payload >= 0 && truck.payload <= config.truckCapacity);
        assert.ok(truck.distance >= 0 && truck.distance < config.roadLength);
        assert.ok(Number.isFinite(truck.speed) && truck.speed >= 0);
      }
      const positions = state.trucks.map((truck) => truck.distance).sort((a, b) => a - b);
      for (let i = 1; i < positions.length; i++) assert.ok(positions[i] - positions[i - 1] >= 13.9, `Trucks overlap at second ${second + 1}`);
      assert.equal(state.delivered, metrics(state).totalCycles * config.truckCapacity);
    }
    assert.ok(state.delivered > 0, config.name);
    assert.ok(metrics(state).utilization <= 100);
  }
});

test('throughput is based on completed unloads and a rolling ten-minute ledger', () => {
  assert.equal(metrics(advance(createRun(defaultConfig), 10)).production, 0);
  const end = advance(createRun(defaultConfig), 1200);
  assert.ok(end.delivered > 0);
  assert.equal(metrics(end).production, end.deliveries.reduce((sum, delivery) => sum + delivery.tonnes, 0) * 6);
  assert.ok(end.deliveries.every((delivery) => delivery.time > end.time - 600));
});

test('rain on clay increases wetness and reduces modeled haul speed', () => {
  const dry = advance(createRun({ ...defaultConfig, surface: 'clay' }), 1200);
  const wet = advance(createRun({ ...defaultConfig, surface: 'clay', rainfall: 40, drainage: 5 }), 1200);
  assert.ok(wet.wetness > dry.wetness);
  assert.ok(effectiveSpeed(wet) < effectiveSpeed(dry));
  assert.ok(wet.events.some((event) => event.kind === 'environment'));
});

test('structural changes require restart while weather can change in a run', () => {
  const initial = createRun(defaultConfig);
  assert.equal(requiresRestart(defaultConfig, { ...defaultConfig, fleetSize: 6 }), true);
  assert.throws(() => applyConfig(initial, { ...defaultConfig, fleetSize: 6 }), /new run/);
  const changed = applyConfig(initial, { ...defaultConfig, rainfall: 25 });
  assert.equal(changed.config.rainfall, 25);
  assert.equal(changed.events.at(-1)?.kind, 'intervention');
});

test('road treatment cannot worsen an already smooth dry road', () => {
  const initial = { ...createRun({ ...defaultConfig, roughness: 0 }), wetness: 0 };
  const treated = gradeRoad(initial);
  assert.equal(treated.config.roughness, 0);
  assert.equal(treated.wetness, 0);
});

test('bounded human observations retain unique event identities', () => {
  let state = createRun(defaultConfig);
  for (let i = 0; i < 200; i++) state = addNote(state, `Observation ${i}`);
  assert.equal(state.events.length, 160);
  assert.equal(new Set(state.events.map((event) => event.id)).size, 160);
  assert.equal(addNote(state, '   '), state);
  assert.equal(addNote(state, 'x'.repeat(500)).events.at(-1)?.detail.length, 400);
});

test('recorded history can be scrubbed backwards without resimulation', () => {
  const first = createRun(defaultConfig);
  const middle = advance(first, 120);
  const last = advance(middle, 120);
  const frames = [first, middle, last];
  assert.equal(sampleFrame(frames, 999), last);
  assert.equal(sampleFrame(frames, 121), middle);
  assert.equal(sampleFrame(frames, -10), first);
  assert.equal(sampleFrame(frames, NaN), first);
  assert.equal(step(advance(first, MAX_SECONDS + 100)).time, MAX_SECONDS);
});

test('scenario import validates configuration rather than trusting JSON', () => {
  const document = { version: 1, kind: 'cat-track-scenario', config: defaultConfig };
  assert.deepEqual(parseScenario(JSON.stringify(document)), defaultConfig);
  assert.throws(() => parseScenario('{}'), /not a supported/);
  assert.throws(() => validateConfig({ ...defaultConfig, fleetSize: 2.5 }), /whole number/);
  assert.throws(() => validateConfig({ ...defaultConfig, rainfall: 1000 }), /between/);
  assert.throws(() => validateConfig({ ...defaultConfig, roadLength: NaN }), /between/);
});

test('the 3D route closes and maintains approximately equal physical step distance', () => {
  for (const length of [400, 800, 1600]) {
    assert.deepEqual(routePoint(0, length), routePoint(length, length));
    for (let distance = 0; distance < length; distance += 5) {
      const first = routePoint(distance, length), next = routePoint(distance + 1, length);
      assert.ok(Math.abs(Math.hypot(next.x - first.x, next.z - first.z) - 1) < .02);
    }
  }
});
