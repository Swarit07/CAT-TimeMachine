import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { basisLabels, catalog, catalogGroups } from '../catalog';
import type { Basis, CatalogGroup } from '../catalog';
import type { SimConfig } from '../model';

/** The parameter and source catalog, showing the values in effect for the run being viewed. */
export function AssumptionsBody({ config, initialGroup }: { config: SimConfig; initialGroup?: string }) {
  const [group, setGroup] = useState<CatalogGroup | 'All'>(catalogGroups.includes(initialGroup as CatalogGroup) ? initialGroup as CatalogGroup : 'All');
  const [basis, setBasis] = useState<Basis | 'all'>('all');
  const entries = catalog.filter((e) => (group === 'All' || e.group === group) && (basis === 'all' || e.basis === basis));
  return <div className="catalog">
    <p className="catalog-intro">No value in this simulator was measured on a real site. Published Cat specifications set the trucks’ limits; they do not validate the travel, loading, wetness, or fuel equations built on them. Values below are the ones in effect for the run you are viewing.</p>
    <div className="basis-legend" role="group" aria-label="Filter by basis">
      <button type="button" className={`basis-chip ${basis === 'all' ? 'is-on' : ''}`} aria-pressed={basis === 'all'} onClick={() => setBasis('all')}>Any basis</button>
      {(Object.keys(basisLabels) as Basis[]).map((b) => <button key={b} type="button" className={`basis-chip ${b} ${basis === b ? 'is-on' : ''}`} aria-pressed={basis === b} title={basisLabels[b].description} onClick={() => setBasis(basis === b ? 'all' : b)}>{basisLabels[b].label}</button>)}
    </div>
    <div className="chips" role="tablist" aria-label="Catalog groups">
      {(['All', ...catalogGroups] as const).map((g) => <button key={g} type="button" role="tab" aria-selected={group === g} className={group === g ? 'chip is-on' : 'chip'} onClick={() => setGroup(g)}>{g}</button>)}
    </div>
    <ul className="catalog-list">
      {entries.map((e) => <li key={e.id} className="catalog-entry">
        <div className="catalog-head"><strong>{e.name}</strong><span className={`basis ${e.basis}`} title={basisLabels[e.basis].description}>{basisLabels[e.basis].label}</span></div>
        <p className="catalog-value">{e.value(config)}</p>
        <p>{e.meaning}</p>
        <p className="catalog-effect"><b>In the model:</b> {e.effect}</p>
        {e.variant && <p className="catalog-meta">Variant: {e.variant}</p>}
        {e.sources && <p className="catalog-meta">{e.sources.map((s) => s.url
          ? <a key={s.label} href={s.url} target="_blank" rel="noreferrer">{s.label}<ExternalLink size={11} /></a>
          : <span key={s.label}>{s.label}</span>)}</p>}
      </li>)}
      {entries.length === 0 && <li className="empty-line">No entries match these filters.</li>}
    </ul>
  </div>;
}
