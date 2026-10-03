import { memo, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BookmarkPlus, Check, ClipboardList, Copy, FileText, History, Info, Lightbulb, Pencil, Play, Sparkles, Trash2, X } from 'lucide-react';
import { metrics } from '../engine';
import { decisionsLine, recall } from '../episodes';
import { EXAMPLE_LOG, LOG_PROMPT, parseShiftLog } from '../shiftlog';
import { duration, ENGINE_VERSION, rainTotal, routingLabels, simClock } from '../model';
import type { SimConfig, SimState } from '../model';
import { stateAt } from '../recording';
import { MAX_RUNS } from '../storage';
import type { LegacyRun, RunSummary, SavedRun, StoredRun } from '../storage';
import type { Mode } from '../useSimulator';
import { fmt, signed, Sparkline } from './primitives';

/** Plain, inspectable similarity rules. No learned model, score, or prediction. */
export function conditionMatches(a: SimConfig, b: SimConfig) {
  return {
    fleet: Math.abs(a.trucks.length - b.trucks.length) <= 1,
    cut: a.roads['narrow-cut'].open === b.roads['narrow-cut'].open,
    routing: a.routing === b.routing,
    rain: Math.abs(rainTotal(a.rain) - rainTotal(b.rain)) <= 5,
  };
}

/** Settings in effect when the run was saved: the last applied change, or the starting settings. */
export function finalConfig(run: StoredRun): SimConfig {
  for (let i = run.actions.length - 1; i >= 0; i--) { const a = run.actions[i]; if (a.kind === 'config') return a.config; }
  return run.config;
}

export function outcomeLabel(s: RunSummary, config: SimConfig) {
  if (s.status === 'complete') return `Target met at ${simClock(s.duration, config)}`;
  if (s.status === 'deadline') return `Ended at ${Math.round(s.processed / s.target * 100)}% of target`;
  if (s.status === 'exhausted') return 'Material ran out';
  return `In progress at +${duration(s.duration)}`;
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

/** Rebuild a shift from a pasted log of what happened, for example one written by a work-memory assistant. */
function FromNotes({ onReconstruct }: { onReconstruct: (text: string) => void }) {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const parsed = useMemo(() => text.trim() ? parseShiftLog(text) : null, [text]);
  return <details className="from-notes">
    <summary><FileText size={14} />Reconstruct a shift from notes <span className="pill">Littlebird</span></summary>
    <p className="fineprint">Ask a work-memory assistant such as Littlebird, which already holds the day’s meetings, radio notes, and messages, to list what happened with the prompt below. Paste its answer here: Cat Track reads only the pasted text, rebuilds the shift with the model, and keeps it as a replayable memory. It never connects to Littlebird or any account.</p>
    <div className="notes-actions">
      <button className="btn small quiet" onClick={() => { navigator.clipboard?.writeText(LOG_PROMPT).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => setCopied(false)); }}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Prompt copied' : 'Copy the prompt'}</button>
      <button className="btn small quiet" onClick={() => setText(EXAMPLE_LOG)}>Use an example log</button>
    </div>
    <textarea className="text-input notes-input" rows={7} value={text} maxLength={6000} placeholder={'8:00 AM rain 5 mm/hr\n8:30 AM routing changed to fastest\n9:30 AM soft spot on narrow cut\n9:40 AM grader sent to narrow cut\nnote: …'} onChange={(e) => setText(e.target.value)} aria-label="Shift log" />
    {parsed && <ul className="notes-preview">{parsed.lines.slice(0, 14).map((l, i) => <li key={i} className={l.ok ? 'ok' : 'skip'}><span>{l.line}</span><small>{l.became}</small></li>)}</ul>}
    {parsed && <button className="btn primary small" disabled={!parsed.events} onClick={() => { onReconstruct(text); setText(''); }}><Play size={13} />Reconstruct this shift ({parsed.events} event{parsed.events === 1 ? '' : 's'})</button>}
  </details>;
}

function Comparison({ frame, baseline, onClear }: { frame: SimState; baseline: SavedRun; onClear: () => void }) {
  const end = baseline.recording.end;
  const at = Math.min(frame.time, end.time);
  const theirs = stateAt(baseline.recording, at);
  const ours = metrics(frame), past = metrics(theirs);
  const sameTarget = baseline.config.target === frame.config.target && baseline.config.shiftHours === frame.config.shiftHours;
  const rows: [string, number, number, string, boolean][] = [
    ['Processed', ours.processed, past.processed, ' t', false],
    ['Delivered raw', ours.delivered, past.delivered, ' t', false],
    ['To waste dump', ours.waste, past.waste, ' t', false],
    ['Crusher buffer', ours.buffer, past.buffer, ' t', false],
    ['Trucks waiting or blocked', ours.queue.loader + ours.queue.crusher + ours.queue.waste + ours.queue.road + ours.queue.blocked, past.queue.loader + past.queue.crusher + past.queue.waste + past.queue.road + past.queue.blocked, '', true],
  ];
  return <section className="compare">
    <div className="compare-head">
      <span><ArrowLeftRight size={15} />Comparing with <strong>{baseline.name}</strong></span>
      <button className="icon-btn" aria-label="Stop comparing" onClick={onClear}><X size={15} /></button>
    </div>
    <p className="compare-note">{frame.time > end.time ? `The saved run ends at +${duration(end.time)}; showing its final second against +${duration(frame.time)} here.` : `Both runs at +${duration(at)} elapsed.`}</p>
    {!sameTarget && <p className="compare-warn"><Info size={13} />Different job: {fmt(baseline.config.target)} t in {baseline.config.shiftHours} h vs {fmt(frame.config.target)} t in {frame.config.shiftHours} h. Compare tonnes, not progress.</p>}
    <table>
      <thead><tr><th /><th>Viewing</th><th>Memory</th><th>Difference</th></tr></thead>
      <tbody>{rows.map(([label, a, b, unit, invert]) => <tr key={label}>
        <th scope="row">{label}</th><td>{fmt(a)}{unit}</td><td>{fmt(b)}{unit}</td>
        <td className={Math.abs(a - b) < 0.5 ? 'flat' : (a > b) !== invert ? 'up' : 'down'}>{signed(a - b, 0, unit)}</td>
      </tr>)}</tbody>
    </table>
    <p className="fineprint">Recorded outcomes under each run’s own settings. A difference shows what happened, not why.</p>
  </section>;
}

interface Props {
  stored: StoredRun[];
  legacy: LegacyRun[];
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
  onRemoveLegacy: (run: LegacyRun) => void;
  onRename: (id: string, name: string) => void;
  onBaseline: (id: string | null) => void;
  onUseConditions: (config: SimConfig, name: string) => void;
  onExamples: () => void;
  onHandoff: () => void;
  onRecallSeen: () => void;
  onReconstruct: (text: string) => void;
}

export const MemoryPanel = memo(function MemoryPanel({ stored, legacy, live, frame, mode, memory, unsaved, linkedId, baseline, baselineId, onSave, onOpen, onClose, onRemove, onRemoveLegacy, onRename, onBaseline, onUseConditions, onExamples, onHandoff, onRecallSeen, onReconstruct }: Props) {
  const linked = stored.find((r) => r.id === linkedId);
  const [name, setName] = useState(linked?.name ?? live.config.name);
  useEffect(() => setName(linked?.name ?? live.config.name), [linked?.name, live.config.name]);
  const notes = live.events.filter((e) => e.kind === 'note').length;
  const m = metrics(live);
  const closest = useMemo(() => {
    if (stored.length < 2) return null;
    let best: { id: string; count: number } | null = null;
    for (const run of stored) {
      const count = Object.values(conditionMatches(finalConfig(run), live.config)).filter(Boolean).length;
      if (count >= 3 && (!best || count > best.count)) best = { id: run.id, count };
    }
    return best?.id ?? null;
  }, [stored, live.config]);
  const recalled = useMemo(() => recall(live.config, stored, linkedId), [live.config, stored, linkedId]);
  const hasExamples = stored.some((r) => r.id.startsWith('example-'));
  useEffect(() => { if (recalled.length) onRecallSeen(); }, [recalled.length, onRecallSeen]);

  return <div className="panel-body memory">
    <header className="panel-intro">
      <h2>Memory</h2>
      <p>Save runs on this device. Replay them exactly, annotate what you learned, and compare outcomes.</p>
    </header>

    <section className={`save-card ${unsaved ? 'is-unsaved' : ''}`}>
      <div className="save-card-head">
        <span className="dot" aria-hidden="true" />
        <div><strong>Live run</strong><small>{fmt(m.processed)} / {fmt(m.target)} t processed · +{duration(live.time)} · {notes} note{notes === 1 ? '' : 's'} · {live.time < 1 ? 'not started' : unsaved ? (linked ? 'changes since last save' : 'not saved yet') : 'saved'}</small></div>
      </div>
      <label className="label" htmlFor="memory-name">Memory name</label>
      <input id="memory-name" className="text-input" value={name} maxLength={70} onChange={(e) => setName(e.target.value)} />
      <div className="save-actions">
        <button className="btn primary" disabled={live.time < 1 || (!unsaved && name === linked?.name)} onClick={() => onSave({ name })}>
          {linked ? <><Check size={15} />Update memory</> : <><BookmarkPlus size={15} />Save to memory</>}
        </button>
        {linked && <button className="btn quiet" disabled={live.time < 1} onClick={() => onSave({ name: name === linked.name ? `${name} (copy)` : name, asNew: true })}><Copy size={14} />Save as new</button>}
        <button className="btn quiet" disabled={live.time < 1} onClick={onHandoff} title="Situation, what happened, notes, decisions, and outcome so far, for the next superintendent"><ClipboardList size={14} />Shift handoff</button>
      </div>
      {live.time < 1 && <small className="hint is-visible">Press Play to generate a run worth remembering.</small>}
    </section>

    {baseline && <Comparison frame={frame} baseline={baseline} onClear={() => onBaseline(null)} />}

    {recalled.length > 0 && <section className="recall" aria-label="Similar past shifts">
      <div className="group-title"><span><Lightbulb size={14} />Similar past shifts: what was tried</span><span className="count">{recalled.length}</span></div>
      <ol className="recall-list">
        {recalled.map(({ run, signals, episode }, i) => <li key={run.id} className={`recall-item ${i === 0 && recalled.length > 1 ? 'is-best' : ''}`}>
          <div className="recall-head">
            <strong>{run.name}</strong>
            <span className="recall-score">{Math.round(episode.progress * 100)}%<small> of target</small></span>
          </div>
          <div className="tags">{signals.map((sig) => <span key={sig.key} className={sig.matched ? 'tag match' : 'tag'} title={sig.matched ? 'Same as this shift' : 'Different from this shift'}>{sig.label}</span>)}</div>
          <p className="recall-line"><b>Tried</b>{decisionsLine(episode)}</p>
          {episode.observations[0] && <p className="recall-line"><b>Noted</b>{episode.observations[0].clock}: “{episode.observations[0].text}”</p>}
          <p className="recall-line"><b>Outcome</b>{episode.outcome}</p>
          <div className="run-actions">
            {memory?.id === run.id && mode === 'memory' ? <button className="btn small primary" onClick={onClose}><X size={13} />Close</button> : <button className="btn small quiet" disabled={run.engine !== ENGINE_VERSION} onClick={() => onOpen(run.id)}><Play size={13} />Replay</button>}
            <button className={`btn small ${baselineId === run.id ? 'is-on' : 'quiet'}`} aria-pressed={baselineId === run.id} disabled={run.engine !== ENGINE_VERSION} onClick={() => onBaseline(baselineId === run.id ? null : run.id)}><ArrowLeftRight size={13} />{baselineId === run.id ? 'Comparing' : 'Compare'}</button>
          </div>
        </li>)}
      </ol>
      <p className="fineprint">Matched on five visible rules: weather (both dry, or rain within 5 mm), road problem, narrow cut open or closed, fleet within one truck, and the same job. Equally similar shifts are listed by how much of their target they processed. Each outcome happened under that shift’s own decisions; it is a record, not a prediction for this one.</p>
    </section>}

    <FromNotes onReconstruct={onReconstruct} />

    <div className="group-title"><span>Saved memories</span><span className="count">{stored.length} of {MAX_RUNS}</span></div>
    {stored.length === 0 && <div className="empty">
      <History size={28} strokeWidth={1.5} />
      <strong>Your first memory starts here</strong>
      <p>Run the standard shift and save it. Then try the morning storm or a different routing rule, save again, and compare what happened.</p>
      <button className="btn small quiet" onClick={onExamples}><History size={13} />Load an example site history</button>
    </div>}
    {stored.length > 0 && !hasExamples && <button className="link-btn add-examples" onClick={onExamples}><History size={13} />Add an example site history: the morning storm three ways</button>}

    <ul className="runs">
      {stored.map((run) => {
        const config = finalConfig(run);
        const match = conditionMatches(config, live.config);
        const isOpen = memory?.id === run.id && mode === 'memory';
        const isBaseline = baselineId === run.id;
        const current = run.engine === ENGINE_VERSION;
        const s = run.summary;
        return <li key={run.id} className={`run ${isOpen ? 'is-open' : ''} ${isBaseline ? 'is-baseline' : ''}`}>
          <div className="run-top">
            <RunName run={run} onRename={onRename} />
            <small>{new Date(run.savedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · +{duration(s.duration)}{run.id === linkedId ? ' · live run' : ''} · simulated</small>
          </div>
          <p className={`outcome ${s.status}`}>{outcomeLabel(s, config)}</p>
          {closest === run.id && <p className="similar" title="Compared by fleet size (±1 truck), narrow cut open or closed, routing rule, and total rain over the shift (±5 mm), using the settings in effect at the end of each run. A settings match, not a prediction."><Sparkles size={13} />Closest settings to your live run</p>}
          <div className="tags">
            <span className={match.fleet ? 'tag match' : 'tag'}>{config.trucks.length} trucks</span>
            <span className={match.cut ? 'tag match' : 'tag'}>Cut {config.roads['narrow-cut'].open ? 'open' : 'closed'}</span>
            <span className={match.routing ? 'tag match' : 'tag'}>{routingLabels[config.routing]}</span>
            <span className={match.rain ? 'tag match' : 'tag'}>{rainTotal(config.rain) ? `Rain ${Number(rainTotal(config.rain).toFixed(1))} mm` : 'Dry'}</span>
            {s.interventions > 0 && <span className="tag">{s.interventions} intervention{s.interventions > 1 ? 's' : ''}</span>}
            {!current && <span className="tag warn" title="Saved by an earlier version of the simulation engine. Its saved summary and events are kept unchanged, but replaying it with this engine would not reproduce what was saved.">Earlier engine · summary only</span>}
          </div>
          <div className="run-stats">
            <div><strong>{fmt(s.processed)}</strong><small>/ {fmt(s.target)} t</small></div>
            <div><strong>{fmt(s.delivered)}</strong><small>delivered</small></div>
            <div><strong>{fmt(s.waste)}</strong><small>to waste</small></div>
            <div><strong>{s.notes}</strong><small>notes</small></div>
            <Sparkline className="run-spark" values={run.series.map((p) => p[1])} max={s.target} width={260} height={34} />
          </div>
          <div className="run-actions">
            {isOpen ? <button className="btn small primary" onClick={onClose}><X size={13} />Close</button> : <button className="btn small primary" disabled={!current} title={current ? undefined : 'Saved by an earlier engine; only its summary is available.'} onClick={() => onOpen(run.id)}><Play size={13} />Replay</button>}
            <button className={`btn small ${isBaseline ? 'is-on' : 'quiet'}`} aria-pressed={isBaseline} disabled={!current && !isBaseline} title={current ? undefined : 'Saved by an earlier engine; it can’t be replayed for comparison.'} onClick={() => onBaseline(isBaseline ? null : run.id)}><ArrowLeftRight size={13} />{isBaseline ? 'Comparing' : 'Compare'}</button>
            <button className="btn small quiet" onClick={() => onUseConditions(run.config, run.name)} title="Load this memory's starting settings into the editor"><Copy size={13} />Reuse</button>
            <button className="icon-btn danger" aria-label={`Delete ${run.name}`} onClick={() => onRemove(run)}><Trash2 size={14} /></button>
          </div>
        </li>;
      })}
    </ul>

    {(['quarry-v1', 'loop'] as const).map((origin) => {
      const runs = legacy.filter((r) => r.origin === origin);
      if (!runs.length) return null;
      return <section className="legacy" key={origin}>
        <div className="group-title"><span>{origin === 'loop' ? 'Earlier single-loop memories' : 'First quarry model memories'}</span><span className="count">{runs.length}</span></div>
        <p className="fineprint">{origin === 'loop'
          ? <>Saved with the previous simulator (tag <code>simulator-v1</code>), which modeled one haul loop with no crusher or job target.</>
          : <>Saved with the first quarry model (checkpoint 1): flat roads, one payload size, and continuous loading. This model adds grades, truck models, bucket passes, and road-by-road weather, so replaying them would not reproduce what was saved.</>} Their data is kept unchanged; they can’t be replayed or compared here.</p>
        <ul className="runs">{runs.map((run) => <li key={run.id} className="run legacy-run">
          <div className="run-top"><h3><span>{run.name}</span></h3><small>{new Date(run.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · +{duration(run.duration)} · {run.processed !== undefined && run.target ? `${fmt(run.processed)} / ${fmt(run.target)} t processed` : `${fmt(run.delivered)} t delivered`} · {run.notes} notes</small></div>
          <div className="run-actions"><button className="icon-btn danger" aria-label={`Delete ${run.name}`} onClick={() => onRemoveLegacy(run)}><Trash2 size={14} /></button></div>
        </li>)}</ul>
      </section>;
    })}

    {stored.length > 0 && <p className="fineprint">Tags show the settings in effect at the end of each run; Reuse loads its starting settings. Memories are stored in this browser only and are simulated results, not observed site records. Each replay is rebuilt exactly from the saved starting settings and recorded actions.</p>}
  </div>;
});
