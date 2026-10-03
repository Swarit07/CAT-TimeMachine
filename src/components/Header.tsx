import { RotateCcw, Rewind } from 'lucide-react';
import { formatTime } from '../data/timeline';

export function Header({ minute, onReset }: { minute: number; onReset: () => void }) {
  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-mark"><Rewind size={23} strokeWidth={1.8} /></span>
        <div><span className="brand-name">CAT TRACK<span className="brand-dot">.</span></span><span className="brand-subtitle">Jobsite Time Machine</span></div>
      </div>
      <div className="header-divider" />
      <div className="site-identity"><span className="eyebrow">SITE MEMORY / 001</span><span>East Ridge Earthworks <span className="muted">/ Demo site</span></span></div>
      <div className="header-actions">
        <div className="header-clock"><span className="eyebrow">TODAY</span><time>{formatTime(minute)}</time></div>
        <span className="simulation-badge"><span />SIMULATED</span>
        <button className="quiet-button reset-button" onClick={onReset} title="Reset demo (R)"><RotateCcw size={15} />Demo Reset</button>
      </div>
    </header>
  );
}
