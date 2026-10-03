import { MapPinned, MoveUp, Layers2 } from 'lucide-react';
import type { SiteFeature, SiteState } from '../data/types';
import { MetricStrip, ProductionMetric } from './Metrics';

function TruckSymbol({ x, y, angle, label, highlighted }: { x: number; y: number; angle: number; label: string; highlighted: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {highlighted && <circle r="26" fill="#f2a900" opacity=".12" stroke="#f2a900" />}
      <g transform={`rotate(${angle})`}>
        <rect x="-19" y="-11" width="11" height="22" rx="2" fill="#060909" />
        <rect x="7" y="-11" width="9" height="22" rx="2" fill="#060909" />
        <rect x="-20" y="-8" width="27" height="16" rx="2" fill="#b67d25" stroke="#e5b45d" />
        <path d="M-16-5H3V5H-16Z" fill="#634e2d" />
        <rect x="8" y="-7" width="10" height="14" rx="2" fill="#f2a900" />
        <path d="M12-5h4V5h-4Z" fill="#222d2e" />
      </g>
      <text x="-15" y="-33" className="map-asset-label">{label}</text>
    </g>
  );
}

export function SiteOverview({ state, feature }: { state: SiteState; feature: SiteFeature | null }) {
  const roadActive = feature === 'road' || feature === 'trucks';
  const idle = state.excavatorStatus === 'idle periods';
  const roadColor = state.roadMoisture > 0.5 ? '#343e37' : '#514d3e';
  const trucks = state.queue >= 2
    ? [{ x: 708, y: 362, angle: 128 }, { x: 678, y: 393, angle: 132 }, state.queue === 3 ? { x: 649, y: 422, angle: 138 } : { x: 419, y: 444, angle: 189 }]
    : [{ x: 388, y: 229, angle: 0 }, { x: 701, y: 259, angle: 36 }, { x: 436, y: 447, angle: 185 }];

  return (
    <section className={`site-stage feature-${feature ?? 'none'}`} aria-label="Simulated site overview">
      <div className="stage-topline"><span><MapPinned size={14} />EAST RIDGE / SECTOR A</span><span className="schematic-label"><Layers2 size={13} />SCHEMATIC VIEW</span></div>
      <ProductionMetric state={state} highlighted={feature === 'site'} />
      <svg className="site-map" viewBox="0 0 920 600" role="img" aria-label={`Site schematic. ${state.queue} trucks queued on East Haul Road. Excavator E-17 ${state.excavatorStatus}.`}>
        <defs>
          <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="#859085" strokeWidth=".5" opacity=".1" /></pattern>
          <pattern id="excavation" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(38)"><path d="M0 0V9" stroke="#aa9067" strokeWidth="2" opacity=".2" /></pattern>
          <radialGradient id="groundLight"><stop stopColor="#30372f" /><stop offset="1" stopColor="#18201d" /></radialGradient>
          <filter id="road-glow"><feGaussianBlur stdDeviation="6" /></filter>
        </defs>
        <rect width="920" height="600" fill="url(#grid)" />
        <path d="m194 247 159-100 267-30 209 133-14 186-208 95-305-33-134-103Z" fill="url(#groundLight)" stroke="#454d42" strokeWidth="1" />
        <g fill="none" stroke="#59604c" strokeWidth="1" opacity=".24">
          <path d="m205 254 153-95 259-28 196 125-14 173-196 88-296-32-125-95Z" />
          <path d="m220 267 146-94 244-23 185 115-13 153-183 85-280-33-120-90Z" />
          <path d="m237 280 138-92 229-20 173 107-13 132-170 80-261-31-116-87Z" />
          <path d="m254 293 130-90 212-18 163 100-13 110-157 76-243-31-112-82Z" />
          <path d="m270 305 123-84 196-18 150 90-11 91-144 70-224-28-108-76Z" />
          <path d="m285 316 117-75 181-20 137 79-10 76-132 63-205-27-103-69Z" />
          <path d="m312 326 97-65 167-22 126 71-9 58-118 55-190-25-92-62Z" />
          <path d="m341 327 78-46 150-24 111 62-7 41-104 47-174-23-68-46Z" />
        </g>
        <path d="M268 355C204 287 256 227 324 229H603C700 224 774 275 728 340L662 411C596 483 405 463 339 416Z" fill="none" stroke="#121915" strokeWidth="48" />
        <path d="M268 355C204 287 256 227 324 229H603C700 224 774 275 728 340L662 411C596 483 405 463 339 416Z" fill="none" stroke={roadColor} strokeWidth="35" className="road-surface" />
        <path d="M268 355C204 287 256 227 324 229H603C700 224 774 275 728 340L662 411C596 483 405 463 339 416Z" fill="none" stroke="#9b946d" strokeWidth="1" strokeDasharray="9 12" opacity=".35" />
        {roadActive && <><path d="M603 229C700 224 774 275 728 340L662 411" fill="none" stroke="#f2a900" strokeWidth="45" opacity=".17" filter="url(#road-glow)" /><path d="M603 229C700 224 774 275 728 340L662 411" fill="none" stroke="#f2a900" strokeWidth="2" strokeDasharray="5 6" /></>}
        <g transform="translate(286 339) rotate(36)"><rect x="-54" y="-45" width="83" height="79" rx="12" fill="#3c392b" stroke="#736647" /><rect x="-49" y="-40" width="73" height="69" rx="10" fill="url(#excavation)" /></g>
        <g transform="translate(610 179)"><path d="m-46 13 26-27 37-5 40 34-44 20Z" fill="#4e4c38" stroke="#797355" /><path d="m-20-14 3 26 30 23m-30-23 34-31" fill="none" stroke="#797355" opacity=".7" /></g>
        <g transform="translate(300 300)">
          {feature === 'excavator' && <circle r="38" fill="#f2a900" fillOpacity=".07" stroke="#f2a900" strokeDasharray="4 5" />}
          <g transform="rotate(-25)"><rect x="-21" y="-16" width="40" height="10" rx="4" fill="#121513" stroke="#58604b" /><rect x="-21" y="7" width="40" height="10" rx="4" fill="#121513" stroke="#58604b" /><rect x="-17" y="-10" width="28" height="21" rx="4" fill="#d39732" /><rect x="-14" y="-7" width="9" height="10" fill="#28312e" /><path d="M5 0 34 0 47 20" fill="none" stroke="#f2a900" strokeWidth="6" strokeLinejoin="round" /><path d="m42 17 12 4-3 8-10-5Z" fill="#af7e2d" /></g>
          <path d="M-26-27h-27l-22-21" fill="none" stroke="#7e866d" />
          <text x="-143" y="-52" className="map-label">EXCAVATOR E-17</text><text x="-143" y="-33" className={`map-status ${idle ? 'idle' : ''}`}>{idle ? 'IDLE PERIODS' : 'WORKING'}</text>
        </g>
        {trucks.map((truck, index) => <TruckSymbol key={index} {...truck} label={`T-0${index + 1}`} highlighted={feature === 'trucks' || feature === 'road'} />)}
        <g className="site-labels">
          <path d="m688 289-47-31" stroke="#798575" fill="none" /><text x="483" y="270" className={roadActive ? 'active-label' : ''}>EAST HAUL ROAD</text>
          <text x="350" y="354">LOADING ZONE</text><text x="546" y="126">DUMP ZONE</text>
          <path d="M568 137v23" stroke="#65715e" />
        </g>
        {state.rainfall > 0 && <g stroke="#87adb0" strokeWidth="1" opacity={feature === 'weather' ? '.6' : '.25'}>
          {Array.from({ length: 65 }, (_, index) => {
            const x = 205 + ((index * 97) % 600);
            const y = 165 + ((index * 53) % 320);
            return <path key={index} d={`M${x} ${y}l-5 14`} />;
          })}
        </g>}
      </svg>
      <div className="map-compass"><MoveUp size={26} strokeWidth={1} /><span>N</span></div>
      <div className="map-legend"><span><i className="legend-dot" />Simulated assets</span><span><i className="legend-road" />Haul route</span></div>
      <div className="stage-caption">Don't just monitor your jobsite. <strong>Remember it.</strong></div>
      <MetricStrip state={state} />
    </section>
  );
}
