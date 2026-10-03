import { memo, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AlertTriangle, BookOpen, Check, ChevronDown, CloudRain, Construction, Download, Plus, RotateCcw, Sun, Trash2, Truck, Upload, Wrench } from 'lucide-react';
import { dryingHalfLife, loadPlan, surfaceIds, surfaces, tipSeconds, truckModelIds, truckModels } from '../equipment';
import type { SurfaceId, TruckModelId } from '../equipment';
import { clockAt, diffConfig, DRY, faceLimits, faceMeta, fieldMeta, HISTORICAL_RAIN, largestPayload, limits, MAX_TRUCKS, presets, rainLimits, resizeRain, roadLimits, routingLabels, truckId, truckLimits, validateConfig } from '../model';
import type { FaceKey, NumericKey, Routing, SimConfig, TruckSpec } from '../model';
import { lengthLimits, legGrade, loaderIds, nodes, segments } from '../site';
import type { LoaderId, SegmentId } from '../site';
import type { Mode, Tone } from '../useSimulator';
import { downloadScenario, parseScenario } from '../storage';
import { duration } from '../model';
import { fmt, NumberField, Switch } from './primitives';

const presetIcon: Record<string, typeof Sun> = { standard: Sun, wet: CloudRain, 'cut-closed': Construction, 'short-fleet': Truck };
export const matchesPreset = (config: SimConfig, preset: SimConfig) => diffConfig(config, preset).every((c) => c.key === 'name');
const STRUCTURAL: NumericKey[] = ['seed', 'startHour', 'shiftHours', 'target', 'oreDensity', 'wasteDensity', 'bufferCapacity'];

interface FieldProps { id: string; label: string; unit: string; hint?: string; value: number; was?: number; range: [number, number, number]; onChange: (value: number) => void; disabled: boolean; restart?: boolean; extra?: ReactNode }

function Field({ id, label, unit, hint, value, was, range, onChange, disabled, restart, extra }: FieldProps) {
  const [min, max, step] = range;
  const changed = was !== undefined && was !== value;
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return <div className={`field ${changed ? 'is-changed' : ''}`}>
    <div className="field-head">
      <label htmlFor={id}>{label}{restart && <em className="tag-restart" title="Changing this starts a new run">new run</em>}{changed && <span className="was">was {fmt(was!, step < 1 ? 2 : 0)}</span>}</label>
      <span className="field-value"><NumberField range={range} value={value} label={label} onChange={onChange} disabled={disabled} /><small>{unit}</small></span>
    </div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} style={{ '--fill': `${fill}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))} aria-describedby={hint ? `${id}-hint` : undefined} />
    {hint && <small className="hint" id={`${id}-hint`}>{hint}</small>}
    {extra}
  </div>;
}

/** Compact labelled number for dense groups (faces, roads, rain hours). */
function Mini({ label, unit, value, was, range, onChange, disabled, restart, title }: { label: string; unit: string; value: number; was?: number; range: [number, number, number]; onChange: (v: number) => void; disabled: boolean; restart?: boolean; title?: string }) {
  const changed = was !== undefined && was !== value;
  return <label className={`mini ${changed ? 'is-changed' : ''}`} title={title}>
    <span>{label}{restart && <em className="tag-restart" title="Changing this starts a new run">new run</em>}</span>
    <span className="mini-value"><NumberField range={range} value={value} label={label} onChange={onChange} disabled={disabled} /><small>{unit}</small></span>
  </label>;
}

function TimeSelect({ value, onChange, config, allowNone, disabled, label, from = 0 }: { value: number | null; onChange: (v: number | null) => void; config: SimConfig; allowNone?: boolean; disabled: boolean; label: string; from?: number }) {
  const options = [];
  for (let m = from; m < config.shiftHours * 60; m += 15) options.push(m);
  if (value !== null && !options.includes(value)) options.push(value);
  return <select className="select" aria-label={label} value={value === null ? 'none' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value === 'none' ? null : Number(e.target.value))}>
    {allowNone && <option value="none">None</option>}
    {options.sort((a, b) => a - b).map((m) => <option key={m} value={m}>{clockAt(config, m)}</option>)}
  </select>;
}

const gradeText = (config: SimConfig, id: SegmentId) => {
  const seg = segments.find((s) => s.id === id)!;
  const g = legGrade({ seg: id, dir: 1 }, config.roads[id].length);
  if (Math.abs(g) < 0.05) return 'level';
  const up = g > 0 ? nodes[seg.to].label : nodes[seg.from].label;
  return `${Math.abs(g).toFixed(1)}% climb toward ${up}`;
};

interface Props {
  draft: SimConfig;
  setDraft: (update: (old: SimConfig) => SimConfig) => void;
  applied: SimConfig;
  mode: Mode;
  onApply: (draft: SimConfig) => void;
  onOpenSite: () => void;
  onAssumptions: (group?: string) => void;
  notify: (text: string, tone?: Tone) => void;
  viewedAt: string;
  onReturnLive: () => void;
  onBranch: () => void;
}

export const ConditionsPanel = memo(function ConditionsPanel({ draft, setDraft, applied, mode, onApply, onOpenSite, onAssumptions, notify, viewedAt, onReturnLive, onBranch }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const [openRoad, setOpenRoad] = useState<SegmentId | null>(null);
  const live = mode === 'live';
  const shown = live ? draft : applied;
  const changes = live ? diffConfig(applied, draft) : [];
  const restart = changes.some((c) => c.structural);
  const invalid = useMemo(() => { try { validateConfig(shown); return null; } catch (e) { return e instanceof Error ? e.message : 'These settings are not valid.'; } }, [shown]);

  const edit = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) => setDraft((old) => {
    const next = { ...old, [key]: value };
    if (key === 'shiftHours') {
      // Keep scheduled times inside a shorter shift.
      const last = (value as number) * 60 - 15;
      next.rain = resizeRain(old.rain, value as number);
      next.trucks = old.trucks.map((t) => ({ ...t, availableFrom: Math.min(t.availableFrom, last), serviceAt: t.serviceAt !== null && t.serviceAt > last ? last : t.serviceAt }));
      if (old.issue && old.issue.at > last) next.issue = { ...old.issue, at: last };
    }
    return next;
  });
  const editTruck = (index: number, patch: Partial<TruckSpec>) => setDraft((old) => ({ ...old, trucks: old.trucks.map((t, i) => i === index ? { ...t, ...patch } : t) }));
  const addTruck = () => setDraft((old) => {
    const used = new Set(old.trucks.map((t) => t.id));
    let n = 1;
    while (used.has(truckId(n))) n++;
    const trucks = [...old.trucks, { id: truckId(n), model: '745' as TruckModelId, face: 'west' as LoaderId, availableFrom: 0, serviceAt: null, serviceMinutes: 45 }];
    return { ...old, trucks: trucks.sort((a, b) => a.id.localeCompare(b.id)) };
  });
  const removeTruck = (index: number) => setDraft((old) => ({ ...old, trucks: old.trucks.filter((_, i) => i !== index) }));
  const editFace = (id: LoaderId, key: FaceKey, value: number) => setDraft((old) => ({ ...old, faces: { ...old.faces, [id]: { ...old.faces[id], [key]: value } } }));
  const editRoad = (id: SegmentId, patch: Partial<SimConfig['roads'][SegmentId]>) => setDraft((old) => ({ ...old, roads: { ...old.roads, [id]: { ...old.roads[id], ...patch } } }));
  const setRain = (rain: number[], weather: string) => setDraft((old) => ({ ...old, rain: resizeRain(rain, old.shiftHours), weather }));
  const num = (key: NumericKey, extra?: Partial<FieldProps>) => <Field key={key} id={`field-${key}`} label={fieldMeta[key].label} unit={fieldMeta[key].unit} hint={fieldMeta[key].hint}
    value={shown[key]} was={applied[key]} range={limits[key]} onChange={(v) => edit(key, v)} disabled={!live} restart={STRUCTURAL.includes(key)} {...extra} />;

  const ore = shown.faces.north.ore + shown.faces.west.ore;
  const maxProcessed = shown.crusherRate * shown.shiftHours;
  const warnings = [
    ore < shown.target && `Only ${fmt(ore)} t of ore exists across both faces, below the ${fmt(shown.target)} t target.`,
    maxProcessed < shown.target && `At ${fmt(shown.crusherRate)} t/hr for ${shown.shiftHours} h, the crusher can process at most ${fmt(maxProcessed)} t.`,
    !Object.values(shown.roads).some((r) => r.open) && 'Every road is closed.',
  ].filter(Boolean) as string[];
  const models = [...new Set(shown.trucks.map((t) => t.model))].sort();
  const rainy = shown.rain.some((r) => r > 0);

  return <div className="panel-body conditions">
    <header className="panel-intro">
      <h2>Job &amp; site</h2>
      <p>Set the shift’s target, fleet, faces, crusher, roads, and weather. Every change is recorded; changes that redefine the job or the site start a new run.</p>
      <button type="button" className="link-btn" onClick={() => onAssumptions()}><BookOpen size={14} />Assumptions &amp; sources</button>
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
            onClick={() => { setDraft(() => structuredClone(preset.config)); notify(`${preset.name} loaded into the editor. ${preset.watch}`, 'info'); }}>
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

      <details className="section" open id="fleet-section">
        <summary><span>Fleet &amp; dispatch</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">Truck models use published Cat specifications. Assignments, start times, and service apply live; adding, removing, or changing a model starts a new run.</p>
        <ul className="fleet-edit">
          {shown.trucks.map((t, i) => {
            const was = applied.trucks.find((a) => a.id === t.id);
            const changed = !was || was.face !== t.face || was.availableFrom !== t.availableFrom || was.serviceAt !== t.serviceAt || was.serviceMinutes !== t.serviceMinutes || was.model !== t.model;
            const m = truckModels[t.model];
            return <li key={t.id} className={`truck-edit ${changed ? 'is-changed' : ''}`}>
              <div className="truck-edit-head">
                <b>{t.id}</b>
                <select className="select" aria-label={`${t.id} model`} value={t.model} onChange={(e) => editTruck(i, { model: e.target.value as TruckModelId })} title={`${m.ratedPayload} t rated payload · ${m.heapedVolume} m³ heaped · ${m.netPower} kW`}>
                  {truckModelIds.map((id) => <option key={id} value={id}>{truckModels[id].label} · {truckModels[id].ratedPayload} t</option>)}
                </select>
                <div className="segmented small" role="radiogroup" aria-label={`${t.id} face`}>
                  {loaderIds.map((id) => <button key={id} type="button" role="radio" aria-checked={t.face === id} className={t.face === id ? 'is-on' : ''} onClick={() => editTruck(i, { face: id })}>{id === 'north' ? 'North' : 'West'}</button>)}
                </div>
              </div>
              <div className="truck-edit-row">
                <label><span>Joins</span><TimeSelect value={t.availableFrom} config={shown} disabled={!live} label={`${t.id} joins at`} onChange={(v) => editTruck(i, { availableFrom: v ?? 0 })} /></label>
                <label><span>Service</span><TimeSelect value={t.serviceAt} config={shown} disabled={!live} allowNone label={`${t.id} service time`} onChange={(v) => editTruck(i, { serviceAt: v })} /></label>
                <button type="button" className="icon-btn remove" aria-label={`Remove ${t.id}`} title={`Remove ${t.id} (starts a new run)`} disabled={shown.trucks.length <= 1} onClick={() => removeTruck(i)}><Trash2 size={14} /></button>
                {t.serviceAt !== null && <label className="service-length">for <NumberField range={truckLimits.serviceMinutes} value={t.serviceMinutes} label={`${t.id} service minutes`} onChange={(v) => editTruck(i, { serviceMinutes: v })} disabled={!live} /> min</label>}
              </div>
            </li>;
          })}
        </ul>
        <div className="fleet-actions">
          <button type="button" className="btn quiet small" onClick={addTruck} disabled={shown.trucks.length >= MAX_TRUCKS}><Plus size={14} />Add truck</button>
          <small>{shown.trucks.filter((t) => t.face === 'north').length} on North pit · {shown.trucks.filter((t) => t.face === 'west').length} on West face</small>
        </div>
        <div className="field">
          <div className="field-head"><span className="label-text">Routing rule{shown.routing !== applied.routing && <span className="was">was {routingLabels[applied.routing].toLowerCase()}</span>}</span></div>
          <div className="segmented three" role="radiogroup" aria-label="Routing rule">
            {(['shortest', 'fastest', 'avoid-cut'] as Routing[]).map((r) => <button key={r} type="button" role="radio" aria-checked={shown.routing === r} className={shown.routing === r ? 'is-on' : ''} onClick={() => edit('routing', r)}>{routingLabels[r]}</button>)}
          </div>
          <small className="hint is-visible">{shown.routing === 'shortest' ? 'The site traffic plan: shortest open route, whatever the conditions.' : shown.routing === 'fastest' ? 'Each truck estimates cruise time on every open road for its load and the current modeled wetness, grade, and soft spots. Queues are not predicted.' : 'Use the ring road unless no other route is open.'}</small>
        </div>
        <div className={`field ${shown.reassign !== applied.reassign ? 'is-changed' : ''}`}>
          <Switch checked={shown.reassign} onChange={(v) => edit('reassign', v)} label={fieldMeta.reassign.label} description="Otherwise trucks wait for an assignment when their face is empty." disabled={!live} />
        </div>
      </details>

      <details className="section" id="faces-section">
        <summary><span>Loading faces</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">Each face strips its unsuitable material to the waste dump before loading ore. One truck loads at a time, in whole bucket passes.</p>
        {loaderIds.map((id) => {
          const f = shown.faces[id], was = applied.faces[id];
          return <div key={id} className="face-edit">
            <div className="sub-title">{nodes[id].label}</div>
            <div className="mini-grid">
              {(Object.keys(faceLimits) as FaceKey[]).map((key) => <Mini key={key} label={faceMeta[key].label} unit={faceMeta[key].unit} title={faceMeta[key].hint} value={f[key]} was={was[key]} range={faceLimits[key]} onChange={(v) => editFace(id, key, v)} disabled={!live} restart={key === 'ore' || key === 'waste'} />)}
            </div>
            <ul className="plans" aria-label={`${nodes[id].label} loading plans`}>
              {models.flatMap((model) => (['ore', 'waste'] as const).filter((mat) => mat === 'ore' || f.waste > 0).map((mat) => {
                const plan = loadPlan(truckModels[model], f, mat === 'ore' ? shown.oreDensity : shown.wasteDensity);
                return <li key={`${model}-${mat}`}><b>{truckModels[model].label}</b>{mat === 'waste' ? ' unsuitable' : ' ore'}: {plan.passes} passes × {fmt(plan.perPass, 1)} t = <b>{fmt(plan.payload, 1)} t</b> · {fmt(plan.volume, 1)} m³ · {plan.limit === 'mass' ? 'rated-payload limit' : 'body-volume limit'} · {duration(plan.seconds)}</li>;
              }))}
            </ul>
          </div>;
        })}
        {num('oreDensity')}{num('wasteDensity')}
      </details>

      <details className="section">
        <summary><span>Crusher &amp; tipping</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">One tipping pocket feeds a finite receiving buffer; the crusher processes from it into the product stockpile.</p>
        {num('crusherRate')}{num('bufferCapacity', { extra: shown.bufferCapacity < largestPayload(shown) ? <small className="hint is-visible warn">Must hold at least one {largestPayload(shown)} t payload.</small> : undefined })}
        {num('tipSpot', { extra: <small className="hint is-visible">Tip time: {models.map((m) => `${truckModels[m].label} ${tipSeconds(truckModels[m], shown.tipSpot)} s`).join(' · ')}</small> })}
      </details>

      <details className="section" open id="roads-section">
        <summary><span>Roads</span><em className="badge live">Mixed</em></summary>
        <p className="section-note">Open, close, or slow a road while the run plays. Length, surface, drainage, and starting condition rebuild the road and start a new run.</p>
        {segments.map((seg) => {
          const road = shown.roads[seg.id], was = applied.roads[seg.id];
          const expanded = openRoad === seg.id;
          const changed = (['length', 'surface', 'drainage', 'condition', 'speed'] as const).some((k) => road[k] !== was[k]);
          return <div className={`road-row ${road.open ? '' : 'is-closed'} ${changed ? 'is-changed' : ''}`} key={seg.id}>
            <div className="road-head">
              <span className={`field ${road.open !== was.open ? 'is-changed' : ''}`} style={{ padding: 0, border: 0 }}>
                <Switch checked={road.open} onChange={(v) => editRoad(seg.id, { open: v })} label={seg.label}
                  description={`${surfaces[road.surface].label} · ${gradeText(shown, seg.id)} · ${road.speed} km/h${seg.narrow ? ' · single lane' : ''}`} disabled={!live} />
              </span>
              <button type="button" className={`icon-btn road-more ${expanded ? 'is-open' : ''}`} aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} ${seg.label} settings`} onClick={() => setOpenRoad(expanded ? null : seg.id)}><ChevronDown size={16} /></button>
            </div>
            {expanded && <div className="road-detail">
              <div className="mini-grid">
                <Mini label="Speed limit" unit="km/h" value={road.speed} was={was.speed} range={roadLimits.speed} onChange={(v) => editRoad(seg.id, { speed: v })} disabled={!live} />
                <Mini label="Length" unit="m" value={road.length} was={was.length} range={lengthLimits(seg)} onChange={(v) => editRoad(seg.id, { length: v })} disabled={!live} restart />
                <Mini label="Drainage" unit="%" value={road.drainage} was={was.drainage} range={roadLimits.drainage} onChange={(v) => editRoad(seg.id, { drainage: v })} disabled={!live} restart title="Crown and ditch effectiveness. Poor drainage keeps a road wet longer." />
                <Mini label="Condition" unit="/100" value={road.condition} was={was.condition} range={roadLimits.condition} onChange={(v) => editRoad(seg.id, { condition: v })} disabled={!live} restart title="Starting rutting: 0 smooth, 100 badly rutted." />
              </div>
              <div className="segmented three" role="radiogroup" aria-label={`${seg.label} surface`}>
                {surfaceIds.map((id: SurfaceId) => <button key={id} type="button" role="radio" aria-checked={road.surface === id} className={road.surface === id ? 'is-on' : ''} onClick={() => editRoad(seg.id, { surface: id })}>{surfaces[id].label}</button>)}
              </div>
              <small className="road-note">{surfaces[road.surface].rolling}% rolling resistance dry, +{surfaces[road.surface].wetRolling} points when saturated. Wetness halves about every {fmt(dryingHalfLife(road.surface, road.drainage), 1)} h after rain at this drainage. Grade comes from the site’s elevations and this length.</small>
            </div>}
          </div>;
        })}
      </details>

      <details className="section" open={rainy || !!shown.issue} id="weather-section">
        <summary><span>Weather &amp; scheduled events</span><em className="badge restart">New run</em></summary>
        <p className="section-note">Fixed for a run so branches and comparisons face the same weather and road problems.</p>
        <div className="rain-presets">
          <button type="button" className={`chip ${!rainy ? 'is-on' : ''}`} onClick={() => setRain([], DRY)}>Dry</button>
          <button type="button" className={`chip ${shown.weather === HISTORICAL_RAIN.label ? 'is-on' : ''}`} onClick={() => setRain(HISTORICAL_RAIN.values, HISTORICAL_RAIN.label)}>Recorded July storm</button>
          <button type="button" className={`chip ${shown.weather === 'Steady rain (illustrative)' ? 'is-on' : ''}`} onClick={() => setRain(Array(shown.shiftHours).fill(4), 'Steady rain (illustrative)')}>Steady 4 mm/hr</button>
        </div>
        <div className="mini-grid rain-grid">
          {shown.rain.map((r, i) => <Mini key={i} label={`${clockAt(shown, i * 60)}–${clockAt(shown, (i + 1) * 60)}`} unit="mm/hr" value={r} was={applied.rain[i]} range={rainLimits} disabled={!live}
            onChange={(v) => setDraft((old) => ({ ...old, rain: old.rain.map((x, k) => k === i ? v : x), weather: 'Entered in the scenario editor' }))} />)}
        </div>
        <p className="source-line">{shown.weather === HISTORICAL_RAIN.label
          ? <>Source: hourly precipitation from <a href={HISTORICAL_RAIN.url} target="_blank" rel="noreferrer">Open-Meteo’s historical weather API</a> (reanalysis, CC BY 4.0). Regional context, not a measurement of these roads.</>
          : <>Source: {shown.weather}.</>}</p>
        <div className="issue-row">
          <span className="label-text">Road problem</span>
          <select className="select" aria-label="Road with a soft spot" value={shown.issue?.segment ?? 'none'} onChange={(e) => edit('issue', e.target.value === 'none' ? null : { segment: e.target.value as SegmentId, at: shown.issue?.at ?? 150 })}>
            <option value="none">None</option>
            {segments.map((s) => <option key={s.id} value={s.id}>Soft spot on {s.label}</option>)}
          </select>
          {shown.issue && <label>at <TimeSelect value={shown.issue.at} config={shown} disabled={!live} label="Soft spot appears at" onChange={(v) => edit('issue', { ...shown.issue!, at: v ?? 0 })} /></label>}
        </div>
      </details>

      <div className="treat-card">
        <Wrench size={18} />
        <div><strong>Send the motor grader</strong><p>Grading slows traffic while it works, then restores the road. Choose a road from Site &amp; machines, where wetness and rutting are shown.</p></div>
        <button type="button" className="btn quiet small" onClick={onOpenSite}>Open</button>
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
    <p className="fineprint">Synthetic site and an operating model for comparing assumptions. Truck limits come from published Cat specifications; travel, loading, wetness, and fuel equations are assumptions, not certified vehicle dynamics or measured telemetry.</p>

    {live && <div className={`apply-bar ${changes.length ? 'is-dirty' : ''}`}>
      {changes.length === 0
        ? <span className="apply-status"><Check size={14} />The live run is using these settings.</span>
        : <>
          <span className="apply-status">{invalid ? <span className="warn">{invalid}</span> : restart ? 'Job, fleet, site, and weather changes start a new run.' : `${changes.length} change${changes.length > 1 ? 's' : ''} ready to apply.`}</span>
          <div className="apply-actions">
            <button type="button" className="btn quiet small" onClick={() => setDraft(() => applied)}>Discard</button>
            <button type="button" className="btn primary small" disabled={!!invalid || !draft.name.trim()} onClick={() => onApply(draft)}>{restart ? <><RotateCcw size={14} />Start new run</> : <><Check size={14} />Apply to live run</>}</button>
          </div>
        </>}
    </div>}
  </div>;
});
