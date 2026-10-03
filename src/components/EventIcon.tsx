import { CloudRain, Gauge, Truck, Timer, TrendingDown } from 'lucide-react';
import type { EventId } from '../data/types';

const icons = { rain: CloudRain, speed: Gauge, queue: Truck, idle: Timer, production: TrendingDown };

export function EventIcon({ id, size = 17 }: { id: EventId; size?: number }) {
  const Icon = icons[id];
  return <Icon size={size} strokeWidth={1.65} aria-hidden="true" />;
}
