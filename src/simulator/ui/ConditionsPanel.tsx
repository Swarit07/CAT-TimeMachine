import { memo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AlertTriangle, Check, CloudRain, Construction, Download, RotateCcw, Sun, Truck, Upload, Wrench } from 'lucide-react';
import { diffConfig, fieldMeta, limits, presets, roadSpeedLimits, structuralKeys } from '../model';
import type { NumericKey, SimConfig } from '../model';
import { lengthLimits, segments } from '../site';
import type { SegmentId } from '../site';
import type { Mode, Tone } from '../useSimulator';
import { downloadScenario, parseScenario } from '../storage';
import { fmt, NumberField, Switch } from './primitives';

const presetIcon: Record<string, typeof Sun> = { standard: Sun, 'cut-closed': Construction, wet: CloudRain, 'short-fleet': Truck };
export const matchesPreset = (config: SimConfig, preset: SimConfig) => diffConfig(config, preset).every((c) => c.key === 'name');

interface FieldProps { id: string; label: string; unit: string; hint?: string; value: number; was?: number; range: [number, number, number]; onChange: (value: number) => void; disabled: boolean; restart?: boolean; extra?: ReactNode }

function Field({ id, label, unit, hint, value, was, range, onChange, disabled, restart, extra }: FieldProps) {
  const [min, max, step] = range;
  const changed = was !== undefined && was !== value;
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return <div className={`field ${changed ? 'is-changed' : ''}`}>
    <div className="field-head">
      <label htmlFor={id}>{label}{restart && <em className="tag-restart" title="Changing this starts a new run">new run</em>}{changed && <span className="was">was {fmt(was!)}</span>}</label>
      <span className="field-value"><NumberField range={range} value={value} label={label} onChange={onChange} disabled={disabled} /><small>{unit}</small></span>
    </div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} style={{ '--fill': `${fill}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))} aria-describedby={hint ? `${id}-hint` : undefined} />
    {hint && <small className="hint" id={`${id}-hint`}>{hint}</small>}
    {extra}
  </div>;
}

interface Props {
  draft: SimConfig;
  setDraft: (update: (old: SimConfig) => SimConfig) => void;
  applied: SimConfig;
  mode: Mode;
  finished: boolean;
  onApply: (draft: SimConfig) => void;
  onTreatment: () => void;
  notify: (text: string, tone?: Tone) => void;
  viewedAt: string;
  onReturnLive: () => void;
  onBranch: () => void;
}

export const ConditionsPanel = memo(function ConditionsPanel({ draft, setDraft, applied, mode, finished, onApply, onTreatment, notify, viewedAt, onReturnLive, onBranch }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const live = mode === 'live';
  const shown = live ? draft : applied;
  const changes = live ? diffConfig(applied, draft) : [];
  const restart = changes.some((c) => c.structural);
  const edit = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) => setDraft((old) => {
    const next = { ...old, [key]: value };
    if (key === 'fleetSize') next.northTrucks = Math.min(next.northTrucks, value as number);
    return next;
  });
  const editRoad = (id: SegmentId, patch: Partial<SimConfig['roads'][SegmentId]>) => setDraft((old) => ({ ...old, roads: { ...old.roads, [id]: { ...old.roads[id], ...patch } } }));
  const num = (key: NumericKey, extra?: Partial<FieldProps>) => <Field key={key} id={`field-${key}`} label={fieldMeta[key].label} unit={fieldMeta[key].unit} hint={fieldMeta[key].hint}
    value={shown[key]} was={applied[key]} range={key === 'northTrucks' ? [0, shown.fleetSize, 1] : limits[key]} onChange={(v) => edit(key, v)} disabled={!live}
    restart={(structuralKeys as readonly string[]).includes(key)} {...extra} />;

  const ore = shown.northOre + shown.westOre;
  const maxProcessed = shown.crusherRate * shown.shiftHours;
  const warnings = [
    ore < shown.target && `Only ${fmt(ore)} t of ore exists across both faces, below the ${fmt(shown.target)} t target.`,
    maxProcessed < shown.target && `At ${fmt(shown.crusherRate)} t/hr for ${shown.shiftHours} h, the crusher can process at most ${fmt(maxProcessed)} t.`,
    !Object.values(shown.roads).some((r) => r.open) && 'Every road is closed.',
  ].filter(Boolean) as string[];

  return <div className="panel-body conditions">
    <header className="panel-intro">
      <h2>Job &amp; site</h2>
      <p>Set the shift’s target, fleet, faces, crusher, and roads. Every change is recorded; job and inventory changes start a new run.</p>
    </header>

    {!live && <div className="notice">
      <strong>{mode === 'memory' ? 'Viewing a saved memory' : 'Viewing recorded history'}</strong>
      <p>These are the settings in effect at {viewedAt}. {mode === 'memory' ? 'Close the memory to edit the live run.' : 'Return to live, or branch from this moment to try a different decision.'}</p>
      <div className="notice-actions">
        <button className="btn quiet small" onClick={onReturnLive}>{mode === 'memory' ? 'Close memory' : 'Return to live'}</button>
        {mode === 'history' && <button className="btn primary small" onClick={onBranch}>Branch from here</button>}
      </div>
    </div>}

    <fieldset disabled={!live}>
      <label className="label" htmlFor="scenario-name">Scenario name</label>
      <input id="scenario-name" className="text-input" value={shown.name} maxLength={70} onChange={(e) => edit('name', e.target.value)} />

      <div className="group-title"><span>Start from a scenario</span></div>
      <div className="preset-grid">
        {presets.map((preset) => {
          const Icon = presetIcon[preset.id] ?? Sun;
          const active = matchesPreset(shown, preset.config);
          return <button key={preset.id} type="button" className={`preset ${active ? 'is-active' : ''}`} aria-pressed={active}
            onClick={() => { setDraft(() => ({ ...preset.config, roads: structuredClone(preset.config.roads) })); notify(`${preset.name} loaded into the editor. ${preset.watch}`, 'info'); }}>
            <Icon size={17} /><strong>{preset.name}</strong><small>{preset.description}</small>
          </button>;
        })}
      </div>

      <details className="section" open>
        <summary><span>Job</span><em className="badge restart">New run</em></summary>
        <p className="section-note">Processed tonnes count only once they leave the crusher.</p>
        {num('target')}{num('shiftHours')}{num('startHour')}
        {warnings.length > 0 && <div className="field-warning" role="note"><AlertTriangle size={14} /><div>{warnings.map((w) => <p key={w}>{w}</p>)}</div></div>}
      </details>

      <details className="section" open>
        <summary><span>Fleet &amp; dispatch</span><em className="badge live">Mixed</em></summary>
        {num('fleetSize')}{num('payload')}
        {num('northTrucks', { extra: <small className="hint is-visible">{shown.fleetSize - shown.northTrucks} truck{shown.fleetSize - shown.northTrucks === 1 ? '' : 's'} on West face. Takes effect at each truck’s next dispatch.</small> })}
        <div className="field">
          <div className="field-head"><span className="label-text">Routing rule{shown.routing !== applied.routing && <span className="was">changed</span>}</span></div>
          <div className="segmented" role="radiogroup" aria-label="Routing rule">
            <button type="button" role="radio" aria-checked={shown.routing === 'shortest'} className={shown.routing === 'shortest' ? 'is-on' : ''} onClick={() => edit('routing', 'shortest')}>Fastest open route</button>
            <button type="button" role="radio" aria-checked={shown.routing === 'avoid-cut'} className={shown.routing === 'avoid-cut' ? 'is-on' : ''} onClick={() => edit('routing', 'avoid-cut')}>Avoid the narrow cut</button>
          </div>
          <small className="hint is-visible">Trucks re-plan at every junction using open roads and posted speeds.</small>
        </div>
        <div className={`field ${shown.reassign !== applied.reassign ? 'is-changed' : ''}`}>
          <Switch checked={shown.reassign} onChange={(v) => edit('reassign', v)} label={fieldMeta.reassign.label} description="Otherwise trucks wait for an assignment when their face is empty." disabled={!live} />
        </div>
      </details>

      <details className="section">
        <summary><span>Loading faces</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">Each face strips its unsuitable material to the waste dump before loading ore. One truck loads at a time.</p>
        <div className="sub-title">North pit</div>
        {num('northOre')}{num('northWaste')}{num('northRate')}
        <div className="sub-title">West face</div>
        {num('westOre')}{num('westWaste')}{num('westRate')}
      </details>

      <details className="section">
        <summary><span>Crusher</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">One tipping pocket feeds a finite receiving buffer; the crusher processes from it into the product stockpile.</p>
        {num('crusherRate')}{num('bufferCapacity')}{num('unloadTime')}
      </details>

      <details className="section" open>
        <summary><span>Roads</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">Open, close, or slow a road while the run plays. Lengths reshape the site and start a new run.</p>
        {segments.map((seg) => {
          const road = shown.roads[seg.id], was = applied.roads[seg.id];
          return <div className={`road-row ${road.open ? '' : 'is-closed'}`} key={seg.id}>
            <div className="road-head">
              <span className={`field ${road.open !== was.open ? 'is-changed' : ''}`} style={{ padding: 0, border: 0 }}>
                <Switch checked={road.open} onChange={(v) => editRoad(seg.id, { open: v })} label={seg.label} description={seg.narrow ? 'Single lane · one direction at a time · loaded trucks first · a side waiting 90 s gets the next turn' : road.open ? 'Open' : 'Closed: trucks re-plan or wait at a junction'} disabled={!live} />
              </span>
            </div>
            <div className="road-fields">
              <Field id={`road-${seg.id}-speed`} label="Speed limit" unit="km/h" value={road.speed} was={was.speed} range={roadSpeedLimits} onChange={(v) => editRoad(seg.id, { speed: v })} disabled={!live || !road.open} />
              <Field id={`road-${seg.id}-length`} label="Length" unit="m" value={road.length} was={was.length} range={lengthLimits(seg)} onChange={(v) => editRoad(seg.id, { length: v })} disabled={!live} restart />
            </div>
          </div>;
        })}
      </details>

      <details className="section">
        <summary><span>Weather &amp; surface</span><em className="badge live">Live</em></summary>
        <p className="section-note">Interim site-wide approximation: rain raises modeled wetness on every road equally. Segment-level conditions come in a later checkpoint.</p>
        {num('rainfall')}{num('drainage')}{num('roughness')}
        <div className={`field ${shown.surface !== applied.surface ? 'is-changed' : ''}`}>
          <div className="field-head"><span className="label-text">Road surface{shown.surface !== applied.surface && <span className="was">was {applied.surface}</span>}</span></div>
          <div className="segmented" role="radiogroup" aria-label="Road surface">
            {(['gravel', 'clay'] as const).map((surface) => <button key={surface} type="button" role="radio" aria-checked={shown.surface === surface} className={shown.surface === surface ? 'is-on' : ''} onClick={() => edit('surface', surface)}>{surface === 'gravel' ? 'Compacted gravel' : 'Clay'}</button>)}
          </div>
        </div>
      </details>

      <div className="treat-card">
        <Wrench size={18} />
        <div><strong>Treat the haul roads</strong><p>Modeled grading and drainage: roughness −30 points, surface wetness −25 points. Recorded as an intervention.</p></div>
        <button type="button" className="btn quiet small" onClick={onTreatment} disabled={finished}>Apply</button>
      </div>
    </fieldset>

    <div className="file-actions">
      <button type="button" className="link-btn" onClick={() => { downloadScenario(shown); notify('Scenario exported as an editable JSON file.', 'success'); }}><Download size={14} />Export scenario</button>
      <button type="button" className="link-btn" disabled={!live} onClick={() => file.current?.click()}><Upload size={14} />Import scenario</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const selected = e.target.files?.[0];
        e.target.value = '';
        if (!selected) return;
        try {
          if (selected.size > 100000) throw new Error('Scenario file is too large. Maximum size is 100 KB.');
          const config = parseScenario(await selected.text());
          setDraft(() => config);
          notify(`Imported “${config.name}”. Review the highlighted changes, then apply.`, 'success');
        } catch (error) { notify(error instanceof Error ? error.message : 'Could not import that scenario.', 'error'); }
      }} />
    </div>
    <p className="fineprint">Synthetic site layout and an illustrative operating model with configurable assumptions. Speeds, rates, and fuel are not calibrated to any real machine or quarry.</p>

    {live && <div className={`apply-bar ${changes.length ? 'is-dirty' : ''}`}>
      {changes.length === 0
        ? <span className="apply-status"><Check size={14} />The live run is using these settings.</span>
        : <>
          <span className="apply-status">{restart ? 'Job, fleet, inventory, or road-length changes start a new run.' : `${changes.length} change${changes.length > 1 ? 's' : ''} ready to apply.`}</span>
          <div className="apply-actions">
            <button type="button" className="btn quiet small" onClick={() => setDraft(() => applied)}>Discard</button>
            <button type="button" className="btn primary small" disabled={!draft.name.trim()} onClick={() => onApply(draft)}>{restart ? <><RotateCcw size={14} />Start new run</> : <><Check size={14} />Apply to live run</>}</button>
          </div>
        </>}
    </div>}
  </div>;
});
