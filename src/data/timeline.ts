import { historicalEpisode } from './historicalEpisode.ts';
import type { Episode, EpisodeId, Keyframe, SiteState } from './types.ts';

export const todayEpisode: Episode = {
  id: 'today',
  label: 'TODAY',
  startMinuteOfDay: 13 * 60 + 20,
  duration: 58,
  landingMinute: 58,
  firstRainMinute: 12,
  baselineProduction: 410,
  frames: [
    { minute: 0, rainfall: 0, roadMoisture: 0.1, truckSpeed: 21, queue: 0, excavatorIdle: 11, production: 410 },
    { minute: 12, rainfall: 8, roadMoisture: 0.3, truckSpeed: 21, queue: 0, excavatorIdle: 11, production: 408 },
    { minute: 21, rainfall: 8, roadMoisture: 0.75, truckSpeed: 15, queue: 1, excavatorIdle: 11, production: 395 },
    { minute: 29, rainfall: 8, roadMoisture: 0.9, truckSpeed: 14, queue: 3, excavatorIdle: 16, production: 372 },
    { minute: 46, rainfall: 7, roadMoisture: 0.95, truckSpeed: 14, queue: 3, excavatorIdle: 34, production: 344 },
    { minute: 58, rainfall: 6, roadMoisture: 0.85, truckSpeed: 15, queue: 2, excavatorIdle: 34, production: 315 },
  ],
};

export const episodes: Record<EpisodeId, Episode> = {
  today: todayEpisode,
  september18: historicalEpisode,
};

/** Pure lookup: traversing the timeline in either direction yields the same state. */
export function getState(requestedMinute: number, episodeId: EpisodeId = 'today'): SiteState {
  const episode = episodes[episodeId];
  const minute = Number.isFinite(requestedMinute)
    ? Math.min(episode.duration, Math.max(0, requestedMinute))
    : 0;
  const upperIndex = episode.frames.findIndex((frame) => frame.minute >= minute);
  const upper = episode.frames[upperIndex < 0 ? episode.frames.length - 1 : upperIndex];
  const lower = episode.frames[Math.max(0, upperIndex - 1)];
  const progress = upper.minute === lower.minute ? 0 : (minute - lower.minute) / (upper.minute - lower.minute);
  const interpolate = (key: keyof Keyframe) => lower[key] + (upper[key] - lower[key]) * progress;
  const production = interpolate('production');
  const truckSpeed = interpolate('truckSpeed');
  const excavatorIdle = interpolate('excavatorIdle');
  const beforeRain = minute < episode.firstRainMinute;

  return {
    minute,
    episode: episodeId,
    rainfall: beforeRain ? 0 : interpolate('rainfall'),
    roadMoisture: beforeRain ? episode.frames[0].roadMoisture : interpolate('roadMoisture'),
    truckSpeed,
    queue: Math.round(interpolate('queue')),
    excavatorIdle,
    production,
    productionChange: ((production - episode.baselineProduction) / episode.baselineProduction) * 100,
    speedChange: ((truckSpeed - episode.frames[0].truckSpeed) / episode.frames[0].truckSpeed) * 100,
    excavatorStatus: excavatorIdle >= 16 ? 'idle periods' : 'working',
  };
}

export function formatTime(minute: number, episodeId: EpisodeId = 'today', includePeriod = true): string {
  const episode = episodes[episodeId];
  const bounded = Number.isFinite(minute) ? Math.min(episode.duration, Math.max(0, minute)) : 0;
  const total = episode.startMinuteOfDay + Math.floor(bounded);
  const hour = Math.floor(total / 60);
  const value = `${hour % 12 || 12}:${String(total % 60).padStart(2, '0')}`;
  return includePeriod ? `${value} ${hour >= 12 ? 'PM' : 'AM'}` : value;
}
