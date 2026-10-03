import { capAt, densityOf, isTravelling, modelOf } from './engine';
import { DRIVE_EFFICIENCY, GRADING, RETARD_RATIO, SOFT_SPOT } from './equipment';
import { simClock } from './model';
import type { SimState, SimTruck, TruckPhase, TruckTime, WaitReason } from './model';
import { nodes, segmentById } from './site';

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
  cut: 'waiting for the narrow cut', junction: 'giving way to another truck', traffic: 'following traffic', 'no-route': 'no open route', 'no-material': 'no material at its face',
};

export const timeLabels: Record<keyof TruckTime, { label: string; color: string }> = {
  travelLoaded: { label: 'Hauling', color: '#8fcf8a' }, travelEmpty: { label: 'Returning', color: '#7fb8d8' },
  loading: { label: 'Loading', color: '#f6c860' }, tipping: { label: 'Tipping', color: '#c7a6ff' },
  queueLoader: { label: 'Queued at loader', color: '#c98b22' }, queueTip: { label: 'Queued to tip', color: '#ef7d5a' },
  roadWait: { label: 'Waiting on road', color: '#e0566b' }, blocked: { label: 'Blocked', color: '#9b3b2c' },
  idle: { label: 'Idle', color: '#a39a8b' }, unavailable: { label: 'Unavailable', color: '#5d564d' },
};

/** One-line task description, e.g. “Ore to Primary crusher · waiting for the narrow cut”. */
export function truckTask(t: SimTruck, state?: SimState) {
  if (t.phase === 'unavailable') {
    if (t.service === 'in' && state) return `In scheduled service until ${simClock(t.serviceStart + state.config.trucks[t.index].serviceMinutes * 60, state.config)}`;
    if (t.service === 'in') return 'In scheduled service';
    return state ? `Joins the shift at ${simClock(state.config.trucks[t.index].availableFrom * 60, state.config)}` : 'Not yet on shift';
  }
  const where = t.destination ? nodes[t.destination].label : nodes[t.node].label;
  const load = t.material === 'waste' ? 'Unsuitable material' : t.material === 'ore' ? 'Ore' : '';
  const base = t.phase === 'hauling' || t.phase === 'waiting-unload' || t.phase === 'unloading' ? `${load} to ${where}`
    : t.phase === 'loading' ? `${load || 'Loading'} at ${where}`
      : t.phase === 'returning' && t.destination === 'ready' ? t.service === 'due' ? 'To the service bay' : 'To the ready line'
        : t.phase === 'returning' || t.phase === 'approaching' ? `Empty to ${where}`
          : `At ${nodes[t.node].label}`;
  const service = t.service === 'due' && t.destination !== 'ready' ? ' · service due' : '';
  return t.wait && t.wait !== 'loader' && t.wait !== 'unload' ? `${base} · ${waitLabels[t.wait]}${service}` : base + service;
}

const one = (n: number) => (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Why a travelling truck is going the speed it is: the road, the resistance, and the binding limit. */
export function explainSpeed(t: SimTruck, state: SimState): { road: string; limit: string } | null {
  if (!t.route || !t.route[t.leg] || !(isTravelling(t) || t.phase === 'approaching' || t.phase === 'waiting-unload')) return null;
  const leg = t.route[t.leg];
  const cap = capAt(state, t, leg, t.offset);
  const model = modelOf(t);
  const slope = Math.abs(cap.grade) < 0.05 ? 'level' : cap.grade > 0 ? `climbing ${one(cap.grade)}%` : `descending ${one(-cap.grade)}%`;
  const road = `${segmentById[leg.seg].label}: ${slope}, ${one(cap.rolling)}% rolling resistance, ${one(cap.resistance)}% total.`;
  const posted = state.config.roads[leg.seg].speed;
  const limit = {
    posted: `Cruising at the posted ${posted} km/h.`,
    conditions: `Posted ${posted} km/h, eased to ${one(cap.cautious)} km/h for a wet or rutted surface.`,
    power: `Engine-limited: ${model.netPower} kW × ${DRIVE_EFFICIENCY * 100}% ÷ ${one(cap.mass)} t at ${one(cap.resistance)}% → ${one(cap.powered)} km/h.`,
    braking: `Retarder-limited on the descent: ${RETARD_RATIO} × ${model.netPower} kW ÷ ${one(cap.mass)} t → ${one(cap.powered)} km/h.`,
    'top-speed': `At the ${model.label}’s top gear speed.`,
    'soft-spot': `Crawling through a soft spot at ${SOFT_SPOT.speed} km/h.`,
    grading: `Grader at work: traffic limited to ${GRADING.trafficSpeed} km/h.`,
  }[cap.limit];
  return { road, limit };
}

/** How the load in the body was built from passes, and which limit stopped loading. */
export function explainLoad(t: SimTruck, state: SimState) {
  if (!t.plan || !t.material) return null;
  const c = state.config;
  const model = modelOf(t);
  const face = c.faces[t.assignment ?? 'north'];
  const density = densityOf(c, t.material);
  const p = t.plan;
  const binding = p.limit === 'mass' ? `rated payload (${model.ratedPayload} t) binds; body ${one(p.volume)} of ${model.heapedVolume} m³`
    : p.limit === 'volume' ? `body volume binds: ${one(p.volume)} of ${model.heapedVolume} m³; ${one(p.payload)} of ${model.ratedPayload} t`
      : 'the face had no more of this material';
  return `${p.passes} passes × ${one(p.perPass)} t (${face.bucket} m³ × ${face.fill}% × ${density} t/m³) = ${one(p.payload)} t. Loading stops because ${binding}.`;
}
