import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { normalizeValue } from '../model';
import type { Tone } from '../useSimulator';

export const fmt = (value: number, digits = 0) => value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function signed(value: number, digits = 0, unit = '') {
  if (Math.abs(value) < 0.5 * 10 ** -digits) return `±0${unit}`;
  return `${value > 0 ? '+' : '−'}${fmt(Math.abs(value), digits)}${unit}`;
}

/** Number input that lets people type freely and clamps/snaps only when the value is committed. */
export function NumberField({ range, value, onChange, label, disabled }: { range: [number, number, number]; value: number; onChange: (value: number) => void; label: string; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  const commit = () => {
    const parsed = Number(text.replace(',', '.'));
    const next = text.trim() === '' || !Number.isFinite(parsed) ? value : normalizeValue(range, parsed);
    setText(String(next));
    if (next !== value) onChange(next);
  };
  const [min, max, step] = range;
  return <input className="num" type="text" inputMode="decimal" aria-label={`${label} value`} disabled={disabled} value={text}
    onFocus={(e) => { focused.current = true; e.currentTarget.select(); }}
    onBlur={() => { focused.current = false; commit(); }}
    onChange={(e) => setText(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { setText(String(value)); e.currentTarget.blur(); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = normalizeValue(range, value + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1));
        setText(String(next)); onChange(next);
      }
    }}
    title={`${min}–${max}`} />;
}

export interface DialogAction { label: string; tone?: 'primary' | 'danger' | 'quiet'; onSelect: () => void; autoFocus?: boolean }

/** Accessible modal: focus is trapped, Escape cancels, focus returns to the opener. */
export function Dialog({ title, children, actions, onClose, icon, wide }: { title: string; children: ReactNode; actions: DialogAction[]; onClose: () => void; icon?: ReactNode; wide?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>('[data-autofocus]') ?? box.current?.querySelector<HTMLElement>('button');
    first?.focus();
    return () => { opener?.focus?.(); };
  }, []);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]')].filter((el) => !el.hasAttribute('disabled'));
    if (!items.length) return;
    const firstItem = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); firstItem.focus(); }
  };
  return <div className="dialog-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={box} onKeyDown={onKey}>
      <button className="dialog-close icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
      {icon && <div className="dialog-icon">{icon}</div>}
      <h2 id={id}>{title}</h2>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">{actions.map((action) => <button key={action.label} className={`btn ${action.tone ?? 'quiet'}`} data-autofocus={action.autoFocus ? '' : undefined} onClick={action.onSelect}>{action.label}</button>)}</div>
    </div>
  </div>;
}

export interface Toast { id: number; text: string; tone: Tone; action?: { label: string; onSelect: () => void } }

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const notify = useCallback((text: string, tone: Tone = 'info', action?: Toast['action']) => {
    const id = next.current++;
    setToasts((list) => [...list.filter((t) => t.text !== text), { id, text, tone, action }].slice(-3));
    window.setTimeout(() => dismiss(id), action ? 9000 : tone === 'error' ? 7000 : 4200);
  }, [dismiss]);
  return { toasts, notify, dismiss };
}

const toneIcon = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: XCircle };

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return <div className="toasts" role="status" aria-live="polite">
    {toasts.map((toast) => {
      const Icon = toneIcon[toast.tone];
      return <div key={toast.id} className={`toast ${toast.tone}`}>
        <Icon size={16} />
        <span>{toast.text}</span>
        {toast.action && <button className="toast-action" onClick={() => { toast.action!.onSelect(); dismiss(toast.id); }}>{toast.action.label}</button>}
        <button className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(toast.id)}><X size={14} /></button>
      </div>;
    })}
  </div>;
}

/** Tiny inline chart for memory cards and KPI tiles. */
export function Sparkline({ values, max, width = 120, height = 32, className }: { values: number[]; max?: number; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return <svg className={className} width={width} height={height} aria-hidden="true" />;
  const top = Math.max(1, max ?? Math.max(...values));
  const points = values.map((v, i) => `${(i / (values.length - 1) * width).toFixed(1)},${(height - 2 - v / top * (height - 4)).toFixed(1)}`);
  return <svg className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <path d={`M0,${height} L${points.join(' L')} L${width},${height} Z`} className="spark-fill" />
    <path d={`M${points.join(' L')}`} className="spark-line" />
  </svg>;
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return <label className="switch-row" htmlFor={id}>
    <span><strong>{label}</strong>{description && <small>{description}</small>}</span>
    <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <i aria-hidden="true" />
  </label>;
}
