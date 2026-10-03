import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, AlertTriangle, BookOpen, CircleHelp, ClipboardList, GitBranch, History, PanelRightOpen, RotateCcw, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { World } from '../scene/World';
import type { SceneStats, ViewName } from '../scene/World';
import { decisionsLine, exampleHistory, handoffText, recall } from './episodes';
import { logTitle, parseShiftLog, reconstructShift } from './shiftlog';
import { duration, requiresRestart, simClock } from './model';
import type { SimConfig } from './model';
import type { LegacyRun, StoredRun } from './storage';
import { useSimulator } from './useSimulator';
import { AssumptionsBody } from './ui/Assumptions';
import { ConditionsPanel } from './ui/ConditionsPanel';
import { MachinesPanel } from './ui/MachinesPanel';
import { MemoryPanel } from './ui/MemoryPanel';
import { Guide, guideSteps, Welcome } from './ui/Onboarding';
import { Dialog, Toasts, useToasts } from './ui/primitives';
import type { DialogAction } from './ui/primitives';
import { Kpis, StageHud } from './ui/Stage';
import { Timeline } from './ui/Timeline';
import './simulation.css';

type Tab = 'conditions' | 'machines' | 'memory';
interface Prefs { labels: boolean; economy: boolean; welcomed: boolean; guide: boolean; hint: boolean }
const PREFS_KEY = 'cat-track:prefs:v1';
const defaultPrefs: Prefs = { labels: true, economy: false, welcomed: false, guide: true, hint: true };

function loadPrefs(): Prefs {
  try { return { ...defaultPrefs, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }; } catch { return defaultPrefs; }
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return reduced;
}

interface DialogState { title: string; body: ReactNode; actions: DialogAction[]; icon?: ReactNode; wide?: boolean }

export default function SimulationApp() {
  const { toasts, notify, dismiss } = useToasts();
  const sim = useSimulator(notify);
  const { frame, live, mode } = sim;
  const reducedMotion = useReducedMotion();
  const [prefs, setPrefs] = useState(loadPrefs);
  const updatePrefs = useCallback((patch: Partial<Prefs>) => setPrefs((old) => {
    const next = { ...old, ...patch };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* preferences are a convenience */ }
    return next;
  }), []);
  const [welcome, setWelcome] = useState(() => !loadPrefs().welcomed);
  const [tab, setTab] = useState<Tab>('conditions');
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [tab]);
  const [drawer, setDrawer] = useState(false);
  // Presentation mode: the scene and job cards only, for recording or presenting. The disclosure stays visible.
  const [presenting, setPresenting] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [view, setView] = useState<{ name: ViewName; nonce: number }>({ name: 'overview', nonce: 0 });
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState<SceneStats>({ fps: 0, frameMs: 0, calls: 0, triangles: 0, geometries: 0, textures: 0 });
  const showStatsRef = useRef(showStats);
  useEffect(() => { showStatsRef.current = showStats; }, [showStats]);

  // Draft conditions: edits survive live changes to other fields (for example a road treatment).
  const [draft, setDraftState] = useState<SimConfig>(live.config);
  const applied = useRef(live.config);
  useEffect(() => {
    const previous = applied.current, next = live.config;
    if (previous === next) return;
    applied.current = next;
    setDraftState((d) => {
      const merged = { ...d } as Record<string, unknown>;
      for (const key of Object.keys(next) as (keyof SimConfig)[]) if (d[key] === previous[key]) merged[key] = next[key];
      return merged as unknown as SimConfig;
    });
  }, [live.config]);
  // A brand-new run resets the editor to exactly what that run is using.
  useEffect(() => { setDraftState(live.config); applied.current = live.config; }, [sim.runKey]);
  const setDraft = useCallback((update: (old: SimConfig) => SimConfig) => setDraftState(update), []);

  const openTab = useCallback((next: Tab) => { setTab(next); setDrawer(true); }, []);
  const select = useCallback((id: string | null) => { setSelected(id); if (!id) setFollow(false); }, []);
  const endFollow = useCallback(() => setFollow(false), []);
  const requestView = useCallback((name: ViewName) => { setFollow(false); setView((v) => ({ name, nonce: v.nonce + 1 })); }, []);
  const onStats = useCallback((value: SceneStats) => { if (showStatsRef.current) setStats(value); }, []);
  const onLowFps = useCallback(() => notify('Rendering is below 40 fps on this device.', 'warning', { label: 'Use performance mode', onSelect: () => updatePrefs({ economy: true }) }), [notify, updatePrefs]);
  useEffect(() => { if (selected && !frame.trucks.some((t) => t.id === selected)) { setSelected(null); setFollow(false); } }, [frame.trucks, selected]);

  const close = useCallback(() => setDialog(null), []);
  // Starting or changing a run answers the welcome; its own scenario must not replace the run afterwards.
  const dismissWelcome = useCallback(() => { setWelcome(false); updatePrefs({ welcomed: true }); }, [updatePrefs]);
  const startFresh = useCallback((config: SimConfig) => {
    dismissWelcome();
    sim.startNew(config);
    setSelected(null); setFollow(false);
    setView((v) => ({ name: 'overview', nonce: v.nonce + 1 }));
    notify(`New run ready: ${config.name}. Press Play to generate telemetry.`, 'success');
  }, [sim, notify, dismissWelcome]);

  const requestNewRun = useCallback((config: SimConfig) => {
    if (!sim.unsaved) { startFresh(config); return; }
    setDialog({
      title: 'Start a new run?',
      icon: <RotateCcw size={20} />,
      body: <p>The live run has <strong>+{duration(live.time)}</strong> of history that isn’t in memory yet. Save it first if you want to replay or compare it later.</p>,
      actions: [
        { label: 'Save, then start new', tone: 'primary', autoFocus: true, onSelect: () => { sim.save(); startFresh(config); close(); } },
        { label: 'Discard and start new', tone: 'danger', onSelect: () => { startFresh(config); close(); } },
        { label: 'Cancel', onSelect: close },
      ],
    });
  }, [sim, live.time, startFresh, close]);

  const handleApply = useCallback((next: SimConfig) => {
    if (requiresRestart(live.config, next)) requestNewRun(next);
    else { dismissWelcome(); sim.apply(next); }
  }, [live.config, requestNewRun, sim, dismissWelcome]);

  const requestBranch = useCallback(() => {
    const later = live.time - frame.time;
    const at = simClock(frame.time, frame.config, true);
    setDialog({
      title: `Branch from ${at}?`,
      icon: <GitBranch size={20} />,
      body: <><p>Simulation resumes from this moment on a new path, so you can try a different decision. The <strong>{duration(later)}</strong> recorded after it will be replaced.</p>{sim.unsaved && <p className="dialog-warn"><AlertTriangle size={14} />That later history isn’t saved to memory yet.</p>}</>,
      actions: sim.unsaved
        ? [
          { label: 'Save, then branch', tone: 'primary', autoFocus: true, onSelect: () => { sim.save(); sim.branchHere(); close(); } },
          { label: 'Branch without saving', tone: 'danger', onSelect: () => { sim.branchHere(); close(); } },
          { label: 'Cancel', onSelect: close },
        ]
        : [{ label: 'Branch from here', tone: 'primary', autoFocus: true, onSelect: () => { sim.branchHere(); close(); } }, { label: 'Cancel', onSelect: close }],
    });
  }, [live.time, frame.time, frame.config, sim, close]);

  // The editor is heavy; give it callbacks that stay the same while the clock ticks so it only re-renders on real changes.
  const latest = useRef({ handleApply, requestBranch });
  useLayoutEffect(() => { latest.current = { handleApply, requestBranch }; });
  const applyFromEditor = useCallback((next: SimConfig) => latest.current.handleApply(next), []);
  const branchFromEditor = useCallback(() => latest.current.requestBranch(), []);

  const requestRemove = useCallback((run: StoredRun) => setDialog({
    title: `Delete “${run.name}”?`,
    icon: <Trash2 size={20} />,
    body: <p>This memory, its replay, and its notes will be removed from this browser. This can’t be undone.</p>,
    actions: [{ label: 'Delete memory', tone: 'danger', onSelect: () => { sim.removeMemory(run.id); close(); } }, { label: 'Cancel', autoFocus: true, onSelect: close }],
  }), [sim, close]);

  const requestRemoveLegacy = useCallback((run: LegacyRun) => setDialog({
    title: `Delete “${run.name}”?`,
    icon: <Trash2 size={20} />,
    body: <p>This memory from an earlier model will be removed from this browser. It can’t be replayed by the current model either way.</p>,
    actions: [{ label: 'Delete memory', tone: 'danger', onSelect: () => { sim.removeLegacy(run.id); close(); } }, { label: 'Cancel', autoFocus: true, onSelect: close }],
  }), [sim, close]);

  const reuseConditions = useCallback((config: SimConfig, name: string) => {
    if (mode !== 'live') sim.returnLive();
    setDraftState({ ...config, name: `${name.slice(0, 60)} (rerun)` });
    openTab('conditions');
    notify(`Loaded the starting conditions from “${name}”. Review them, then apply or start a new run.`, 'info');
  }, [mode, sim, openTab, notify]);

  const [recallSeen, setRecallSeen] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const markRecallSeen = useCallback(() => setRecallSeen(true), []);
  const loadExamples = useCallback(() => {
    sim.addMemories(exampleHistory(), 'Added an example site history: the morning storm run three ways, each with a note. Example memories are simulated, like every run here.');
  }, [sim]);

  const reconstruct = useCallback((text: string) => {
    const { run, skipped } = reconstructShift(parseShiftLog(text), logTitle(text));
    sim.addMemories([run], `Reconstructed “${run.name}” from the pasted log: ${Math.round(run.summary.processed / run.summary.target * 100)}% of target in the model.${skipped.length ? ` Left out: ${skipped.join(' ')}` : ''}`);
    setTimeout(() => notify('The reconstructed shift is in memory. Replay it, compare with it, or branch from it.', 'info', { label: 'Replay it', onSelect: () => sim.openMemory(run.id) }), 400);
  }, [sim, notify]);

  const showHandoff = useCallback(() => {
    setHandedOff(true);
    const text = handoffText(live.config.name, live, sim.liveStart());
    const download = () => {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url; a.download = `shift-handoff-${simClock(live.time, live.config).replace(/[^0-9a-z]+/gi, '').toLowerCase()}.txt`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    setDialog({
      title: 'Shift handoff', icon: <ClipboardList size={20} />, wide: true,
      body: <><p>Built from this run’s settings, event log, notes, and decisions, in the order they happened.</p><pre className="handoff">{text}</pre></>,
      actions: [
        { label: 'Copy', tone: 'primary', autoFocus: true, onSelect: () => { navigator.clipboard?.writeText(text).then(() => notify('Shift handoff copied.', 'success'), () => notify('Copying is blocked here; use Download instead.', 'warning')); } },
        { label: 'Download', onSelect: () => { download(); notify('Shift handoff downloaded as a text file.', 'success'); } },
        { label: 'Done', onSelect: close },
      ],
    });
  }, [live, sim, notify, close]);

  // When this shift first runs into weather, a road problem, or a queue, say so if memory holds a similar shift.
  const recalledRun = useRef(-1);
  useEffect(() => {
    if (mode !== 'live' || recalledRun.current === sim.runKey) return;
    if (!live.events.some((e) => e.kind === 'environment' || /Queue at the narrow cut|Soft spot/.test(e.title))) return;
    const found = recall(live.config, sim.stored, sim.linkedId);
    if (!found.length) return;
    recalledRun.current = sim.runKey;
    const best = found[0];
    notify(`Memory holds ${found.length} similar past shift${found.length > 1 ? 's' : ''}. Best recorded: “${best.run.name}”, ${Math.round(best.episode.progress * 100)}% of target. Tried: ${decisionsLine(best.episode)}`, 'info', { label: 'See what was tried', onSelect: () => openTab('memory') });
  }, [mode, live.events, live.config, sim.runKey, sim.stored, sim.linkedId, notify, openTab]);

  const showAssumptions = useCallback((group?: string) => setDialog({
    title: 'Assumptions & sources',
    icon: <BookOpen size={20} />,
    wide: true,
    body: <AssumptionsBody config={frame.config} initialGroup={group} />,
    actions: [{ label: 'Done', tone: 'primary', autoFocus: true, onSelect: close }],
  }), [frame.config, close]);

  const showRoads = useCallback(() => {
    openTab('machines');
    setTimeout(() => {
      const target = document.getElementById('road-status');
      target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
      if (target) { target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1400); }
    }, 80);
  }, [openTab, reducedMotion]);

  const showHelp = useCallback(() => setDialog({
    title: 'Shortcuts & help',
    icon: <CircleHelp size={20} />,
    body: <>
      <dl className="shortcuts">
        <div><dt><kbd>Space</kbd></dt><dd>Play or pause</dd></div>
        <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Step 10 seconds (hold <kbd>Shift</kbd> for 1 minute)</dd></div>
        <div><dt><kbd>Home</kbd> <kbd>End</kbd></dt><dd>Jump to the start or the live edge</dd></div>
        <div><dt><kbd>1</kbd>–<kbd>4</kbd></dt><dd>Camera views</dd></div>
        <div><dt><kbd>L</kbd></dt><dd>Toggle labels</dd></div>
        <div><dt><kbd>P</kbd></dt><dd>Presentation mode: the scene and job cards only (Space still plays)</dd></div>
        <div><dt><kbd>Esc</kbd></dt><dd>Stop following, deselect, or close</dd></div>
      </dl>
      <p className="muted">Drag to orbit, scroll or pinch to zoom, and click a truck to inspect it. Everything you see is generated by a simulation model; open Assumptions &amp; sources to see where each value comes from.</p>
    </>,
    actions: [
      { label: 'Assumptions & sources', onSelect: () => showAssumptions() },
      { label: 'Show welcome', onSelect: () => { setWelcome(true); close(); } },
      { label: 'Show demo path', onSelect: () => { updatePrefs({ guide: true }); close(); } },
      { label: 'Presentation mode', onSelect: () => { setPresenting(true); close(); } },
      { label: 'Done', tone: 'primary', autoFocus: true, onSelect: close },
    ],
  }), [close, updatePrefs, showAssumptions]);

  const edge = mode === 'memory' && sim.memory ? sim.memory.recording.end.time : live.time;
  // The demo path counts what the user did; the example site history does not tick its steps.
  const steps = useMemo(() => guideSteps({ live, everPlayed: sim.everPlayed, stored: sim.stored.filter((r) => !r.id.startsWith('example-')), baselineId: sim.baselineId, recallSeen, handedOff }), [live, sim.everPlayed, sim.stored, sim.baselineId, recallSeen, handedOff]);

  const guideAction = useCallback((id: string) => {
    if (id === 'run') { if (!sim.playing) sim.togglePlay(); return; }
    if (id === 'save' || id === 'compare' || id === 'recall') { openTab('memory'); return; }
    if (id === 'note') { openTab('machines'); setTimeout(() => document.getElementById('observation')?.focus(), 60); return; }
    if (id === 'handoff') { showHandoff(); return; }
    openTab('conditions');
    setTimeout(() => {
      const target = document.getElementById('fleet-section');
      target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
      if (target) { target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1400); (target.querySelector('button') ?? target).focus({ preventScroll: true }); }
    }, 80);
  }, [sim, openTab, reducedMotion, showHandoff]);

  // Keyboard shortcuts never fire while typing or while a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (dialog || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      const typing = target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (event.key === 'Escape') { if (presenting) setPresenting(false); else if (follow) setFollow(false); else if (selected) select(null); else if (drawer) setDrawer(false); return; }
      if (typing && !(target instanceof HTMLInputElement && target.type === 'range')) return;
      const step = event.shiftKey ? 60 : 10;
      if (event.code === 'Space' && target.tagName !== 'BUTTON') { event.preventDefault(); sim.togglePlay(); }
      else if (event.key === 'ArrowLeft' && target.tagName !== 'INPUT') { event.preventDefault(); sim.seek(frame.time - step); }
      else if (event.key === 'ArrowRight' && target.tagName !== 'INPUT') { event.preventDefault(); sim.seek(Math.min(edge, frame.time + step)); }
      else if (event.key === 'Home' && target.tagName !== 'INPUT') { event.preventDefault(); sim.seek(0); }
      else if (event.key === 'End' && target.tagName !== 'INPUT') { event.preventDefault(); sim.seek(edge); }
      else if (['1', '2', '3', '4'].includes(event.key)) requestView((['overview', 'loading', 'haul', 'dump'] as const)[Number(event.key) - 1]);
      else if (event.key.toLowerCase() === 'l') updatePrefs({ labels: !prefs.labels });
      else if (event.key.toLowerCase() === 'p') setPresenting((v) => !v);
      else if (event.key === '?') showHelp();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, follow, selected, drawer, presenting, sim, frame.time, edge, requestView, updatePrefs, prefs.labels, showHelp, select]);

  const status = mode === 'memory' ? 'Replaying memory' : mode === 'history' ? 'Viewing history' : sim.playing ? 'Simulating' : live.time ? 'Paused' : 'Ready';
  const tabs: { id: Tab; label: string; icon: typeof Activity; badge?: string }[] = [
    { id: 'conditions', label: 'Conditions', icon: SlidersHorizontal },
    { id: 'machines', label: 'Machines', icon: Activity },
    { id: 'memory', label: 'Memory', icon: History, badge: sim.stored.length ? String(sim.stored.length) : undefined },
  ];

  return <div className={`app ${drawer ? 'drawer-open' : ''} ${presenting ? 'is-presenting' : ''}`}>
    {presenting && <button className="present-exit" onClick={() => setPresenting(false)}>Presentation mode · press P or Esc to exit</button>}
    <header className="topbar">
      <a className="brand" href="/" aria-label="Cat Track home">
        <span className="mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9" /><path d="M12 7v5l3 2" /><path d="M17 3h4v4" /></svg></span>
        <span><strong>Cat Track</strong><small>Jobsite time machine</small></span>
      </a>
      <div className="run-title">
        <strong title={live.config.name}>{mode === 'memory' && sim.memory ? sim.memory.name : live.config.name}</strong>
        <span className={`run-status ${mode} ${sim.playing ? 'is-playing' : ''}`}><i />{status}</span>
      </div>
      <div className="topbar-end">
        <button type="button" className="sim-badge" title="Every number and machine on this page is produced by a simulation model. Open the assumptions and sources." onClick={() => showAssumptions()}><i />Simulated data</button>
        <button className="icon-btn" onClick={showHelp} aria-label="Shortcuts and help" aria-keyshortcuts="?"><CircleHelp size={18} /></button>
        <a className="text-link" href="?view=prototype">Original prototype</a>
        <button className="icon-btn drawer-toggle" onClick={() => setDrawer((v) => !v)} aria-expanded={drawer} aria-controls="side-panel" aria-label="Toggle side panel"><PanelRightOpen size={18} /></button>
      </div>
    </header>

    <main className="stage" aria-label="3D jobsite">
      <World config={frame.config} motionRef={sim.motionRef} selected={selected} onSelect={select} follow={follow && !!selected} onFollowEnd={endFollow}
        labels={prefs.labels} economy={prefs.economy} view={view} reducedMotion={reducedMotion} onStats={onStats} onLowFps={onLowFps} />
      <Kpis frame={frame} baseline={sim.baseline} />
      <StageHud frame={frame} mode={mode} liveTime={live.time} memoryName={sim.memory?.name} selected={selected} follow={follow} view={view.name}
        labels={prefs.labels} economy={prefs.economy} showStats={showStats} stats={stats}
        onView={requestView} onLabels={() => updatePrefs({ labels: !prefs.labels })} onEconomy={() => updatePrefs({ economy: !prefs.economy })} onStats={() => setShowStats((v) => !v)}
        onFollow={setFollow} onSelect={select} onReturnLive={sim.returnLive} onBranch={requestBranch} />
      {!welcome && prefs.guide && <Guide steps={steps} onAction={guideAction} onClose={() => updatePrefs({ guide: false })} />}
      {!welcome && prefs.hint && <div className="hint-chip" onPointerDown={() => updatePrefs({ hint: false })}>Drag to orbit · Scroll to zoom · Click a truck<button className="icon-btn" aria-label="Dismiss tip" onClick={() => updatePrefs({ hint: false })}><X size={13} /></button></div>}
      {welcome && <Welcome
        onStart={(config, examples) => {
          if (examples && !sim.stored.some((r) => r.id.startsWith('example-'))) loadExamples();
          // Reopened over a run with unsaved history: the usual save-or-discard choice, never a silent replacement.
          if (sim.unsaved) { dismissWelcome(); requestNewRun(config); return; }
          dismissWelcome(); setDraftState(config); sim.startNew(config); sim.setSpeed(10); setTimeout(() => sim.togglePlay(), 0);
        }}
        onExplore={() => { dismissWelcome(); openTab('conditions'); }} />}
    </main>

    <Timeline frame={frame} config={frame.config} mode={mode} edge={edge} playing={sim.playing} speed={sim.speed} series={sim.series} seriesLength={sim.seriesLength}
      baseline={sim.baseline?.series ?? null} events={sim.events} unsaved={sim.unsaved} linked={!!sim.linkedId}
      onSpeed={sim.setSpeed} onToggle={sim.togglePlay} onSeek={sim.seek} setPlaying={sim.setPlaying}
      onSave={() => sim.save()} onNewRun={() => requestNewRun(live.config)} />

    <aside className="side" id="side-panel" aria-label="Simulation panels">
      <nav className="tabs" role="tablist" aria-label="Panels">
        {tabs.map(({ id, label, icon: Icon, badge }) => <button key={id} role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>
          <Icon size={15} />{label}{badge && <span className="tab-badge">{badge}</span>}
        </button>)}
        <button className="icon-btn drawer-close" aria-label="Close panel" onClick={() => setDrawer(false)}><X size={16} /></button>
      </nav>
      <div className="side-scroll" ref={scroller} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'conditions' && <ConditionsPanel draft={draft} setDraft={setDraft} applied={mode === 'live' ? live.config : frame.config} mode={mode} onApply={applyFromEditor} onOpenSite={showRoads} onAssumptions={showAssumptions} notify={notify}
          viewedAt={mode === 'live' ? '' : simClock(frame.time, frame.config, true)} onReturnLive={sim.returnLive} onBranch={branchFromEditor} />}
        {tab === 'machines' && <MachinesPanel frame={frame} events={sim.events} mode={mode} selected={selected} follow={follow} onSelect={select} onFollow={setFollow} onNote={sim.note} onSeek={sim.seek} onGrade={sim.grade} onAssumptions={showAssumptions} />}
        {tab === 'memory' && <MemoryPanel stored={sim.stored} legacy={sim.legacy} onRemoveLegacy={requestRemoveLegacy} live={live} frame={frame} mode={mode} memory={sim.memory} unsaved={sim.unsaved} linkedId={sim.linkedId}
          baseline={sim.baseline} baselineId={sim.baselineId} onSave={sim.save} onOpen={sim.openMemory} onClose={sim.returnLive} onRemove={requestRemove}
          onRename={sim.renameMemory} onBaseline={sim.setBaselineId} onUseConditions={reuseConditions} onExamples={loadExamples} onHandoff={showHandoff} onRecallSeen={markRecallSeen} onReconstruct={reconstruct} />}
      </div>
    </aside>
    <div className="drawer-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />

    <footer className="footer"><span><i />Simulated data · Operating model with stated assumptions · Independent university prototype · Not affiliated with Caterpillar Inc.</span><span>Memories stay in this browser</span></footer>
    <Toasts toasts={toasts} dismiss={dismiss} />
    {dialog && <Dialog title={dialog.title} icon={dialog.icon} actions={dialog.actions} onClose={close} wide={dialog.wide}>{dialog.body}</Dialog>}
  </div>;
}
