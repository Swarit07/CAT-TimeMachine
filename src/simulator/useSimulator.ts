import { useCallback, useEffect, useRef, useState } from 'react';
import { addNote, applyConfig, createRun, gradeRoad, sampleFrame, step } from './engine';
import { defaultConfig, MAX_SECONDS, requiresRestart, validateConfig } from './model';
import type { RunRecord, SimConfig, SimState } from './model';
import { archiveRun, deleteRun, loadRuns, loadSettings, saveSettings } from './storage';

export function useSimulator() {
  const [initial] = useState(() => createRun(loadSettings(defaultConfig)));
  const engineRef = useRef(initial);
  const viewRef = useRef(initial);
  const historyRef = useRef<SimState[]>([initial]);
  const [frame, setFrame] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(30);
  const [replaying, setReplaying] = useState(false);
  const [savedView, setSavedView] = useState<RunRecord | null>(null);
  const [runs, setRuns] = useState(loadRuns);
  const [message, setMessage] = useState('Choose your conditions, then start the simulation.');
  const [revision, setRevision] = useState(0);

  const publish = useCallback((value: SimState) => { viewRef.current = value; setFrame(value); }, []);
  const replaceLatest = useCallback((value: SimState) => {
    engineRef.current = value;
    historyRef.current[value.time] = value;
    publish(value);
  }, [publish]);

  const startNew = useCallback((config: SimConfig) => {
    const next = createRun(config);
    engineRef.current = next;
    historyRef.current = [next];
    publish(next);
    setPlaying(false);
    setSavedView(null);
    setReplaying(false);
    setRevision((value) => value + 1);
    setMessage('New run ready. Press Play to generate telemetry.');
  }, [publish]);

  useEffect(() => {
    if (!playing || savedView || replaying) return;
    let handle = 0, last = 0, accumulator = 0, lastPublish = 0;
    const tick = (now: number) => {
      if (last) accumulator += Math.min((now - last) / 1000, 0.2) * speed;
      last = now;
      while (accumulator >= 1 && engineRef.current.time < MAX_SECONDS) {
        const next = step(engineRef.current);
        engineRef.current = next;
        historyRef.current.push(next);
        viewRef.current = next;
        accumulator -= 1;
      }
      if (now - lastPublish >= 100) { setFrame(engineRef.current); lastPublish = now; }
      if (engineRef.current.time >= MAX_SECONDS) {
        publish(engineRef.current);
        setPlaying(false);
        setMessage('One-hour run complete. Save this memory or start a new run.');
        return;
      }
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, speed, savedView, replaying, publish]);

  const seek = useCallback((time: number) => {
    setPlaying(false);
    const frames = savedView?.frames ?? historyRef.current;
    const next = sampleFrame(frames, time);
    const events = savedView ? savedView.frames.at(-1)!.events.filter((e) => e.time <= next.time) : next.events;
    publish({ ...next, events });
    setReplaying(savedView !== null || next.time < engineRef.current.time);
  }, [savedView, publish]);

  const returnLive = useCallback(() => {
    setSavedView(null);
    setReplaying(false);
    publish(engineRef.current);
  }, [publish]);

  const togglePlay = useCallback(() => {
    if (savedView || replaying) { returnLive(); setPlaying(true); }
    else if (engineRef.current.time < MAX_SECONDS) setPlaying((value) => !value);
  }, [savedView, replaying, returnLive]);

  const apply = useCallback((input: SimConfig) => {
    if (savedView || replaying) { setMessage('Return to the live run before changing its conditions.'); return; }
    try {
      const config = validateConfig(input);
      if (requiresRestart(engineRef.current.config, config)) startNew(config);
      else { replaceLatest(applyConfig(engineRef.current, config)); setMessage('Settings applied to the live simulation and recorded in its history.'); }
      try { saveSettings(config); } catch { setMessage('Settings applied. Browser storage is unavailable, so they will not survive refresh.'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not apply settings.'); }
  }, [savedView, replaying, replaceLatest, startNew]);

  const saveMemory = useCallback(() => {
    try { setRuns(archiveRun(historyRef.current, runs)); setMessage('Run saved on this device. Open Memory to compare or replay it.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save. Browser storage may be full.'); }
  }, [runs]);

  const openMemory = useCallback((run: RunRecord) => {
    setPlaying(false); setSavedView(run); setReplaying(true);
    publish(run.frames.at(-1)!);
    setMessage('Saved memory. Scrub its recorded history; return to live to make changes.');
  }, [publish]);

  const removeMemory = useCallback((id: string) => {
    try { setRuns(deleteRun(id, runs)); if (savedView?.id === id) returnLive(); }
    catch { setMessage('Could not update browser storage. The saved run was kept.'); }
  }, [runs, savedView, returnLive]);

  const note = useCallback((text: string) => {
    if (!savedView && !replaying) { replaceLatest(addNote(engineRef.current, text)); setMessage('Human observation recorded at the current simulation time.'); }
  }, [savedView, replaying, replaceLatest]);

  const treatment = useCallback(() => {
    if (!savedView && !replaying) { replaceLatest(gradeRoad(engineRef.current)); setMessage('Road treatment applied. Watch subsequent cycles and throughput to compare the outcome.'); }
  }, [savedView, replaying, replaceLatest]);

  return { frame, viewRef, historyRef, playing, speed, setSpeed, replaying, savedView, runs, message, setMessage, revision, startNew, seek, returnLive, togglePlay, apply, saveMemory, openMemory, removeMemory, note, treatment, liveTime: engineRef.current.time, liveConfig: engineRef.current.config };
}
