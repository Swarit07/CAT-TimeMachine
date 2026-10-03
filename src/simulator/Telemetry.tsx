import { useState } from 'react';
import { ArrowUpRight, MessageSquarePlus, Trash2, History } from 'lucide-react';
import { metrics } from './engine';
import { duration, simClock } from './model';
import type { RunRecord, SimState } from './model';

export const phaseLabels = { waiting: 'Loader queue', loading: 'Loading', hauling: 'Hauling loaded', 'road-queue': 'Road queue', dumping: 'Unloading', returning: 'Returning empty' };

export function Telemetry({ frame, selected, onSelect, onNote, disabled, onSeek }: { frame: SimState; selected: string | null; onSelect: (id: string) => void; onNote: (text: string) => void; disabled: boolean; onSeek: (time: number) => void }) {
  const [note, setNote] = useState('');
  const m = metrics(frame);
  return <div className="sim-telemetry">
    <div className="sim-control-intro"><span className="sim-eyebrow">GENERATED EVERY SIMULATED SECOND</span><h2>Inside the operation.</h2><p>Select a machine to inspect it in 3D.</p></div>
    <div className="sim-machine-list">{frame.trucks.map((truck) => <button key={truck.id} onClick={() => onSelect(truck.id)} className={selected === truck.id ? 'selected' : ''}><span className="sim-truck-symbol">▰</span><span><strong>{truck.id}</strong><small>{phaseLabels[truck.phase]}</small></span><span><strong>{truck.speed.toFixed(1)} <small>km/h</small></strong><small>{truck.payload.toFixed(1)} / {frame.config.truckCapacity} t</small></span><ArrowUpRight size={13} /></button>)}</div>
    <div className="sim-telemetry-summary"><div><span>Completed cycles</span><strong>{m.totalCycles}</strong></div><div><span>Loader utilization</span><strong>{m.utilization.toFixed(0)}%</strong></div><div><span>Modeled fuel consumed</span><strong>{m.fuelUsed.toFixed(1)} L</strong></div><div><span>Loading queue</span><strong>{m.loadingQueue} trucks</strong></div></div>
    <form className="sim-note-form" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { onNote(note); setNote(''); } }}><label htmlFor="sim-human-note"><MessageSquarePlus size={14} />ADD A HUMAN OBSERVATION</label><textarea id="sim-human-note" placeholder="What changed? What did you try?" value={note} maxLength={400} disabled={disabled} onChange={(e) => setNote(e.target.value)} /><button className="sim-secondary" disabled={disabled || !note.trim()}>Record note at {simClock(frame.time, frame.config)}</button></form>
    <div className="sim-log-heading"><span>EVENT MEMORY</span><span>{frame.events.length} entries</span></div>
    <div className="sim-event-log">{[...frame.events].reverse().map((event) => <button key={event.id} onClick={() => onSeek(event.time)}><span className={`sim-event-dot ${event.kind}`} /><span><time>{simClock(event.time, frame.config, true)}</time><strong>{event.title}</strong><p>{event.detail}</p></span></button>)}</div>
  </div>;
}

export function Memories({ runs, current, onOpen, onRemove, onSave }: { runs: RunRecord[]; current: SimState; onOpen: (run: RunRecord) => void; onRemove: (id: string) => void; onSave: () => void }) {
  const currentMetrics = metrics(current);
  return <div className="sim-memories">
    <div className="sim-control-intro"><span className="sim-eyebrow">PERSISTENT ON THIS DEVICE</span><h2>Every run leaves a memory.</h2><p>Keep outcomes and human notes. Revisit what happened under different conditions.</p></div>
    <button className="sim-primary" onClick={onSave} disabled={current.time === 0}><History size={15} />Save current live run</button>
    <p className="sim-memory-meta">Keeps the latest 3 runs. Saved replay is sampled every 10 simulated seconds.</p>
    {runs.length === 0 && <div className="sim-empty-memory"><History size={32} strokeWidth={1} /><strong>Your first experiment starts here.</strong><p>Run a dry scenario, save it, then change the rain or fleet size and compare the outcomes.</p></div>}
    {runs.map((run) => {
      const last = run.frames.at(-1)!;
      const past = metrics(last);
      return <article className="sim-memory-card" key={run.id}><div><span>{new Date(run.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · {duration(last.time)} simulated</span><button aria-label={`Delete saved run ${run.name}`} className="sim-icon-button" onClick={() => onRemove(run.id)}><Trash2 size={13} /></button></div><h3>{run.name}</h3><p>{last.config.fleetSize} trucks · {last.config.rainfall} mm/hr · {last.config.surface}</p><div className="sim-comparison"><span /><span>Saved</span><span>Viewing</span><span>Throughput</span><strong>{past.production.toFixed(0)} t/hr</strong><strong>{currentMetrics.production.toFixed(0)} t/hr</strong><span>Delivered</span><strong>{last.delivered.toFixed(0)} t</strong><strong>{current.delivered.toFixed(0)} t</strong><span>Loader busy</span><strong>{past.utilization.toFixed(0)}%</strong><strong>{currentMetrics.utilization.toFixed(0)}%</strong><span>Duration</span><strong>{duration(last.time)}</strong><strong>{duration(current.time)}</strong></div><button className="sim-secondary" onClick={() => onOpen(run)}>Revisit this run <ArrowUpRight size={14} /></button></article>;
    })}
    {runs.length > 0 && <p className="sim-model-disclaimer">Runs may use different settings and durations. These comparisons show recorded outcomes; they do not isolate the effect of one intervention.</p>}
  </div>;
}
