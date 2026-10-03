import { memo, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Activity, BookOpen, CloudRain, Crosshair, Factory, Flag, Gauge, MessageSquarePlus, Mountain, PenLine, Pickaxe, SlidersHorizontal, Wrench } from 'lucide-react';
import { gradingBlocked, metrics, modelOf } from '../engine';
import { gradingSeconds, surfaces, truckModels } from '../equipment';
import { duration, simClock, timeKeys } from '../model';
import type { EventKind, SimEvent, SimState, TruckTime } from '../model';
import { explainLoad, explainSpeed, phaseColor, phaseLabels, timeLabels, truckTask } from '../phases';
import { nodes, segments } from '../site';
import type { LoaderId, SegmentId } from '../site';
import type { Mode } from '../useSimulator';
import { fmt } from './primitives';

const kindIcon: Record<EventKind, typeof Activity> = { environment: CloudRain, operation: Activity, intervention: SlidersHorizontal, note: PenLine };
const filters = [
  { id: 'all', label: 'All' },
  { id: 'note', label: 'Notes' },
  { id: 'intervention', label: 'Changes' },
  { id: 'alerts', label: 'Conditions' },
] as const;
type Filter = typeof filters[number]['id'];

export const EventJournal = memo(function EventJournal({ events, frame, onSeek }: { events: SimEvent[]; frame: SimState; onSeek: (time: number) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const now = frame.time;
  const list = useMemo(() => [...events].reverse().filter((e) =>
    filter === 'all' || e.kind === filter || (filter === 'alerts' && (e.kind === 'environment' || /queue|Branched|buffer|route|stalled|exhausted|Road|service|Soft|Grading|rutting/i.test(e.title)))), [events, filter]);
  return <section className="journal" aria-label="Event memory">
    <div className="group-title"><span>Event memory</span><span className="count">{events.length}</span></div>
    <div className="chips" role="tablist" aria-label="Filter events">
      {filters.map((f) => <button key={f.id} role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'chip is-on' : 'chip'} onClick={() => setFilter(f.id)}>{f.label}</button>)}
    </div>
    {list.length === 0 && <p className="empty-line">Nothing here yet. Events appear as the run unfolds.</p>}
    <ol className="events">
      {list.map((event) => {
        const Icon = kindIcon[event.kind];
        const later = event.time > now;
        return <li key={event.id}>
          <button className={`event ${event.kind} ${later ? 'is-later' : ''}`} onClick={() => onSeek(event.time)} title="Jump the timeline to this moment">
            <span className="event-icon"><Icon size={13} /></span>
            <span className="event-text">
              <span className="event-meta"><time>{simClock(event.time, frame.config, true)}</time>{later && <em>later</em>}</span>
              <strong>{event.title}</strong>
              <span className="event-detail">{event.detail}</span>
            </span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
});

/** Stacked bar of where truck time went, with a legend of the largest shares. */
function TimeBar({ time, label }: { time: TruckTime; label: string }) {
  const total = timeKeys.reduce((sum, k) => sum + time[k], 0);
  if (!total) return null;
  const parts = timeKeys.filter((k) => time[k] / total >= 0.005);
  return <div className="time-split">
    <span className="time-bar" role="img" aria-label={`${label}: ${parts.map((k) => `${timeLabels[k].label} ${Math.round(time[k] / total * 100)}%`).join(', ')}`}>
      {parts.map((k) => <i key={k} style={{ width: `${time[k] / total * 100}%`, background: timeLabels[k].color }} title={`${timeLabels[k].label}: ${duration(time[k])} (${Math.round(time[k] / total * 100)}%)`} />)}
    </span>
    <ul className="time-legend">
      {[...parts].sort((a, b) => time[b] - time[a]).map((k) => <li key={k}><i style={{ background: timeLabels[k].color }} />{timeLabels[k].label}<b>{Math.round(time[k] / total * 100)}%</b></li>)}
    </ul>
  </div>;
}

interface Props {
  frame: SimState;
  events: SimEvent[];
  mode: Mode;
  selected: string | null;
  follow: boolean;
  onSelect: (id: string | null) => void;
  onFollow: (value: boolean) => void;
  onNote: (text: string) => void;
  onSeek: (time: number) => void;
  onGrade: (segment: SegmentId) => void;
  onAssumptions: (group?: string) => void;
}

export const MachinesPanel = memo(function MachinesPanel({ frame, events, mode, selected, follow, onSelect, onFollow, onNote, onSeek, onGrade, onAssumptions }: Props) {
  const [note, setNote] = useState('');
  const m = metrics(frame);
  const c = frame.config;
  const counts = frame.trucks.reduce<Record<string, number>>((acc, t) => { acc[t.phase] = (acc[t.phase] ?? 0) + 1; return acc; }, {});
  const submit = () => { if (note.trim()) { onNote(note); setNote(''); } };
  const at = simClock(frame.time, frame.config);
  const live = mode === 'live';
  const face = (id: LoaderId) => {
    const l = frame.loaders[id];
    const f = c.faces[id];
    const start = f.ore + f.waste;
    const left = l.ore + l.waste + l.reserved;
    const loading = l.loading ? frame.trucks.find((t) => t.id === l.loading) : null;
    const bay = frame.trucks.find((t) => t.bay?.node === id && t.id !== l.loading);
    const activity = l.exhausted ? 'Face exhausted'
      : loading ? `Loading ${loading.id}: ${!l.spotted ? 'truck reversing in' : `pass ${Math.min(l.passes + 1, loading.plan?.passes ?? 1)} of ${loading.plan?.passes ?? '?'}`} · ${fmt(loading.payload, 1)} t ${loading.material === 'waste' ? 'unsuitable' : 'ore'}`
        : bay ? `${bay.id} ${bay.payload > 0 ? 'pulling out loaded' : 'entering the loading bay'}` : 'Waiting for a truck';
    return <div className="site-row" key={id}>
      <span className="loader-icon"><Pickaxe size={16} /></span>
      <span className="site-main">
        <strong>{nodes[id].label} <small>· {f.bucket} m³ bucket · busy {fmt(m.loaderBusy[id])}%</small></strong>
        <small>{activity}{l.waste > 0 ? ` · ${fmt(l.waste)} t unsuitable to strip first` : ''}</small>
        <span className="bar" aria-label={`${fmt(left)} of ${fmt(start)} tonnes remaining`}><span style={{ width: `${start ? left / start * 100 : 0}%` }} /></span>
      </span>
      <span className="site-figure"><strong>{fmt(left)}</strong><small>t left</small></span>
    </div>;
  };

  const pocket = frame.trucks.find((t) => t.bay?.node === 'crusher');
  return <div className="panel-body machines">
    <header className="panel-intro">
      <h2>Site &amp; machines</h2>
      <p>Every value is generated each simulated second. Select a truck to see why it is moving the way it is.</p>
      <button type="button" className="link-btn" onClick={() => onAssumptions()}><BookOpen size={14} />Assumptions &amp; sources</button>
    </header>

    <div className="site-row crusher">
      <span className="loader-icon"><Factory size={16} /></span>
      <span className="site-main">
        <strong>Primary crusher <small>· {fmt(c.crusherRate)} t/hr · busy {fmt(m.crusherBusy)}%</small></strong>
        <small>{fmt(m.processed)} t processed · {fmt(m.delivered)} t delivered · {frame.crusher.unloading ? `${frame.crusher.unloading} tipping` : pocket ? `${pocket.id} ${pocket.payload > 0 ? 'in the pocket' : 'pulling out of the pocket'}` : m.queue.crusher ? `${m.queue.crusher} waiting to tip` : 'pocket free'}</small>
        <span className="bar buffer" aria-label={`Buffer ${fmt(frame.crusher.buffer)} of ${c.bufferCapacity} tonnes`}><span style={{ width: `${frame.crusher.buffer / c.bufferCapacity * 100}%` }} /></span>
      </span>
      <span className="site-figure"><strong>{fmt(frame.crusher.buffer)}</strong><small>/ {c.bufferCapacity} t buffer</small></span>
    </div>
    {face('north')}{face('west')}
    <div className="site-row">
      <span className="loader-icon"><Mountain size={16} /></span>
      <span className="site-main"><strong>Waste dump</strong><small>{fmt(m.waste)} t of unsuitable material received · two tipping bays</small></span>
    </div>

    <section className="roads-status" aria-label="Road conditions" id="road-status">
      <div className="group-title"><span>Roads</span><span className="count">{m.rain ? `Raining ${m.rain} mm/hr` : 'No rain now'}</span></div>
      <ul>
        {segments.map((seg) => {
          const r = frame.roads[seg.id], set = c.roads[seg.id];
          const blocked = live ? gradingBlocked(frame, seg.id) : 'Grading is available at the live edge.';
          const status = r.grading ? `Grader working until ${simClock(r.grading.until, c)}` : r.softSpot ? 'Soft spot · 8 km/h through it' : !set.open ? 'Closed' : null;
          return <li key={seg.id} className={`road-status ${set.open ? '' : 'is-closed'} ${r.softSpot ? 'is-soft' : ''} ${r.grading ? 'is-grading' : ''}`}>
            <span className="road-name"><strong>{seg.label}</strong><small>{surfaces[set.surface].label}{status ? ` · ${status}` : ''}</small></span>
            <span className="road-meters">
              <span title={`Modeled surface wetness ${Math.round(r.wetness * 100)}%`}><i className="meter wet"><b style={{ width: `${r.wetness * 100}%` }} /></i>{Math.round(r.wetness * 100)}% wet</span>
              <span title={`Rutting ${Math.round(r.condition)} of 100`}><i className="meter rut"><b style={{ width: `${r.condition}%` }} /></i>rut {Math.round(r.condition)}</span>
            </span>
            <button type="button" className="btn quiet small" disabled={!!blocked} title={blocked ?? `About ${Math.round(gradingSeconds(set.length) / 60)} min of grading; traffic slows to 10 km/h meanwhile.`} onClick={() => onGrade(seg.id)}><Wrench size={13} />Grade</button>
          </li>;
        })}
      </ul>
    </section>

    <section className="fleet-time" aria-label="Where truck time went">
      <div className="group-title"><span>Where truck time went</span><span className="count">{fmt(m.fuelUsed)} L fuel est.</span></div>
      {frame.time > 0 ? <TimeBar time={m.fleetTime} label="Whole fleet" /> : <p className="empty-line">Play the run to see how truck time divides between work and waiting.</p>}
    </section>

    <div className="phase-summary" aria-label="Fleet status">
      {(['hauling', 'returning', 'loading', 'approaching', 'waiting-unload', 'unloading', 'unassigned', 'unavailable'] as const).filter((p) => counts[p]).map((phase) =>
        <span key={phase} className="phase-pill" style={{ '--phase': phaseColor[phase] } as CSSProperties}><i />{counts[phase]} {phaseLabels[phase].toLowerCase()}</span>)}
    </div>

    <ul className="fleet">
      {frame.trucks.map((truck) => {
        const isSelected = truck.id === selected;
        const model = modelOf(truck);
        const speed = isSelected ? explainSpeed(truck, frame) : null;
        const load = isSelected ? explainLoad(truck, frame) : null;
        const spec = c.trucks[truck.index];
        return <li key={truck.id}>
          <button className={`truck-row ${isSelected ? 'is-selected' : ''}`} aria-pressed={isSelected} onClick={() => onSelect(isSelected ? null : truck.id)} style={{ '--phase': phaseColor[truck.phase] } as CSSProperties}>
            <span className="truck-id"><i />{truck.id}</span>
            <span className="truck-phase">{phaseLabels[truck.phase]}<small className="truck-model">{model.label}</small></span>
            <span className="truck-speed">{fmt(truck.speed, 1)}<small> km/h</small></span>
            <span className="truck-task">{truckTask(truck, frame)}</span>
            <span className={`payload ${truck.material === 'waste' ? 'waste' : ''}`} aria-label={`Payload ${fmt(truck.payload, 1)} of ${model.ratedPayload} tonnes rated`}><span style={{ width: `${truck.payload / model.ratedPayload * 100}%` }} /></span>
          </button>
          {isSelected && <div className="truck-detail">
            <dl>
              <div><dt>Payload</dt><dd>{fmt(truck.payload, 1)} <small>/ {model.ratedPayload} t rated</small></dd></div>
              <div><dt>Delivered</dt><dd>{truck.cycles} loads · {fmt(truck.tonnes)} t</dd></div>
              <div><dt>Assigned face</dt><dd>{nodes[spec.face].label}</dd></div>
              <div><dt>Service</dt><dd>{spec.serviceAt === null ? 'None scheduled' : truck.service === 'done' ? 'Done' : truck.service === 'in' ? 'In service' : truck.service === 'due' ? 'Due now' : `${simClock(spec.serviceAt * 60, c)} · ${spec.serviceMinutes} min`}</dd></div>
              <div><dt>Fuel (estimate)</dt><dd>{fmt(truck.fuelUsed, 1)} L</dd></div>
              <div><dt>Model</dt><dd>{model.label} <small>· {truckModels[truck.model].netPower} kW</small></dd></div>
            </dl>
            {speed && <div className="explain"><Gauge size={14} /><p><strong>{speed.limit}</strong> {speed.road}</p></div>}
            {load && <div className="explain"><Pickaxe size={14} /><p>{load}</p></div>}
            <TimeBar time={truck.time} label={`${truck.id} time`} />
            <div className="detail-actions">
              <button className={`btn small ${follow ? 'primary' : 'quiet'}`} onClick={() => onFollow(!follow)}><Crosshair size={14} />{follow ? 'Following in 3D' : 'Follow in 3D'}</button>
              <button className="btn small quiet" onClick={() => onAssumptions('Travel')}><BookOpen size={14} />Assumptions</button>
            </div>
          </div>}
        </li>;
      })}
    </ul>
    <p className="fineprint">Speeds, payloads, and fuel are model outputs from published truck limits and stated assumptions, not Caterpillar telemetry.</p>

    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label htmlFor="observation"><MessageSquarePlus size={15} />{mode === 'memory' ? 'Annotate this memory' : 'Record an observation'}</label>
      <textarea id="observation" value={note} maxLength={400} rows={3} placeholder={mode === 'memory' ? 'What does this run teach the next shift?' : 'What changed on site? What did you try?'}
        onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }} />
      <div className="composer-foot">
        <small>{note.length ? `${note.length}/400` : mode === 'live' ? 'Pinned to the current moment' : 'Pinned to the moment you’re viewing'}</small>
        <button className="btn primary small" disabled={!note.trim()}><Flag size={13} />Pin at {at}</button>
      </div>
    </form>

    <EventJournal events={events} frame={frame} onSeek={onSeek} />
  </div>;
});
