import type { SimTruck, TruckPhase, WaitReason } from './model';
import { nodes } from './site';

export const phaseLabels: Record<TruckPhase, string> = {
  unassigned: 'Awaiting assignment', returning: 'Returning empty', approaching: 'Queued at loader', loading: 'Loading',
  hauling: 'Hauling loaded', 'waiting-unload': 'Waiting to tip', unloading: 'Tipping', unavailable: 'Unavailable',
};

/** Shared by the 3D labels and the panels so a phase reads the same everywhere. */
export const phaseColor: Record<TruckPhase, string> = {
  unassigned: '#a39a8b', returning: '#7fb8d8', approaching: '#e8b04a', loading: '#f6c860',
  hauling: '#8fcf8a', 'waiting-unload': '#ef7d5a', unloading: '#c7a6ff', unavailable: '#6f675c',
};

export const waitLabels: Record<Exclude<WaitReason, null>, string> = {
  loader: 'waiting at the loader', unload: 'waiting for the tipping point', buffer: 'crusher buffer full',
  cut: 'waiting for the narrow cut', traffic: 'following traffic', 'no-route': 'no open route', 'no-material': 'no material at its face',
};

/** One-line task description, e.g. “Ore to Primary crusher · waiting for the narrow cut”. */
export function truckTask(t: SimTruck) {
  const where = t.destination ? nodes[t.destination].label : nodes[t.node].label;
  const load = t.material === 'waste' ? 'Unsuitable material' : t.material === 'ore' ? 'Ore' : '';
  const base = t.phase === 'hauling' || t.phase === 'waiting-unload' || t.phase === 'unloading' ? `${load} to ${where}`
    : t.phase === 'loading' ? `${load || 'Loading'} at ${where}`
      : t.phase === 'returning' || t.phase === 'approaching' ? `Empty to ${where}`
        : t.phase === 'unassigned' ? `At ${nodes[t.node].label}` : 'Out of service';
  return t.wait && t.wait !== 'loader' && t.wait !== 'unload' ? `${base} · ${waitLabels[t.wait]}` : base;
}
