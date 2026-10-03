import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, CloudRain, Focus, History, Layers, Pause, Play, Radio, Rewind, RotateCcw, Save, SlidersHorizontal, Truck, X } from 'lucide-react';
import { World } from '../scene/World';
import type { SceneStats } from '../scene/World';
import { metrics } from './engine';
import { duration, MAX_SECONDS, simClock } from './model';
import { Controls } from './Controls';
import { Memories, phaseLabels, Telemetry } from './Telemetry';
import { useSimulator } from './useSimulator';
import './simulation.css';

export default function SimulationApp() {
  const sim = useSimulator();
  const { frame } = sim;
  const [tab, setTab] = useState<'controls' | 'telemetry' | 'memory'>('controls');
  const [selected, setSelected] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [labels, setLabels] = useState(true);
  const [economy, setEconomy] = useState(false);
  const [cameraRevision, setCameraRevision] = useState(0);
  const [stats, setStats] = useState<SceneStats>({ fps: 0, calls: 0, triangles: 0 });
  const onStats = useCallback((value: SceneStats) => setStats(value), []);
  const onSelect = useCallback((id: string) => { setSelected(id); setTab('telemetry'); }, []);
  const totals = useMemo(() => metrics(frame), [frame]);
  const truck = frame.trucks.find((t) => t.id === selected);
  const history = sim.savedView?.frames ?? sim.historyRef.current;
  const endTime = sim.savedView?.frames.at(-1)?.time ?? sim.liveTime;
  const readonly = sim.replaying || !!sim.savedView;
  const chart = history.filter((_, i) => i % Math.max(1, Math.floor(history.length / 90)) === 0).slice(-100);
  const productionSeries = chart.map((sample) => metrics(sample).production);
  const maxProduction = Math.max(100, ...productionSeries);
  const path = productionSeries.map((value, index) => `${index === 0 ? 'M' : 'L'}${index / Math.max(1, productionSeries.length - 1) * 240},${45 - value / maxProduction * 40}`).join(' ');

  useEffect(() => {
    if (selected && !frame.trucks.some((t) => t.id === selected)) { setSelected(null); setFollow(false); }
  }, [frame.config.fleetSize, selected, frame.trucks]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName)) return;
      if (event.code === 'Space') { event.preventDefault(); sim.togglePlay(); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); sim.seek(Math.max(0, frame.time - 10)); }
      if (event.key === 'ArrowRight') { event.preventDefault(); sim.seek(Math.min(endTime, frame.time + 10)); }
    };
    window.addEventListener('keydown', handle); return () => window.removeEventListener('keydown', handle);
  }, [sim.togglePlay, sim.seek, frame.time, endTime]);

  return <main className="sim-app">
    <header className="sim-header"><a className="sim-brand" href="/"><span><Rewind size={23} /></span><div><strong>CAT TRACK<span>.</span></strong><small>JOBSITE SIMULATION LAB</small></div></a><span className="sim-header-separator" /><div className="sim-site-name"><span>ACTIVE EXPERIMENT</span><strong>{frame.config.name}</strong></div><div className="sim-header-right"><span className="sim-badge"><i />SIMULATED TELEMETRY</span><a className="sim-prototype-link" href="?view=prototype">Saved prototype ↗</a></div></header>
    <div className="sim-workspace">
      <section className="sim-stage" aria-label="3D jobsite simulation">
        <div className="sim-view-header"><span><Radio size={13} />{sim.savedView ? 'SAVED MEMORY' : sim.replaying ? 'HISTORY REPLAY' : sim.playing ? 'SIMULATION RUNNING' : 'SIMULATION PAUSED'}</span><span>{simClock(frame.time, frame.config, true)} <i>/</i> +{duration(frame.time)}</span></div>
        <div className="sim-scene"><World key={sim.revision} config={frame.config} frameRef={sim.viewRef} selected={selected} onSelect={onSelect} follow={follow && !!truck} labels={labels} economy={economy} resetCamera={cameraRevision} playing={sim.playing && !readonly} onStats={onStats} /></div>
        <div className="sim-kpis"><div className="sim-kpi production"><span>PRODUCTION</span><strong data-testid="sim-production">{totals.production.toFixed(0)}<small>t/hr</small></strong><small>{frame.time < 600 ? 'Since run start · warming up' : 'Completed deliveries · last 10 min'}</small></div><div className="sim-kpi"><span>DELIVERED</span><strong>{frame.delivered.toFixed(0)}<small>tonnes</small></strong><small>{totals.totalCycles} unloads completed</small></div><div className="sim-kpi"><span>LOADER BUSY</span><strong>{totals.utilization.toFixed(0)}<small>%</small></strong><small>{totals.loadingQueue} trucks waiting at loader</small></div><div className="sim-kpi"><span>ROAD QUEUE</span><strong>{totals.roadQueue}<small>trucks</small></strong><small>{(frame.wetness * 100).toFixed(0)}% modeled surface wetness</small></div></div>
        <div className="sim-scene-toolbar"><button title="Reset overview camera" aria-label="Reset overview camera" onClick={() => { setFollow(false); setCameraRevision((n) => n + 1); }}><Focus size={17} /></button><button className={labels ? 'active' : ''} aria-label="Toggle machine labels" aria-pressed={labels} onClick={() => setLabels((value) => !value)}><Layers size={17} /></button><button className={economy ? 'active' : ''} aria-pressed={economy} onClick={() => setEconomy((value) => !value)} title="Economy mode disables shadows and reduces resolution">{economy ? 'ECO' : 'HQ'}</button></div>
        <div className="sim-weather-badge"><CloudRain size={15} /><strong>{frame.config.rainfall} mm/hr</strong><span>{frame.config.surface} · {frame.config.roadLength} m loop</span></div>
        {truck && <div className="sim-selected-machine"><div><span><Truck size={16} />{truck.id}</span><button aria-label="Clear selected truck" onClick={() => { setSelected(null); setFollow(false); }}><X size={15} /></button></div><strong>{phaseLabels[truck.phase]}</strong><dl><div><dt>Speed</dt><dd>{truck.speed.toFixed(1)} km/h</dd></div><div><dt>Payload</dt><dd>{truck.payload.toFixed(1)} t</dd></div><div><dt>Engine temp.</dt><dd>{truck.temperature.toFixed(0)} °C</dd></div><div><dt>Fuel used</dt><dd>{truck.fuelUsed.toFixed(1)} L</dd></div></dl><button className="sim-secondary" onClick={() => setFollow((value) => !value)}>{follow ? 'Return to overview' : 'Follow this machine'} <Focus size={13} /></button></div>}
        <div className="sim-bottom-overlays"><div className="sim-chart"><div><span>THROUGHPUT HISTORY</span><span>{maxProduction.toFixed(0)} t/hr</span></div><svg viewBox="0 0 240 50" aria-label="Generated throughput history"><path d="M0 45H240" stroke="#ffffff25" fill="none" /><path d={path} stroke="#f2bf59" strokeWidth="2" fill="none" /></svg></div><div className="sim-scene-caption"><span>Orbit by dragging · Scroll to zoom · Select a truck</span><span className={stats.fps > 0 && stats.fps < 30 ? 'slow' : ''}>{stats.fps || '—'} FPS <i>·</i> {stats.calls} draw calls</span></div></div>
      </section>
      <aside className="sim-sidebar"><nav className="sim-tabs" aria-label="Simulator panels">{([{ id: 'controls', label: 'Configure', icon: SlidersHorizontal }, { id: 'telemetry', label: 'Telemetry', icon: Activity }, { id: 'memory', label: 'Memory', icon: History }] as const).map(({ id, label, icon: Icon }) => <button key={id} className={tab === id ? 'active' : ''} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={14} />{label}</button>)}</nav><div className="sim-sidebar-content">{tab === 'controls' && <Controls config={frame.config} disabled={readonly} onApply={sim.apply} onMessage={sim.setMessage} onTreatment={sim.treatment} />}{tab === 'telemetry' && <Telemetry frame={frame} selected={selected} onSelect={onSelect} onNote={sim.note} disabled={readonly} onSeek={sim.seek} />}{tab === 'memory' && <Memories runs={sim.runs} current={frame} onOpen={sim.openMemory} onRemove={sim.removeMemory} onSave={sim.saveMemory} />}</div><div className="sim-sidebar-status" role="status">{sim.message}</div></aside>
    </div>
    <section className="sim-transport" aria-label="Simulation playback and history"><div className="sim-transport-actions"><button className="sim-play" onClick={sim.togglePlay} disabled={frame.time >= MAX_SECONDS && !readonly} aria-label={readonly ? 'Return to live simulation and play' : sim.playing ? 'Pause simulation' : 'Start simulation'}>{sim.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}{readonly ? 'Resume live' : sim.playing ? 'Pause' : 'Play'}</button><select aria-label="Simulation speed" value={sim.speed} onChange={(e) => sim.setSpeed(Number(e.target.value))}>{[1, 10, 30, 60, 120].map((speed) => <option key={speed} value={speed}>{speed}× speed</option>)}</select><button className="sim-icon-button" aria-label="Start fresh with current live settings" title="Start a new run with current live settings. Save the existing run first." onClick={() => { sim.startNew(sim.liveConfig); setFollow(false); setCameraRevision((n) => n + 1); }}><RotateCcw size={17} /></button></div><div className="sim-history-scrubber"><div><span>{readonly ? sim.savedView ? 'SAVED RUN REPLAY' : 'REPLAYING RECORDED HISTORY' : 'LIVE RUN HISTORY'}</span><strong>{duration(frame.time)} <small>/ {duration(endTime)}</small></strong></div><input type="range" aria-label="Recorded simulation time" min={0} max={Math.max(1, endTime)} step={sim.savedView ? 10 : 1} value={frame.time} disabled={endTime < 1} onChange={(e) => sim.seek(Number(e.target.value))} /><div><span>START</span><button onClick={sim.returnLive}>{readonly ? 'RETURN TO LIVE →' : 'LIVE EDGE'}</button></div></div><button className="sim-save-button" onClick={() => { sim.saveMemory(); setTab('memory'); }} disabled={sim.liveTime < 1}><Save size={15} />Save run</button></section>
    <footer className="sim-footer"><span><i />SIMULATED DATA · Configurable operational model · Independent university prototype · Not affiliated with Caterpillar Inc.</span><span>1 s simulation steps / LOCAL</span></footer>
  </main>;
}
