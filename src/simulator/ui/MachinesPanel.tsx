import { memo, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Activity, CloudRain, Crosshair, Factory, Flag, MessageSquarePlus, Mountain, PenLine, Pickaxe, SlidersHorizontal } from 'lucide-react';
import { metrics } from '../engine';
import { duration, simClock } from '../model';
import type { EventKind, SimEvent, SimState } from '../model';
import { phaseColor, phaseLabels, truckTask } from '../phases';
import { nodes } from '../site';
import type { LoaderId } from '../site';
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
    filter === 'all' || e.kind === filter || (filter === 'alerts' && (e.kind === 'environment' || /queue|Branched|buffer|route|stalled|exhausted|Road/.test(e.title)))), [events, filter]);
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
}

export const MachinesPanel = memo(function MachinesPanel({ frame, events, mode, selected, follow, onSelect, onFollow, onNote, onSeek }: Props) {
  const [note, setNote] = useState('');
  const m = metrics(frame);
  const c = frame.config;
  const counts = frame.trucks.reduce<Record<string, number>>((acc, t) => { acc[t.phase] = (acc[t.phase] ?? 0) + 1; return acc; }, {});
  const submit = () => { if (note.trim()) { onNote(note); setNote(''); } };
  const at = simClock(frame.time, frame.config);
  const face = (id: LoaderId) => {
    const l = frame.loaders[id];
    const start = id === 'north' ? c.northOre + c.northWaste : c.westOre + c.westWaste;
    const left = l.ore + l.waste + l.reserved;
    const loading = l.loading ? frame.trucks.find((t) => t.id === l.loading) : null;
    return <div className="site-row" key={id}>
      <span className="loader-icon"><Pickaxe size={16} /></span>
      <span className="site-main">
        <strong>{nodes[id].label} <small>· loader {fmt(id === 'north' ? c.northRate : c.westRate)} t/hr</small></strong>
        <small>{l.exhausted ? 'Face exhausted' : loading ? `Loading ${loading.id}: ${fmt(loading.payload, 1)} t ${loading.material === 'waste' ? 'unsuitable' : 'ore'}` : 'Waiting for a truck'}{l.waste > 0 ? ` · ${fmt(l.waste)} t unsuitable to strip first` : ''}</small>
        <span className="bar" aria-label={`${fmt(left)} of ${fmt(start)} tonnes remaining`}><span style={{ width: `${start ? left / start * 100 : 0}%` }} /></span>
      </span>
      <span className="site-figure"><strong>{fmt(left)}</strong><small>t left</small></span>
    </div>;
  };

  return <div className="panel-body machines">
    <header className="panel-intro">
      <h2>Site &amp; machines</h2>
      <p>Every value is generated each simulated second. Select a truck to find it on site.</p>
    </header>

    <div className="site-row crusher">
      <span className="loader-icon"><Factory size={16} /></span>
      <span className="site-main">
        <strong>Primary crusher <small>· {fmt(c.crusherRate)} t/hr capacity</small></strong>
        <small>{fmt(m.processed)} t processed · {fmt(m.delivered)} t delivered · {frame.crusher.unloading ? `${frame.crusher.unloading} tipping` : m.queue.crusher ? `${m.queue.crusher} waiting to tip` : 'pocket free'}</small>
        <span className="bar buffer" aria-label={`Buffer ${fmt(frame.crusher.buffer)} of ${c.bufferCapacity} tonnes`}><span style={{ width: `${frame.crusher.buffer / c.bufferCapacity * 100}%` }} /></span>
      </span>
      <span className="site-figure"><strong>{fmt(frame.crusher.buffer)}</strong><small>/ {c.bufferCapacity} t buffer</small></span>
    </div>
    {face('north')}{face('west')}
    <div className="site-row">
      <span className="loader-icon"><Mountain size={16} /></span>
      <span className="site-main"><strong>Waste dump</strong><small>{fmt(m.waste)} t of unsuitable material received · two tipping bays</small></span>
    </div>

    <div className="phase-summary" aria-label="Fleet status">
      {(['hauling', 'returning', 'loading', 'approaching', 'waiting-unload', 'unloading', 'unassigned'] as const).filter((p) => counts[p]).map((phase) =>
        <span key={phase} className="phase-pill" style={{ '--phase': phaseColor[phase] } as CSSProperties}><i />{counts[phase]} {phaseLabels[phase].toLowerCase()}</span>)}
    </div>

    <ul className="fleet">
      {frame.trucks.map((truck) => {
        const isSelected = truck.id === selected;
        return <li key={truck.id}>
          <button className={`truck-row ${isSelected ? 'is-selected' : ''}`} aria-pressed={isSelected} onClick={() => onSelect(isSelected ? null : truck.id)} style={{ '--phase': phaseColor[truck.phase] } as CSSProperties}>
            <span className="truck-id"><i />{truck.id}</span>
            <span className="truck-phase">{phaseLabels[truck.phase]}</span>
            <span className="truck-speed">{fmt(truck.speed, 1)}<small> km/h</small></span>
            <span className="truck-task">{truckTask(truck)}</span>
            <span className={`payload ${truck.material === 'waste' ? 'waste' : ''}`} aria-label={`Payload ${fmt(truck.payload, 1)} of ${c.payload} tonnes`}><span style={{ width: `${truck.payload / c.payload * 100}%` }} /></span>
          </button>
          {isSelected && <div className="truck-detail">
            <dl>
              <div><dt>Payload</dt><dd>{fmt(truck.payload, 1)} t {truck.material === 'waste' ? 'unsuitable' : truck.material ?? ''}</dd></div>
              <div><dt>Loads tipped</dt><dd>{truck.cycles}</dd></div>
              <div><dt>Assigned face</dt><dd>{truck.assignment ? nodes[truck.assignment].label : '—'}</dd></div>
              <div><dt>Time moving</dt><dd>{duration(truck.loadedSeconds + truck.emptySeconds)}</dd></div>
              <div><dt>Time waiting</dt><dd>{duration(truck.waitingSeconds)}</dd></div>
              <div><dt>Fuel (illustrative)</dt><dd>{fmt(truck.fuelUsed, 1)} L</dd></div>
            </dl>
            <button className={`btn small ${follow ? 'primary' : 'quiet'}`} onClick={() => onFollow(!follow)}><Crosshair size={14} />{follow ? 'Following in 3D' : 'Follow in 3D'}</button>
          </div>}
        </li>;
      })}
    </ul>
    <p className="fineprint">Fuel and temperature are illustrative model outputs, not measurements.</p>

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
