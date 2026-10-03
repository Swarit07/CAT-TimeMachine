import { ArrowDownRight, CloudRain, Gauge, Timer, Truck } from 'lucide-react';
import type { SiteState } from '../data/types';

export function ProductionMetric({ state, highlighted }: { state: SiteState; highlighted: boolean }) {
  const change = Math.round(Math.abs(state.productionChange));
  return (
    <div className={`production-metric ${highlighted ? 'metric-highlight' : ''}`}>
      <span className="eyebrow">SITE PRODUCTION</span>
      <div className="production-number"><strong data-testid="production">{Math.round(state.production)}</strong><span>t/hr</span></div>
      <div className={`production-change ${change === 0 ? 'at-baseline' : ''}`}>
        {change > 0 ? <><ArrowDownRight size={15} /><strong>{change}%</strong><span>from baseline</span></> : <><span className="status-dot" /><span>Operating at baseline</span></>}
      </div>
      <div className="baseline-caption">Baseline · 410 t/hr</div>
    </div>
  );
}

export function MetricStrip({ state }: { state: SiteState }) {
  const metrics = [
    { label: 'RAINFALL', value: state.rainfall.toFixed(1), unit: 'mm/hr', icon: CloudRain, id: 'rainfall' },
    { label: 'EAST HAUL ROAD', value: state.truckSpeed.toFixed(1), unit: 'mph', icon: Gauge, id: 'speed' },
    { label: 'TRUCK QUEUE', value: state.queue, unit: state.queue === 1 ? 'truck' : 'trucks', icon: Truck, id: 'queue' },
    { label: 'E-17 IDLE TIME', value: Math.round(state.excavatorIdle), unit: '%', icon: Timer, id: 'idle' },
  ];
  return (
    <div className="metric-strip" aria-label="Current site metrics">
      {metrics.map(({ label, value, unit, icon: Icon, id }) => (
        <div className="strip-metric" key={label}><div className="strip-label"><Icon size={14} /><span>{label}</span></div><div><strong data-testid={id}>{value}</strong><span className="metric-unit">{unit}</span></div></div>
      ))}
    </div>
  );
}
