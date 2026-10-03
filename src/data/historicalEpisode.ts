import type { Episode } from './types.ts';

// Simulated records for the historical-memory milestone; no live data source.
export const historicalEpisode: Episode = {
  id: 'september18',
  label: 'SEP 18',
  startMinuteOfDay: 10 * 60 + 14,
  duration: 53,
  landingMinute: 33,
  firstRainMinute: 8,
  baselineProduction: 405,
  frames: [
    { minute: 0, rainfall: 0, roadMoisture: 0.1, truckSpeed: 20, queue: 1, excavatorIdle: 12, production: 405 },
    { minute: 8, rainfall: 7, roadMoisture: 0.3, truckSpeed: 20, queue: 1, excavatorIdle: 12, production: 402 },
    { minute: 15, rainfall: 7, roadMoisture: 0.7, truckSpeed: 15, queue: 1, excavatorIdle: 14, production: 390 },
    { minute: 22, rainfall: 7, roadMoisture: 0.8, truckSpeed: 15, queue: 3, excavatorIdle: 20, production: 360 },
    { minute: 28, rainfall: 6, roadMoisture: 0.9, truckSpeed: 15, queue: 3, excavatorIdle: 32, production: 335 },
    { minute: 33, rainfall: 6, roadMoisture: 0.9, truckSpeed: 15, queue: 3, excavatorIdle: 32, production: 320 },
    { minute: 53, rainfall: 4, roadMoisture: 0.6, truckSpeed: 18, queue: 1, excavatorIdle: 18, production: 365 },
  ],
};

export const historicalResolution = {
  author: 'Site Superintendent',
  source: 'Simulated human note',
  recordedMinute: 38,
  text: 'Road blading dispatched 10:52. East Haul Road speed back to 18 mph by 11:07. Production recovering (365 t/hr).',
};
