import { memo } from 'react';
import type { CSSProperties } from 'react';
import { Activity, Crosshair, CloudRain, Gauge, GitBranch, History, Mountain, Pickaxe, Route, ScanEye, Sun, Tag, X } from 'lucide-react';
import { metrics, sampleFrame } from '../engine';
import { duration, simClock } from '../model';
import type { SimState } from '../model';
import { phaseColor, phaseLabels } from '../phases';
import type { SavedRun } from '../storage';
import type { Mode } from '../useSimulator';
import type { SceneStats, ViewName } from '../../scene/World';
import { fmt, signed } from './primitives';

const views: { id: ViewName; label: string; icon: typeof ScanEye; key: string }[] = [
  { id: 'overview', label: 'Whole site', icon: ScanEye, key: '1' },
  { id: 'loading', label: 'Loading face', icon: Pickaxe, key: '2' },
  { id: 'haul', label: 'Haul road', icon: Route, key: '3' },
  { id: 'dump', label: 'Tipping area', icon: Mountain, key: '4' },
];

export const Kpis = memo(function Kpis({ frame, baseline }: { frame: SimState; baseline: SavedRun | null }) {
  const m = metrics(frame);
  const baselineEnd = baseline ? baseline.frames.at(-1)!.time : 0;
  const past = baseline && frame.time <= baselineEnd ? sampleFrame(baseline.frames, frame.time) : null;
  const pm = past ? metrics(past) : null;
  const delta = (value: number, base: number | undefined, unit: string, invert = false) => {
    if (base === undefined) return null;
    const d = value - base;
    const tone = Math.abs(d) < 0.5 ? 'flat' : (d > 0) !== invert ? 'up' : 'down';
    return <em className={`delta ${tone}`} title="Difference from the compared memory at the same elapsed time">{signed(d, 0, unit)} vs memory</em>;
  };
  const rain = frame.config.rainfall;
  return <div className="kpis" aria-label="Key operating measures">
    <div className="kpi hero">
      <span>Production</span>
      <strong>{fmt(m.production)}<small>t/hr</small></strong>
      {delta(m.production, pm?.production, '') ?? (baseline && !past
        ? <em title="The compared memory is shorter than this point in the run">Memory ended at +{duration(baselineEnd)}</em>
        : <em>{frame.time < 600 ? 'Warming up · since start' : 'From unloads · last 10 min'}</em>)}
    </div>
    <div className="kpi">
      <span>Delivered</span>
      <strong>{fmt(frame.delivered)}<small>t</small></strong>
      {delta(frame.delivered, past?.delivered, ' t') ?? <em>{m.totalCycles} load{m.totalCycles === 1 ? '' : 's'} tipped</em>}
    </div>
    <div className="kpi">
      <span>Loader busy</span>
      <strong>{fmt(m.utilization)}<small>%</small></strong>
      <em>{m.loadingQueue ? `${m.loadingQueue} truck${m.loadingQueue > 1 ? 's' : ''} waiting` : 'No trucks waiting'}</em>
    </div>
    <div className={`kpi ${m.roadQueue >= 3 ? 'alert' : ''}`}>
      <span>Road queue</span>
      <strong>{m.roadQueue}<small>truck{m.roadQueue === 1 ? '' : 's'}</small></strong>
      {delta(m.roadQueue, pm?.roadQueue, '', true) ?? <em>{frame.config.bottleneck ? 'Restriction in place' : 'Stopped on the haul road'}</em>}
    </div>
    <div className="kpi weather" style={{ '--wet': `${frame.wetness * 100}%` } as CSSProperties}>
      <span>{rain ? <CloudRain size={13} /> : <Sun size={13} />}{rain ? `Rain ${rain} mm/hr` : 'Dry'} · {frame.config.surface === 'clay' ? 'Clay' : 'Gravel'}</span>
      <strong>{fmt(frame.wetness * 100)}<small>% wet</small></strong>
      <i className="wet-bar" aria-hidden="true" />
    </div>
  </div>;
});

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
  return <>
    {mode !== 'live' && <div className={`mode-banner ${mode}`} role="status">
      <History size={15} />
      <span>{mode === 'history'
        ? <>Rewound to <strong>{simClock(frame.time, frame.config, true)}</strong> · {duration(liveTime - frame.time)} before live</>
        : <>Replaying memory <strong>{memoryName}</strong></>}</span>
      {mode === 'history' && <button className="btn small primary" onClick={onBranch}><GitBranch size={13} />Branch from here</button>}
      <button className="btn small quiet" onClick={onReturnLive}>{mode === 'memory' ? 'Close memory' : 'Return to live'}</button>
    </div>}

    <div className="toolbar" role="toolbar" aria-label="3D view">
      <div className="tool-group">
        {views.map((v) => { const Icon = v.icon; return <button key={v.id} className={view === v.id && !follow ? 'is-on' : ''} aria-pressed={view === v.id && !follow} onClick={() => onView(v.id)} aria-label={v.label} aria-keyshortcuts={v.key} data-tip={`${v.label} · ${v.key}`}><Icon size={17} /></button>; })}
      </div>
      <div className="tool-group">
        <button className={labels ? 'is-on' : ''} aria-pressed={labels} onClick={onLabels} aria-label="Show labels" data-tip="Labels · L"><Tag size={16} /></button>
        <button className={economy ? 'is-on' : ''} aria-pressed={economy} onClick={onEconomy} aria-label="Performance mode" data-tip={economy ? 'Performance mode on' : 'Performance mode'}><Gauge size={16} /></button>
        <button className={showStats ? 'is-on' : ''} aria-pressed={showStats} onClick={onStats} aria-label="Show rendering stats" data-tip="Rendering stats"><Activity size={16} /></button>
      </div>
    </div>

    {truck && <div className="machine-card" style={{ '--phase': phaseColor[truck.phase] } as CSSProperties}>
      <div className="machine-card-head">
        <strong>{truck.id}</strong><span className="phase-pill"><i />{phaseLabels[truck.phase]}</span>
        <button className="icon-btn" aria-label="Deselect truck" onClick={() => onSelect(null)}><X size={15} /></button>
      </div>
      <dl>
        <div><dt>Speed</dt><dd>{fmt(truck.speed, 1)} <small>km/h</small></dd></div>
        <div><dt>Payload</dt><dd>{fmt(truck.payload, 1)} <small>/ {frame.config.truckCapacity} t</small></dd></div>
        <div><dt>Cycles</dt><dd>{truck.cycles}</dd></div>
        <div><dt>Fuel used</dt><dd>{fmt(truck.fuelUsed, 1)} <small>L</small></dd></div>
      </dl>
      <button className={`btn small ${follow ? 'primary' : 'quiet'}`} onClick={() => onFollow(!follow)}><Crosshair size={14} />{follow ? 'Stop following' : 'Follow this truck'}</button>
    </div>}

    {showStats && <div className="stats-chip" aria-live="off">
      <span className={stats.fps && stats.fps < 45 ? 'slow' : ''}>{stats.fps || '—'} fps</span><span>{stats.frameMs || '—'} ms</span><span>{stats.calls} draw calls</span><span>{fmt(stats.triangles / 1000)}k tris</span><span>{stats.geometries} geo · {stats.textures} tex</span><span>{economy ? 'Performance' : 'High quality'}</span>
    </div>}
  </>;
});
