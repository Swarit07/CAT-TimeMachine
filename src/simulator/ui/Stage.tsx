import { memo, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Activity, AlertTriangle, Clock, Crosshair, CloudRain, Flag, Gauge, GitBranch, History, Mountain, Pickaxe, Route, ScanEye, SlidersHorizontal, Sun, Tag, X } from 'lucide-react';
import { metrics, modelOf } from '../engine';
import { stateAt } from '../recording';
import { duration, simClock } from '../model';
import type { SimState } from '../model';
import { phaseColor, phaseLabels, truckTask } from '../phases';
import type { SavedRun } from '../storage';
import type { Mode } from '../useSimulator';
import { segmentById } from '../site';
import type { SceneStats, ViewName } from '../../scene/World';
import { fmt, signed } from './primitives';

const views: { id: ViewName; label: string; icon: typeof ScanEye; key: string }[] = [
  { id: 'overview', label: 'Whole site', icon: ScanEye, key: '1' },
  { id: 'loading', label: 'Loading faces', icon: Pickaxe, key: '2' },
  { id: 'haul', label: 'Narrow cut', icon: Route, key: '3' },
  { id: 'dump', label: 'Crusher', icon: Mountain, key: '4' },
];

export const Kpis = memo(function Kpis({ frame, baseline }: { frame: SimState; baseline: SavedRun | null }) {
  const m = metrics(frame);
  const c = frame.config;
  const baselineEnd = baseline ? baseline.recording.end.time : 0;
  const past = baseline && frame.time <= baselineEnd ? stateAt(baseline.recording, frame.time) : null;
  const pm = past ? metrics(past) : null;
  const sameTarget = !baseline || baseline.config.target === c.target;
  const delta = (value: number, base: number | undefined, unit: string, invert = false) => {
    if (base === undefined) return null;
    const d = value - base;
    const tone = Math.abs(d) < 0.5 ? 'flat' : (d > 0) !== invert ? 'up' : 'down';
    return <em className={`delta ${tone}`} title="Difference from the compared memory at the same elapsed time">{signed(d, 0, unit)} vs memory</em>;
  };
  const queued = m.queue.loader + m.queue.crusher + m.queue.waste + m.queue.road;
  return <div className="kpis" aria-label="Key operating measures">
    <div className={`kpi hero ${frame.status === 'complete' ? 'done' : ''}`}>
      <span>Processed</span>
      <strong>{fmt(m.processed)}<small>/ {fmt(c.target)} t</small></strong>
      <i className="progress" aria-hidden="true"><b style={{ width: `${m.progress * 100}%` }} /></i>
      {delta(m.processed, pm?.processed, ' t') ?? (baseline && !past
        ? <em title="The compared memory is shorter than this point in the run">Memory ended at +{duration(baselineEnd)}</em>
        : <em>{Math.round(m.progress * 100)}% of target{!sameTarget ? ' · memory had a different target' : ''}</em>)}
    </div>
    <div className="kpi">
      <span>Crusher</span>
      <strong>{fmt(m.processRate)}<small>t/hr</small></strong>
      <em>Buffer {fmt(m.buffer)} / {c.bufferCapacity} t</em>
    </div>
    <div className="kpi">
      <span>Delivered raw</span>
      <strong>{fmt(m.delivered)}<small>t</small></strong>
      {delta(m.delivered, pm?.delivered, ' t') ?? <em>+ {fmt(m.waste)} t to waste dump</em>}
    </div>
    <div className={`kpi ${queued >= 3 || m.queue.blocked ? 'alert' : ''}`}>
      <span>Waiting</span>
      <strong>{queued + m.queue.blocked}<small>truck{queued + m.queue.blocked === 1 ? '' : 's'}</small></strong>
      <em>{m.queue.blocked ? `${m.queue.blocked} blocked` : `Loader ${m.queue.loader} · Tip ${m.queue.crusher + m.queue.waste} · Road ${m.queue.road}`}</em>
    </div>
    <div className="kpi weather" style={{ '--wet': `${m.wettest.wetness * 100}%` } as CSSProperties}>
      <span>{frame.status === 'running' ? <><Clock size={13} />Shift left</> : <><Flag size={13} />Shift</>}</span>
      <strong>{frame.status === 'running' ? duration(m.remainingTime) : frame.status === 'complete' ? 'Done' : frame.status === 'deadline' ? 'Ended' : 'Empty'}</strong>
      <em title={`Wettest road: ${segmentById[m.wettest.seg].label}`}>{m.rain ? <><CloudRain size={12} /> {m.rain} mm/hr · {fmt(m.wettest.wetness * 100)}% wet</> : m.wettest.wetness >= 0.05 ? <><CloudRain size={12} /> Drying · {segmentById[m.wettest.seg].label} {fmt(m.wettest.wetness * 100)}%</> : <><Sun size={12} /> Dry roads</>}</em>
      <i className="wet-bar" aria-hidden="true" />
    </div>
  </div>;
});

const outcomeText = (s: SimState) => s.status === 'complete' ? `Target reached at ${simClock(s.time, s.config)}`
  : s.status === 'deadline' ? `Shift ended at ${Math.round(metrics(s).progress * 100)}% of target`
    : 'Every face is empty before the target';

interface HudProps {
  frame: SimState;
  mode: Mode;
  liveTime: number;
  memoryName?: string;
  selected: string | null;
  follow: boolean;
  view: ViewName;
  labels: boolean;
  economy: boolean;
  showStats: boolean;
  stats: SceneStats;
  onView: (view: ViewName) => void;
  onLabels: () => void;
  onEconomy: () => void;
  onStats: () => void;
  onFollow: (value: boolean) => void;
  onSelect: (id: string | null) => void;
  onReturnLive: () => void;
  onBranch: () => void;
}

export const StageHud = memo(function StageHud({ frame, mode, liveTime, memoryName, selected, follow, view, labels, economy, showStats, stats, onView, onLabels, onEconomy, onStats, onFollow, onSelect, onReturnLive, onBranch }: HudProps) {
  const truck = frame.trucks.find((t) => t.id === selected);
  const blocked = frame.trucks.filter((t) => t.wait === 'no-route' || t.wait === 'no-material').length;
  // On a phone the view controls fold behind one button so they never cover the site; elsewhere they are always shown.
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!toolsOpen) return;
    const away = (event: PointerEvent) => { if (!toolbar.current?.contains(event.target as Node)) setToolsOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setToolsOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [toolsOpen]);
  return <>
    {mode === 'live' && frame.status !== 'running' && <div className={`mode-banner outcome ${frame.status}`} role="status">
      <Flag size={15} /><span><strong>{outcomeText(frame)}</strong> · save it to memory, or rewind and branch to test a different decision</span>
    </div>}
    {mode === 'live' && frame.status === 'running' && blocked > 0 && <div className="mode-banner blocked" role="status">
      <AlertTriangle size={15} /><span><strong>{blocked} truck{blocked > 1 ? 's' : ''} blocked</strong> · {frame.trucks.some((t) => t.wait === 'no-route') ? 'no open route; reopen a road or change the routing rule' : 'no material at the assigned face'}</span>
    </div>}
    {mode !== 'live' && <div className={`mode-banner ${mode}`} role="status">
      <History size={15} />
      <span>{mode === 'history'
        ? <>Rewound to <strong>{simClock(frame.time, frame.config, true)}</strong> · {duration(liveTime - frame.time)} before live</>
        : <>Replaying memory <strong>{memoryName}</strong></>}</span>
      {mode === 'history' && <button className="btn small primary" onClick={onBranch}><GitBranch size={13} />Branch from here</button>}
      <button className="btn small quiet" onClick={onReturnLive}>{mode === 'memory' ? 'Close memory' : 'Return to live'}</button>
    </div>}

    <div className={`toolbar ${toolsOpen ? 'is-open' : ''}`} ref={toolbar}>
      <button className="tools-toggle" aria-expanded={toolsOpen} aria-controls="scene-tools" aria-label="Camera and display" onClick={() => setToolsOpen((open) => !open)}><SlidersHorizontal size={16} /></button>
      <div className="tool-groups" id="scene-tools" role="toolbar" aria-label="3D view">
      <div className="tool-group">
        {views.map((v) => { const Icon = v.icon; return <button key={v.id} className={view === v.id && !follow ? 'is-on' : ''} aria-pressed={view === v.id && !follow} onClick={() => { onView(v.id); setToolsOpen(false); }} aria-label={v.label} aria-keyshortcuts={v.key} data-tip={`${v.label} · ${v.key}`}><Icon size={17} /></button>; })}
      </div>
      <div className="tool-group">
        <button className={labels ? 'is-on' : ''} aria-pressed={labels} onClick={onLabels} aria-label="Show labels" data-tip="Labels · L"><Tag size={16} /></button>
        <button className={economy ? 'is-on' : ''} aria-pressed={economy} onClick={onEconomy} aria-label="Performance mode" data-tip={economy ? 'Performance mode on' : 'Performance mode'}><Gauge size={16} /></button>
        <button className={showStats ? 'is-on' : ''} aria-pressed={showStats} onClick={onStats} aria-label="Show rendering stats" data-tip="Rendering stats"><Activity size={16} /></button>
      </div>
      </div>
    </div>

    {truck && <div className="machine-card" style={{ '--phase': phaseColor[truck.phase] } as CSSProperties}>
      <div className="machine-card-head">
        <strong>{truck.id}</strong><small className="truck-model">{modelOf(truck).label}</small><span className="phase-pill"><i />{phaseLabels[truck.phase]}</span>
        <button className="icon-btn" aria-label="Deselect truck" onClick={() => onSelect(null)}><X size={15} /></button>
      </div>
      <p className="machine-task">{truckTask(truck, frame)}</p>
      <dl>
        <div><dt>Speed</dt><dd>{fmt(truck.speed, 1)} <small>km/h</small></dd></div>
        <div><dt>Payload</dt><dd>{fmt(truck.payload, 1)} <small>/ {modelOf(truck).ratedPayload} t</small></dd></div>
        <div><dt>Loads tipped</dt><dd>{truck.cycles}</dd></div>
        <div><dt>Waiting so far</dt><dd>{duration(truck.time.queueLoader + truck.time.queueTip + truck.time.roadWait + truck.time.blocked)}</dd></div>
      </dl>
      <button className={`btn small ${follow ? 'primary' : 'quiet'}`} onClick={() => onFollow(!follow)}><Crosshair size={14} />{follow ? 'Stop following' : 'Follow this truck'}</button>
    </div>}

    {showStats && <div className="stats-chip" aria-live="off">
      <span className={stats.fps && stats.fps < 45 ? 'slow' : ''}>{stats.fps || '—'} fps</span><span>{stats.frameMs || '—'} ms</span><span>{stats.calls} draw calls</span><span>{fmt(stats.triangles / 1000)}k tris</span><span>{stats.geometries} geo · {stats.textures} tex</span><span>{economy ? 'Performance' : 'High quality'}</span>
    </div>}
  </>;
});
