import { Pause, Play, RotateCcw } from 'lucide-react';
import type { CSSProperties } from 'react';
import { todayEvents } from '../data/insights';
import { formatTime, todayEpisode } from '../data/timeline';
import type { SiteEvent } from '../data/types';
import { EventIcon } from './EventIcon';

interface Props {
  minute: number;
  playing: boolean;
  onChange: (minute: number) => void;
  onPlayPause: () => void;
  onEvent: (event: SiteEvent) => void;
}

export function Timeline({ minute, playing, onChange, onPlayPause, onEvent }: Props) {
  return (
    <section className="timeline" aria-label="Jobsite replay timeline">
      <div className="timeline-heading"><div><span className="eyebrow">REPLAY THE SITE</span><span className="timeline-instruction">Drag to see what changed</span></div><div className="timeline-shortcuts"><span><kbd>SPACE</kbd> play / pause</span><span><kbd>←</kbd><kbd>→</kbd> step</span></div></div>
      <div className="timeline-main">
        <button className="play-button" onClick={onPlayPause} aria-label={playing ? 'Pause replay' : 'Play replay'}>{playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
        <div className="timeline-clock"><strong>{formatTime(minute, 'today', false)}</strong><span>PM / TODAY</span></div>
        <div className="timeline-control">
          <div className="timeline-track" style={{ '--progress': `${minute / todayEpisode.duration * 100}%` } as CSSProperties}>
            <div className="timeline-rail" /><div className="timeline-progress" />
            {todayEvents.map((event) => <button key={event.id} className={`timeline-marker ${event.minute <= minute ? 'reached' : ''}`} style={{ left: `${event.minute / todayEpisode.duration * 100}%` }} onClick={() => onEvent(event)} aria-label={`Jump to ${formatTime(event.minute)}: ${event.category}`} title={`${formatTime(event.minute)} · ${event.title}`}><EventIcon id={event.id} size={14} /></button>)}
            <input aria-label="Replay time" aria-valuetext={formatTime(minute)} type="range" min="0" max={todayEpisode.duration} step="0.05" value={minute} onChange={(event) => onChange(Number(event.target.value))} />
          </div>
          <div className="timeline-ticks"><span>1:20<span>BASELINE</span></span><span>1:32</span><span>1:41</span><span>1:49</span><span>2:06</span><span>2:18<span>LAST RECORD</span></span></div>
        </div>
        <button className="icon-button replay-start" onClick={() => onChange(0)} aria-label="Rewind to baseline" title="Rewind to baseline"><RotateCcw size={17} /></button>
      </div>
    </section>
  );
}
