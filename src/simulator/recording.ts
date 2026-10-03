import { addNote, applyConfig, createRun, markBranch, startGrading, step } from './engine.ts';
import type { SimConfig, SimState } from './model.ts';
import type { SegmentId } from './site.ts';

/** Keyframes are kept every this many simulated seconds; any second in between is recomputed exactly. */
export const KEY_EVERY = 10;

/** A user action applied to the live run at simulated time `at`. Replaying the same actions reproduces the run. */
export type Action =
  | { kind: 'config'; at: number; config: SimConfig }
  | { kind: 'grade'; at: number; segment: SegmentId }
  | { kind: 'note'; at: number; pinned: number; text: string }
  | { kind: 'branch'; at: number; discarded: number };

export function applyAction(state: SimState, action: Action): SimState {
  if (action.kind === 'config') return applyConfig(state, action.config);
  if (action.kind === 'grade') return startGrading(state, action.segment);
  if (action.kind === 'note') return addNote(state, action.text, action.pinned);
  return markBranch(state, action.discarded);
}

/**
 * Deterministic run record: periodic keyframes plus post-action keyframes. Because every action creates a
 * keyframe, no action ever falls between a keyframe and the second being reconstructed.
 */
export interface Recording { config: SimConfig; actions: Action[]; keyframes: SimState[]; end: SimState }

export function startRecording(config: SimConfig): Recording {
  const first = createRun(config);
  return { config: first.config, actions: [], keyframes: [first], end: first };
}

export function keyframeIndex(rec: Recording, time: number) {
  const k = rec.keyframes;
  let lo = 0, hi = k.length - 1;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (k[mid].time <= time) lo = mid; else hi = mid - 1; }
  return lo;
}

/** Exact state at any recorded second. */
export function stateAt(rec: Recording, time: number): SimState {
  const t = Math.max(0, Math.min(rec.end.time, Math.floor(time)));
  if (t === rec.end.time) return rec.end;
  let s = rec.keyframes[keyframeIndex(rec, t)];
  while (s.time < t) s = step(s);
  return s;
}

/** The recorded state one second after `state`, honouring any action keyframe at that second. */
export function nextState(rec: Recording, state: SimState): SimState {
  if (state.time >= rec.end.time) return rec.end;
  const k = rec.keyframes[keyframeIndex(rec, state.time + 1)];
  return k.time === state.time + 1 ? k : step(state);
}

/** Advance the live edge one second (mutates the recording in place for speed). */
export function recordStep(rec: Recording): SimState {
  const next = step(rec.end);
  if (next === rec.end) return next;
  rec.end = next;
  if (next.time % KEY_EVERY === 0 || next.status !== 'running') rec.keyframes.push(next);
  return next;
}

/** Apply an action at the live edge and keep it as a keyframe so history stays exact. */
export function recordAction(rec: Recording, action: Action): SimState {
  const next = applyAction(rec.end, action);
  rec.actions.push(action);
  rec.end = next;
  const last = rec.keyframes.at(-1)!;
  if (last.time === next.time) rec.keyframes[rec.keyframes.length - 1] = next; else rec.keyframes.push(next);
  return next;
}

/**
 * Resume from second `time`: later keyframes and actions are dropped, and notes recorded later about
 * earlier moments are carried over so they are not lost.
 */
export function branchRecording(rec: Recording, time: number): Recording {
  const base = stateAt(rec, time);
  const actions = rec.actions.filter((a) => a.at <= time);
  const carried = rec.actions.filter((a): a is Extract<Action, { kind: 'note' }> => a.kind === 'note' && a.at > time && a.pinned <= time);
  const keyframes = rec.keyframes.slice(0, keyframeIndex(rec, time) + 1).filter((k) => k.time <= time);
  if (keyframes.at(-1)!.time !== base.time) keyframes.push(base);
  const next: Recording = { config: rec.config, actions, keyframes, end: base };
  for (const note of carried) recordAction(next, { ...note, at: time });
  recordAction(next, { kind: 'branch', at: time, discarded: rec.end.time - time });
  return next;
}

/** Rebuild a run from its starting configuration and actions. Deterministic, so the result matches the original. */
export function replay(config: SimConfig, actions: Action[], until: number): Recording {
  const rec = startRecording(config);
  const ordered = [...actions];
  let next = 0;
  while (next < ordered.length && ordered[next].at <= 0) recordAction(rec, ordered[next++]);
  while (rec.end.time < until && rec.end.status === 'running') {
    recordStep(rec);
    while (next < ordered.length && ordered[next].at <= rec.end.time) recordAction(rec, ordered[next++]);
  }
  // Actions recorded after the run ended (for example notes on a finished run) still apply.
  while (next < ordered.length) recordAction(rec, ordered[next++]);
  return rec;
}
