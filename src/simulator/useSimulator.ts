import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addNote, applyConfig, createRun, frameIndex, gradeRoad, interpolateFrame, markBranch, step } from './engine';
import { defaultConfig, duration, MAX_SECONDS, requiresRestart, validateConfig } from './model';
import type { SimConfig, SimEvent, SimState } from './model';
import { decodeRun, encodeRun, loadRuns, loadSettings, MAX_RUNS, persistRuns, saveSettings, seriesPoint, StorageError } from './storage';
import type { SavedRun, StoredRun } from './storage';

export type Mode = 'live' | 'history' | 'memory';
export type Tone = 'info' | 'success' | 'warning' | 'error';
export type Notify = (text: string, tone?: Tone) => void;
/** Renderer input: blend `from` → `to` by `alpha` every animation frame. */
export interface Motion { from: SimState; to: SimState; alpha: number }
export type SeriesPoint = [number, number, number];

interface Snapshot { view: SimState; live: SimState; seriesLength: number }
const SERIES_EVERY = 5;
const PUBLISH_MS = 80;

export function useSimulator(notify: Notify) {
  const [initial] = useState(() => createRun(loadSettings(defaultConfig)));
  const engineRef = useRef(initial);
  const historyRef = useRef<SimState[]>([initial]);
  const seriesRef = useRef<SeriesPoint[]>([seriesPoint(initial)]);
  const motionRef = useRef<Motion>({ from: initial, to: initial, alpha: 1 });
  const playheadRef = useRef(0);
  const accumulatorRef = useRef(0);
  const [savedState, setSavedState] = useState<SimState | null>(null);
  const [snap, setSnap] = useState<Snapshot>({ view: initial, live: initial, seriesLength: 1 });
  const [mode, setModeState] = useState<Mode>('live');
  const modeRef = useRef<Mode>('live');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(10);
  const speedRef = useRef(10);
  const [memory, setMemoryState] = useState<SavedRun | null>(null);
  const memoryRef = useRef<SavedRun | null>(null);
  const [stored, setStored] = useState<StoredRun[]>(loadRuns);
  const storedRef = useRef(stored);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [everPlayed, setEverPlayed] = useState(false);

  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { storedRef.current = stored; }, [stored]);
  const setMode = useCallback((next: Mode) => { modeRef.current = next; setModeState(next); }, []);
  const setMemory = useCallback((next: SavedRun | null) => { memoryRef.current = next; setMemoryState(next); }, []);

  const publish = useCallback((view: SimState) => {
    setSnap({ view, live: engineRef.current, seriesLength: seriesRef.current.length });
  }, []);
  const still = useCallback((state: SimState) => { motionRef.current = { from: state, to: state, alpha: 1 }; }, []);

  /** Replace the live edge after a note, condition change, or intervention. */
  const replaceLatest = useCallback((value: SimState) => {
    engineRef.current = value;
    historyRef.current[value.time] = value;
    if (modeRef.current === 'live') { still(value); publish(value); }
    else setSnap((old) => ({ ...old, live: value }));
  }, [publish, still]);

  const recordSeries = (state: SimState) => {
    if (state.time % SERIES_EVERY === 0) seriesRef.current.push(seriesPoint(state));
  };

  const startNew = useCallback((config: SimConfig) => {
    const next = createRun(config);
    engineRef.current = next;
    historyRef.current = [next];
    seriesRef.current = [seriesPoint(next)];
    accumulatorRef.current = 0;
    setSavedState(null);
    still(next);
    setMode('live');
    setMemory(null);
    setPlaying(false);
    setLinkedId(null);
    setRunKey((k) => k + 1);
    publish(next);
    try { saveSettings(next.config); } catch { /* settings simply won't persist */ }
  }, [publish, setMemory, setMode, still]);

  // One loop drives live generation and replay. Simulation advances in exact one-second steps;
  // the renderer blends between the two most recent states for smooth motion at any speed.
  useEffect(() => {
    if (!playing) return;
    let handle = 0, last = 0, lastPublish = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const rate = speedRef.current;
      const memory = memoryRef.current;
      if (modeRef.current === 'memory' && memory) {
        const frames = memory.frames;
        const end = frames.at(-1)!.time;
        playheadRef.current = Math.min(end, playheadRef.current + dt * rate);
        const i = frameIndex(frames, playheadRef.current);
        const a = frames[i], b = frames[Math.min(i + 1, frames.length - 1)];
        motionRef.current = { from: a, to: b, alpha: b.time > a.time ? (playheadRef.current - a.time) / (b.time - a.time) : 1 };
        if (playheadRef.current >= end) { still(frames.at(-1)!); publish(frames.at(-1)!); setPlaying(false); return; }
        if (now - lastPublish >= PUBLISH_MS) { publish(interpolateFrame(a, b, playheadRef.current)); lastPublish = now; }
      } else {
        if (modeRef.current === 'history') {
          playheadRef.current += dt * rate;
          const history = historyRef.current;
          const liveTime = engineRef.current.time;
          if (playheadRef.current < liveTime) {
            const i = Math.floor(playheadRef.current);
            motionRef.current = { from: history[i], to: history[i + 1], alpha: playheadRef.current - i };
            if (now - lastPublish >= PUBLISH_MS) { publish(history[i]); lastPublish = now; }
            handle = requestAnimationFrame(tick);
            return;
          }
          // Caught up with the recorded edge: continue generating live telemetry seamlessly.
          accumulatorRef.current = Math.min(1, playheadRef.current - liveTime);
          setMode('live');
        } else accumulatorRef.current += dt * rate;
        let previous = motionRef.current.to;
        while (accumulatorRef.current >= 1 && engineRef.current.time < MAX_SECONDS) {
          previous = engineRef.current;
          const next = step(previous);
          engineRef.current = next;
          historyRef.current.push(next);
          recordSeries(next);
          accumulatorRef.current -= 1;
          motionRef.current = { from: previous, to: next, alpha: 0 };
        }
        if (motionRef.current.to !== engineRef.current) motionRef.current = { from: previous, to: engineRef.current, alpha: 0 };
        motionRef.current.alpha = Math.min(1, accumulatorRef.current);
        if (engineRef.current.time >= MAX_SECONDS) {
          still(engineRef.current);
          publish(engineRef.current);
          setPlaying(false);
          notify('This run reached its one-hour limit. Save it to memory, then start a new run.', 'info');
          return;
        }
        if (now - lastPublish >= PUBLISH_MS) { publish(engineRef.current); lastPublish = now; }
      }
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, publish, setMode, still, notify]);

  const seek = useCallback((time: number) => {
    const target = Math.max(0, Number.isFinite(time) ? time : 0);
    const memory = memoryRef.current;
    if (modeRef.current === 'memory' && memory) {
      const frames = memory.frames;
      playheadRef.current = Math.min(target, frames.at(-1)!.time);
      const i = frameIndex(frames, playheadRef.current);
      const a = frames[i], b = frames[Math.min(i + 1, frames.length - 1)];
      const view = interpolateFrame(a, b, playheadRef.current);
      motionRef.current = { from: a, to: b, alpha: b.time > a.time ? (playheadRef.current - a.time) / (b.time - a.time) : 1 };
      publish(view);
      return;
    }
    const liveTime = engineRef.current.time;
    const second = Math.min(liveTime, Math.round(target));
    if (second >= liveTime) {
      accumulatorRef.current = 0;
      setMode('live');
      still(engineRef.current);
      publish(engineRef.current);
      return;
    }
    playheadRef.current = second;
    setMode('history');
    const view = historyRef.current[second];
    still(view);
    publish(view);
  }, [publish, setMode, still]);

  const returnLive = useCallback(() => {
    // Leaving a memory replay should never start generating live telemetry by surprise.
    if (modeRef.current === 'memory') setPlaying(false);
    setMemory(null);
    accumulatorRef.current = 0;
    setMode('live');
    still(engineRef.current);
    publish(engineRef.current);
  }, [publish, setMemory, setMode, still]);

  const togglePlay = useCallback(() => {
    if (playing) { setPlaying(false); return; }
    const memory = memoryRef.current;
    if (modeRef.current === 'memory' && memory && playheadRef.current >= memory.frames.at(-1)!.time) seek(0);
    else if (modeRef.current === 'live' && engineRef.current.time >= MAX_SECONDS) {
      notify('This run reached its one-hour limit. Save it to memory, then start a new run.', 'info');
      return;
    }
    if (modeRef.current !== 'memory') setEverPlayed(true);
    setPlaying(true);
  }, [playing, seek, notify]);

  const apply = useCallback((input: SimConfig) => {
    if (modeRef.current !== 'live') { notify('Return to the live edge before changing conditions.', 'warning'); return false; }
    try {
      const config = validateConfig(input);
      if (requiresRestart(engineRef.current.config, config)) { startNew(config); notify('New run ready with your fleet and site settings. Press Play.', 'success'); return true; }
      replaceLatest(applyConfig(engineRef.current, config));
      try { saveSettings(config); } catch { notify('Applied. Browser storage is unavailable, so settings won’t survive a refresh.', 'warning'); return true; }
      notify('Conditions applied to the live run and recorded in its history.', 'success');
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not apply settings.', 'error');
      return false;
    }
  }, [notify, replaceLatest, startNew]);

  /** Resume live simulation from the viewed second, replacing the later recorded path. */
  const branchHere = useCallback(() => {
    if (modeRef.current !== 'history') return;
    const t = Math.floor(playheadRef.current);
    const live = engineRef.current;
    const base = historyRef.current[t];
    const next = markBranch({ ...base, events: live.events.filter((e: SimEvent) => e.time <= t) }, live.time - t);
    historyRef.current = historyRef.current.slice(0, t);
    historyRef.current.push(next);
    seriesRef.current = seriesRef.current.filter(([time]) => time <= t);
    engineRef.current = next;
    accumulatorRef.current = 0;
    setSavedState(null);
    setLinkedId(null);
    setMode('live');
    still(next);
    publish(next);
    notify(`Branched at +${duration(t)}. Change conditions or press Play to explore a new path.`, 'success');
  }, [notify, publish, setMode, still]);

  const persist = useCallback((next: StoredRun[], success: string) => {
    try {
      const kept = persistRuns(next);
      setStored(kept);
      notify(success, 'success');
      return true;
    } catch (error) {
      notify(error instanceof StorageError ? error.message : 'Could not update saved memories.', 'error');
      return false;
    }
  }, [notify]);

  const save = useCallback((options: { name?: string; asNew?: boolean } = {}) => {
    const live = engineRef.current;
    if (live.time < 1) { notify('Run the simulation for a moment before saving it to memory.', 'info'); return; }
    const current = storedRef.current;
    const replace = !options.asNew && linkedId ? current.find((r) => r.id === linkedId) : undefined;
    let record: StoredRun;
    const requested = (options.name ?? replace?.name ?? live.config.name).trim() || live.config.name;
    const taken = new Set(current.filter((r) => r.id !== replace?.id).map((r) => r.name));
    let name = requested.slice(0, 70);
    for (let n = 2; taken.has(name); n++) name = `${requested.slice(0, 64)} (${n})`;
    try { record = encodeRun(historyRef.current, live.events, name, replace?.id); }
    catch (error) { notify(error instanceof Error ? error.message : 'Could not save this run.', 'error'); return; }
    const others = current.filter((r) => r.id !== record.id);
    const next = [record, ...others];
    const dropped = next.length > MAX_RUNS ? next.at(-1) : undefined;
    if (persist(next.slice(0, MAX_RUNS), replace ? `Memory updated through +${duration(live.time)}.` : dropped ? `Saved to memory. The oldest memory, “${dropped.name}”, was removed to keep ${MAX_RUNS}.` : `Saved to memory: ${record.name}.`)) {
      setSavedState(live);
      setLinkedId(record.id);
    }
  }, [linkedId, notify, persist]);

  const openMemory = useCallback((id: string) => {
    const run = storedRef.current.find((r) => r.id === id);
    if (!run) return;
    setPlaying(false);
    const decoded = decodeRun(run);
    setMemory(decoded);
    setMode('memory');
    const end = decoded.frames.at(-1)!;
    playheadRef.current = end.time;
    still(end);
    publish(end);
  }, [publish, setMemory, setMode, still]);

  const removeMemory = useCallback((id: string) => {
    const run = storedRef.current.find((r) => r.id === id);
    if (persist(storedRef.current.filter((r) => r.id !== id), `Deleted “${run?.name ?? 'memory'}”.`)) {
      if (memoryRef.current?.id === id) returnLive();
      if (linkedId === id) { setLinkedId(null); setSavedState(null); }
      if (baselineId === id) setBaselineId(null);
    }
  }, [persist, returnLive, linkedId, baselineId]);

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
      // Annotating a saved memory keeps the recorded telemetry untouched.
      const at = Math.floor(playheadRef.current);
      const withNote = addNote({ ...memory.frames.at(-1)!, events: memory.events }, clean, at);
      const events = withNote.events;
      const next = storedRef.current.map((r) => r.id === memory.id ? { ...r, events, summary: { ...r.summary, notes: events.filter((e) => e.kind === 'note').length } } : r);
      if (persist(next, 'Note added to this saved memory.')) setMemory({ ...memory, events });
      return;
    }
    const at = modeRef.current === 'history' ? Math.floor(playheadRef.current) : engineRef.current.time;
    replaceLatest(addNote(engineRef.current, clean, at));
    if (modeRef.current === 'history') publish(historyRef.current[at]);
    notify(modeRef.current === 'history' ? 'Note pinned to that moment in the run’s history.' : 'Observation recorded at the current simulation time.', 'success');
  }, [notify, persist, publish, replaceLatest, setMemory]);

  const treatment = useCallback(() => {
    if (modeRef.current !== 'live') { notify('Return to the live edge to apply an intervention.', 'warning'); return; }
    replaceLatest(gradeRoad(engineRef.current));
    notify('Road treatment applied. Watch the next cycles to see how the model responds.', 'success');
  }, [notify, replaceLatest]);

  const baseline = useMemo(() => {
    const run = stored.find((r) => r.id === baselineId);
    return run ? decodeRun(run) : null;
  }, [stored, baselineId]);

  const live = snap.live;
  const unsaved = live.time > 0 && savedState !== live;
  const events = mode === 'memory' && memory ? memory.events : live.events;
  const series = mode === 'memory' && memory ? memory.series : seriesRef.current;

  return {
    frame: snap.view, live, mode, playing, speed, setSpeed, memory, stored, linkedId, baseline, baselineId, setBaselineId,
    motionRef, events, series, seriesLength: snap.seriesLength, unsaved, runKey, everPlayed,
    startNew, seek, returnLive, togglePlay, setPlaying, apply, branchHere, save, openMemory, removeMemory, renameMemory, note, treatment,
  };
}

export type Simulator = ReturnType<typeof useSimulator>;
