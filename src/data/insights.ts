import type { SiteEvent } from './types.ts';

export const todayEvents: readonly SiteEvent[] = [
  { id: 'rain', minute: 12, category: 'Environmental change', title: 'Rain arrives on site', description: 'Rainfall increased from 0 to 8 mm/hr.', affected: 'weather', value: '8 mm/hr' },
  { id: 'speed', minute: 21, category: 'Mobility change', title: 'East Haul Road slows', description: 'Average truck speed fell from 21 to 15 mph, 29% below baseline.', affected: 'road', value: '−29%' },
  { id: 'queue', minute: 29, category: 'Congestion detected', title: 'A queue forms on the road', description: 'Truck queue length increased from 1 to 3 vehicles on East Haul Road.', affected: 'trucks', value: '3 trucks' },
  { id: 'idle', minute: 46, category: 'Utilization change', title: 'E-17 waits for trucks', description: 'Excavator idle time increased from 11% to 34%. The loading zone is empty.', affected: 'excavator', value: '34% idle' },
  { id: 'production', minute: 58, category: 'Production change', title: 'Production is down 23%', description: 'Site production fell from 410 to 315 tons per hour.', affected: 'site', value: '315 t/hr' },
];

export function getObservedEvents(minute: number): readonly SiteEvent[] {
  return todayEvents.filter((event) => event.minute <= minute);
}

export function getSummary(minute: number): string {
  const count = getObservedEvents(minute).length;
  return [
    'Baseline operation. Rewind or play the timeline to follow the recorded changes.',
    'Rainfall increased at 1:32 PM. No later events have been reached in this replay.',
    'Rainfall increased at 1:32 PM. Nine minutes later, road speed was 29% below baseline.',
    'Rainfall increased, road speed declined, then three trucks queued on East Haul Road.',
    'Rainfall, road slowdown, and queuing were followed by increased excavator idle time.',
    'Rainfall, road slowdown, queuing, and increased idle time preceded a 23% production decline.',
  ][count];
}
