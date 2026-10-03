/**
 * Equipment specifications, surface assumptions, and the operating approximations built on them.
 * Published values constrain the model; they do not validate its travel, loading, wetness, or fuel equations.
 * Every constant here is listed with its basis in `catalog.ts`.
 */

export type TruckModelId = '745' | '730';
export type SurfaceId = 'rock' | 'gravel' | 'clay';

export const CAT_SPECS_RETRIEVED = '2026-10-03';

export interface TruckModel {
  id: TruckModelId;
  label: string;
  /** Rated payload, t. */
  ratedPayload: number;
  /** Heaped body capacity (SAE 2:1), m³. */
  heapedVolume: number;
  /** Total operating weight, empty, t. */
  emptyMass: number;
  /** Net engine power (SAE J1349), kW. */
  netPower: number;
  /** Highest forward gear speed, km/h. */
  topSpeed: number;
  /** Body raise and lower times, s. */
  raise: number;
  lower: number;
  /** Size the scene draws this model at, relative to the generic truck (site TRUCK_BODY). Illustrative, not a Cat dimension. */
  drawScale: number;
  source: string;
}

export const truckModels: Record<TruckModelId, TruckModel> = {
  '745': {
    id: '745', label: 'Cat 745', ratedPayload: 41, heapedVolume: 26, emptyMass: 33.11, netPower: 370, topSpeed: 54.8, raise: 12, lower: 10, drawScale: 1,
    source: 'https://www.cat.com/en_US/products/new/equipment/articulated-trucks/three-axle-articulated-trucks/1000032934.html',
  },
  '730': {
    id: '730', label: 'Cat 730', ratedPayload: 28, heapedVolume: 17.5, emptyMass: 23.51, netPower: 274, topSpeed: 55, raise: 12, lower: 8, drawScale: 0.88,
    source: 'https://www.cat.com/en_US/products/new/equipment/articulated-trucks/three-axle-articulated-trucks/129420.html',
  },
};
export const truckModelIds = Object.keys(truckModels) as TruckModelId[];

export interface Surface {
  id: SurfaceId;
  label: string;
  /** Rolling resistance when dry and well kept, % of gross weight. */
  rolling: number;
  /** Rolling resistance added when saturated, percentage points. */
  wetRolling: number;
  /** Fraction of the posted speed operators give up when saturated. */
  wetCaution: number;
  /** Rain (mm) that saturates the running surface. */
  storage: number;
  /** Hours for wetness to halve with perfect drainage. */
  halfLife: number;
  /** Relative wear from loaded traffic. */
  wear: number;
}

export const surfaces: Record<SurfaceId, Surface> = {
  rock: { id: 'rock', label: 'Crushed rock', rolling: 2, wetRolling: 0.5, wetCaution: 0.1, storage: 6, halfLife: 0.25, wear: 0.4 },
  gravel: { id: 'gravel', label: 'Gravel', rolling: 3, wetRolling: 2, wetCaution: 0.2, storage: 8, halfLife: 0.6, wear: 1 },
  clay: { id: 'clay', label: 'Clay-rich soil', rolling: 4, wetRolling: 8, wetCaution: 0.4, storage: 10, halfLife: 2.5, wear: 2.2 },
};
export const surfaceIds = Object.keys(surfaces) as SurfaceId[];

export const G = 9.81;
/** Share of net engine power delivered as tractive effort (assumed). */
export const DRIVE_EFFICIENCY = 0.75;
/** Continuous retarding power on descents as a multiple of net power (assumed). */
export const RETARD_RATIO = 1;
/** Acceleration from a stop or a slower section, m/s² (assumed). */
export const ACCEL = { empty: 0.5, loaded: 0.3 };
/** A road at condition 100 (badly rutted) adds this many points of rolling resistance and costs this share of posted speed. */
export const ROUGH = { rolling: 5, caution: 0.3 };
/** Localized soft spot: length (m), added rolling resistance (points), and a crawl limit (km/h). */
export const SOFT_SPOT = { length: 60, rolling: 8, speed: 8 };
/** One motor grader: setup time, passes over the road, working speed, traffic limit, and its effect. */
export const GRADING = { setup: 300, passes: 3, speed: 6, trafficSpeed: 10, condition: 8, wetnessKept: 0.6 };
/** Condition points added by one loaded pass of a 74 t truck on gravel when dry; scaled by mass, surface, and wetness. */
export const WEAR_PER_PASS = 0.05;
/** Seconds to reverse onto the tip point and for material to clear the body, besides the published hoist times. */
export const TIP_DISCHARGE = 6;
/** Fuel: brake-specific consumption (kg/kWh), diesel density (kg/L), and idle burn (L/hr). Assumed. */
export const FUEL = { bsfc: 0.215, density: 0.835, idle: 5 };

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export const grossMass = (model: TruckModel, payload: number) => model.emptyMass + payload;

/** Rolling resistance in percent of gross weight. */
export function rollingResistance(surface: SurfaceId, condition: number, wetness: number, softSpot: boolean) {
  const s = surfaces[surface];
  return s.rolling + condition / 100 * ROUGH.rolling + wetness * s.wetRolling + (softSpot ? SOFT_SPOT.rolling : 0);
}

export type SpeedLimit = 'posted' | 'conditions' | 'power' | 'braking' | 'top-speed' | 'soft-spot' | 'grading';

export interface SpeedCap {
  /** m/s */
  speed: number;
  limit: SpeedLimit;
  /** Direction-of-travel grade, %. */
  grade: number;
  /** Rolling resistance, %. */
  rolling: number;
  /** Grade + rolling resistance, %. */
  resistance: number;
  /** Posted speed after the wet/rough caution factor, km/h. */
  cautious: number;
  /** Power- or retarder-limited speed on this resistance, km/h (Infinity when not binding). */
  powered: number;
  /** Gross mass, t. */
  mass: number;
}

export interface RoadCondition { surface: SurfaceId; posted: number; condition: number; wetness: number; grading: boolean; softSpot: boolean }

/**
 * Highest sustainable speed on a stretch of road. Uphill and on the flat: net power × drive efficiency ÷ (weight × total resistance).
 * Downhill: retarding power ÷ (weight × net downhill force). Also capped by the posted limit (reduced for wet or rough roads),
 * the truck's top gear, a soft spot, and a grader at work. An operational approximation, not certified vehicle dynamics.
 */
export function speedCap(model: TruckModel, payload: number, road: RoadCondition, grade: number): SpeedCap {
  const mass = grossMass(model, payload);
  const s = surfaces[road.surface];
  const rolling = rollingResistance(road.surface, road.condition, road.wetness, road.softSpot);
  const resistance = grade + rolling;
  const caution = (1 - road.wetness * s.wetCaution) * (1 - road.condition / 100 * ROUGH.caution);
  const cautious = road.posted * caution;
  let speed = cautious / 3.6;
  let limit: SpeedLimit = caution < 0.97 ? 'conditions' : 'posted';
  if (model.topSpeed / 3.6 < speed) { speed = model.topSpeed / 3.6; limit = 'top-speed'; }
  const weight = mass * 1000 * G;
  let powered = Infinity;
  if (resistance > 0.05) powered = DRIVE_EFFICIENCY * model.netPower * 1000 / (weight * resistance / 100);
  else if (resistance < -0.05) powered = RETARD_RATIO * model.netPower * 1000 / (weight * -resistance / 100);
  if (powered < speed) { speed = powered; limit = resistance > 0 ? 'power' : 'braking'; }
  if (road.softSpot && SOFT_SPOT.speed / 3.6 < speed) { speed = SOFT_SPOT.speed / 3.6; limit = 'soft-spot'; }
  if (road.grading && GRADING.trafficSpeed / 3.6 < speed) { speed = GRADING.trafficSpeed / 3.6; limit = 'grading'; }
  return { speed, limit, grade, rolling, resistance, cautious, powered: powered * 3.6, mass };
}

/** Fuel burn in litres per second: idle plus the power needed against grade and rolling resistance. Engine off when unavailable. */
export function fuelRate(model: TruckModel, payload: number, speed: number, resistance: number, engineOn: boolean) {
  if (!engineOn) return 0;
  const wheel = grossMass(model, payload) * 1000 * G * speed * Math.max(0, resistance) / 100;
  const engine = Math.min(model.netPower * 1000, wheel / DRIVE_EFFICIENCY);
  return (FUEL.idle + engine / 1000 * FUEL.bsfc / FUEL.density) / 3600;
}

/** Wetness after one second of rain (mm/hr): rain fills the surface's storage; drainage empties it exponentially. */
export function wetnessStep(wetness: number, rain: number, surface: SurfaceId, drainage: number) {
  const s = surfaces[surface];
  const halfLife = s.halfLife / (0.25 + 0.75 * drainage / 100);
  return clamp(wetness + rain / 3600 / s.storage - wetness * Math.LN2 / (halfLife * 3600), 0, 1);
}

export const dryingHalfLife = (surface: SurfaceId, drainage: number) => surfaces[surface].halfLife / (0.25 + 0.75 * drainage / 100);

export interface FaceLoading { bucket: number; fill: number; passSeconds: number; spotSeconds: number }

export interface LoadPlan {
  passes: number;
  /** Tonnes per full pass. */
  perPass: number;
  payload: number;
  /** Loose m³ in the body. */
  volume: number;
  limit: 'mass' | 'volume' | 'face';
  seconds: number;
}

/**
 * Whole bucket passes until the next pass would exceed the truck's rated payload or heaped body volume,
 * whichever binds first; fewer when the face has less left. Volume and mass are linked by loose density.
 */
export function loadPlan(model: TruckModel, face: FaceLoading, density: number, available = Infinity): LoadPlan {
  const passVolume = face.bucket * face.fill / 100;
  const passMass = passVolume * density;
  const byMass = Math.floor(model.ratedPayload / passMass + 1e-9);
  const byVolume = Math.floor(model.heapedVolume / passVolume + 1e-9);
  let passes = Math.max(1, Math.min(byMass, byVolume));
  let perPass = passMass;
  let limit: LoadPlan['limit'] = byMass <= byVolume ? 'mass' : 'volume';
  // A bucket larger than the body: one partial pass up to whichever limit binds.
  if (byMass < 1 || byVolume < 1) perPass = Math.min(model.ratedPayload, model.heapedVolume * density, passMass);
  let payload = passes * perPass;
  if (available < payload - 1e-9) {
    payload = Math.max(0, available);
    passes = Math.max(1, Math.ceil(payload / perPass - 1e-9));
    limit = 'face';
  }
  return { passes, perPass, payload, volume: payload / density, limit, seconds: face.spotSeconds + passes * face.passSeconds };
}

/** Seconds a truck spends at a tip point: spotting, the published hoist raise and lower times, and discharge. */
export const tipSeconds = (model: TruckModel, spot: number) => spot + model.raise + TIP_DISCHARGE + model.lower;

/** Minutes a motor grader needs for a road of this length, including setup. */
export const gradingSeconds = (length: number) => Math.round(GRADING.setup + length * GRADING.passes / (GRADING.speed / 3.6));
