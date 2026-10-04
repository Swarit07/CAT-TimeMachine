import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interpret, routeImpact, siteChip, siteReport, SITES } from './assistant.ts';
import type { Context } from './assistant.ts';
import { applyConfig } from './engine.ts';
import { exampleHistory } from './episodes.ts';
import { cloneConfig, defaultConfig, presets, requiresRestart, validateConfig } from './model.ts';
import { recordStep, startRecording } from './recording.ts';
import { parseShiftLog, reconstructShift } from './shiftlog.ts';
import { decodeRun } from './storage.ts';

function liveAt(seconds: number, config = defaultConfig) {
  const rec = startRecording(cloneConfig(config));
  while (rec.end.time < seconds) recordStep(rec);
  return rec.end;
}
const ctx = (patch: Partial<Context> = {}): Context => { const live = patch.live ?? liveAt(600); return { live, viewing: live, mode: 'live', stored: [], linkedId: null, ...patch }; };

test('a protest closes the road as a recorded decision, says how the haul re-routes, and can be cleared', () => {
  const c = ctx();
  const reply = interpret('Protesters are blocking the north pit access', c);
  const apply = reply.steps.find((s) => s.kind === 'apply');
  assert.ok(apply && apply.kind === 'apply');
  assert.equal(apply.config.roads['north-access'].open, false);
  assert.deepEqual(apply.config.protests, ['north-access']);
  assert.ok(!requiresRestart(c.live.config, apply.config), 'a sit-in changes the live run, not the job');
  assert.match(reply.text, /North pit → crusher: cut off/);
  assert.ok(reply.steps.some((s) => s.kind === 'focus' && s.target.kind === 'segment' && s.target.id === 'north-access'));
  // The engine records it with its own event title.
  const after = applyConfig(c.live, apply.config);
  assert.equal(after.events.at(-1)!.title, 'Protest sit-in blocks North pit access');
  // Clearing it reopens the road and drops the protest.
  const cleared = interpret('The protest has cleared', { ...c, live: after, viewing: after });
  const reopen = cleared.steps.find((s) => s.kind === 'apply');
  assert.ok(reopen && reopen.kind === 'apply' && reopen.config.roads['north-access'].open && !reopen.config.protests);
  assert.equal(applyConfig(after, reopen.config).events.at(-1)!.title, 'Protest cleared: North pit access reopened');
});

test('closing the cut re-routes the haul; older configs without protests are unchanged by the reader', () => {
  const reply = interpret('close the narrow cut', ctx());
  const apply = reply.steps.find((s) => s.kind === 'apply');
  assert.ok(apply && apply.kind === 'apply' && !apply.config.roads['narrow-cut'].open);
  assert.match(reply.text, /North pit → crusher: .* → .* via .*ring road/);
  assert.equal('protests' in validateConfig(cloneConfig(defaultConfig)), false);
  // A protest on a road that is open is not held.
  assert.equal(validateConfig({ ...cloneConfig(defaultConfig), protests: ['narrow-cut'] }).protests, undefined);
  assert.deepEqual(routeImpact(defaultConfig, defaultConfig), []);
});

test('zoom, status, memory, weather, and unknown requests', () => {
  const c = ctx({ stored: exampleHistory() });
  const zoom = interpret('Zoom into the crusher', c);
  assert.deepEqual(zoom.steps, [{ kind: 'focus', target: { kind: 'node', id: 'crusher' } }]);
  assert.match(zoom.text, /Primary crusher: processed/);
  assert.deepEqual(interpret('show me T-03', c).steps, [{ kind: 'focus', target: { kind: 'truck', id: 'T-03' } }]);
  assert.match(interpret('show me T-03', c).text, /^T-03 is .+ at .+, \d+ km\/h, (empty|carrying \d+ t)\. Delivered so far: /);
  assert.match(interpret('show me T-09', c).text, /isn’t in this fleet/);
  assert.match(interpret('How are we doing?', c).text, /processed of/);
  const storm = interpret('Make it a storm', c);
  assert.equal(storm.steps[0].kind, 'restart');
  const stormy = ctx({ live: liveAt(60, presets.find((p) => p.id === 'wet')!.config), stored: exampleHistory() });
  assert.match(interpret('What did we try last time it stormed?', stormy).text, /Memory holds 3 similar past shifts/);
  assert.equal(interpret('blah blah', c).steps.length, 0);
  assert.match(interpret('close the narrow cut', { ...c, mode: 'memory' }).text, /Return to the live run/);
  for (const s of ['north', 'west', 'ready', 'waste', 'pit-junction'] as const) assert.ok(siteReport(c.live, { kind: 'node', id: s }).rows.length);
});

test('a logged protest becomes a replayable memory with the road blocked and then cleared', () => {
  const log = parseShiftLog('Shift log, protest day\n7:30 AM protesters blocking north pit access\n8:45 AM protest cleared on north pit access\n8:50 AM note: Crew back on the north face');
  assert.deepEqual(log.actions.map((a) => `${a.kind}@${a.at}`), ['config@1800', 'config@6300', 'note@6600']);
  const { run, skipped } = reconstructShift(log, 'Protest day', '2026-10-03T12:00:00.000Z');
  assert.deepEqual(skipped, []);
  assert.ok(!decodeRun(run).mismatch);
  assert.ok(run.events.some((e) => e.title === 'Protest sit-in blocks North pit access'));
  assert.ok(run.events.some((e) => e.title === 'Protest cleared: North pit access reopened'));
});

test('site buttons: every site has a live figure, and a blocked access turns its site red', () => {
  const c = ctx();
  for (const { target } of SITES) assert.ok(siteChip(c.live, target).metric, JSON.stringify(target));
  const reply = interpret('Protesters are blocking the north pit access', c);
  const apply = reply.steps.find((s) => s.kind === 'apply');
  assert.ok(apply && apply.kind === 'apply');
  const after = applyConfig(c.live, apply.config);
  assert.deepEqual(siteChip(after, { kind: 'node', id: 'north' }), { metric: 'access protest', tone: 'alert' });
  assert.equal(siteChip(after, { kind: 'node', id: 'west' }).tone === 'alert', false);
});
