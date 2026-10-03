import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeOfRun, recall } from './episodes.ts';
import { presets } from './model.ts';
import { EXAMPLE_LOG, LOG_PROMPT, logTitle, parseShiftLog, reconstructShift } from './shiftlog.ts';
import { decodeRun, validateStoredRun } from './storage.ts';

test('a pasted shift log becomes weather, a road problem, decisions, and notes at their moments', () => {
  const log = parseShiftLog(EXAMPLE_LOG);
  assert.deepEqual(log.config.rain, [0, 5.1, 7.1, 0.3]);
  assert.deepEqual(log.config.issue, { segment: 'narrow-cut', at: 150 });
  assert.deepEqual(log.actions.map((a) => `${a.kind}@${a.at}`), ['note@4800', 'config@5400', 'grade@9600', 'note@11100']);
  const routing = log.actions.find((a) => a.kind === 'config');
  assert.equal(routing?.kind === 'config' && routing.config.routing, 'fastest');
  // A note stays someone's words even when it mentions a decision.
  assert.ok(log.lines.at(-1)!.became.startsWith('Note'));
  // Lines without a clock time are reported, not guessed.
  assert.equal(log.lines[0].ok, false);
  assert.equal(logTitle(EXAMPLE_LOG), 'Reconstructed · Ridgeway Quarry, day shift');
  assert.match(LOG_PROMPT, /Do not guess times or add events/);
});

test('loose wording, 24-hour times, closures, service changes, and nonsense are read safely', () => {
  const log = parseShiftLog(['14:00 rain 3mm', '7.45 am closed the narrow cut', '08:15 reopened narrow cut', '8:10 AM T-04 service postponed to 10:30 AM', '9:00 AM T-9 service at 9:30 AM', 'grader somewhere', '11:30 AM rain 4 mm/hr', '8:00 AM rain 99 mm/hr'].join('\n'));
  const became = log.lines.map((l) => [l.ok, l.became]);
  assert.deepEqual(became[0], [false, 'Outside the shift: skipped']);
  assert.ok(log.actions.some((a) => a.kind === 'config' && a.at === 2700 && !a.config.roads['narrow-cut'].open), 'closed at 7:45');
  assert.ok(log.actions.some((a) => a.kind === 'config' && a.at === 4500 && a.config.roads['narrow-cut'].open), 'reopened at 8:15');
  assert.ok(log.actions.some((a) => a.kind === 'config' && a.config.trucks[3].serviceAt === 210), 'T-04 service moved to 10:30');
  assert.equal(became[4][0], false, 'T-09 is not in the five-truck fleet');
  assert.equal(became[5][0], false, 'no time, no guess');
  assert.equal(log.config.rain[1], 50, 'rain is held to the scenario limit');
});

test('a reconstructed shift is a real run: it replays exactly, passes the strict reader, and memory recalls it', () => {
  const { run, skipped } = reconstructShift(parseShiftLog(EXAMPLE_LOG), logTitle(EXAMPLE_LOG), '2026-10-03T12:00:00.000Z');
  assert.deepEqual(skipped, []);
  assert.ok(validateStoredRun(JSON.parse(JSON.stringify(run))));
  const decoded = decodeRun(run);
  assert.ok(decoded.replayable && !decoded.mismatch);
  assert.equal(run.summary.notes, 2);
  assert.equal(episodeOfRun(run).decisions.length, 2, 'routing and grading');
  assert.equal(recall(presets.find((p) => p.id === 'wet')!.config, [run]).length, 1, 'a storm shift recalls it');
  // A logged decision the model cannot carry out is left out and reported, and the rest still replays exactly.
  // Here the second grader request comes while the one grader is still working on the first road.
  const odd = reconstructShift(parseShiftLog('7:05 AM grader sent to crusher approach\n7:10 AM grader sent to ready line spur\n7:12 AM note: checking the approach'), 'Odd log');
  assert.equal(odd.skipped.length, 1);
  assert.match(odd.skipped[0], /grader is working/);
  assert.equal(odd.run.actions.length, 2);
  assert.ok(!decodeRun(odd.run).mismatch);
});
