import { lazy, Suspense } from 'react';
import LegacyApp from './LegacyApp';

const SimulationApp = lazy(() => import('./simulator/SimulationApp'));

export default function App() {
  const showPrototype = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'prototype';
  if (showPrototype) return <LegacyApp />;
  return <Suspense fallback={<div className="sim-boot" role="status"><span aria-hidden="true" /><strong>Cat Track</strong><p>Preparing the simulated jobsite…</p></div>}><SimulationApp /></Suspense>;
}
