import { memo, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BookmarkPlus, Check, Copy, History, Pencil, Play, Sparkles, Trash2, X } from 'lucide-react';
import { metrics, sampleFrame } from '../engine';
import { duration, MAX_SECONDS } from '../model';
import type { SimConfig, SimState } from '../model';
import { MAX_RUNS } from '../storage';
import type { SavedRun, StoredRun } from '../storage';
import type { Mode } from '../useSimulator';
import { fmt, signed, Sparkline } from './primitives';

/** Plain, inspectable similarity rules. No learned model, score, or prediction. */
export function conditionMatches(a: SimConfig, b: SimConfig) {
  return {
    rain: Math.abs(a.rainfall - b.rainfall) <= 5,
    surface: a.surface === b.surface,
    restriction: a.bottleneck === b.bottleneck,
    fleet: Math.abs(a.fleetSize - b.fleetSize) <= 1,
  };
}

function RunName({ run, onRename }: { run: StoredRun; onRename: (id: string, name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(run.name);
  useEffect(() => setName(run.name), [run.name]);
  if (!editing) return <h3><span>{run.name}</span><button className="icon-btn" aria-label={`Rename ${run.name}`} onClick={() => setEditing(true)}><Pencil size={13} /></button></h3>;
  const done = () => { setEditing(false); if (name.trim() && name !== run.name) onRename(run.id, name); else setName(run.name); };
  return <form className="rename" onSubmit={(e) => { e.preventDefault(); done(); }}>
    <input autoFocus value={name} maxLength={70} aria-label="Memory name" onChange={(e) => setName(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Escape') { setName(run.name); setEditing(false); } }} />
  </form>;
}

function Comparison({ frame, baseline, onClear }: { frame: SimState; baseline: SavedRun; onClear: () => void }) {
  const end = baseline.frames.at(-1)!;
  const at = Math.min(frame.time, end.time);
  const theirs = sampleFrame(baseline.frames, at);
  const ours = metrics(frame), past = metrics(theirs);
  const rows: [string, number, number, number, string][] = [
    ['Production', ours.production, past.production, 0, ' t/hr'],
    ['Delivered', frame.delivered, theirs.delivered, 0, ' t'],
    ['Loader busy', ours.utilization, past.utilization, 0, '%'],
    ['Road queue', ours.roadQueue, past.roadQueue, 0, ''],
    ['Surface wetness', frame.wetness * 100, theirs.wetness * 100, 0, '%'],
  ];
  return <section className="compare">
    <div className="compare-head">
      <span><ArrowLeftRight size={15} />Comparing with <strong>{baseline.name}</strong></span>
      <button className="icon-btn" aria-label="Stop comparing" onClick={onClear}><X size={15} /></button>
    </div>
    <p className="compare-note">{frame.time > end.time ? `The saved run ends at +${duration(end.time)}; showing its final second.` : `Both runs at +${duration(at)} elapsed.`}</p>
    <table>
      <thead><tr><th /><th>Viewing</th><th>Memory</th><th>Difference</th></tr></thead>
      <tbody>{rows.map(([label, a, b, digits, unit]) => <tr key={label}>
        <th scope="row">{label}</th><td>{fmt(a, digits)}{unit}</td><td>{fmt(b, digits)}{unit}</td>
        <td className={Math.abs(a - b) < 0.5 ? 'flat' : a > b ? 'up' : 'down'}>{signed(a - b, digits, unit)}</td>
      </tr>)}</tbody>
    </table>
    <p className="fineprint">Recorded outcomes under each run’s own settings. A difference shows what happened, not why.</p>
  </section>;
}

interface Props {
  stored: StoredRun[];
  live: SimState;
  frame: SimState;
  mode: Mode;
  memory: SavedRun | null;
  unsaved: boolean;
  linkedId: string | null;
  baseline: SavedRun | null;
  baselineId: string | null;
  onSave: (options: { name?: string; asNew?: boolean }) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
  onRemove: (run: StoredRun) => void;
  onRename: (id: string, name: string) => void;
  onBaseline: (id: string | null) => void;
  onUseConditions: (config: SimConfig, name: string) => void;
}

export const MemoryPanel = memo(function MemoryPanel({ stored, live, frame, mode, memory, unsaved, linkedId, baseline, baselineId, onSave, onOpen, onClose, onRemove, onRename, onBaseline, onUseConditions }: Props) {
  const linked = stored.find((r) => r.id === linkedId);
  const [name, setName] = useState(linked?.name ?? live.config.name);
  useEffect(() => setName(linked?.name ?? live.config.name), [linked?.name, live.config.name]);
  const notes = live.events.filter((e) => e.kind === 'note').length;
  const closest = useMemo(() => {
    if (stored.length < 2) return null;
    let best: { id: string; count: number } | null = null;
    for (const run of stored) {
      const count = Object.values(conditionMatches(run.configs.at(-1)!, live.config)).filter(Boolean).length;
      if (count >= 3 && (!best || count > best.count)) best = { id: run.id, count };
    }
    return best?.id ?? null;
  }, [stored, live.config]);

  return <div className="panel-body memory">
    <header className="panel-intro">
      <h2>Memory</h2>
      <p>Save runs on this device. Replay them, annotate what you learned, and compare outcomes.</p>
    </header>

    <section className={`save-card ${unsaved ? 'is-unsaved' : ''}`}>
      <div className="save-card-head">
        <span className="dot" aria-hidden="true" />
        <div><strong>Live run</strong><small>+{duration(live.time)} of {duration(MAX_SECONDS)} · {notes} note{notes === 1 ? '' : 's'} · {live.time < 1 ? 'not started' : unsaved ? (linked ? 'changes since last save' : 'not saved yet') : 'saved'}</small></div>
      </div>
      <label className="label" htmlFor="memory-name">Memory name</label>
      <input id="memory-name" className="text-input" value={name} maxLength={70} onChange={(e) => setName(e.target.value)} />
      <div className="save-actions">
        <button className="btn primary" disabled={live.time < 1 || (!unsaved && name === linked?.name)} onClick={() => onSave({ name })}>
          {linked ? <><Check size={15} />Update memory</> : <><BookmarkPlus size={15} />Save to memory</>}
        </button>
        {linked && <button className="btn quiet" disabled={live.time < 1} onClick={() => onSave({ name: name === linked.name ? `${name} (copy)` : name, asNew: true })}><Copy size={14} />Save as new</button>}
      </div>
      {live.time < 1 && <small className="hint is-visible">Press Play to generate a run worth remembering.</small>}
    </section>

    {baseline && <Comparison frame={frame} baseline={baseline} onClear={() => onBaseline(null)} />}

    <div className="group-title"><span>Saved memories</span><span className="count">{stored.length} of {MAX_RUNS}</span></div>
    {stored.length === 0 && <div className="empty">
      <History size={28} strokeWidth={1.5} />
      <strong>Your first memory starts here</strong>
      <p>Run a dry baseline and save it. Then add rain or a road restriction, save again, and compare what happened.</p>
    </div>}

    <ul className="runs">
      {stored.map((run) => {
        const config = run.configs.at(-1)!;
        const match = conditionMatches(config, live.config);
        const average = run.summary.duration ? run.summary.delivered / run.summary.duration * 3600 : 0;
        const isOpen = memory?.id === run.id && mode === 'memory';
        const isBaseline = baselineId === run.id;
        return <li key={run.id} className={`run ${isOpen ? 'is-open' : ''} ${isBaseline ? 'is-baseline' : ''}`}>
          <div className="run-top">
            <RunName run={run} onRename={onRename} />
            <small>{new Date(run.savedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · +{duration(run.summary.duration)}{run.id === linkedId ? ' · live run' : ''}</small>
          </div>
          {closest === run.id && <p className="similar" title="Compared by rainfall (±5 mm/hr), road surface, road restriction, and fleet size (±1 truck). A settings match, not a prediction."><Sparkles size={13} />Closest conditions to your live run</p>}
          <div className="tags">
            <span className={match.fleet ? 'tag match' : 'tag'}>{config.fleetSize} trucks</span>
            <span className={match.rain ? 'tag match' : 'tag'}>{config.rainfall ? `Rain ${config.rainfall} mm/hr` : 'Dry'}</span>
            <span className={match.surface ? 'tag match' : 'tag'}>{config.surface === 'clay' ? 'Clay' : 'Gravel'}</span>
            <span className={match.restriction ? 'tag match' : 'tag'}>{config.bottleneck ? 'Restricted' : 'Open road'}</span>
            {run.configs.length > 1 && <span className="tag">{run.configs.length - 1} change{run.configs.length > 2 ? 's' : ''}</span>}
          </div>
          <div className="run-stats">
            <div><strong>{fmt(run.summary.delivered)}</strong><small>tonnes</small></div>
            <div><strong>{fmt(average)}</strong><small>avg t/hr</small></div>
            <div><strong>{run.summary.peakRoadQueue}</strong><small>peak queue</small></div>
            <div><strong>{run.summary.notes}</strong><small>notes</small></div>
            <Sparkline className="run-spark" values={run.series.map((p) => p[1])} width={260} height={34} />
          </div>
          <div className="run-actions">
            {isOpen ? <button className="btn small primary" onClick={onClose}><X size={13} />Close</button> : <button className="btn small primary" onClick={() => onOpen(run.id)}><Play size={13} />Replay</button>}
            <button className={`btn small ${isBaseline ? 'is-on' : 'quiet'}`} aria-pressed={isBaseline} onClick={() => onBaseline(isBaseline ? null : run.id)}><ArrowLeftRight size={13} />{isBaseline ? 'Comparing' : 'Compare'}</button>
            <button className="btn small quiet" onClick={() => onUseConditions(run.configs[0], run.name)} title="Load this memory's starting conditions into the editor"><Copy size={13} />Reuse</button>
            <button className="icon-btn danger" aria-label={`Delete ${run.name}`} onClick={() => onRemove(run)}><Trash2 size={14} /></button>
          </div>
        </li>;
      })}
    </ul>
    {stored.length > 0 && <p className="fineprint">Memories are stored in this browser only. Replays keep a recorded snapshot every 5 simulated seconds; machine motion between snapshots is interpolated.</p>}
  </div>;
});
