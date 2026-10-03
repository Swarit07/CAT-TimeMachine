import { memo, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Activity, CloudRain, Crosshair, Flag, MessageSquarePlus, PenLine, Pickaxe, SlidersHorizontal } from 'lucide-react';
import { metrics } from '../engine';
import { simClock } from '../model';
import type { EventKind, SimEvent, SimState } from '../model';
import { phaseColor, phaseLabels } from '../phases';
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
    filter === 'all' || e.kind === filter || (filter === 'alerts' && (e.kind === 'environment' || /queue|Branched/.test(e.title)))), [events, filter]);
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
  const loading = frame.trucks.find((t) => t.phase === 'loading');
  const counts = frame.trucks.reduce<Record<string, number>>((acc, t) => { acc[t.phase] = (acc[t.phase] ?? 0) + 1; return acc; }, {});
  const submit = () => { if (note.trim()) { onNote(note); setNote(''); } };
  const at = simClock(frame.time, frame.config);

  return <div className="panel-body machines">
    <header className="panel-intro">
      <h2>Machines</h2>
      <p>Telemetry generated every simulated second. Select a truck to find it on site.</p>
    </header>

    <div className="phase-summary" aria-label="Fleet status">
      {(['hauling', 'returning', 'loading', 'waiting', 'road-queue', 'dumping'] as const).filter((p) => counts[p]).map((phase) =>
        <span key={phase} className="phase-pill" style={{ '--phase': phaseColor[phase] } as CSSProperties}><i />{counts[phase]} {phaseLabels[phase].toLowerCase()}</span>)}
    </div>

    <div className="loader-row">
      <span className="loader-icon"><Pickaxe size={16} /></span>
      <span><strong>E-01 · Excavator</strong><small>{loading ? `Loading ${loading.id} · ${fmt(loading.payload, 1)} of ${frame.config.truckCapacity} t` : m.loadingQueue ? 'Between trucks' : 'Idle, waiting for a truck'}</small></span>
      <span className="loader-util"><strong>{fmt(m.utilization)}%</strong><small>busy</small></span>
    </div>

    <ul className="fleet">
      {frame.trucks.map((truck) => {
        const isSelected = truck.id === selected;
        return <li key={truck.id}>
          <button className={`truck-row ${isSelected ? 'is-selected' : ''}`} aria-pressed={isSelected} onClick={() => onSelect(isSelected ? null : truck.id)} style={{ '--phase': phaseColor[truck.phase] } as CSSProperties}>
            <span className="truck-id"><i />{truck.id}</span>
            <span className="truck-phase">{phaseLabels[truck.phase]}</span>
            <span className="truck-speed">{fmt(truck.speed, 1)}<small> km/h</small></span>
            <span className="payload" aria-label={`Payload ${fmt(truck.payload, 1)} of ${frame.config.truckCapacity} tonnes`}><span style={{ width: `${truck.payload / frame.config.truckCapacity * 100}%` }} /></span>
          </button>
          {isSelected && <div className="truck-detail">
            <dl>
              <div><dt>Payload</dt><dd>{fmt(truck.payload, 1)} t</dd></div>
              <div><dt>Cycles</dt><dd>{truck.cycles}</dd></div>
              <div><dt>Engine temp.</dt><dd>{fmt(truck.temperature)} °C</dd></div>
              <div><dt>Fuel used</dt><dd>{fmt(truck.fuelUsed, 1)} L</dd></div>
            </dl>
            <button className={`btn small ${follow ? 'primary' : 'quiet'}`} onClick={() => onFollow(!follow)}><Crosshair size={14} />{follow ? 'Following in 3D' : 'Follow in 3D'}</button>
          </div>}
        </li>;
      })}
    </ul>
    <p className="fineprint">Fuel and temperature are illustrative model outputs.</p>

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
