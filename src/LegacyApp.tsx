import { useCallback, useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { InsightsPanel } from './components/InsightsPanel';
import { SiteOverview } from './components/SiteOverview';
import { Timeline } from './components/Timeline';
import { getState, todayEpisode } from './data/timeline';
import type { SiteEvent } from './data/types';

export default function App() {
  const [minute, setMinute] = useState(todayEpisode.landingMinute);
  const [playing, setPlaying] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<SiteEvent | null>(null);
  const minuteRef = useRef(minute);
  const state = getState(minute);

  const seek = useCallback((value: number) => {
    const next = Math.max(0, Math.min(todayEpisode.duration, value));
    minuteRef.current = next;
    setMinute(next);
  }, []);

  const reset = useCallback(() => {
    setPlaying(false);
    seek(todayEpisode.landingMinute);
    setPanelOpen(true);
    setSelectedEvent(null);
  }, [seek]);

  const togglePlay = useCallback(() => {
    if (minuteRef.current >= todayEpisode.duration) seek(0);
    setSelectedEvent(null);
    setPlaying((value) => !value);
  }, [seek]);

  const scrub = useCallback((value: number) => {
    setPlaying(false);
    setSelectedEvent(null);
    seek(value);
  }, [seek]);

  const selectEvent = useCallback((event: SiteEvent) => {
    setPlaying(false);
    setSelectedEvent(event);
    seek(event.minute);
  }, [seek]);

  useEffect(() => {
    if (!playing) return;
    let animationFrame = 0;
    let previous: number | null = null;
    const tick = (now: number) => {
      if (previous !== null) {
        // Cap long background-tab gaps so returning to the demo does not skip the story.
        const elapsed = Math.min((now - previous) / 1000, 0.1);
        const next = Math.min(todayEpisode.duration, minuteRef.current + elapsed * (58 / 28));
        seek(next);
        if (next >= todayEpisode.duration) {
          setPlaying(false);
          return;
        }
      }
      previous = now;
      animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  }, [playing, seek]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName)) return;
      if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
      if (event.key.toLowerCase() === 'r') { event.preventDefault(); reset(); }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        scrub(minuteRef.current + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reset, scrub, togglePlay]);

  return (
    <main className="app-shell">
      <Header minute={minute} onReset={reset} />
      <div className={`workspace ${panelOpen ? '' : 'panel-collapsed'}`}>
        <div className="site-column"><SiteOverview state={state} feature={selectedEvent?.affected ?? null} /></div>
        <InsightsPanel minute={minute} selectedEvent={selectedEvent?.id ?? null} isOpen={panelOpen} onToggle={() => setPanelOpen((value) => !value)} onSelect={selectEvent} />
      </div>
      <Timeline minute={minute} playing={playing} onChange={scrub} onPlayPause={togglePlay} onEvent={selectEvent} />
      <footer className="app-footer"><span><span className="disclosure-dot" />SIMULATED DATA <i>·</i> Independent university prototype <i>·</i> Not affiliated with Caterpillar Inc.</span><span className="footer-version">CAT TRACK / PROTOTYPE 01</span></footer>
    </main>
  );
}
