import { ACCEL, CAT_SPECS_RETRIEVED, DRIVE_EFFICIENCY, FUEL, GRADING, RETARD_RATIO, ROUGH, SOFT_SPOT, surfaces, surfaceIds, TIP_DISCHARGE, truckModels, WEAR_PER_PASS } from './equipment.ts';
import { CUT_FAIRNESS, GAP } from './engine.ts';
import { clockAt, DRY, HISTORICAL_RAIN, rainTotal } from './model.ts';
import type { SimConfig } from './model.ts';
import { CLEARANCE, LANE, lengthLimits, nodes, reach, segmentById, segmentRise, segments, STAND_STOP, TRUCK_BODY, TURN, TURN_MAX, TURN_RADIUS, zones } from './site.ts';

/**
 * Parameter and source catalog: what each important value means, where it came from, and what it changes.
 * Nothing in the simulator is measured on a real site; published specifications constrain the model but do not validate it.
 */
export type Basis = 'published' | 'dataset' | 'guidance' | 'scenario' | 'assumed';
export const basisLabels: Record<Basis, { label: string; description: string }> = {
  published: { label: 'Published spec', description: 'Copied from a manufacturer specification page on the date shown.' },
  dataset: { label: 'Public dataset', description: 'Regional context from a public dataset, not a measurement of this site.' },
  guidance: { label: 'Guidance', description: 'Qualitative regulatory guidance; it supports a rule but supplies no number.' },
  scenario: { label: 'Scenario setting', description: 'Editable in Job & site. The default is an assumption.' },
  assumed: { label: 'Assumed', description: 'A modeling assumption chosen to be plausible, not calibrated.' },
};

export type CatalogGroup = 'Trucks' | 'Travel' | 'Roads & weather' | 'Loading' | 'Crusher & tipping' | 'Maintenance & availability' | 'Fuel' | 'Site';
export const catalogGroups: CatalogGroup[] = ['Trucks', 'Travel', 'Roads & weather', 'Loading', 'Crusher & tipping', 'Maintenance & availability', 'Fuel', 'Site'];

export interface Source { label: string; url?: string }
export interface CatalogEntry {
  id: string;
  group: CatalogGroup;
  name: string;
  meaning: string;
  value: (config: SimConfig) => string;
  basis: Basis;
  sources?: Source[];
  variant?: string;
  effect: string;
}

const cat745: Source = { label: `Cat 745 specifications, cat.com (retrieved ${CAT_SPECS_RETRIEVED})`, url: truckModels['745'].source };
const cat730: Source = { label: `Cat 730 specifications, cat.com (retrieved ${CAT_SPECS_RETRIEVED})`, url: truckModels['730'].source };
const msha: Source = { label: 'MSHA, Powered Haulage Equipment Safety Guidance', url: 'https://www.msha.gov/sites/default/files/events/Powered%20Haulage%20Guidance.pdf' };
const both = (pick: (m: typeof truckModels['745']) => string) => () => `745: ${pick(truckModels['745'])} · 730: ${pick(truckModels['730'])}`;
const perSurface = (pick: (s: typeof surfaces['rock']) => string) => () => surfaceIds.map((id) => `${surfaces[id].label}: ${pick(surfaces[id])}`).join(' · ');
const perFace = (pick: (f: SimConfig['faces']['north']) => string) => (c: SimConfig) => `North: ${pick(c.faces.north)} · West: ${pick(c.faces.west)}`;
const fixed = (n: number) => Number(n.toFixed(2)).toLocaleString();
/** The steepest grade any permitted road length gives, as a fraction. */
const steepest = Math.max(...segments.map((seg) => Math.abs(segmentRise(seg.id)) / lengthLimits(seg)[0]));

export const catalog: CatalogEntry[] = [
  { id: 'payload', group: 'Trucks', name: 'Rated payload', meaning: 'Most mass a truck may carry.', value: both((m) => `${m.ratedPayload} t`), basis: 'published', sources: [cat745, cat730], variant: 'Cat 745 and Cat 730 three-axle articulated trucks', effect: 'Upper mass limit in the loading plan. No truck is ever loaded above it.' },
  { id: 'heaped', group: 'Trucks', name: 'Heaped body capacity (SAE 2:1)', meaning: 'Loose volume the body holds when heaped.', value: both((m) => `${m.heapedVolume} m³`), basis: 'published', sources: [cat745, cat730], variant: 'Standard body, without tailgate', effect: 'Upper volume limit. With light material it binds before rated payload.' },
  { id: 'empty', group: 'Trucks', name: 'Operating weight, empty', meaning: 'Truck mass before loading.', value: both((m) => `${fixed(m.emptyMass)} t`), basis: 'published', sources: [cat745, cat730], effect: 'With the payload, sets the weight that grade and rolling resistance act on.' },
  { id: 'power', group: 'Trucks', name: 'Net power (SAE J1349)', meaning: 'Flywheel power with standard accessories.', value: both((m) => `${m.netPower} kW`), basis: 'published', sources: [cat745, cat730], effect: 'Caps speed on climbs and soft roads together with drive efficiency.' },
  { id: 'top', group: 'Trucks', name: 'Top gear speed', meaning: 'Highest forward gear speed.', value: both((m) => `${m.topSpeed} km/h`), basis: 'published', sources: [cat745, cat730], effect: 'Rarely binding: posted limits on this site are lower.' },
  { id: 'hoist', group: 'Trucks', name: 'Body raise and lower', meaning: 'Hoist cycle when tipping.', value: both((m) => `${m.raise} s up, ${m.lower} s down`), basis: 'published', sources: [cat745, cat730], effect: 'Part of every tip, with spotting and discharge.' },

  { id: 'efficiency', group: 'Travel', name: 'Drive efficiency', meaning: 'Share of net power that becomes tractive effort.', value: () => `${DRIVE_EFFICIENCY * 100}%`, basis: 'assumed', effect: 'Climbing speed = net power × efficiency ÷ (gross weight × (grade + rolling resistance)). Not a published rimpull curve.' },
  { id: 'retard', group: 'Travel', name: 'Retarding power on descents', meaning: 'Continuous braking power available going downhill.', value: () => `${RETARD_RATIO} × net power`, basis: 'assumed', effect: 'Caps loaded speed where a descent outweighs rolling resistance.' },
  { id: 'accel', group: 'Travel', name: 'Acceleration', meaning: 'Speed gained per second after a stop or slow section.', value: () => `Empty ${ACCEL.empty} m/s² · loaded ${ACCEL.loaded} m/s²`, basis: 'assumed', effect: 'Every stop at the cut, a queue, or a junction costs restart time.' },
  { id: 'posted', group: 'Travel', name: 'Posted speed limits', meaning: 'Site speed limit on each road.', value: (c) => `Narrow cut ${c.roads['narrow-cut'].speed} km/h · ring roads ${c.roads['ring-south'].speed} km/h`, basis: 'scenario', effect: 'The fastest a truck travels when grade, surface, and traffic allow.' },
  { id: 'caution', group: 'Travel', name: 'Speed for conditions', meaning: 'Share of the posted limit operators give up on wet or rutted roads.', value: () => `${perSurface((s) => `${s.wetCaution * 100}% when saturated`)()} · up to ${ROUGH.caution * 100}% when badly rutted`, basis: 'assumed', sources: [msha], effect: 'MSHA advises speeds “consistent with conditions of roadways, grades, visibility, curves, weather, and traffic”. The percentages are ours.' },
  { id: 'gap', group: 'Travel', name: 'Following distance', meaning: 'Minimum gap between trucks travelling the same way.', value: () => `${GAP} m`, basis: 'assumed', effect: 'Faster trucks bunch behind slower ones; queues form at bays.' },
  { id: 'lanes', group: 'Travel', name: 'Lanes and truck size', meaning: 'Trucks keep right on two-way roads; the cut is driven down its middle. Clearance is checked against the truck as drawn, as it pitches on a grade and as its body tips.', value: () => `Lane centres ${LANE} m either side of the road centreline · drawn truck ${fixed(TRUCK_BODY.front + TRUCK_BODY.rear)} m long level, ${fixed(TRUCK_BODY.half * 2)} m wide (Cat 745 scale), reaching ${fixed(reach(0, -Math.atan(steepest)).front - TRUCK_BODY.front)} m further ahead on the steepest permitted descent and ${fixed(reach(0.92).rear - TRUCK_BODY.rear)} m further back with the body raised · at least ${CLEARANCE} m kept between bodies at stands and junctions`, basis: 'assumed', effect: 'Passing trucks stay in their lanes. The drawn truck is a generic hauler, not Cat dimensions.' },
  { id: 'junctions', group: 'Travel', name: 'Junction and bay right-of-way', meaning: 'Trucks stop at a stop line before each junction, service point, and the ready line, and move inside its zone one at a time; a zone passes to the next truck only once the last has left it. Through a junction a truck follows a turning path from its lane into the next road’s lane, starting further out for a sharp turn.', value: (c) => { const z = zones(c.roads); return `Pit junction stop lines ${Math.min(...Object.values(z['pit-junction']) as number[])}–${Math.max(...Object.values(z['pit-junction']) as number[])} m out · turns begin ${TURN}–${TURN_MAX} m out, no tighter than ${TURN_RADIUS} m except where lengthened roads leave side by side · faces and dump ${STAND_STOP.north} m · ready line ${STAND_STOP.ready} m`; }, basis: 'assumed', sources: [msha], effect: 'A junction zone reaches past every turn through it and as far as its roads run close together, so sharp turns, and lengthening two roads that leave a junction side by side, lengthen its zone and slow traffic through it. Waiting longest goes first.' },
  { id: 'cut-rule', group: 'Travel', name: 'Narrow cut traffic rule', meaning: 'Single lane, one direction at a time.', value: () => `Loaded trucks first; a side waiting ${CUT_FAIRNESS} s gets the next turn`, basis: 'assumed', sources: [msha], effect: 'MSHA guidance calls for a site traffic plan with clear right-of-way rules. This rule is our example plan.' },
  { id: 'routing', group: 'Travel', name: 'Routing rule', meaning: 'How trucks choose between open routes at each junction.', value: (c) => ({ shortest: 'Shortest distance', fastest: 'Fastest for current modeled conditions', 'avoid-cut': 'Avoid the narrow cut when possible' })[c.routing], basis: 'scenario', effect: '“Fastest” estimates each road’s cruise time for that truck’s load; it ignores queues.' },

  { id: 'grades', group: 'Roads & weather', name: 'Road grades', meaning: 'Rise over length between site nodes; loaded trucks climb out of the pit.', value: (c) => `North pit access ${fixed((nodes['pit-junction'].y - nodes.north.y) / c.roads['north-access'].length * 100)}% · narrow cut ${fixed((nodes['cut-top'].y - nodes['pit-junction'].y) / c.roads['narrow-cut'].length * 100)}%`, basis: 'assumed', sources: [{ label: 'Synthetic elevations. A real site would derive profiles from a survey or USGS 3DEP lidar/DEMs.', url: 'https://www.usgs.gov/3d-elevation-program/about-3dep-products-services' }], effect: 'Uphill loaded travel is power-limited; changing a road’s length changes its grade.' },
  { id: 'rolling', group: 'Roads & weather', name: 'Rolling resistance, dry', meaning: 'Resistance from the running surface, in % of gross weight.', value: perSurface((s) => `${s.rolling}%`), basis: 'assumed', effect: 'Added to grade. Typical of production-estimating ranges, not measured here.' },
  { id: 'wet-rolling', group: 'Roads & weather', name: 'Added resistance when saturated', meaning: 'Extra rolling resistance from water and mud.', value: perSurface((s) => `+${s.wetRolling} pts`), basis: 'assumed', effect: 'Why rain slows loaded trucks on clay far more than on crushed rock.' },
  { id: 'rough', group: 'Roads & weather', name: 'Rutting', meaning: 'Road condition from 0 (smooth) to 100 (badly rutted).', value: () => `+${ROUGH.rolling} pts of resistance at 100`, basis: 'assumed', effect: 'Loaded traffic wears roads; grading resets them.' },
  { id: 'wear', group: 'Roads & weather', name: 'Wear per loaded pass', meaning: 'Condition points added when a loaded truck completes a road.', value: () => `${WEAR_PER_PASS} × gross mass ÷ 74 t × surface factor × (1 + 3 × wetness)`, basis: 'assumed', effect: 'Wet clay ruts fastest. Empty trips are not counted.' },
  { id: 'storage', group: 'Roads & weather', name: 'Rain to saturate the surface', meaning: 'Millimetres of rain that fully wet the running surface.', value: perSurface((s) => `${s.storage} mm`), basis: 'assumed', effect: 'Wetness rises by rain ÷ storage each hour.' },
  { id: 'drying', group: 'Roads & weather', name: 'Drying half-life', meaning: 'Hours for wetness to halve with perfect drainage.', value: perSurface((s) => `${s.halfLife} h`), basis: 'assumed', effect: 'Scaled up as drainage gets worse (×4 at 0% drainage). Clay in the poorly drained cut stays wet for hours.' },
  { id: 'rain', group: 'Roads & weather', name: 'Rain profile', meaning: 'Rainfall for each hour of the shift.', value: (c) => c.weather === DRY && !rainTotal(c.rain) ? 'Dry' : `${c.rain.join(' / ')} mm/hr · ${c.weather}`, basis: 'scenario', sources: [{ label: `Morning storm preset: ${HISTORICAL_RAIN.label} (hourly precipitation; reanalysis, CC BY 4.0)`, url: HISTORICAL_RAIN.url }], effect: 'Regional reanalysis is context for a plausible storm, not a measurement of these haul roads.' },
  { id: 'soil', group: 'Roads & weather', name: 'Surface classes', meaning: 'Crushed rock, gravel, and clay-rich soil.', value: () => 'Generic classes', basis: 'assumed', sources: [{ label: 'USDA NRCS Web Soil Survey (context only)', url: 'https://www.nrcs.usda.gov/resources/data-and-reports/web-soil-survey' }], effect: 'A real site would map soils and drainage from a survey; no Web Soil Survey values are used.' },

  { id: 'bucket', group: 'Loading', name: 'Bucket size and fill factor', meaning: 'Heaped bucket volume and the share carried each pass.', value: perFace((f) => `${f.bucket} m³ × ${f.fill}%`), basis: 'scenario', effect: 'Tonnes per pass = bucket × fill × loose density. Not a specific Cat excavator.' },
  { id: 'pass', group: 'Loading', name: 'Pass cycle and truck exchange', meaning: 'Seconds per bucket pass, and for a truck to reverse into position.', value: perFace((f) => `${f.passSeconds} s per pass, ${f.spotSeconds} s exchange`), basis: 'scenario', effect: 'Loading time = exchange + passes × pass cycle.' },
  { id: 'density', group: 'Loading', name: 'Loose densities', meaning: 'As-loaded tonnes per cubic metre.', value: (c) => `Ore ${c.oreDensity} t/m³ · unsuitable ${c.wasteDensity} t/m³`, basis: 'scenario', effect: 'Links bucket and body volume to mass. Light unsuitable material fills a body by volume first.' },
  { id: 'plan', group: 'Loading', name: 'Loading plan rule', meaning: 'Whole passes until the next would exceed rated payload or heaped volume.', value: () => 'Fewer passes when the face runs short', basis: 'assumed', effect: 'Trucks can leave under rated payload when passes do not divide evenly.' },

  { id: 'crusher', group: 'Crusher & tipping', name: 'Crusher capacity', meaning: 'Processing rate from the receiving buffer.', value: (c) => `${c.crusherRate} t/hr`, basis: 'scenario', effect: 'Adding trucks can never raise it; trucks queue to tip when the buffer is full.' },
  { id: 'buffer', group: 'Crusher & tipping', name: 'Receiving buffer', meaning: 'Raw material the crusher can hold before trucks must wait.', value: (c) => `${c.bufferCapacity} t`, basis: 'scenario', effect: 'Absorbs bunching; a full buffer stops tipping.' },
  { id: 'tip', group: 'Crusher & tipping', name: 'Spotting and discharge', meaning: 'Reversing onto the tip point, and material clearing the body.', value: (c) => `${c.tipSpot} s + ${TIP_DISCHARGE} s, plus hoist times`, basis: 'scenario', effect: 'Tip time per truck; one truck at the crusher pocket, two at the waste dump.' },

  { id: 'service', group: 'Maintenance & availability', name: 'Scheduled service', meaning: 'Planned downtime at the service bay.', value: (c) => c.trucks.filter((t) => t.serviceAt !== null).map((t) => `${t.id} at ${clockAt(c, t.serviceAt!)} for ${t.serviceMinutes} min`).join(' · ') || 'None', basis: 'scenario', effect: 'The truck tips its load, drives to the ready line, and is unavailable for the stated time: under the shelter in one of its two service bays, or in its own place when both are busy.' },
  { id: 'grading', group: 'Maintenance & availability', name: 'Motor grader', meaning: 'One grader; setup, passes, and working speed.', value: () => `${GRADING.setup / 60} min setup + ${GRADING.passes} passes at ${GRADING.speed} km/h · traffic ${GRADING.trafficSpeed} km/h while working`, basis: 'assumed', effect: `Slows traffic now; afterwards condition resets to ${GRADING.condition}/100 and ${Math.round((1 - GRADING.wetnessKept) * 100)}% of standing water is removed.` },
  { id: 'soft-spot', group: 'Maintenance & availability', name: 'Soft spot', meaning: 'A localized road problem that appears at a scheduled time.', value: (c) => c.issue ? `${segmentById[c.issue.segment].label} at ${clockAt(c, c.issue.at)}: ${SOFT_SPOT.length} m, +${SOFT_SPOT.rolling} pts, ${SOFT_SPOT.speed} km/h` : `None scheduled (${SOFT_SPOT.length} m, +${SOFT_SPOT.rolling} pts, ${SOFT_SPOT.speed} km/h when used)`, basis: 'assumed', effect: 'Stays until the road is graded.' },

  { id: 'fuel', group: 'Fuel', name: 'Fuel estimate', meaning: 'Idle burn plus power against grade and rolling resistance.', value: () => `Idle ${FUEL.idle} L/hr · ${FUEL.bsfc} kg/kWh · diesel ${FUEL.density} kg/L`, basis: 'assumed', effect: 'An estimate for comparing runs. It ignores acceleration and is not machine telemetry.' },

  { id: 'layout', group: 'Site', name: 'Quarry layout', meaning: 'Node positions, elevations, and road curves.', value: () => `North pit ${nodes.north.y} m · crusher +${nodes.crusher.y} m · waste dump +${nodes.waste.y} m`, basis: 'assumed', effect: 'A synthetic, clearly labelled site; scene and engine share it.' },
];
