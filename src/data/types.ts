export type EpisodeId = 'today' | 'september18';
export type EventId = 'rain' | 'speed' | 'queue' | 'idle' | 'production';
export type SiteFeature = 'weather' | 'road' | 'trucks' | 'excavator' | 'site';

export interface Keyframe {
  minute: number;
  rainfall: number;
  roadMoisture: number;
  truckSpeed: number;
  queue: number;
  excavatorIdle: number;
  production: number;
}

export interface Episode {
  id: EpisodeId;
  label: string;
  startMinuteOfDay: number;
  duration: number;
  landingMinute: number;
  firstRainMinute: number;
  baselineProduction: number;
  frames: readonly Keyframe[];
}

export interface SiteState extends Keyframe {
  episode: EpisodeId;
  productionChange: number;
  speedChange: number;
  excavatorStatus: 'working' | 'idle periods';
}

export interface SiteEvent {
  id: EventId;
  minute: number;
  category: string;
  title: string;
  description: string;
  affected: SiteFeature;
  value: string;
}
