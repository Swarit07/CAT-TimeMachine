import { useEffect, useRef, useState } from 'react';
import { Download, Upload, RotateCcw, Check, Wrench } from 'lucide-react';
import { limits, presets, requiresRestart } from './model';
import type { SimConfig } from './model';
import { downloadScenario, parseScenario } from './storage';

type NumericKey = keyof typeof limits;
const fields: { title: string; description: string; fields: { key: NumericKey; label: string; unit: string }[] }[] = [
  { title: 'Weather & road', description: 'These settings can change during a live run.', fields: [
    { key: 'rainfall', label: 'Rainfall', unit: 'mm/hr' }, { key: 'roughness', label: 'Road roughness', unit: '%' },
    { key: 'drainage', label: 'Drainage efficiency', unit: '%' }, { key: 'grade', label: 'Grade resistance', unit: '%' },
  ] },
  { title: 'Operations', description: 'Watch cycle times respond to different constraints.', fields: [
    { key: 'maxSpeed', label: 'Travel speed limit', unit: 'km/h' }, { key: 'loaderRate', label: 'Loading capacity', unit: 't/hr' },
    { key: 'health', label: 'Equipment condition', unit: '%' }, { key: 'dumpTime', label: 'Unload duration', unit: 'sec' },
  ] },
  { title: 'Fleet & site setup', description: 'Changes here start a new run. Save your current run first.', fields: [
    { key: 'fleetSize', label: 'Haul trucks', unit: 'trucks' }, { key: 'truckCapacity', label: 'Payload per truck', unit: 'tonnes' },
    { key: 'roadLength', label: 'Total haul loop', unit: 'm' }, { key: 'roadWidth', label: 'Road width', unit: 'm' },
    { key: 'startHour', label: 'Start hour', unit: ':00' }, { key: 'seed', label: 'Terrain & driver seed', unit: '' },
  ] },
];

export function Controls({ config, disabled, onApply, onMessage, onTreatment }: { config: SimConfig; disabled: boolean; onApply: (config: SimConfig) => void; onMessage: (text: string) => void; onTreatment: () => void }) {
  const [draft, setDraft] = useState(config);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(config), [config]);
  const dirty = JSON.stringify(config) !== JSON.stringify(draft);
  const restart = requiresRestart(config, draft);
  const edit = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) => setDraft((old) => ({ ...old, [key]: value }));
  return <div className="sim-controls">
    <div className="sim-control-intro"><span className="sim-eyebrow">YOUR EXPERIMENT</span><h2>Change the conditions.</h2><p>Run the site. Watch the consequences.</p></div>
    {disabled && <div className="sim-notice">You're viewing recorded history. Return to live to edit this run.</div>}
    <fieldset disabled={disabled}>
      <label className="sim-field-label" htmlFor="scenario-name">SCENARIO NAME</label>
      <input id="scenario-name" className="sim-text-input" value={draft.name} maxLength={70} onChange={(e) => edit('name', e.target.value)} />
      <div className="sim-field-row"><label htmlFor="scenario-preset">Start from a preset</label><select id="scenario-preset" value="" onChange={(e) => { const preset = presets.find((p) => p.id === e.target.value); if (preset) { setDraft({ ...preset.config }); onMessage(preset.description); } }}><option value="" disabled>Choose…</option>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      {fields.map((section, index) => <details className="sim-control-section" key={section.title} open={index < 2}>
        <summary>{section.title}<span>{index === 2 ? 'NEW RUN' : 'LIVE'}</span></summary><p>{section.description}</p>
        {section.fields.map(({ key, label, unit }) => <div className="sim-slider-field" key={key}>
          <div><label htmlFor={`sim-${key}`}>{label}</label><span><input aria-label={`${label} value`} type="number" min={limits[key][0]} max={limits[key][1]} step={limits[key][2]} value={draft[key]} onChange={(e) => { if (e.target.value !== '') edit(key, Math.max(limits[key][0], Math.min(limits[key][1], Number(e.target.value)))); }} /><small>{unit}</small></span></div>
          <input id={`sim-${key}`} type="range" min={limits[key][0]} max={limits[key][1]} step={limits[key][2]} value={draft[key]} onChange={(e) => edit(key, Number(e.target.value))} />
        </div>)}
        {index === 0 && <><div className="sim-field-row"><label htmlFor="road-surface">Road surface</label><select id="road-surface" value={draft.surface} onChange={(e) => edit('surface', e.target.value as SimConfig['surface'])}><option value="gravel">Compacted gravel</option><option value="clay">Clay / dirt</option></select></div><label className="sim-checkbox"><input type="checkbox" checked={draft.bottleneck} onChange={(e) => edit('bottleneck', e.target.checked)} /><span>Restrict East Haul Road<small>Single access interval slows loaded traffic.</small></span></label></>}
      </details>)}
      <div className="sim-apply"><button className="sim-primary" onClick={() => onApply(draft)} disabled={!dirty || !draft.name.trim()}>{restart ? <RotateCcw size={14} /> : <Check size={14} />}{restart ? 'Start new run with settings' : dirty ? 'Apply to live run' : 'Settings applied'}</button>{dirty && <button className="sim-text-button" onClick={() => setDraft(config)}>Discard edits</button>}</div>
      <button className="sim-treatment" onClick={onTreatment}><Wrench size={16} /><span>Treat the haul road<small>Apply a modeled grading / drainage intervention.</small></span></button>
    </fieldset>
    <div className="sim-import-export"><button onClick={() => { downloadScenario(draft); onMessage('Scenario settings exported as editable JSON.'); }}><Download size={14} />Export settings</button><button disabled={disabled} onClick={() => file.current?.click()}><Upload size={14} />Import JSON</button></div>
    <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (e) => {
      const selected = e.target.files?.[0]; if (!selected) return;
      try { if (selected.size > 100000) throw new Error('Scenario file is too large. Maximum size is 100 KB.'); setDraft(parseScenario(await selected.text())); onMessage('Scenario imported into the controls. Apply it when ready.'); }
      catch (error) { onMessage(error instanceof Error ? error.message : 'Could not import scenario.'); }
      e.target.value = '';
    }} />
    <p className="sim-model-disclaimer">Operational model with configurable assumptions. Equipment response, fuel use, and weather effects are illustrative and not calibrated to a real machine.</p>
  </div>;
}
