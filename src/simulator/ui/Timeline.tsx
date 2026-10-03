import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { BookmarkPlus, ChevronsRight, Pause, Play, RotateCcw } from 'lucide-react';
import { duration, MAX_SECONDS, simClock } from '../model';
import type { SimConfig, SimEvent, SimState } from '../model';
import type { Mode, SeriesPoint } from '../useSimulator';
import { fmt } from './primitives';

const SPEEDS = [1, 10, 30, 60, 120];
const W = 1000, H = 100;
const pinned = (e: SimEvent) => e.kind !== 'operation' || /queue|Branched/.test(e.title);

function paths(series: SeriesPoint[], until: number, top: number) {
  const points = series.filter(([t]) => t <= until);
  if (points.length < 2) return { area: '', line: '', wet: '' };
  const x = (t: number) => (t / MAX_SECONDS * W).toFixed(1);
  const y = (v: number) => (H - 4 - v / top * (H - 14)).toFixed(1);
  const line = points.map(([t, p], i) => `${i ? 'L' : 'M'}${x(t)},${y(p)}`).join(' ');
  const wet = points.map(([t, , w], i) => `${i ? 'L' : 'M'}${x(t)},${(H - 4 - w * (H - 14)).toFixed(1)}`).join(' ');
  return { area: `${line} L${x(points.at(-1)![0])},${H} L${x(points[0][0])},${H} Z`, line, wet };
}

interface Props {
  frame: SimState;
  config: SimConfig;
  mode: Mode;
  edge: number;
  playing: boolean;
  speed: number;
  series: SeriesPoint[];
  seriesLength: number;
  baseline: SeriesPoint[] | null;
  events: SimEvent[];
  unsaved: boolean;
  linked: boolean;
  onSpeed: (speed: number) => void;
  onToggle: () => void;
  onSeek: (time: number) => void;
  setPlaying: (value: boolean) => void;
  onSave: () => void;
  onNewRun: () => void;
}

export const Timeline = memo(function Timeline({ frame, config, mode, edge, playing, speed, series, seriesLength, baseline, events, unsaved, linked, onSpeed, onToggle, onSeek, setPlaying, onSave, onNewRun }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const resume = useRef(false);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const el = track.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const top = useMemo(() => {
    const peak = Math.max(200, ...series.map((p) => p[1]), ...(baseline ?? []).map((p) => p[1]));
    return Math.ceil(peak / 100) * 100;
    // The live series grows in place; seriesLength is the signal that it changed.
  }, [series, seriesLength, baseline]);
  const chart = useMemo(() => paths(series, edge, top), [series, seriesLength, edge, top]);
  const base = useMemo(() => baseline ? paths(baseline, MAX_SECONDS, top) : null, [baseline, top]);
  const pins = useMemo(() => {
    // Group events that would overlap at the current track width (about 18 px per pin).
    const bucket = Math.max(30, Math.ceil(18 * MAX_SECONDS / Math.max(120, width)));
    const buckets = new Map<number, SimEvent[]>();
    for (const e of events) if (pinned(e) && e.time > 0) {
      const key = Math.round(e.time / bucket);
      buckets.set(key, [...(buckets.get(key) ?? []), e]);
    }
    return [...buckets.values()];
  }, [events, width]);
  const at = (time: number) => `${time / MAX_SECONDS * 100}%`;
  const hoverPoint = hover ? series.reduce<SeriesPoint | null>((best, p) => !best || Math.abs(p[0] - hover.time) < Math.abs(best[0] - hover.time) ? p : best, null) : null;
  const status = mode === 'memory' ? 'Saved memory' : mode === 'history' ? 'Recorded history' : playing ? 'Live' : frame.time ? 'Paused' : 'Ready';

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = track.current?.getBoundingClientRect();
    if (!box) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    setHover({ x: ratio * box.width, time: Math.min(edge, Math.round(ratio * MAX_SECONDS)) });
  };

  return <section className={`timeline mode-${mode}`} aria-label="Playback and recorded history">
    <div className="transport">
      <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : mode === 'memory' ? 'Play saved memory' : mode === 'history' ? 'Play from here' : 'Play simulation'} aria-keyshortcuts="Space">
        {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
      </button>
      <div className="speed" role="radiogroup" aria-label="Playback speed">
        {SPEEDS.map((s) => <button key={s} role="radio" aria-checked={speed === s} className={speed === s ? 'is-on' : ''} onClick={() => onSpeed(s)}>{s}×</button>)}
      </div>
      <div className="clock">
        <strong>{simClock(frame.time, config, true)}</strong>
        <span><i className={`status-dot ${mode} ${playing ? 'is-playing' : ''}`} />{status} · +{duration(frame.time)}</span>
      </div>
      <div className="transport-end">
        {mode === 'history' && <button className="btn quiet small" onClick={() => onSeek(edge)}><ChevronsRight size={14} />Jump to live</button>}
        {mode !== 'memory' && <>
          <button className={`btn small ${unsaved ? 'primary-outline' : 'quiet'}`} onClick={onSave} disabled={frame.time < 1 && edge < 1}><BookmarkPlus size={14} />{linked ? 'Update memory' : 'Save to memory'}{unsaved && <i className="unsaved-dot" aria-label="unsaved changes" />}</button>
          <button className="btn quiet small" onClick={onNewRun} title="Start a new run with the live conditions"><RotateCcw size={14} />New run</button>
        </>}
      </div>
    </div>

    <div className="track-wrap">
      <div className="pins" aria-label="Recorded events">
        {pins.map((group) => {
          const e = group[0];
          const kind = group.some((g) => g.kind === 'note') ? 'note' : group.some((g) => g.kind === 'intervention') ? 'intervention' : e.kind;
          return <button key={e.id} className={`pin ${kind} ${e.time > frame.time ? 'is-later' : ''}`} style={{ left: at(e.time) }} onClick={() => onSeek(e.time)}
            title={group.map((g) => `${simClock(g.time, config)} · ${g.title}`).join('\n')} aria-label={`${group.length > 1 ? `${group.length} events` : e.title} at ${simClock(e.time, config)}`}>
            {group.length > 1 ? group.length : ''}
          </button>;
        })}
      </div>
      <div className="track" ref={track} onPointerMove={onMove} onPointerLeave={() => setHover(null)}
        style={{ '--edge': at(edge), '--head': at(frame.time) } as CSSProperties}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="prod-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: 'var(--amber)', stopOpacity: 0.42 }} /><stop offset="1" style={{ stopColor: 'var(--amber)', stopOpacity: 0.02 }} /></linearGradient></defs>
          {[0.25, 0.5, 0.75].map((g) => <line key={g} x1={g * W} x2={g * W} y1="0" y2={H} className="grid" />)}
          {base && <path d={base.line} className="baseline-line" vectorEffect="non-scaling-stroke" />}
          <path d={chart.area} fill="url(#prod-fill)" />
          <path d={chart.wet} className="wet-line" vectorEffect="non-scaling-stroke" />
          <path d={chart.line} className="prod-line" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="unrecorded" aria-hidden="true" />
        <div className="later-shade" aria-hidden="true" />
        <div className="head" aria-hidden="true"><i /></div>
        {hover && hoverPoint && <div className="hover" style={{ left: hover.x }} aria-hidden="true">
          <strong>{simClock(hover.time, config)}</strong>
          <span>{fmt(hoverPoint[1])} t/hr</span><span className="wet">{fmt(hoverPoint[2] * 100)}% wet</span>
        </div>}
        <input type="range" min={0} max={MAX_SECONDS} step={1} value={Math.min(frame.time, MAX_SECONDS)} aria-label="Timeline position"
          aria-valuetext={`${simClock(frame.time, config, true)}, ${duration(frame.time)} elapsed of ${duration(edge)} recorded`}
          onPointerDown={() => { resume.current = playing; if (playing) setPlaying(false); }}
          onPointerUp={() => { if (resume.current) setPlaying(true); resume.current = false; }}
          onChange={(e) => onSeek(Math.min(edge, Number(e.target.value)))}
          onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); onToggle(); } }} />
      </div>
      <div className="axis" aria-hidden="true">
        {[0, 900, 1800, 2700, 3600].map((t) => <span key={t} style={{ left: at(t) }}>{simClock(t, config)}</span>)}
      </div>
      <div className="legend" aria-hidden="true">
        <span className="prod">Production <b>t/hr</b></span><span className="wet">Modeled wetness</span>{base && <span className="base">Compared memory</span>}<span className="scale">Peak scale {fmt(top)} t/hr</span>
      </div>
    </div>
  </section>;
});
