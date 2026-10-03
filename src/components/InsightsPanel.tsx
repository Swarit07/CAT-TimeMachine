import { ArrowUpRight, ChevronRight, Clock3, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { getObservedEvents, getSummary, todayEvents } from '../data/insights';
import { formatTime } from '../data/timeline';
import type { EventId, SiteEvent } from '../data/types';
import { EventIcon } from './EventIcon';

interface Props {
  minute: number;
  selectedEvent: EventId | null;
  isOpen: boolean;
  onToggle: () => void;
  onSelect: (event: SiteEvent) => void;
}

export function InsightsPanel({ minute, selectedEvent, isOpen, onToggle, onSelect }: Props) {
  if (!isOpen) return <button className="reopen-panel" onClick={onToggle} aria-label="Open insights panel"><PanelRightOpen size={17} /><span>Insights</span><ChevronRight size={15} /></button>;

  return (
    <aside className="insights-panel" aria-label="Site insights">
      <div className="panel-heading"><div><span className="eyebrow">THE RECORDED STORY</span><h1>What changed?</h1><p>Data-grounded site changes</p></div><button className="icon-button" onClick={onToggle} aria-label="Collapse insights panel"><PanelRightClose size={18} /></button></div>
      <div className="insight-source"><span className="source-dot" />Narrated from site event log · prototype</div>
      <div className="insights-scroll">
        <div className="event-list-heading"><span>INSIGHTS</span><span>{getObservedEvents(minute).length} / 5 observed</span></div>
        <div className="event-list">
          {todayEvents.map((event, index) => {
            const future = event.minute > minute;
            return (
              <button className={`insight-card ${selectedEvent === event.id ? 'selected' : ''} ${future ? 'upcoming' : ''}`} onClick={() => onSelect(event)} key={event.id} aria-label={`${formatTime(event.minute)} — ${event.category}`} aria-pressed={selectedEvent === event.id}>
                <span className="event-index">0{index + 1}</span><span className="event-icon"><EventIcon id={event.id} /></span>
                <span className="event-content"><span className="event-card-top"><time>{formatTime(event.minute)}</time><span>{future ? 'LATER IN REPLAY' : event.category}</span></span><strong>{event.title}</strong><span className="event-description">{event.description}</span></span>
                <ArrowUpRight size={13} className="event-arrow" />
              </button>
            );
          })}
        </div>
        <div className="sequence-summary"><div><Clock3 size={14} /><span>SEQUENCE SO FAR</span></div><p>{getSummary(minute)}</p><small>Recorded sequence, not a causal diagnosis.</small></div>
      </div>
      <div className="panel-bottom"><span className="status-dot" /><span>One site. A continuous memory.</span></div>
    </aside>
  );
}
