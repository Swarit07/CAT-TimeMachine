import { memo, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Bot, FileUp, MapPin, ScanEye, Send, User, X } from 'lucide-react';
import { siteChip, siteReport, SITES } from '../assistant';
import type { FocusTarget } from '../assistant';
import type { SimState } from '../model';

export interface ChatAction { label: string; run: () => void; tone?: 'primary' }
export interface ChatMessage { id: number; role: 'user' | 'assistant'; text: string; actions?: ChatAction[]; suggestions?: string[] }

interface Props {
  messages: ChatMessage[];
  busy: boolean;
  onSend: (text: string) => void;
  onFile: (file: File) => void;
  onSample: (kind: 'storm' | 'protest') => void;
}

export const AssistantPanel = memo(function AssistantPanel({ messages, busy, onSend, onFile, onSample }: Props) {
  const [draft, setDraft] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [messages, busy]);
  const send = (text: string) => { const clean = text.trim(); if (!clean) return; onSend(clean); setDraft(''); };
  const submit = (event: FormEvent) => { event.preventDefault(); send(draft); };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(draft); } };
  const last = messages.at(-1);
  return <section className="assistant-panel" aria-label="Site assistant">
    <div className="assistant-tools">
      <button type="button" className="btn small" onClick={() => picker.current?.click()}><FileUp size={14} />Upload a shift file</button>
      <span className="muted">or try a sample:</span>
      <button type="button" className="chip-btn" onClick={() => onSample('storm')}>Storm log</button>
      <button type="button" className="chip-btn" onClick={() => onSample('protest')}>Protest log</button>
      <input ref={picker} type="file" accept=".txt,.md,.log,.json,text/plain,application/json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = ''; }} />
    </div>
    <div className="chat-log" ref={list} role="log" aria-live="polite">
      {messages.map((m) => <div key={m.id} className={`chat-msg ${m.role}`}>
        <span className="chat-avatar" aria-hidden="true">{m.role === 'assistant' ? <Bot size={14} /> : <User size={14} />}</span>
        <div className="chat-bubble">
          <p>{m.text}</p>
          {m.actions && m.actions.length > 0 && <div className="chat-actions">{m.actions.map((a) => <button key={a.label} type="button" className={`btn small ${a.tone === 'primary' ? 'primary' : ''}`} onClick={a.run}>{a.label}</button>)}</div>}
        </div>
      </div>)}
      {busy && <div className="chat-msg assistant"><span className="chat-avatar" aria-hidden="true"><Bot size={14} /></span><div className="chat-bubble typing"><i /><i /><i /></div></div>}
    </div>
    {last?.role === 'assistant' && last.suggestions && last.suggestions.length > 0 && <div className="chat-suggest" aria-label="Suggestions">
      {last.suggestions.map((s) => <button key={s} type="button" className="chip-btn" onClick={() => send(s)}>{s}</button>)}
    </div>}
    <form className="chat-compose" onSubmit={submit}>
      <button type="button" className="icon-btn" aria-label="Attach a shift log or scenario file" title="Attach a shift log (.txt) or scenario (.json)" onClick={() => picker.current?.click()}><FileUp size={17} /></button>
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={2} maxLength={600} placeholder="Tell me what’s happening on site, or ask a question…" aria-label="Message the site assistant" />
      <button type="submit" className="btn primary send" aria-label="Send" disabled={!draft.trim()}><Send size={15} /></button>
    </form>
    <p className="chat-foot">Runs in your browser with fixed rules: every change is a recorded, replayable decision. All values are simulated.</p>
  </section>;
});

/** Live analytics for the place the assistant zoomed into, pinned over the map. */
export const SiteCard = memo(function SiteCard({ frame, target, onClose }: { frame: SimState; target: FocusTarget; onClose: () => void }) {
  const report = siteReport(frame, target);
  return <aside className="site-card" aria-label={`Live analytics: ${report.title}`}>
    <header><MapPin size={14} /><strong>{report.title}</strong><span className="live-dot">Live</span><button className="icon-btn" aria-label="Close site analytics" onClick={onClose}><X size={14} /></button></header>
    <dl>{report.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {report.trucks.length > 0 && <ul>{report.trucks.slice(0, 5).map((t) => <li key={t}>{t}</li>)}</ul>}
    {report.alert && <p className="site-alert">{report.alert}</p>}
  </aside>;
});

const same = (a: FocusTarget | null, b: FocusTarget) => !!a && a.kind === b.kind && a.id === b.id;

/** One button per place on the site: a click flies the camera there and pins its live analytics. */
export const SiteBar = memo(function SiteBar({ frame, active, onPick, onOverview }: { frame: SimState; active: FocusTarget | null; onPick: (target: FocusTarget) => void; onOverview: () => void }) {
  return <nav className="site-bar" aria-label="Jump to a site">
    <button type="button" className={`site-btn ${active ? '' : 'is-on'}`} onClick={onOverview} aria-pressed={!active}><ScanEye size={13} /><b>Whole site</b></button>
    {SITES.map(({ label, target }) => {
      const chip = siteChip(frame, target);
      const on = same(active, target);
      return <button key={label} type="button" className={`site-btn ${on ? 'is-on' : ''} tone-${chip.tone}`} aria-pressed={on} onClick={() => on ? onOverview() : onPick(target)} title={`Zoom into ${label} and show its live numbers`}>
        <i aria-hidden="true" /><b>{label}</b>{chip.metric && <small>{chip.metric}</small>}
      </button>;
    })}
  </nav>;
});
