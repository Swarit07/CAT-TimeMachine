import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNote, advance, createRun, step } from './engine.ts';
import { cloneConfig, defaultConfig, EVENT_LIMITS, faceLimits, issueLimits, limits, normalizeField, normalizeValue, presets, rainLimits, roadLimits, truckLimits } from './model.ts';
import type { FaceKey, NumericKey, RoadKey, SimConfig } from './model.ts';
import { applyAction, branchRecording, recordAction, recordStep, replay, startRecording, stateAt } from './recording.ts';
import type { Recording } from './recording.ts';
import { lengthLimits, segments } from './site.ts';
import { decodeRun, encodeRun, loadRuns, persistRuns, StorageError, validateStoredRun } from './storage.ts';

const closedCut = (): SimConfig => { const c = cloneConfig(defaultConfig); c.roads['narrow-cut'].open = false; return c; };
const onGrid = (range: [number, number, number], value: number, label: string) => assert.equal(normalizeValue(range, value), value, `${label} = ${value}`);

function liveRun(seconds: number, actions: [number, (rec: Recording) => void][] = []) {
  const rec = startRecording(defaultConfig);
  const due = [...actions];
  while (rec.end.time < seconds && rec.end.status === 'running') {
    recordStep(rec);
    while (due.length && due[0][0] === rec.end.time) due.shift()![1](rec);
  }
  return rec;
}

test('defaults and presets sit on every field step grid so sliders and inputs agree', () => {
  for (const c of [defaultConfig, ...presets.map((p) => p.config)]) {
    for (const key of Object.keys(limits) as NumericKey[]) assert.equal(normalizeField(key, c[key]), c[key], `${key} = ${c[key]}`);
    for (const id of ['north', 'west'] as const) for (const key of Object.keys(faceLimits) as FaceKey[]) onGrid(faceLimits[key], c.faces[id][key], `${id}.${key}`);
    for (const t of c.trucks) { onGrid(truckLimits.availableFrom, t.availableFrom, `${t.id} start`); onGrid(truckLimits.serviceMinutes, t.serviceMinutes, `${t.id} service`); if (t.serviceAt !== null) onGrid(truckLimits.serviceAt, t.serviceAt, `${t.id} service time`); }
    for (const r of c.rain) onGrid(rainLimits, r, 'rain');
    if (c.issue) onGrid(issueLimits, c.issue.at, 'issue time');
    for (const seg of segments) {
      const [min, max, step] = lengthLimits(seg);
      const road = c.roads[seg.id];
      assert.ok(road.length >= min && road.length <= max && (road.length - min) % step === 0, `${seg.id} length ${road.length}`);
      for (const key of Object.keys(roadLimits) as RoadKey[]) onGrid(roadLimits[key], road[key], `${seg.id}.${key}`);
    }
  }
});

test('typed values are clamped and snapped only when committed', () => {
  assert.equal(normalizeField('target', 1), 100);
  assert.equal(normalizeField('target', 2830), 2850);
  assert.equal(normalizeField('oreDensity', 1.62), 1.6);
  assert.equal(normalizeField('tipSpot', 23), 25);
  assert.equal(normalizeField('crusherRate', 99999), 2000);
  assert.equal(normalizeField('seed', NaN), 1);
  assert.equal(normalizeValue(rainLimits, 5.14), 5.1);
});

test('the recording reconstructs any second exactly, including after actions', () => {
  const rec = liveRun(2400, [[700, (r) => { recordAction(r, { kind: 'config', at: 700, config: closedCut() }); }], [1301, (r) => { recordAction(r, { kind: 'grade', at: 1301, segment: 'ring-south' }); }]]);
  let straight = createRun(defaultConfig);
  for (let t = 1; t <= 2400; t++) {
    straight = step(straight);
    if (t === 700) straight = applyAction(straight, { kind: 'config', at: 700, config: closedCut() });
    if (t === 1301) straight = applyAction(straight, { kind: 'grade', at: 1301, segment: 'ring-south' });
    if (t % 97 === 0 || t === 700 || t === 1301) assert.deepEqual(stateAt(rec, t), straight, `second ${t}`);
  }
});

test('replaying the saved actions reproduces the live run, independent of how fast it was played', () => {
  const live = liveRun(3000, [[900, (r) => { recordAction(r, { kind: 'config', at: 900, config: closedCut() }); }], [1500, (r) => { recordAction(r, { kind: 'note', at: 1500, pinned: 1200, text: 'Ring road is slower but steady' }); }]]);
  const rebuilt = replay(live.config, live.actions, live.end.time);
  assert.deepEqual(rebuilt.end, live.end);
});

test('branching keeps earlier history, drops the later path, and carries notes pinned before the branch', () => {
  const rec = liveRun(3000, [[2500, (r) => { recordAction(r, { kind: 'note', at: 2500, pinned: 600, text: 'Queue formed at the cut' }); recordAction(r, { kind: 'note', at: 2500, pinned: 2400, text: 'Later observation' }); }]]);
  const before = stateAt(rec, 1000);
  const branch = branchRecording(rec, 1000);
  assert.equal(branch.end.time, 1000);
  assert.deepEqual(stateAt(branch, 700).trucks, stateAt(rec, 700).trucks);
  assert.equal(branch.end.crusher.processed, before.crusher.processed);
  assert.ok(branch.end.events.some((e) => e.detail === 'Queue formed at the cut' && e.time === 600));
  assert.ok(!branch.end.events.some((e) => e.detail === 'Later observation'));
  assert.equal(branch.end.events.at(-1)!.title, 'Branched from recorded history');
  assert.ok(branch.actions.every((a) => a.at <= 1000));
});

test('saved memories are small, round-trip exactly, and reach the final second', () => {
  const rec = liveRun(4 * 3600, [[1800, (r) => { recordAction(r, { kind: 'config', at: 1800, config: closedCut() }); }]]);
  const stored = encodeRun(rec, 'Cut closed at 7:30');
  assert.ok(JSON.stringify(stored).length < 60_000, `${JSON.stringify(stored).length} bytes`);
  const decoded = decodeRun(JSON.parse(JSON.stringify(stored)));
  assert.equal(decoded.replayable, true);
  assert.equal(decoded.mismatch, false);
  assert.equal(decoded.recording.end.time, rec.end.time);
  assert.equal(stored.series.at(-1)![0], rec.end.time);
  assert.deepEqual(validateStoredRun(JSON.parse(JSON.stringify(stored))), stored);
});

test('memories from another engine version are kept but not replayed', () => {
  const stored = encodeRun(liveRun(600), 'Old');
  const decoded = decodeRun({ ...stored, engine: stored.engine + 1 });
  assert.equal(decoded.replayable, false);
});

test('stored memories from untrusted browser storage are validated strictly', () => {
  const valid = JSON.parse(JSON.stringify(encodeRun(liveRun(900, [[300, (r) => { recordAction(r, { kind: 'grade', at: 300, segment: 'narrow-cut' }); }]]), 'Valid')));
  const broken = (mutate: (run: typeof valid) => void) => { const copy = structuredClone(valid); mutate(copy); return validateStoredRun(copy); };
  assert.ok(validateStoredRun(valid));
  assert.equal(validateStoredRun(null), null);
  assert.equal(broken((r) => { r.version = 4; }), null);
  assert.equal(broken((r) => { r.name = ''; }), null);
  assert.equal(broken((r) => { r.config.target = -5; }), null);
  assert.equal(broken((r) => { r.actions.push({ kind: 'grade', at: 10, segment: 'narrow-cut' }); }), null, 'actions out of order');
  assert.equal(broken((r) => { r.actions.push({ kind: 'grade', at: 900, segment: 'ski-slope' }); }), null, 'unknown road');
  assert.equal(broken((r) => { r.actions.push({ kind: 'launch', at: 900 }); }), null, 'unknown action');
  assert.equal(broken((r) => { r.actions.push({ kind: 'note', at: 900, pinned: 950, text: 'future' }); }), null, 'note pinned after it was written');
  assert.equal(broken((r) => { r.events[0].kind = 'prediction'; }), null);
  assert.equal(broken((r) => { delete r.summary.processed; }), null);
  assert.equal(broken((r) => { r.series.push([1, 2]); }), null);
});

test('notes pinned to an earlier moment stay chronological with unique ids', () => {
  let s = advance(createRun(defaultConfig), 900);
  s = addNote(s, 'Live observation');
  s = addNote(s, 'Spotted ruts on the ring road', 120);
  const times = s.events.map((e) => e.time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.equal(s.events.find((e) => e.detail.includes('ruts'))?.time, 120);
  assert.equal(new Set(s.events.map((e) => e.id)).size, s.events.length);
});

/** A throwaway browser storage for save-and-reload tests. */
function withStorage(run: (values: Map<string, string>) => void) {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, String(v)); } } });
  try { run(values); } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
}

test('a memory with many live changes at once survives save, reload, and an exact replay', () => {
  // Independent QA reproduction: every road closed and at 50 km/h, both faces and the crusher edited in one live change.
  const rec = startRecording(defaultConfig);
  recordStep(rec);
  const edited = cloneConfig(defaultConfig);
  for (const road of Object.values(edited.roads)) { road.speed = 50; road.open = false; }
  for (const face of Object.values(edited.faces)) { face.bucket = 12; face.fill = 110; face.passSeconds = 60; face.spotSeconds = 120; }
  edited.crusherRate = 2000;
  edited.tipSpot = 90;
  recordAction(rec, { kind: 'config', at: rec.end.time, config: edited });
  for (let i = 0; i < 600; i++) recordStep(rec);
  const detail = rec.end.events.find((e) => e.kind === 'intervention')!.detail;
  assert.ok(detail.length <= EVENT_LIMITS.detail, `${detail.length} characters`);
  assert.match(detail, /Crusher capacity: 900 t\/hr → 2,000 t\/hr .* and \d+ more changes$/);
  withStorage(() => {
    const stored = encodeRun(rec, 'All live changes');
    assert.equal(persistRuns([stored]).length, 1);
    const reloaded = loadRuns();
    assert.equal(reloaded.length, 1, 'the memory is still there after a reload');
    const decoded = decodeRun(reloaded[0]);
    assert.equal(decoded.replayable, true);
    assert.equal(decoded.mismatch, false);
    assert.deepEqual(decoded.recording.end, rec.end, 'the replay rebuilds the saved run exactly');
  });
});

test('memories saved before the event limit are kept, with over-long text shortened, never dropped', () => {
  withStorage((values) => {
    const stored = JSON.parse(JSON.stringify(encodeRun(liveRun(300), 'Saved by checkpoint 2')));
    stored.engine = 3;
    stored.events.push({ id: 'event:99', time: 1, kind: 'intervention', title: 'Operating decision changed', detail: 'x'.repeat(1028) });
    values.set('cat-track:runs:v5', JSON.stringify([stored]));
    const [kept] = loadRuns();
    assert.ok(kept, 'the earlier memory is still listed');
    assert.equal(kept.id, stored.id);
    const long = kept.events.find((e) => e.id === 'event:99')!;
    assert.equal(long.detail.length, EVENT_LIMITS.detail);
    assert.ok(long.detail.endsWith('…'));
    assert.equal(decodeRun(kept).replayable, false, 'a memory from an earlier engine is shown from its saved summary');
  });
});

test('saving refuses anything the reader would reject, so a successful save always reloads', () => {
  withStorage((values) => {
    const good = encodeRun(liveRun(300), 'Good');
    persistRuns([good]);
    const before = values.get('cat-track:runs:v5');
    const tooMany = { ...good, id: 'other', actions: Array.from({ length: 2001 }, (_, i) => ({ kind: 'note' as const, at: i, pinned: i, text: 'n' })) };
    assert.throws(() => persistRuns([tooMany, good]), StorageError);
    assert.equal(values.get('cat-track:runs:v5'), before, 'nothing was written');
    assert.equal(loadRuns().length, 1);
  });
});
