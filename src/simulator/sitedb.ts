import { decisionsLine, episodeOfRun } from './episodes.ts';
import { simClock } from './model.ts';
import type { SimState, SimTruck } from './model.ts';
import { stateAt } from './recording.ts';
import { parseShiftLog, reconstructShift } from './shiftlog.ts';
import { nodes, segmentById } from './site.ts';
import type { SegmentId } from './site.ts';
import { decodeRun } from './storage.ts';
import type { StoredRun } from './storage.ts';

/**
 * The site database: the past week of day shifts at Ridgeway Quarry, each rebuilt second by second from its shift log
 * by the same engine as the live run. Weather, protest context, and every figure are a simulated example week, not
 * real records. `buildSiteDb` is deterministic; `npm run db:build` writes it to src/data/siteHistory.json, which the
 * app's assistant and the MCP server both read.
 */

export interface HourWeather { hour: string; tempF: number; rainMmHr: number; windMph: number; wind: string; sky: string }
export interface ProtestDef { road: SegmentId; start: string; end: string; where: string; reason: string; group: string; headcount: number; trigger: string; resolution: string }
export interface DayDef { date: string; weekday: string; weather: HourWeather[]; protests: ProtestDef[]; lines: string[] }

const hours = ['7 AM', '8 AM', '9 AM', '10 AM'];
const wx = (temps: number[], rain: number[], wind: [number, string], sky: string[]): HourWeather[] =>
  temps.map((tempF, i) => ({ hour: hours[i], tempF, rainMmHr: rain[i], windMph: wind[0], wind: wind[1], sky: sky[Math.min(i, sky.length - 1)] }));

export const WEEK: DayDef[] = [
  {
    date: '2026-09-28', weekday: 'Monday',
    weather: wx([52, 55, 58, 61], [0, 0, 0, 0], [9, 'NW'], ['Overcast', 'Overcast', 'Mostly cloudy', 'Partly cloudy']),
    protests: [{
      road: 'north-access', start: '8:05 AM', end: '9:20 AM', where: 'North pit access, at the gate where it meets the county road',
      reason: 'Neighbors objecting to haul-truck dust and noise on the county road', group: 'Residents from the adjacent subdivision', headcount: 25,
      trigger: 'A blasting notice for the north pit was posted on Friday', resolution: 'Left after the site manager and a sheriff’s deputy agreed to a community meeting on Thursday',
    }],
    lines: ['8:15 AM note: North pit trucks held at the face; dispatch moved what it could to the west face', '9:25 AM note: Group left; north access reopened and checked'],
  },
  {
    date: '2026-09-29', weekday: 'Tuesday',
    weather: wx([54, 59, 64, 68], [0, 0, 0, 0], [5, 'S'], ['Sunny']),
    protests: [],
    lines: ['10:30 AM note: Clean day, both faces steady'],
  },
  {
    date: '2026-09-30', weekday: 'Wednesday',
    weather: wx([57, 58, 58, 60], [0, 3.2, 4.5, 1], [12, 'SE'], ['Cloudy', 'Showers', 'Showers', 'Light rain']),
    protests: [],
    lines: ['8:40 AM routing changed to fastest', '9:20 AM soft spot on narrow cut', '9:30 AM grader sent to narrow cut', '10:15 AM note: Cut graded; still slow but holding'],
  },
  {
    date: '2026-10-01', weekday: 'Thursday',
    weather: wx([50, 54, 59, 63], [0, 0, 0, 0], [7, 'W'], ['Partly cloudy']),
    protests: [],
    lines: ['9:00 AM note: Community meeting set for 6 PM at the township hall about dust and blasting'],
  },
  {
    date: '2026-10-02', weekday: 'Friday',
    weather: wx([60, 64, 68, 71], [0, 0, 0, 0], [14, 'SW'], ['Sunny', 'Sunny', 'Breezy', 'Breezy']),
    protests: [
      {
        road: 'crusher-approach', start: '7:35 AM', end: '8:10 AM', where: 'Crusher approach, at the plant gate',
        reason: 'Opposition to the proposed quarry expansion', group: 'Expansion opponents’ campaign group', headcount: 40,
        trigger: 'County board hearing on the expansion permit that evening', resolution: 'Moved to the public road shoulder by agreement with the site manager',
      },
      {
        road: 'west-access', start: '9:45 AM', end: '10:40 AM', where: 'West face access, near the west property line',
        reason: 'Opposition to the proposed quarry expansion', group: 'Expansion opponents’ campaign group (a smaller group)', headcount: 12,
        trigger: 'Same campaign, before the evening permit hearing', resolution: 'Left after reading a statement to local press',
      },
    ],
    lines: ['7:50 AM note: Plant gate blocked; trucks sent round the ring road to reach the crusher', '10:45 AM note: West access clear; west face loading again'],
  },
];

const roadWords: Record<SegmentId, string> = {
  'north-access': 'north pit access', 'west-access': 'west face access', 'ready-line': 'ready line spur', 'narrow-cut': 'narrow cut',
  'crusher-approach': 'crusher approach', 'ring-south': 'south ring road', 'ring-east': 'east ring road', 'waste-haul': 'waste haul road',
};

/** The shift log for a day, in the same format a superintendent or Littlebird would write. */
export function dayLog(day: DayDef, protests = day.protests) {
  return [
    `Shift log, Ridgeway Quarry, ${day.weekday} ${day.date}`,
    '7:00 AM shift start',
    ...day.weather.filter((w) => w.rainMmHr > 0).map((w) => `${w.hour.replace(' ', ':00 ')} rain ${w.rainMmHr} mm/hr`),
    ...protests.flatMap((p) => [`${p.start} protesters blocking ${roadWords[p.road]}`, `${p.end} protest cleared on ${roadWords[p.road]}`]),
    ...day.lines,
  ].join('\n');
}

const clockSeconds = (clock: string) => {
  const m = clock.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i)!;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return (h - 7) * 3600 + Number(m[2]) * 60;
};

const runDay = (day: DayDef, protests = day.protests) => reconstructShift(parseShiftLog(dayLog(day, protests)), `${day.weekday} ${day.date}`, `${day.date}T16:00:00.000Z`).run;

const place = (t: SimTruck) => t.route && t.route[t.leg] && (t.phase === 'hauling' || t.phase === 'returning') ? segmentById[t.route[t.leg].seg].label : nodes[t.node].label;

export interface BlockedTruck { id: string; firstBlocked: string; minutes: number; payloadT: number; material: string; where: string }
export interface Incident {
  kind: 'protest-roadblock'; road: SegmentId; roadLabel: string; where: string; start: string; end: string; minutes: number;
  reason: string; group: string; headcount: number; trigger: string; resolution: string;
  weather: HourWeather; roadWetnessPct: number;
  trucksBlocked: BlockedTruck[]; trucksReassigned: string[];
  crusherRateBeforeTph: number; crusherRateDuringTph: number; tonnesLostInModel: number;
}
export interface DayRecord {
  date: string; weekday: string; target: number; processed: number; pctOfTarget: number; delivered: number; wasteT: number;
  withoutIncidents: number | null; downPctInModel: number | null; vsTypicalPct: number;
  weather: HourWeather[]; incidents: Incident[]; decisions: string; notes: string[];
  events: { clock: string; kind: string; title: string; detail: string }[];
  series: { time: number; clock: string; processed: number; delivered: number }[];
  log: string;
}
export interface SiteDb { site: string; disclosure: string; typicalProcessed: number; days: DayRecord[] }

function incidentOf(p: ProtestDef, day: DayDef, run: StoredRun, state: (t: number) => SimState, lost: number): Incident {
  const start = clockSeconds(p.start), end = clockSeconds(p.end);
  const at = state(start);
  const blocked = new Map<string, BlockedTruck>();
  const assigned = new Map(at.trucks.map((t) => [t.id, t.assignment]));
  const moved = new Set<string>();
  for (let s = start; s <= end; s += 10) {
    const now = state(s);
    for (const t of now.trucks) {
      if (t.assignment && assigned.get(t.id) && t.assignment !== assigned.get(t.id)) moved.add(`${t.id} → ${nodes[t.assignment].label}`);
      if (t.wait !== 'no-route') continue;
      const b = blocked.get(t.id) ?? { id: t.id, firstBlocked: simClock(s, run.config), minutes: 0, payloadT: 0, material: t.material ?? 'empty', where: place(t) };
      b.minutes += 10 / 60;
      if (t.payload > b.payloadT) { b.payloadT = t.payload; b.material = t.material ?? 'empty'; }
      blocked.set(t.id, b);
    }
  }
  const before = state(Math.max(0, start - 1800));
  const after = state(end);
  return {
    kind: 'protest-roadblock', road: p.road, roadLabel: segmentById[p.road].label, where: p.where, start: p.start, end: p.end, minutes: Math.round((end - start) / 60),
    reason: p.reason, group: p.group, headcount: p.headcount, trigger: p.trigger, resolution: p.resolution,
    weather: day.weather[Math.min(day.weather.length - 1, Math.floor(start / 3600))], roadWetnessPct: Math.round(at.roads[p.road].wetness * 100),
    trucksBlocked: [...blocked.values()].map((b) => ({ ...b, minutes: Math.round(b.minutes), payloadT: Math.round(b.payloadT) })).filter((b) => b.minutes > 0),
    trucksReassigned: [...moved],
    crusherRateBeforeTph: Math.round((at.crusher.processed - before.crusher.processed) * 3600 / Math.max(1, start - before.time)),
    crusherRateDuringTph: Math.round((after.crusher.processed - at.crusher.processed) * 3600 / Math.max(1, end - start)),
    tonnesLostInModel: Math.max(0, Math.round(lost)),
  };
}

export function buildSiteDb(week: DayDef[] = WEEK): SiteDb {
  const built = week.map((day) => {
    const run = runDay(day);
    const rec = decodeRun(run).recording;
    const state = (t: number) => stateAt(rec, t);
    const clean = day.protests.length ? runDay(day, []).summary.processed : null;
    const incidents = day.protests.map((p) => incidentOf(p, day, run, state, runDay(day, day.protests.filter((q) => q !== p)).summary.processed - run.summary.processed));
    return { day, run, clean, incidents };
  });
  const plain = built.filter((b) => !b.incidents.length).map((b) => b.run.summary.processed).sort((a, b) => a - b);
  const typical = plain.length ? plain[Math.floor(plain.length / 2)] : built[0].run.summary.processed;
  return {
    site: 'Ridgeway Quarry (simulated)',
    disclosure: 'Simulated example week. Weather, protest details, and every figure are generated for this prototype by the Cat Track operating model; they are not real records or Caterpillar telemetry.',
    typicalProcessed: Math.round(typical),
    days: built.map(({ day, run, clean, incidents }) => ({
      date: day.date, weekday: day.weekday, target: run.config.target,
      processed: Math.round(run.summary.processed), pctOfTarget: Math.round(run.summary.processed / run.config.target * 100),
      delivered: Math.round(run.summary.delivered), wasteT: Math.round(run.summary.waste ?? 0),
      withoutIncidents: clean === null ? null : Math.round(clean),
      downPctInModel: clean === null ? null : Math.round((1 - run.summary.processed / clean) * 100),
      vsTypicalPct: Math.round((run.summary.processed / typical - 1) * 100),
      weather: day.weather, incidents, decisions: decisionsLine(episodeOfRun(run)),
      notes: run.actions.filter((a) => a.kind === 'note').map((a) => a.kind === 'note' ? `${simClock(a.pinned, run.config)} ${a.text}` : ''),
      events: run.events.map((e) => ({ clock: simClock(e.time, run.config), kind: e.kind, title: e.title, detail: e.detail })),
      series: run.series.filter((_, i) => i % 10 === 0).map(([time, processed, delivered]) => ({ time, clock: simClock(time, run.config), processed: Math.round(processed), delivered: Math.round(delivered) })),
      log: dayLog(day),
    })),
  };
}

// Questions about the past week, answered from the database.
const t = (n: number) => `${Math.round(n).toLocaleString('en-US')} t`;
const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A day of the database named in the text: a weekday, “yesterday”, or a date like 9/28 or Sep 28. */
export function dayIn(text: string, db: SiteDb): DayRecord | null {
  const low = text.toLowerCase();
  const weekday = names.find((n) => new RegExp(`\\b${n}\\b`).test(low));
  if (weekday) return db.days.find((d) => d.weekday.toLowerCase() === weekday) ?? null;
  if (/\byesterday\b/.test(low)) return db.days.at(-1) ?? null;
  const md = low.match(/\b(\d{1,2})\/(\d{1,2})\b/) ?? (() => { const m = low.match(new RegExp(`\\b(${months.join('|')})[a-z]*\\.?\\s+(\\d{1,2})\\b`)); return m ? [m[0], String(months.indexOf(m[1]) + 1), m[2]] as RegExpMatchArray : null; })();
  if (md) return db.days.find((d) => Number(d.date.slice(5, 7)) === Number(md[1]) && Number(d.date.slice(8, 10)) === Number(md[2])) ?? null;
  return null;
}

const label = (d: DayRecord) => `${d.weekday}, ${new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;

/** Why a day's production was what it was, with the data points at each roadblock. */
export function explainDay(d: DayRecord, db: SiteDb): string {
  const head = `${label(d)}: ${t(d.processed)} processed, ${d.pctOfTarget}% of the ${t(d.target)} target (${d.vsTypicalPct >= 0 ? '+' : ''}${d.vsTypicalPct}% vs a typical day this week, ${t(db.typicalProcessed)}).`;
  if (!d.incidents.length) {
    const rain = d.weather.some((w) => w.rainMmHr > 0);
    return `${head} No roadblocks that day.${rain ? ` Rain (${d.weather.map((w) => w.rainMmHr).join(' / ')} mm/hr by hour) softened the clay roads. Decisions: ${d.decisions}` : ` Weather: ${d.weather[0].sky.toLowerCase()}, ${d.weather[0].tempF}–${d.weather.at(-1)!.tempF}°F.`}`;
  }
  const parts = d.incidents.map((i, n) => {
    const trucks = i.trucksBlocked.length ? i.trucksBlocked.map((b) => `${b.id} (${b.payloadT ? `${b.payloadT} t of ${b.material}` : 'empty'}, held ${b.minutes} min from ${b.firstBlocked} at ${b.where})`).join('; ') : 'none held: trucks re-routed';
    return `${d.incidents.length > 1 ? `Roadblock ${n + 1}: ` : ''}a protest sit-in blocked ${i.roadLabel} from ${i.start} to ${i.end} (${i.minutes} min).
• Location: ${i.where}
• Weather then: ${i.weather.tempF}°F, ${i.weather.sky.toLowerCase()}, ${i.weather.rainMmHr ? `rain ${i.weather.rainMmHr} mm/hr` : 'dry'}, wind ${i.weather.windMph} mph ${i.weather.wind}; road ${i.roadWetnessPct}% wet
• Why: ${i.reason}. ${i.group}, about ${i.headcount} people. Trigger: ${i.trigger}. Ended: ${i.resolution}.
• Trucks held: ${trucks}${i.trucksReassigned.length ? `; reassigned: ${i.trucksReassigned.join(', ')}` : ''}
• Crusher: ${i.crusherRateBeforeTph} t/h in the 30 min before, ${i.crusherRateDuringTph} t/h during
• Cost in the model: about ${t(i.tonnesLostInModel)}`;
  });
  return `${head} Production was down ${d.downPctInModel}% in the model: the same day re-simulated without the roadblock${d.incidents.length > 1 ? 's' : ''} processes ${t(d.withoutIncidents!)}.\n${parts.join('\n')}\n(Simulated example data.)`;
}

/** The roadblocks of one day as flat rows, for a spreadsheet or another tool. */
export function incidentRows(d: DayRecord) {
  const header = ['date', 'road', 'location', 'start', 'end', 'minutes', 'temp_f', 'sky', 'rain_mm_hr', 'wind_mph', 'road_wetness_pct', 'reason', 'group', 'headcount', 'trigger', 'resolution', 'trucks_held', 'tonnes_held_in_trucks', 'crusher_tph_before', 'crusher_tph_during', 'tonnes_lost_in_model'];
  const esc = (v: unknown) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const rows = d.incidents.map((i) => [d.date, i.roadLabel, i.where, i.start, i.end, i.minutes, i.weather.tempF, i.weather.sky, i.weather.rainMmHr, i.weather.windMph, i.roadWetnessPct, i.reason, i.group, i.headcount, i.trigger, i.resolution,
    i.trucksBlocked.map((b) => b.id).join(' '), i.trucksBlocked.reduce((s, b) => s + b.payloadT, 0), i.crusherRateBeforeTph, i.crusherRateDuringTph, i.tonnesLostInModel]);
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

export function weekText(db: SiteDb) {
  return db.days.map((d) => `• ${label(d)}: ${t(d.processed)} (${d.pctOfTarget}% of target)${d.incidents.length ? ` · ${d.incidents.length} protest roadblock${d.incidents.length > 1 ? 's' : ''}: ${d.incidents.map((i) => `${i.roadLabel} ${i.start}–${i.end}`).join(', ')}` : d.weather.some((w) => w.rainMmHr > 0) ? ' · rain' : ''}`).join('\n');
}

/** Processed tonnes a typical day this week had reached by a moment of the shift. */
export function typicalAt(db: SiteDb, time: number) {
  const day = db.days.find((d) => !d.incidents.length && d.processed === db.typicalProcessed) ?? db.days[0];
  let best = day.series[0];
  for (const p of day.series) if (p.time <= time) best = p;
  return best.processed;
}
