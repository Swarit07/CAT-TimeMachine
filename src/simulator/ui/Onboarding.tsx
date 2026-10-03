import { memo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Check, ChevronDown, CloudRain, Construction, Play, Sun, Truck, X } from 'lucide-react';
import { diffConfig, presets } from '../model';
import type { SimConfig, SimState } from '../model';
import type { StoredRun } from '../storage';

const presetIcon: Record<string, typeof Sun> = { standard: Sun, wet: CloudRain, 'cut-closed': Construction, 'short-fleet': Truck };

export function Welcome({ onStart, onExplore }: { onStart: (config: SimConfig) => void; onExplore: () => void }) {
  const [choice, setChoice] = useState(presets[0].id);
  const preset = presets.find((p) => p.id === choice) ?? presets[0];
  return <div className="welcome-scrim">
    <div className="welcome" role="dialog" aria-modal="false" aria-labelledby="welcome-title">
      <span className="eyebrow">Cat Track · Jobsite time machine</span>
      <h1 id="welcome-title">Today’s job: {presets[0].config.target.toLocaleString()} t through the crusher by the end of the shift.</h1>
      <p className="lede">Two faces in a pit, one crusher, a short single-lane cut and a longer, flatter ring road. Five Cat articulated trucks, one due for service. Run the shift, rewind any moment, test a different decision, and keep what you learn for the next shift.</p>
      <div className="welcome-presets" role="radiogroup" aria-label="Starting scenario">
        {presets.map((p) => {
          const Icon = presetIcon[p.id] ?? Sun;
          return <button key={p.id} role="radio" aria-checked={choice === p.id} className={choice === p.id ? 'preset is-active' : 'preset'} onClick={() => setChoice(p.id)}>
            <Icon size={18} /><strong>{p.name}</strong><small>{p.description}</small>
          </button>;
        })}
      </div>
      <p className="watch"><strong>Watch for:</strong> {preset.watch}</p>
      <div className="welcome-actions">
        <button className="btn primary large" autoFocus onClick={() => onStart(preset.config)}><Play size={16} fill="currentColor" />Run simulation</button>
        <button className="btn quiet large" onClick={onExplore}>Set conditions first</button>
      </div>
      <p className="fineprint">All telemetry is simulated. Truck limits come from published Cat specifications; everything else is a stated assumption. Independent university prototype, not affiliated with Caterpillar Inc.</p>
    </div>
  </div>;
}

const differs = (a: SimConfig, b: SimConfig) => diffConfig(a, b).some((c) => c.key !== 'name' && c.key !== 'seed');

export interface GuideStep { id: string; title: string; detail: string; done: boolean; action: string }

export function guideSteps({ live, everPlayed, stored, baselineId }: { live: SimState; everPlayed: boolean; stored: StoredRun[]; baselineId: string | null }): GuideStep[] {
  const graded = (events: SimState['events']) => events.some((e) => e.title.startsWith('Grading started'));
  const changed = live.events.some((e) => e.kind === 'intervention' && !e.title.startsWith('Grading started') && e.title !== 'Scenario renamed') || stored.some((r) => r.actions.some((a) => a.kind === 'config')) || (stored.length > 0 && differs(stored.at(-1)!.config, live.config));
  return [
    { id: 'run', title: 'Run the shift', detail: 'Press Play and watch trucks work toward the processed target.', done: everPlayed && live.time >= 600, action: 'Play' },
    { id: 'save', title: 'Save it to memory', detail: 'Keep the baseline so you can come back to it.', done: stored.length > 0, action: 'Open memory' },
    { id: 'change', title: 'Change a decision', detail: 'Change the routing rule, move a truck between faces, or reschedule a service.', done: changed, action: 'Open settings' },
    { id: 'note', title: 'Pin an observation', detail: 'Write down what you see as queues and the crusher buffer shift.', done: live.events.some((e) => e.kind === 'note') || stored.some((r) => r.summary.notes > 0), action: 'Write a note' },
    { id: 'treat', title: 'Send the grader', detail: 'Grade a wet or rutted road and watch traffic slow, then recover.', done: graded(live.events) || stored.some((r) => graded(r.events)), action: 'Find it' },
    { id: 'compare', title: 'Compare with memory', detail: 'Save again, then compare against your baseline.', done: !!baselineId && stored.length > 1, action: 'Compare' },
  ];
}

export const Guide = memo(function Guide({ steps, onAction, onClose }: { steps: GuideStep[]; onAction: (id: string) => void; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return <aside className={`guide ${open ? 'is-open' : ''}`} aria-label="Demo path">
    <div className="guide-head">
      <button className="guide-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="ring" style={{ '--p': `${done / steps.length * 100}%` } as CSSProperties}><b>{done}/{steps.length}</b></span>
        <span><strong>{done === steps.length ? 'Demo path complete' : 'Demo path'}</strong><small>{next ? next.title : 'Every step recorded in memory'}</small></span>
        <ChevronDown size={15} className="chev" />
      </button>
      <button className="icon-btn" aria-label="Hide demo path" onClick={onClose}><X size={14} /></button>
    </div>
    {open && <ol>
      {steps.map((step) => <li key={step.id} className={step.done ? 'is-done' : step === next ? 'is-next' : ''}>
        <span className="tick" aria-hidden="true">{step.done ? <Check size={12} strokeWidth={3} /> : null}</span>
        <span className="step-text"><strong>{step.title}</strong>{step === next && <small>{step.detail}</small>}</span>
        {step === next && <button className="btn small quiet" onClick={() => onAction(step.id)}>{step.action}</button>}
      </li>)}
    </ol>}
  </aside>;
});
