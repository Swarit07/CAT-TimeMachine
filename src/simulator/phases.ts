import type { TruckPhase } from './model';

export const phaseLabels: Record<TruckPhase, string> = {
  waiting: 'Loader queue', loading: 'Loading', hauling: 'Hauling', 'road-queue': 'Road queue', dumping: 'Tipping', returning: 'Returning',
};

/** Shared by the 3D labels and the panels so a phase reads the same everywhere. */
export const phaseColor: Record<TruckPhase, string> = {
  waiting: '#e8b04a', loading: '#f6c860', hauling: '#8fcf8a', 'road-queue': '#ef7d5a', dumping: '#c7a6ff', returning: '#7fb8d8',
};
