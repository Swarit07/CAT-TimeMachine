import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodes, formatTime, getState } from './timeline.ts';
import { getObservedEvents, getSummary } from './insights.ts';
import type { EpisodeId } from './types.ts';

test('opening state and baseline match the demo story', () => {
  const opening = getState(58);
  assert.equal(opening.production, 315);
  assert.equal(Math.round(opening.productionChange), -23);
  assert.equal(opening.queue, 2);
  const baseline = getState(0);
  assert.equal(baseline.production, 410);
  assert.equal(baseline.rainfall, 0);
  assert.equal(baseline.excavatorStatus, 'working');
});

test('every episode returns its exact recorded metrics at every keyframe', () => {
  for (const episode of Object.values(episodes)) {
    for (const frame of episode.frames) {
      const actual = getState(frame.minute, episode.id);
      for (const key of Object.keys(frame) as (keyof typeof frame)[]) {
        assert.equal(actual[key], frame[key], `${episode.id}, minute ${frame.minute}, ${key}`);
      }
    }
  }
});

test('rain and wet-road state never appear before the recorded onset', () => {
  assert.equal(getState(11.99).rainfall, 0);
  assert.equal(getState(11.99).roadMoisture, 0.1);
  assert.equal(getState(12).rainfall, 8);
  assert.equal(getState(7.99, 'september18').rainfall, 0);
  assert.equal(getState(8, 'september18').rainfall, 7);
});

test('20 forward/reverse scrubs have no drift or mutation', () => {
  const source = JSON.stringify(episodes);
  for (const id of Object.keys(episodes) as EpisodeId[]) {
    const samples = Array.from({ length: 201 }, (_, i) => (i * episodes[id].duration) / 200);
    const expected = samples.map((minute) => getState(minute, id));
    for (let cycle = 0; cycle < 20; cycle++) {
      for (const index of samples.map((_, i) => i).reverse()) {
        assert.deepEqual(getState(samples[index], id), expected[index]);
      }
      for (const [index, minute] of samples.entries()) {
        assert.deepEqual(getState(minute, id), expected[index]);
      }
    }
  }
  assert.equal(JSON.stringify(episodes), source);
});

test('interpolated values stay bounded and queues stay whole', () => {
  for (const episode of Object.values(episodes)) {
    for (let minute = 0; minute <= episode.duration; minute += 0.1) {
      const state = getState(minute, episode.id);
      assert.ok(state.rainfall >= 0 && state.rainfall <= 8);
      assert.ok(state.production >= 315 && state.production <= 410);
      assert.ok(state.roadMoisture >= 0 && state.roadMoisture <= 1);
      assert.ok(Number.isInteger(state.queue) && state.queue >= 0 && state.queue <= 3);
    }
  }
});

test('out-of-bounds and invalid input cannot produce a broken site state', () => {
  assert.deepEqual(getState(-5), getState(0));
  assert.deepEqual(getState(10000), getState(58));
  assert.deepEqual(getState(Number.NaN), getState(0));
  assert.deepEqual(getState(Number.POSITIVE_INFINITY), getState(0));
});

test('timestamps cross the hour boundary and use the selected episode', () => {
  assert.equal(formatTime(0), '1:20 PM');
  assert.equal(formatTime(40), '2:00 PM');
  assert.equal(formatTime(58), '2:18 PM');
  assert.equal(formatTime(33, 'september18'), '10:47 AM');
  assert.equal(formatTime(53, 'september18'), '11:07 AM');
});

test('observed-event summaries never describe future events as already observed', () => {
  assert.equal(getObservedEvents(0).length, 0);
  assert.equal(getObservedEvents(12).length, 1);
  assert.equal(getObservedEvents(29).length, 3);
  assert.equal(getObservedEvents(58).length, 5);
  assert.ok(!getSummary(12).includes('production decline'));
  assert.ok(getSummary(58).includes('23% production decline'));
});
