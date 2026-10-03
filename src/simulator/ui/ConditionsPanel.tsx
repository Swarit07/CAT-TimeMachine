import { memo, useRef } from 'react';
import type { CSSProperties } from 'react';
import { Check, CloudRain, Construction, Download, RotateCcw, Sun, Truck, Upload, Wrench } from 'lucide-react';
import { changedKeys, fieldMeta, limits, presets, requiresRestart, structuralKeys } from '../model';
import type { NumericKey, SimConfig } from '../model';
import type { Mode } from '../useSimulator';
import { downloadScenario, parseScenario } from '../storage';
import { NumberField, Switch } from './primitives';
import type { Tone } from '../useSimulator';

const presetIcon = { balanced: Sun, rain: CloudRain, bottleneck: Construction, underfleet: Truck } as const;
const compareKeys = ['fleetSize', 'truckCapacity', 'maxSpeed', 'roadLength', 'roadWidth', 'grade', 'roughness', 'rainfall', 'drainage', 'loaderRate', 'health', 'dumpTime', 'surface', 'startHour', 'bottleneck'] as const;
export const matchesPreset = (config: SimConfig, preset: SimConfig) => compareKeys.every((k) => config[k] === preset[k]);

const sections: { title: string; badge: 'Live' | 'New run'; description: string; keys: NumericKey[]; open: boolean }[] = [
  { title: 'Weather & road', badge: 'Live', description: 'Change these while the run plays. Every change is recorded in its history.', keys: ['rainfall', 'drainage', 'roughness', 'grade'], open: true },
  { title: 'Operations', badge: 'Live', description: 'Loading, speed, and equipment assumptions for the whole fleet.', keys: ['maxSpeed', 'loaderRate', 'health', 'dumpTime'], open: true },
  { title: 'Fleet & site', badge: 'New run', description: 'These reshape the site, so applying them starts a fresh run.', keys: [...structuralKeys], open: false },
];

function Field({ field, draft, applied, onChange, disabled }: { field: NumericKey; draft: SimConfig; applied: SimConfig; onChange: (key: NumericKey, value: number) => void; disabled: boolean }) {
  const [min, max, step] = limits[field];
  const meta = fieldMeta[field];
  const changed = draft[field] !== applied[field];
  const id = `field-${field}`;
  const fill = ((draft[field] - min) / (max - min)) * 100;
  return <div className={`field ${changed ? 'is-changed' : ''}`}>
    <div className="field-head">
      <label htmlFor={id}>{meta.label}{changed && <span className="was">was {applied[field]}</span>}</label>
      <span className="field-value"><NumberField field={field} value={draft[field]} label={meta.label} onChange={(v) => onChange(field, v)} disabled={disabled} /><small>{meta.unit}</small></span>
    </div>
    <input id={id} type="range" min={min} max={max} step={step} value={draft[field]} disabled={disabled} style={{ '--fill': `${fill}%` } as CSSProperties}
      onChange={(e) => onChange(field, Number(e.target.value))} aria-describedby={meta.hint ? `${id}-hint` : undefined} />
    {meta.hint && <small className="hint" id={`${id}-hint`}>{meta.hint}</small>}
  </div>;
}

interface Props {
  draft: SimConfig;
  setDraft: (update: (old: SimConfig) => SimConfig) => void;
  applied: SimConfig;
  mode: Mode;
  onApply: (draft: SimConfig) => void;
  onTreatment: () => void;
  notify: (text: string, tone?: Tone) => void;
  viewedAt: string;
  onReturnLive: () => void;
  onBranch: () => void;
}

export const ConditionsPanel = memo(function ConditionsPanel({ draft, setDraft, applied, mode, onApply, onTreatment, notify, viewedAt, onReturnLive, onBranch }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const live = mode === 'live';
  const shown = live ? draft : applied;
  const changes = live ? changedKeys(applied, draft) : [];
  const restart = live && requiresRestart(applied, draft);
  const edit = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) => setDraft((old) => ({ ...old, [key]: value }));

  return <div className="panel-body conditions">
    <header className="panel-intro">
      <h2>Site conditions</h2>
      <p>Set the weather, road, and fleet. Watch how cycles, queues, and production respond.</p>
    </header>

    {!live && <div className="notice">
      <strong>{mode === 'memory' ? 'Viewing a saved memory' : 'Viewing recorded history'}</strong>
      <p>These are the conditions recorded at {viewedAt}. {mode === 'memory' ? 'Close the memory to edit the live run.' : 'Return to live, or branch from this moment to try a different path.'}</p>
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
          const Icon = presetIcon[preset.id as keyof typeof presetIcon] ?? Sun;
          const active = matchesPreset(shown, preset.config);
          return <button key={preset.id} type="button" className={`preset ${active ? 'is-active' : ''}`} aria-pressed={active}
            onClick={() => { setDraft(() => ({ ...preset.config })); notify(`${preset.name} loaded into the editor. ${preset.watch}`, 'info'); }}>
            <Icon size={17} /><strong>{preset.name}</strong><small>{preset.description}</small>
          </button>;
        })}
      </div>

      {sections.map((section) => <details className="section" key={section.title} open={section.open}>
        <summary><span>{section.title}</span><em className={section.badge === 'Live' ? 'badge live' : 'badge restart'}>{section.badge}</em></summary>
        <p className="section-note">{section.description}</p>
        {section.keys.map((key) => <Field key={key} field={key} draft={shown} applied={applied} onChange={edit} disabled={!live} />)}
        {section.title === 'Weather & road' && <>
          <div className={`field ${shown.surface !== applied.surface ? 'is-changed' : ''}`}>
            <div className="field-head"><span className="label-text">Road surface{shown.surface !== applied.surface && <span className="was">was {applied.surface}</span>}</span></div>
            <div className="segmented" role="radiogroup" aria-label="Road surface">
              {(['gravel', 'clay'] as const).map((surface) => <button key={surface} type="button" role="radio" aria-checked={shown.surface === surface} className={shown.surface === surface ? 'is-on' : ''} onClick={() => edit('surface', surface)}>{surface === 'gravel' ? 'Compacted gravel' : 'Clay'}</button>)}
            </div>
            <small className="hint">{fieldMeta.surface.hint}</small>
          </div>
          <div className={`field ${shown.bottleneck !== applied.bottleneck ? 'is-changed' : ''}`}>
            <Switch checked={shown.bottleneck} onChange={(v) => edit('bottleneck', v)} label="Restrict the east haul road" description="One loaded truck at a time through a narrowed section." disabled={!live} />
          </div>
        </>}
      </details>)}

      <div className="treat-card">
        <Wrench size={18} />
        <div><strong>Treat the haul road</strong><p>Modeled grading and drainage: roughness −30 points, surface wetness −25 points. Recorded as an intervention.</p></div>
        <button type="button" className="btn quiet small" onClick={onTreatment}>Apply</button>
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
    <p className="fineprint">An illustrative operating model with configurable assumptions. Speeds, fuel, and weather effects are not calibrated to any real machine.</p>

    {live && <div className={`apply-bar ${changes.length ? 'is-dirty' : ''}`}>
      {changes.length === 0
        ? <span className="apply-status"><Check size={14} />The live run is using these conditions.</span>
        : <>
          <span className="apply-status">{restart ? 'Fleet & site changes start a new run.' : `${changes.length} change${changes.length > 1 ? 's' : ''} ready to apply.`}</span>
          <div className="apply-actions">
            <button type="button" className="btn quiet small" onClick={() => setDraft(() => applied)}>Discard</button>
            <button type="button" className="btn primary small" disabled={!draft.name.trim()} onClick={() => onApply(draft)}>{restart ? <><RotateCcw size={14} />Start new run</> : <><Check size={14} />Apply to live run</>}</button>
          </div>
        </>}
    </div>}
  </div>;
});
