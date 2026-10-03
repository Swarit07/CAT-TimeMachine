import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gradingBlocked } from './engine';
import { defaultConfig, duration, requiresRestart, simClock, validateConfig } from './model';
import type { SimConfig, SimEvent, SimState } from './model';
import { branchRecording, nextState, recordAction, recordStep, startRecording, stateAt } from './recording';
import type { Action, Recording } from './recording';
import { decodeRun, deleteLegacyRun, encodeRun, loadLegacyRuns, loadRuns, loadSettings, MAX_RUNS, persistRuns, saveSettings, SERIES_EVERY, seriesOf, seriesPoint, StorageError, summarize } from './storage';
import type { LegacyRun, SavedRun, SeriesPoint, StoredRun } from './storage';
import { segmentById } from './site';
import type { SegmentId } from './site';

export type Mode = 'live' | 'history' | 'memory';
export type Tone = 'info' | 'success' | 'warning' | 'error';
export type Notify = (text: string, tone?: Tone) => void;
/** Renderer input: blend `from` → `to` by `alpha` every animation frame. */
export interface Motion { from: SimState; to: SimState; alpha: number }
export type { SeriesPoint };

interface Snapshot { view: SimState; live: SimState; seriesLength: number }
const PUBLISH_MS = 80;
type ActionInput = { kind: 'config'; config: SimConfig } | { kind: 'grade'; segment: SegmentId } | { kind: 'note'; pinned: number; text: string };

const outcomeMessage = (s: SimState) => s.status === 'complete' ? `Target reached at ${simClock(s.time, s.config)}. Save this run to memory to compare it later.`
  : s.status === 'deadline' ? `Shift ended with ${Math.round(s.crusher.processed).toLocaleString()} of ${s.config.target.toLocaleString()} t processed.`
    : `Every face is empty. ${Math.round(s.crusher.processed).toLocaleString()} t were processed.`;

export function useSimulator(notify: Notify) {
  const [initialRec] = useState(() => startRecording(loadSettings(defaultConfig)));
  const recRef = useRef<Recording>(initialRec);
  const initial = initialRec.end;
  const seriesRef = useRef<SeriesPoint[]>([seriesPoint(initial)]);
  const motionRef = useRef<Motion>({ from: initial, to: initial, alpha: 1 });
  const playheadRef = useRef(0);
  const cursorRef = useRef<SimState>(initial);
  /** Recording the cursor belongs to, so playback never mixes states from different runs. */
  const cursorRecRef = useRef<Recording>(initialRec);
  const accumulatorRef = useRef(0);
  const [snap, setSnap] = useState<Snapshot>({ view: initial, live: initial, seriesLength: 1 });
  const [mode, setModeState] = useState<Mode>('live');
  const modeRef = useRef<Mode>('live');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(30);
  const speedRef = useRef(30);
  const [memory, setMemoryState] = useState<SavedRun | null>(null);
  const memoryRef = useRef<SavedRun | null>(null);
  const [stored, setStored] = useState<StoredRun[]>(loadRuns);
  const storedRef = useRef(stored);
  const [legacy, setLegacy] = useState<LegacyRun[]>(loadLegacyRuns);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<SimState | null>(null);
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [everPlayed, setEverPlayed] = useState(false);

  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { storedRef.current = stored; }, [stored]);
  const setMode = useCallback((next: Mode) => { modeRef.current = next; setModeState(next); }, []);
  const setMemory = useCallback((next: SavedRun | null) => { memoryRef.current = next; setMemoryState(next); }, []);

  const publish = useCallback((view: SimState) => setSnap({ view, live: recRef.current.end, seriesLength: seriesRef.current.length }), []);
  const still = useCallback((state: SimState) => { motionRef.current = { from: state, to: state, alpha: 1 }; }, []);

  /** Apply an action at the live edge; history stays exact because every action becomes a keyframe. */
  const act = useCallback((input: ActionInput) => {
    const rec = recRef.current;
    const next = recordAction(rec, { ...input, at: rec.end.time } as Action);
    if (modeRef.current === 'live') { still(next); cursorRef.current = next; cursorRecRef.current = rec; publish(next); }
    else setSnap((old) => ({ ...old, live: next }));
    return next;
  }, [publish, still]);

  const startNew = useCallback((config: SimConfig) => {
    const rec = startRecording(config);
    recRef.current = rec;
    seriesRef.current = [seriesPoint(rec.end)];
    accumulatorRef.current = 0;
    cursorRef.current = rec.end;
    cursorRecRef.current = rec;
    setSavedState(null);
    still(rec.end);
    setMode('live');
    setMemory(null);
    setPlaying(false);
    setLinkedId(null);
    setRunKey((k) => k + 1);
    publish(rec.end);
    try { saveSettings(rec.end.config); } catch { /* settings simply won't persist */ }
  }, [publish, setMemory, setMode, still]);

  // One loop drives live generation and replay. The engine advances in exact one-second steps
  // independent of playback speed; the renderer blends between neighbouring seconds.
  useEffect(() => {
    if (!playing) return;
    let handle = 0, last = 0, lastPublish = 0;
    const stop = (state: SimState) => { still(state); publish(state); setPlaying(false); };
    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const rate = speedRef.current;
      if (modeRef.current !== 'live') {
        const rec = modeRef.current === 'memory' && memoryRef.current ? memoryRef.current.recording : recRef.current;
        playheadRef.current += dt * rate;
        if (playheadRef.current < rec.end.time) {
          const i = Math.floor(playheadRef.current);
          let cursor = cursorRecRef.current === rec && cursorRef.current.time <= i ? cursorRef.current : stateAt(rec, i);
          cursorRecRef.current = rec;
          while (cursor.time < i) cursor = nextState(rec, cursor);
          cursorRef.current = cursor;
          motionRef.current = { from: cursor, to: nextState(rec, cursor), alpha: playheadRef.current - i };
          if (now - lastPublish >= PUBLISH_MS) { publish(cursor); lastPublish = now; }
          handle = requestAnimationFrame(tick);
          return;
        }
        if (modeRef.current === 'memory') { stop(rec.end); return; }
        // Caught up with the recorded edge: continue generating live telemetry seamlessly.
        accumulatorRef.current = Math.min(1, playheadRef.current - rec.end.time);
        cursorRef.current = rec.end;
        cursorRecRef.current = rec;
        setMode('live');
      } else accumulatorRef.current += dt * rate;

      const rec = recRef.current;
      let previous = motionRef.current.to;
      while (accumulatorRef.current >= 1 && rec.end.status === 'running') {
        previous = rec.end;
        const next = recordStep(rec);
        if (next.time % SERIES_EVERY === 0 || next.status !== 'running') seriesRef.current.push(seriesPoint(next));
        accumulatorRef.current -= 1;
        motionRef.current = { from: previous, to: next, alpha: 0 };
      }
      if (motionRef.current.to !== rec.end) motionRef.current = { from: previous, to: rec.end, alpha: 0 };
      motionRef.current.alpha = Math.min(1, accumulatorRef.current);
      cursorRef.current = rec.end;
      cursorRecRef.current = rec;
      if (rec.end.status !== 'running') { stop(rec.end); notify(outcomeMessage(rec.end), rec.end.status === 'complete' ? 'success' : 'info'); return; }
      if (now - lastPublish >= PUBLISH_MS) { publish(rec.end); lastPublish = now; }
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, publish, setMode, still, notify]);

  const seek = useCallback((time: number) => {
    const memory = memoryRef.current;
    const target = Math.round(Number.isFinite(time) ? time : 0);
    if (modeRef.current === 'memory' && memory) {
      const t = Math.max(0, Math.min(memory.recording.end.time, target));
      playheadRef.current = t;
      const view = stateAt(memory.recording, t);
      cursorRef.current = view; cursorRecRef.current = memory.recording; still(view); publish(view);
      return;
    }
    const rec = recRef.current;
    const t = Math.max(0, Math.min(rec.end.time, target));
    if (t >= rec.end.time) {
      accumulatorRef.current = 0; setMode('live'); cursorRef.current = rec.end; cursorRecRef.current = rec; still(rec.end); publish(rec.end);
      return;
    }
    playheadRef.current = t;
    setMode('history');
    const view = stateAt(rec, t);
    cursorRef.current = view; cursorRecRef.current = rec; still(view); publish(view);
  }, [publish, setMode, still]);

  const returnLive = useCallback(() => {
    // Leaving a memory replay should never start generating live telemetry by surprise.
    if (modeRef.current === 'memory') setPlaying(false);
    setMemory(null);
    accumulatorRef.current = 0;
    setMode('live');
    cursorRef.current = recRef.current.end;
    cursorRecRef.current = recRef.current;
    still(recRef.current.end);
    publish(recRef.current.end);
  }, [publish, setMemory, setMode, still]);

  const togglePlay = useCallback(() => {
    if (playing) { setPlaying(false); return; }
    const memory = memoryRef.current;
    if (modeRef.current === 'memory' && memory && playheadRef.current >= memory.recording.end.time) seek(0);
    else if (modeRef.current === 'live' && recRef.current.end.status !== 'running') { notify(`${outcomeMessage(recRef.current.end)} Start a new run to simulate again.`, 'info'); return; }
    if (modeRef.current !== 'memory') setEverPlayed(true);
    setPlaying(true);
  }, [playing, seek, notify]);

  const apply = useCallback((input: SimConfig) => {
    if (modeRef.current !== 'live') { notify('Return to the live edge before changing conditions.', 'warning'); return false; }
    try {
      const config = validateConfig(input);
      if (requiresRestart(recRef.current.end.config, config)) { startNew(config); notify('New run ready with the updated job. Press Play.', 'success'); return true; }
      if (recRef.current.end.status !== 'running') { notify('This run has finished. Start a new run to try different conditions.', 'warning'); return false; }
      act({ kind: 'config', config });
      try { saveSettings(config); } catch { notify('Applied. Browser storage is unavailable, so settings won’t survive a refresh.', 'warning'); return true; }
      notify('Applied to the live run and recorded in its history.', 'success');
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not apply settings.', 'error');
      return false;
    }
  }, [act, notify, startNew]);

  /** Resume live simulation from the viewed second, replacing the later recorded path. */
  const branchHere = useCallback(() => {
    if (modeRef.current !== 'history') return;
    const t = Math.floor(playheadRef.current);
    const rec = branchRecording(recRef.current, t);
    recRef.current = rec;
    seriesRef.current = seriesOf(rec);
    accumulatorRef.current = 0;
    cursorRef.current = rec.end;
    cursorRecRef.current = rec;
    setSavedState(null);
    setLinkedId(null);
    setMode('live');
    still(rec.end);
    publish(rec.end);
    notify(`Branched at +${duration(t)}. Change conditions or press Play to explore a new path.`, 'success');
  }, [notify, publish, setMode, still]);

  const persist = useCallback((next: StoredRun[], success: string) => {
    try { setStored(persistRuns(next)); notify(success, 'success'); return true; }
    catch (error) { notify(error instanceof StorageError ? error.message : 'Could not update saved memories.', 'error'); return false; }
  }, [notify]);

  const save = useCallback((options: { name?: string; asNew?: boolean } = {}) => {
    const rec = recRef.current;
    if (rec.end.time < 1) { notify('Run the simulation for a moment before saving it to memory.', 'info'); return; }
    const current = storedRef.current;
    const replace = !options.asNew && linkedId ? current.find((r) => r.id === linkedId) : undefined;
    const requested = (options.name ?? replace?.name ?? rec.end.config.name).trim() || rec.end.config.name;
    const taken = new Set(current.filter((r) => r.id !== replace?.id).map((r) => r.name));
    let name = requested.slice(0, 70);
    for (let n = 2; taken.has(name); n++) name = `${requested.slice(0, 64)} (${n})`;
    let record: StoredRun;
    try { record = encodeRun(rec, name, replace?.id); }
    catch (error) { notify(error instanceof Error ? error.message : 'Could not save this run.', 'error'); return; }
    const next = [record, ...current.filter((r) => r.id !== record.id)];
    const dropped = next.length > MAX_RUNS ? next.at(-1) : undefined;
    if (persist(next.slice(0, MAX_RUNS), replace ? `Memory updated through +${duration(rec.end.time)}.` : dropped ? `Saved. The oldest memory, “${dropped.name}”, was removed to keep ${MAX_RUNS}.` : `Saved to memory: ${record.name}.`)) {
      setSavedState(rec.end);
      setLinkedId(record.id);
    }
  }, [linkedId, notify, persist]);

  const openMemory = useCallback((id: string) => {
    const run = storedRef.current.find((r) => r.id === id);
    if (!run) return;
    const decoded = decodeRun(run);
    if (!decoded.replayable) { notify('This memory was recorded with an earlier engine version, so only its saved summary and events are available.', 'warning'); return; }
    if (decoded.mismatch) notify('The replay does not exactly match the saved outcome. The saved summary is kept unchanged.', 'warning');
    setPlaying(false);
    setMemory(decoded);
    setMode('memory');
    const end = decoded.recording.end;
    playheadRef.current = end.time;
    cursorRef.current = end;
    cursorRecRef.current = decoded.recording;
    still(end);
    publish(end);
  }, [notify, publish, setMemory, setMode, still]);

  /** Add finished runs (for example the example site history), replacing any with the same id. */
  const addMemories = useCallback((runs: StoredRun[], message: string) => {
    const ids = new Set(runs.map((r) => r.id));
    const next = [...runs, ...storedRef.current.filter((r) => !ids.has(r.id))];
    const dropped = next.slice(MAX_RUNS);
    persist(next.slice(0, MAX_RUNS), dropped.length ? `${message} The oldest ${dropped.length === 1 ? 'memory was' : `${dropped.length} memories were`} removed to keep ${MAX_RUNS}.` : message);
  }, [persist]);
  /** The live run's starting settings (its later decisions are in its event log). */
  const liveStart = useCallback(() => recRef.current.config, []);

  const removeMemory = useCallback((id: string) => {
    const run = storedRef.current.find((r) => r.id === id);
    if (persist(storedRef.current.filter((r) => r.id !== id), `Deleted “${run?.name ?? 'memory'}”.`)) {
      if (memoryRef.current?.id === id) returnLive();
      if (linkedId === id) { setLinkedId(null); setSavedState(null); }
      if (baselineId === id) setBaselineId(null);
    }
  }, [persist, returnLive, linkedId, baselineId]);

  const removeLegacy = useCallback((id: string) => {
    try { deleteLegacyRun(id); setLegacy(loadLegacyRuns()); notify('Deleted the earlier-model memory.', 'success'); }
    catch (error) { notify(error instanceof StorageError ? error.message : 'Could not delete that memory.', 'error'); }
  }, [notify]);

  const renameMemory = useCallback((id: string, name: string) => {
    const clean = name.trim().slice(0, 70);
    if (!clean) return;
    const next = storedRef.current.map((r) => r.id === id ? { ...r, name: clean } : r);
    if (persist(next, 'Memory renamed.') && memoryRef.current?.id === id) setMemory({ ...memoryRef.current, name: clean });
  }, [persist, setMemory]);

  const note = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const memory = memoryRef.current;
    if (modeRef.current === 'memory' && memory) {
      // Annotating a saved memory adds to its record; the simulated telemetry itself is unchanged.
      const rec = memory.recording;
      const viewed = Math.floor(playheadRef.current);
      const end = recordAction(rec, { kind: 'note', at: rec.end.time, pinned: viewed, text: clean });
      const updated: StoredRun = { version: 5, engine: memory.engine, id: memory.id, name: memory.name, savedAt: memory.savedAt, config: memory.config, actions: [...rec.actions], events: end.events, series: memory.series, summary: summarize(end) };
      if (persist(storedRef.current.map((r) => r.id === memory.id ? updated : r), 'Note added to this saved memory.')) {
        setMemory({ ...memory, ...updated });
        publish(stateAt(rec, viewed));
      }
      return;
    }
    const pinned = modeRef.current === 'history' ? Math.floor(playheadRef.current) : recRef.current.end.time;
    act({ kind: 'note', pinned, text: clean });
    if (modeRef.current === 'history') publish(stateAt(recRef.current, pinned));
    notify(modeRef.current === 'history' ? 'Note pinned to that moment in the run’s history.' : 'Observation recorded at the current simulation time.', 'success');
  }, [act, notify, persist, publish, setMemory]);

  const grade = useCallback((segment: SegmentId) => {
    if (modeRef.current !== 'live') { notify('Return to the live edge to send the grader.', 'warning'); return; }
    const blocked = gradingBlocked(recRef.current.end, segment);
    if (blocked) { notify(blocked, 'warning'); return; }
    act({ kind: 'grade', segment });
    notify(`Grader sent to ${segmentById[segment].label}. Traffic slows there until it finishes.`, 'success');
  }, [act, notify]);

  const baseline = useMemo(() => {
    const run = stored.find((r) => r.id === baselineId);
    if (!run) return null;
    const decoded = decodeRun(run);
    return decoded.replayable ? decoded : null;
  }, [stored, baselineId]);

  const live = snap.live;
  const unsaved = live.time > 0 && savedState !== live;
  const events: SimEvent[] = mode === 'memory' && memory ? memory.recording.end.events : live.events;
  const series = mode === 'memory' && memory ? memory.series : seriesRef.current;

  return {
    frame: snap.view, live, mode, playing, speed, setSpeed, memory, stored, legacy, linkedId, baseline, baselineId, setBaselineId,
    motionRef, events, series, seriesLength: snap.seriesLength, unsaved, runKey, everPlayed,
    startNew, seek, returnLive, togglePlay, setPlaying, apply, branchHere, save, openMemory, removeMemory, removeLegacy, renameMemory, note, grade,
    addMemories, liveStart,
  };
}

export type Simulator = ReturnType<typeof useSimulator>;
