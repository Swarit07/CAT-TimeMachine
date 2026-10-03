import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, applyConfig, createRun } from './engine.ts';
import { decisionsLine, episodeOfRun, episodeOfState, exampleHistory, handoffText, recall, signals } from './episodes.ts';
import { cloneConfig, defaultConfig, presets } from './model.ts';
import { decodeRun, validateStoredRun } from './storage.ts';

const storm = presets.find((p) => p.id === 'wet')!.config;
const examples = exampleHistory('2026-10-03T12:00:00.000Z');

test('the example site history is three real runs of the storm that replay exactly, each with a note', () => {
  assert.deepEqual(examples.map((r) => r.id), ['example-storm-as-planned', 'example-storm-fastest', 'example-storm-graded']);
  for (const run of examples) {
    assert.ok(validateStoredRun(JSON.parse(JSON.stringify(run))), `${run.name} passes the strict reader`);
    const decoded = decodeRun(run);
    assert.ok(decoded.replayable && !decoded.mismatch, `${run.name} replays exactly`);
    assert.equal(run.summary.duration, 14400);
    assert.equal(run.summary.notes, 1);
    assert.match(run.name, /^Example · /, 'named as an example');
  }
  const [planned, fastest, graded] = examples.map(episodeOfRun);
  assert.equal(planned.decisions.length, 0);
  assert.match(decisionsLine(fastest), /8:30 AM Routing rule: shortest distance → fastest for conditions/i);
  assert.match(decisionsLine(graded), /9:40 AM Grading started: Narrow cut/);
  assert.ok(fastest.progress > graded.progress && graded.progress > planned.progress, 'outcomes come from the engine, not the labels');
});

test('recall finds similar past shifts by visible rules, best recorded outcome first, and explains every rule', () => {
  const found = recall(storm, examples);
  assert.deepEqual(found.map((r) => r.run.id), ['example-storm-fastest', 'example-storm-graded', 'example-storm-as-planned']);
  assert.ok(found.every((r) => r.signals.every((s) => s.matched)));
  // A dry shift is not like a storm: weather and the road problem differ, so nothing is recalled.
  assert.equal(recall(defaultConfig, examples).length, 0);
  const dry = signals(defaultConfig, storm);
  assert.deepEqual(dry.map((s) => [s.key, s.matched]), [['weather', false], ['problem', false], ['cut', true], ['fleet', true], ['job', true]]);
  // Weather must match; the run being saved from this shift is not recalled as its own past.
  const closedCut = { ...cloneConfig(storm), roads: { ...storm.roads, 'narrow-cut': { ...storm.roads['narrow-cut'], open: false } } };
  assert.equal(recall(closedCut, examples).length, 3, 'four of five rules still match');
  assert.equal(recall(storm, examples, 'example-storm-fastest').length, 2);
  // Memories from an earlier engine keep their summary and events, so what was tried is still recalled.
  const older = { ...examples[1], id: 'older', engine: 5 };
  assert.equal(recall(storm, [older])[0].episode.decisions.length, 1);
});

test('episodes and the shift handoff tell what happened in order, without claiming causes', () => {
  let s = advance(createRun(storm), 5400);
  s = applyConfig(s, { ...s.config, routing: 'fastest' });
  s = advance(s, 4000);
  const ep = episodeOfState(s, storm);
  assert.equal(ep.decisions.length, 1);
  const queues = ep.happened.filter((m) => m.text.startsWith('Queue at the narrow cut'));
  assert.ok(queues.length <= 1, 'a repeated queue notice is told once');
  if (queues[0]) assert.match(queues[0].text, /\(\d+ times, last at /);
  const times = ep.happened.map((m) => m.time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'in order');
  const text = handoffText('Storm test', s, storm);
  for (const heading of ['SITUATION', 'WHAT HAPPENED, IN ORDER', 'OBSERVATIONS', 'DECISIONS', 'OUTCOME', 'LIMITS OF THIS RECORD']) assert.ok(text.includes(heading), heading);
  assert.match(text, /Simulated run, not site telemetry/);
  assert.match(text, /8:30 AM {2}Routing rule: shortest distance → fastest for conditions/i);
  assert.doesNotMatch(text, /caused by|predicts|AI-powered/i);
});
