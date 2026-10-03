import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNote, advance, applyConfig, createRun, gradeRoad, interpolateFrame, markBranch, metrics, step, wrapLerp } from './engine.ts';
import { defaultConfig, limits, normalizeField, presets } from './model.ts';
import type { NumericKey, SimState } from './model.ts';
import { decodeRun, encodeRun, SAMPLE_EVERY, validateStoredRun } from './storage.ts';

function record(config = defaultConfig, seconds = 900, edit?: (state: SimState) => SimState) {
  let state = createRun(config);
  const history = [state];
  for (let i = 0; i < seconds; i++) {
    state = step(state);
    if (edit && i === Math.floor(seconds / 2)) state = edit(state);
    history.push(state);
  }
  return history;
}

test('defaults and presets sit on every field step grid so sliders and inputs agree', () => {
  for (const config of [defaultConfig, ...presets.map((p) => p.config)]) {
    for (const key of Object.keys(limits) as NumericKey[]) assert.equal(normalizeField(key, config[key]), config[key], `${key} = ${config[key]}`);
  }
});

test('typed values are clamped and snapped only when committed', () => {
  assert.equal(normalizeField('roadLength', 1), 400);
  assert.equal(normalizeField('roadLength', 1234), 1250);
  assert.equal(normalizeField('rainfall', 12.6), 13);
  assert.equal(normalizeField('drainage', 62), 60);
  assert.equal(normalizeField('loaderRate', 99999), 900);
  assert.equal(normalizeField('grade', NaN), 0);
});

test('notes pinned to an earlier moment stay chronological with unique ids', () => {
  let state = advance(createRun(defaultConfig), 600);
  state = addNote(state, 'Live observation');
  state = addNote(state, 'Spotted ruts at the east bend', 120);
  const times = state.events.map((e) => e.time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.equal(state.events.find((e) => e.detail.includes('ruts'))?.time, 120);
  assert.equal(new Set(state.events.map((e) => e.id)).size, state.events.length);
  assert.equal(addNote(state, 'future', 99999).events.at(-1)?.time, state.time);
});

test('condition changes are described in plain language', () => {
  const changed = applyConfig(createRun(defaultConfig), { ...defaultConfig, rainfall: 25, surface: 'clay' });
  assert.match(changed.events.at(-1)!.detail, /Rainfall: 0 mm\/hr → 25 mm\/hr/);
  assert.match(changed.events.at(-1)!.detail, /Road surface: gravel → clay/);
});

test('branching records how much later history was replaced', () => {
  const branched = markBranch(advance(createRun(defaultConfig), 300), 420);
  assert.equal(branched.events.at(-1)?.title, 'Branched from recorded history');
  assert.match(branched.events.at(-1)!.detail, /7:00 of later history/);
});

test('machine positions interpolate forward across the loader seam', () => {
  assert.equal(wrapLerp(786, 0, 0.5, 800), 793);
  assert.equal(wrapLerp(100, 120, 0.25, 800), 105);
  assert.equal(wrapLerp(790, 4, 1, 800), 4);
  const a = advance(createRun(defaultConfig), 100), b = advance(a, 5);
  const middle = interpolateFrame(a, b, 102.5);
  assert.equal(middle.time, 102);
  assert.equal(middle.delivered, a.delivered);
  middle.trucks.forEach((truck, i) => assert.ok(truck.distance >= 0 && truck.distance < defaultConfig.roadLength, `truck ${i}`));
});

test('saved memories round-trip exact telemetry, reach the final second, and keep the full delivery ledger', () => {
  const history = record(defaultConfig, 1237, (state) => addNote(gradeRoad(state), 'Graded after rain'));
  const end = history.at(-1)!;
  const stored = encodeRun(history, end.events, 'Baseline');
  const run = decodeRun(stored);
  assert.equal(run.frames.at(-1)!.time, 1237, 'final, non-multiple-of-five second is kept');
  assert.ok(run.frames.every((frame, i) => i === run.frames.length - 1 || frame.time % SAMPLE_EVERY === 0));
  assert.equal(stored.ledger.reduce((sum, [, tonnes]) => sum + tonnes, 0), end.delivered);
  for (const frame of run.frames) {
    const original = history[frame.time];
    assert.equal(metrics(frame).production, metrics(original).production, `production at ${frame.time}`);
    assert.equal(frame.delivered, original.delivered);
    frame.trucks.forEach((truck, i) => {
      assert.equal(truck.phase, original.trucks[i].phase);
      assert.ok(Math.abs(truck.distance - original.trucks[i].distance) < 0.01);
    });
  }
  assert.equal(stored.configs.length, 2, 'only distinct configurations are stored');
  assert.equal(stored.summary.notes, 1);
  assert.equal(stored.summary.interventions, 1);
  assert.deepEqual(validateStoredRun(JSON.parse(JSON.stringify(stored))), stored);
});

test('a full one-hour, ten-truck memory stays small enough to keep several on one device', () => {
  const history = record({ ...defaultConfig, fleetSize: 10, roadLength: 1600, loaderRate: 900 }, 3600);
  const bytes = JSON.stringify(encodeRun(history, history.at(-1)!.events, 'Large fleet')).length;
  assert.ok(bytes < 450_000, `${bytes} bytes`);
});

test('stored memories from untrusted browser storage are validated strictly', () => {
  const history = record(defaultConfig, 200);
  const valid = JSON.parse(JSON.stringify(encodeRun(history, history.at(-1)!.events, 'Valid')));
  const broken = (mutate: (run: typeof valid) => void) => { const copy = structuredClone(valid); mutate(copy); return validateStoredRun(copy); };
  assert.ok(validateStoredRun(valid));
  assert.equal(validateStoredRun(null), null);
  assert.equal(validateStoredRun('[]'), null);
  assert.equal(broken((r) => { r.version = 2; }), null);
  assert.equal(broken((r) => { r.name = ''; }), null);
  assert.equal(broken((r) => { r.frames[3].pop(); }), null);
  assert.equal(broken((r) => { r.frames[3][7] = 99999; }), null);
  assert.equal(broken((r) => { r.frames[3][6] = 17; }), null);
  assert.equal(broken((r) => { r.frames[3][2] = null; }), null);
  assert.equal(broken((r) => { r.frames[4][0] = r.frames[3][0]; }), null);
  assert.equal(broken((r) => { r.frames[0][1] = 5; }), null);
  assert.equal(broken((r) => { r.configs[0].rainfall = 500; }), null);
  assert.equal(broken((r) => { r.events[0].kind = 'prediction'; }), null);
  assert.equal(broken((r) => { delete r.summary.delivered; }), null);
  assert.equal(broken((r) => { r.ledger.push(['x', 1]); }), null);
});
