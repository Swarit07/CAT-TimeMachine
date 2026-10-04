import { gradingBlocked, metrics } from './engine.ts';
import { decisionsLine, episodeOfRun, recall } from './episodes.ts';
import { cloneConfig, HISTORICAL_RAIN, rainLimits, requiresRestart, routingLabels, simClock, validateConfig } from './model.ts';
import type { Routing, SimConfig, SimState, SimTruck } from './model.ts';
import { findRoute, loaderIds, nodes, segmentById, segments } from './site.ts';
import type { NodeId, SegmentId } from './site.ts';
import type { StoredRun } from './storage.ts';
import { dayIn, explainDay, typicalAt, weekText } from './sitedb.ts';
import type { SiteDb } from './sitedb.ts';

/**
 * The site assistant: plain-language requests become the same recorded decisions the manual panels make, and
 * questions are answered from the live simulation and from memory. It runs in the browser with fixed rules, so every
 * reply can say exactly what it changed, and nothing typed here leaves the page.
 */

export type FocusTarget = { kind: 'node'; id: NodeId } | { kind: 'segment'; id: SegmentId } | { kind: 'truck'; id: string };
export type ManualTab = 'conditions' | 'machines' | 'memory';
export type Step =
  | { kind: 'apply'; config: SimConfig }
  | { kind: 'restart'; config: SimConfig }
  | { kind: 'grade'; segment: SegmentId }
  | { kind: 'note'; text: string }
  | { kind: 'focus'; target: FocusTarget }
  | { kind: 'overview' }
  | { kind: 'play' } | { kind: 'pause' }
  | { kind: 'speed'; value: number }
  | { kind: 'seek'; time: number }
  | { kind: 'live' }
  | { kind: 'save' } | { kind: 'handoff' } | { kind: 'examples' }
  | { kind: 'manual'; tab: ManualTab };

export interface Reply { text: string; steps: Step[]; suggestions?: string[]; data?: { kind: 'day'; date: string } }
export interface Context {
  /** The live edge of the current run. */
  live: SimState;
  /** What the scene is showing, which can be an earlier moment or a memory. */
  viewing: SimState;
  mode: 'live' | 'history' | 'memory';
  stored: StoredRun[];
  linkedId: string | null;
  /** Last recorded second of what is being viewed: the live edge, or the end of the memory being replayed. */
  edge?: number;
  /** The site database: the past week of shifts. */
  db?: SiteDb;
}

/** Roadblocks in the live run so far, paired with when they cleared. */
function todayBlocks(state: SimState) {
  const out: { road: string; protest: boolean; from: number; to: number | null }[] = [];
  for (const e of state.events) {
    const shut = e.title.match(/^(?:Protest sit-in blocks|Road closed:) (.+)$/), open = e.title.match(/^(?:Protest cleared: (.+) reopened|Road reopened: (.+))$/);
    if (shut) for (const road of shut[1].split(', ')) out.push({ road, protest: e.title.startsWith('Protest'), from: e.time, to: null });
    if (open) for (const road of (open[1] ?? open[2]).split(', ')) { const b = [...out].reverse().find((x) => x.road === road && x.to === null); if (b) b.to = e.time; }
  }
  return out;
}

function todayText(ctx: Context, db: SiteDb) {
  const s = ctx.live, m = metrics(s), clock = simClock(s.time, s.config);
  const usual = typicalAt(db, s.time);
  const pace = usual > 0 ? Math.round((m.processed / usual - 1) * 100) : 0;
  const blocks = todayBlocks(s);
  const head = `Today so far (${clock}): ${tonnes(m.processed)} processed; a typical day this week had ${tonnes(usual)} by now (${pace >= 0 ? '+' : ''}${pace}%).`;
  if (!blocks.length) return `${head} No roadblocks today.${pace < -10 ? ' The gap is from other causes: check weather, the narrow cut, and service in Manual → Machines.' : ''}`;
  const held = s.trucks.filter((t) => t.wait === 'no-route');
  const lines = blocks.map((b) => `• ${b.protest ? 'Protest sit-in' : 'Closure'} on ${b.road}: ${simClock(b.from, s.config)} to ${b.to === null ? 'now (still blocked)' : simClock(b.to, s.config)}, ${Math.round(((b.to ?? s.time) - b.from) / 60)} min`);
  const rain = s.config.rain[Math.min(s.config.rain.length - 1, Math.floor(s.time / 3600))];
  return `${head} Yes, ${blocks.length === 1 ? 'there was a roadblock' : `there were ${blocks.length} roadblocks`}:\n${lines.join('\n')}\n• Trucks held now: ${held.length ? held.map((t) => `${t.id} (${t.payload ? `${Math.round(t.payload)} t of ${t.material}` : 'empty'})`).join(', ') : 'none'}\n• Weather now: ${rain ? `rain ${rain} mm/hr` : 'dry'} (temperature isn’t modeled in the live run)\n${pace < 0 ? `Production is ${-pace}% behind a typical day, and the roadblock is the change from a normal shift.` : 'Production is keeping pace so far.'} (Simulated.)`;
}

export const STARTERS = [
  'Why was production down on Monday?',
  'Protesters are blocking the north pit access',
  'Close the narrow cut',
  'Zoom into the crusher',
  'How are we doing?',
  'What did we try last time it stormed?',
  'Make it a storm',
];

const SPEEDS = [1, 10, 30, 60, 120, 240];

const ROADS: [RegExp, SegmentId][] = [
  [/north (pit )?(access|road)|north access/, 'north-access'],
  [/west (face )?(access|road)|west access/, 'west-access'],
  [/ready( line)? spur|spur/, 'ready-line'],
  [/narrow cut|the cut\b|\bcut\b/, 'narrow-cut'],
  [/crusher (approach|road)/, 'crusher-approach'],
  [/south ring|ring south|south road/, 'ring-south'],
  [/east ring|ring east|east road/, 'ring-east'],
  [/waste (haul|road)|dump road/, 'waste-haul'],
];
const PLACES: [RegExp, NodeId][] = [
  [/north pit|north face|north loader|north excavator|\be-?01\b/, 'north'],
  [/west face|west pit|west loader|west excavator|\be-?02\b/, 'west'],
  [/ready line|service bay|workshop|ready area|parking/, 'ready'],
  [/pit junction/, 'pit-junction'],
  [/cut junction|top of the cut/, 'cut-top'],
  [/south bend/, 'south-bend'],
  [/crusher|plant|hopper|stockpile/, 'crusher'],
  [/waste dump|\bdump\b|waste pile|\bwaste\b/, 'waste'],
];
export const roadIn = (text: string): SegmentId | null => ROADS.find(([re]) => re.test(text))?.[1] ?? null;
export const placeIn = (text: string): NodeId | null => PLACES.find(([re]) => re.test(text))?.[1] ?? null;
const truckIn = (text: string, state: SimState) => {
  const m = text.match(/\b(?:t|truck)\s*-?\s*(\d{1,2})\b/i);
  if (!m) return null;
  const id = `T-${m[1].padStart(2, '0')}`;
  return state.trucks.some((t) => t.id === id) ? id : `missing:${id}`;
};

const tonnes = (n: number) => `${Math.round(n).toLocaleString('en-US')} t`;
const metres = (n: number) => `${Math.round(n).toLocaleString('en-US')} m`;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const list = (items: string[]) => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** Shortest open-road distance between two places, or null when the roads in use cannot connect them. */
export function openDistance(config: SimConfig, from: NodeId, to: NodeId) {
  const route = findRoute(from, to, config.roads, (seg) => config.roads[seg.id].length);
  if (!route) return null;
  return { metres: route.reduce((sum, leg) => sum + config.roads[leg.seg].length, 0), via: route.map((leg) => segmentById[leg.seg].label) };
}

/** What a road change does to the haul: each loading face's open route to the crusher and the dump, before and after. */
export function routeImpact(before: SimConfig, after: SimConfig): string[] {
  const lines: string[] = [];
  for (const face of loaderIds) {
    for (const dest of ['crusher', 'waste'] as const) {
      const a = openDistance(before, face, dest), b = openDistance(after, face, dest);
      const label = `${nodes[face].label} → ${dest === 'crusher' ? 'crusher' : 'waste dump'}`;
      if (!a && !b) continue;
      if (a && !b) lines.push(`${label}: cut off (was ${metres(a.metres)})`);
      else if (!a && b) lines.push(`${label}: reconnected, ${metres(b.metres)}`);
      else if (a && b && Math.round(a.metres) !== Math.round(b.metres)) lines.push(`${label}: ${metres(a.metres)} → ${metres(b.metres)} via ${list(b.via)}`);
    }
  }
  return lines;
}

function whereIs(t: SimTruck): { kind: 'segment'; id: SegmentId } | { kind: 'node'; id: NodeId } {
  if (t.route && t.route[t.leg] && (t.phase === 'hauling' || t.phase === 'returning')) return { kind: 'segment', id: t.route[t.leg].seg };
  return { kind: 'node', id: t.node };
}

const phaseText: Record<SimTruck['phase'], string> = {
  unassigned: 'parked, not yet assigned', returning: 'driving empty to its loading face', approaching: 'queued or spotting at the excavator', loading: 'being loaded',
  hauling: 'hauling a load', 'waiting-unload': 'waiting to tip', unloading: 'tipping', unavailable: 'out of service',
};

export interface SiteReport { title: string; rows: [string, string][]; trucks: string[]; alert?: string }

/** Live analytics for one place, from the simulated state at the moment being viewed. */
export function siteReport(state: SimState, target: FocusTarget): SiteReport {
  const m = metrics(state);
  if (target.kind === 'truck') {
    const t = state.trucks.find((x) => x.id === target.id);
    if (!t) return { title: target.id, rows: [['Status', 'Not in this fleet']], trucks: [] };
    const where = whereIs(t);
    return {
      title: `${t.id} · haul truck`,
      rows: [
        ['Doing', phaseText[t.phase]],
        ['Where', where.kind === 'segment' ? segmentById[where.id].label : nodes[where.id].label],
        ['Speed', `${Math.round(t.speed)} km/h`],
        ['Payload', t.payload ? tonnes(t.payload) : 'empty'],
        ['Loads delivered', `${t.cycles} · ${tonnes(t.tonnes)}`],
        ['Fuel used', `${Math.round(t.fuelUsed)} L`],
      ],
      trucks: [],
      alert: t.wait === 'no-route' ? 'No open road to its destination: waiting.' : undefined,
    };
  }
  if (target.kind === 'segment') {
    const id = target.id, seg = segmentById[id], road = state.roads[id], set = state.config.roads[id];
    const on = state.trucks.filter((t) => { const w = whereIs(t); return w.kind === 'segment' && w.id === id; });
    const protest = state.config.protests?.includes(id);
    return {
      title: seg.label,
      rows: [
        ['Status', protest ? 'Blocked by a protest sit-in' : set.open ? 'Open' : 'Closed'],
        ['Surface', `${set.surface}, ${set.speed} km/h limit, ${metres(set.length)}`],
        ['Wetness', pct(road.wetness)],
        ['Rutting', `${Math.round(road.condition)} / 100`],
        ['Loaded passes', String(road.loadedPasses)],
        ['Grader', road.grading ? `working until ${simClock(road.grading.until, state.config)}` : 'not here'],
      ],
      trucks: on.map((t) => `${t.id} ${phaseText[t.phase]}`),
      alert: protest ? 'Trucks are routed around the sit-in; any road it cuts off waits until it clears.' : road.softSpot ? 'Soft spot: loaded trucks slow to a crawl here.' : undefined,
    };
  }
  const id = target.id, here = state.trucks.filter((t) => t.node === id && !(t.phase === 'hauling' || t.phase === 'returning'));
  const trucks = here.map((t) => `${t.id} ${phaseText[t.phase]}`);
  if (id === 'north' || id === 'west') {
    const l = state.loaders[id];
    return {
      title: `${nodes[id].label} · excavator ${id === 'north' ? 'E-01' : 'E-02'}`,
      rows: [
        ['Loading', l.loading ? `${l.loading}, pass ${l.passes}` : 'waiting for a truck'],
        ['Excavator busy', `${Math.round(m.loaderBusy[id])}% of the shift`],
        ['Trucks assigned', String(state.trucks.filter((t) => t.assignment === id).length)],
        ['Queued here', String(state.trucks.filter((t) => t.phase === 'approaching' && t.assignment === id).length)],
        ['Ore left', tonnes(l.ore)],
        ['Waste left', tonnes(l.waste)],
      ],
      trucks,
      alert: l.exhausted ? 'This face has run out of material.' : undefined,
    };
  }
  if (id === 'crusher') {
    const queued = state.trucks.filter((t) => t.phase === 'waiting-unload' && t.destination === 'crusher').length;
    return {
      title: 'Primary crusher',
      rows: [
        ['Processed', `${tonnes(m.processed)} of ${tonnes(state.config.target)}`],
        ['Rate now', `${Math.round(m.processRate)} t/h`],
        ['Receiving buffer', `${tonnes(m.buffer)} of ${tonnes(state.config.bufferCapacity)}`],
        ['Crusher busy', `${Math.round(m.crusherBusy)}% of the shift`],
        ['Tipping', state.crusher.unloading ?? 'nobody'],
        ['Waiting to tip', String(queued)],
      ],
      trucks,
      alert: m.buffer < 1 && state.time > 600 ? 'The buffer is empty: the crusher is waiting for trucks.' : undefined,
    };
  }
  if (id === 'waste') {
    return {
      title: 'Waste dump',
      rows: [
        ['Waste received', tonnes(m.waste)],
        ['Tipping', state.wasteUnloading.length ? state.wasteUnloading.join(', ') : 'nobody'],
        ['Waiting to tip', String(state.trucks.filter((t) => t.phase === 'waiting-unload' && t.destination === 'waste').length)],
      ],
      trucks,
    };
  }
  if (id === 'ready') {
    return {
      title: 'Ready line & service bay',
      rows: [
        ['Out of service', String(state.trucks.filter((t) => t.phase === 'unavailable').length)],
        ['Parked', String(here.filter((t) => t.phase === 'unassigned').length)],
        ['Services done', String(state.trucks.filter((t) => t.service === 'done').length)],
      ],
      trucks,
    };
  }
  const roads = segments.filter((s) => s.from === id || s.to === id);
  return {
    title: nodes[id].label,
    rows: roads.map((s) => [s.label, state.config.protests?.includes(s.id) ? 'protest' : state.config.roads[s.id].open ? `open · ${pct(state.roads[s.id].wetness)} wet` : 'closed'] as [string, string]),
    trucks,
  };
}

function sayReport(r: SiteReport, target?: FocusTarget) {
  if (target?.kind === 'truck' && r.rows.length > 4) {
    const v = Object.fromEntries(r.rows);
    return `${target.id} is ${v.Doing} at ${v.Where}, ${v.Speed}, ${v.Payload === 'empty' ? 'empty' : `carrying ${v.Payload}`}. Delivered so far: ${v['Loads delivered']}.${r.alert ? ` ${r.alert}` : ''}`;
  }
  return `${r.title}: ${r.rows.slice(0, 4).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(' · ')}.${r.alert ? ` ${r.alert}` : ''}`;
}

function focusOf(text: string, state: SimState): FocusTarget | null {
  const truck = truckIn(text, state);
  if (truck && !truck.startsWith('missing:')) return { kind: 'truck', id: truck };
  const road = roadIn(text);
  if (road) return { kind: 'segment', id: road };
  const place = placeIn(text);
  return place ? { kind: 'node', id: place } : null;
}

function memoriesOfProtest(stored: StoredRun[], road: SegmentId) {
  const title = `Protest sit-in blocks ${segmentById[road].label}`;
  return stored.filter((run) => run.events.some((e) => e.title.startsWith(title)) && run.summary.status !== 'running').map((run) => ({ run, ep: episodeOfRun(run) })).sort((a, b) => b.ep.progress - a.ep.progress);
}

function change(ctx: Context, edit: (c: SimConfig) => void, describe: (before: SimConfig, after: SimConfig) => string, extra: Step[] = []): Reply {
  const before = ctx.live.config, next = cloneConfig(before);
  edit(next);
  let config: SimConfig;
  try { config = validateConfig(next); } catch (error) { return { text: error instanceof Error ? error.message : 'That change is not valid for this job.', steps: [] }; }
  if (ctx.live.status !== 'running' && !requiresRestart(before, config)) return { text: 'This shift has ended. Start a new run first, then I can change it.', steps: [], suggestions: ['Start a new run'] };
  const restart = requiresRestart(before, config);
  return { text: describe(before, config) + (restart ? ' That needs a new run, so I’m starting one with it.' : ''), steps: [restart ? { kind: 'restart', config } : { kind: 'apply', config }, ...extra] };
}

const help = `I can run the site for you. Try:
• “Protesters are blocking the north pit access” / “The protest has cleared”
• “Close the narrow cut”, “Reopen the cut”, “Send the grader to the waste road”
• “Route trucks to avoid the cut”, “Make it a storm”, “Rain 8 mm/hr”
• “Zoom into the crusher”, “Show me T-03”, “Zoom out”
• “How are we doing?”, “What did we try last time?”
• “Play”, “Pause”, “Speed 60x”, “Rewind to 9:30”, “Save this run”, “Shift handoff”
You can also attach a shift log (.txt) or a scenario (.json) with the paperclip.`;

const explain = `Cat Track simulates a quarry shift second by second: five haul trucks, two excavators, a crusher, and the haul roads, using published truck specs and recorded rainfall. Every change you make (here or in Manual) is recorded at its moment, so the shift can be replayed exactly, rewound, and branched.

Memory is the point: each saved shift keeps its conditions, what was tried, and how it ended. When today starts to look like a past shift (same weather, same road problem, same closures), I recall it and show what worked. Notes from your team, such as a Littlebird summary or a typed log, can be rebuilt into a replayable memory too. All values are simulated.`;

export function interpret(input: string, ctx: Context): Reply {
  const text = input.trim();
  const low = text.toLowerCase().replace(/[’']/g, "'");
  const state = ctx.live;
  if (!text) return { text: 'Type a request, or pick one below.', steps: [], suggestions: STARTERS };
  if (/^(help|\?|what can you do|commands|menu)\b/.test(low)) return { text: help, steps: [], suggestions: STARTERS };
  if (/how (does|do) (this|it|memory|the (sim|simulation|model))|what is (this|cat track)|explain|how .*memory/.test(low)) return { text: explain, steps: [], suggestions: ['What did we try last time?', 'How are we doing?'] };

  // Notes are someone's words: keep them as written, even when they mention a road or a decision.
  const noteMatch = text.match(/^(?:note|log|remember that)\s*[:\-–]?\s*(.+)$/i);
  if (noteMatch) {
    if (ctx.mode === 'history') return { text: 'Return to the live edge to pin a note to the shift.', steps: [{ kind: 'live' }] };
    return { text: `Pinned your note at ${simClock(ctx.viewing.time, ctx.viewing.config)}: “${noteMatch[1].slice(0, 400)}”`, steps: [{ kind: 'note', text: noteMatch[1] }] };
  }

  // Questions about past shifts and today are answered from the site database and the live run, never acted on.
  if (ctx.db) {
    const db = ctx.db;
    const asking = /^(was|were|why|what|when|did|how|which|tell|give|show|list|any|export|download|summar|explain|pull|get)\b/.test(low) || /\?\s*$/.test(text);
    const day = dayIn(low, db);
    if (day && (asking || /data|details|export|report/.test(low))) {
      return { text: explainDay(day, db), steps: [], data: { kind: 'day', date: day.date }, suggestions: ['Which days had roadblocks this week?', 'Was there a roadblock today?'] };
    }
    if (asking && /\btoday\b/.test(low) && /road ?block|protest|sit-?in|block|clos|production|down|slow|behind/.test(low)) return { text: todayText(ctx, db), steps: [], suggestions: ['Why was production down on Monday?', 'How are we doing?'] };
    if (asking && /this week|last week|past week|the week|database|which days|what days|all days|history of the site/.test(low)) {
      const worst = [...db.days].sort((a, b) => a.processed - b.processed)[0];
      return { text: `The past week in the site database (simulated):\n${weekText(db)}\nLowest day: ${worst.weekday}. Ask “why was production down on ${worst.weekday}?” for the data points.`, steps: [], suggestions: [`Why was production down on ${worst.weekday}?`, 'Why was production down on Friday?'] };
    }
    if (asking && /production (was |is )?(down|low)|why .*(down|low|short|behind)|roadblock/.test(low)) {
      if (todayBlocks(ctx.live).length) return { text: todayText(ctx, db), steps: [], suggestions: ['Why was production down on Monday?'] };
      const worst = [...db.days].sort((a, b) => a.processed - b.processed)[0];
      return { text: `No roadblock in today’s run. Across the past week, the lowest day was ${worst.weekday}.\n${explainDay(worst, db)}`, steps: [], data: { kind: 'day', date: worst.date }, suggestions: ['Which days had roadblocks this week?'] };
    }
  }

  const wantsChange = /protest|sit-?in|demonstrat|blockade|clos|shut|block|re-?open|grad(e|er|ing)|rout|avoid|rain|storm|weather|dry|sunny|service/.test(low);
  if (wantsChange && !/^(what|how|why|when|did|show|zoom)/.test(low) && ctx.mode !== 'live') {
    return { text: ctx.mode === 'memory' ? 'You’re replaying a memory. Return to the live run first, then I’ll make that change. (Or branch from this moment in Manual → Machines.)' : 'You’re looking at an earlier moment. Return to the live edge first, then I’ll make that change.', steps: [], suggestions: ['Back to live'] };
  }

  // Protest sit-ins close a road to traffic until they clear.
  if (/protest|sit-?in|demonstrat|blockade|picket/.test(low)) {
    const held = state.config.protests ?? [];
    if (/clear|\bend(ed|s)?\b|\bover\b|\bleft\b|leave|dispers|remove|lift|gone|moved? (off|on)|back open|reopen/.test(low)) {
      const road = roadIn(low);
      const ending = road ? held.filter((id) => id === road) : held;
      if (!ending.length) return { text: held.length ? `The sit-in is on ${list(held.map((id) => segmentById[id].label))}, not that road.` : 'There is no protest on site right now.', steps: [] };
      return change(ctx, (c) => { for (const id of ending) c.roads[id].open = true; c.protests = held.filter((id) => !ending.includes(id)); },
        (before, after) => {
          const impact = routeImpact(before, after);
          return `Protest cleared on ${list(ending.map((id) => segmentById[id].label))} at ${simClock(state.time, state.config)}. The road is open again and recorded in the shift's history.${impact.length ? ` Routes now: ${impact.join('; ')}.` : ''}`;
        });
    }
    const road = roadIn(low) ?? (placeIn(low) === 'north' ? 'north-access' : placeIn(low) === 'west' ? 'west-access' : placeIn(low) === 'crusher' ? 'crusher-approach' : placeIn(low) === 'waste' ? 'waste-haul' : null);
    if (!road) return { text: 'Which road are the protesters blocking?', steps: [], suggestions: ['Protesters are blocking the north pit access', 'Protest on the narrow cut', 'Protest on the crusher approach'] };
    if (held.includes(road)) return { text: `The sit-in on ${segmentById[road].label} is already in the simulation.`, steps: [{ kind: 'focus', target: { kind: 'segment', id: road } }] };
    const past = memoriesOfProtest(ctx.stored, road);
    return change(ctx, (c) => { c.roads[road].open = false; c.protests = [...held, road]; },
      (before, after) => {
        const impact = routeImpact(before, after);
        const recalled = past.length ? ` Memory: ${past.length} past shift${past.length > 1 ? 's' : ''} had a sit-in here; the best reached ${pct(past[0].ep.progress)} of target. Tried: ${decisionsLine(past[0].ep)}` : '';
        return `Simulating a protest sit-in on ${segmentById[road].label} from ${simClock(state.time, state.config)}. Protesters sit on the road once the trucks on it clear, and trucks re-route around it.${impact.length ? ` ${impact.join('; ')}.` : ' The haul routes are unchanged.'}${recalled} Say “the protest has cleared” when it ends.`;
      },
      [{ kind: 'focus', target: { kind: 'segment', id: road } }]);
  }

  // Road closures and reopenings, applied to the live run as recorded decisions.
  if (/\b(re-?open|open( up)?|unblock)\b/.test(low) && roadIn(low)) {
    const road = roadIn(low)!;
    if (state.config.roads[road].open) return { text: `${segmentById[road].label} is already open.`, steps: [] };
    return change(ctx, (c) => { c.roads[road].open = true; if (c.protests) c.protests = c.protests.filter((id) => id !== road); },
      (before, after) => { const impact = routeImpact(before, after); return `Reopened ${segmentById[road].label}.${impact.length ? ` ${impact.join('; ')}.` : ''}`; });
  }
  if (/\b(close|closed|shut|block|blocked|barricade)\b/.test(low) && roadIn(low)) {
    const road = roadIn(low)!;
    if (!state.config.roads[road].open) return { text: `${segmentById[road].label} is already closed.`, steps: [] };
    return change(ctx, (c) => { c.roads[road].open = false; },
      (before, after) => {
        const impact = routeImpact(before, after);
        return `Closed ${segmentById[road].label} at ${simClock(state.time, state.config)}. The simulation re-routes every truck from now on.${impact.length ? ` ${impact.join('; ')}.` : ' The haul routes are unchanged.'}`;
      }, [{ kind: 'focus', target: { kind: 'segment', id: road } }]);
  }

  if (/grad(e|er|ing)\b/.test(low)) {
    const road = roadIn(low) ?? (state.roads['narrow-cut'].softSpot ? 'narrow-cut' : null);
    if (!road) return { text: 'Which road should the grader work on?', steps: [], suggestions: ['Send the grader to the narrow cut', 'Grade the waste haul road'] };
    const blocked = gradingBlocked(state, road);
    if (blocked) return { text: blocked, steps: [] };
    return { text: `Sending the grader to ${segmentById[road].label}. Traffic slows there while it works, then the road holds up better.`, steps: [{ kind: 'grade', segment: road }, { kind: 'focus', target: { kind: 'segment', id: road } }] };
  }

  if (/rout(e|ing)|avoid the cut|go around/.test(low) && !/where|show|zoom/.test(low)) {
    const rule: Routing | null = /avoid|around/.test(low) ? 'avoid-cut' : /fast|quick/.test(low) ? 'fastest' : /short/.test(low) ? 'shortest' : null;
    if (!rule) return { text: `Routing is “${routingLabels[state.config.routing]}”. Choose shortest distance, fastest for conditions, or avoid the narrow cut.`, steps: [], suggestions: ['Route for fastest', 'Route to avoid the cut', 'Route by shortest distance'] };
    if (state.config.routing === rule) return { text: `Routing is already “${routingLabels[rule]}”.`, steps: [] };
    return change(ctx, (c) => { c.routing = rule; }, () => `Routing changed to “${routingLabels[rule]}” at ${simClock(state.time, state.config)}, recorded as a decision.`);
  }

  if (/storm|rain|weather|dry|sunny|clear skies/.test(low) && !/last time|before|similar|did we/.test(low)) {
    const hours = state.config.shiftHours;
    const rate = low.match(/(\d+(?:\.\d+)?)\s*mm/);
    if (/dry|sunny|clear skies|no rain|stop rain/.test(low)) return change(ctx, (c) => { c.rain = Array(hours).fill(0); c.weather = 'No rain'; c.issue = null; }, () => 'Dry weather for the whole shift.');
    if (rate) {
      const value = Math.min(rainLimits[1], Number(rate[1]));
      return change(ctx, (c) => { c.rain = Array(hours).fill(value); c.weather = `Assistant: steady ${value} mm/hr`; }, () => `Steady rain at ${value} mm/hr for the whole shift.`);
    }
    return change(ctx, (c) => { c.rain = Array.from({ length: hours }, (_, i) => HISTORICAL_RAIN.values[i] ?? 0); c.weather = HISTORICAL_RAIN.label; c.issue = { segment: 'narrow-cut', at: 150 }; c.name = 'Ridgeway Quarry · morning storm'; },
      () => `Loading the recorded July storm (${HISTORICAL_RAIN.values.join(' / ')} mm/hr by hour), with the clay cut softening at 9:30.`, [{ kind: 'play' }]);
  }

  const truckMention = truckIn(low, state);
  if (truckMention?.startsWith('missing:')) return { text: `${truckMention.slice(8)} isn’t in this fleet. Trucks here: ${state.trucks.map((t) => t.id).join(', ')}.`, steps: [] };

  if (/zoom out|whole site|overview|bird'?s? eye|everything/.test(low)) return { text: 'Showing the whole site.', steps: [{ kind: 'overview' }] };
  if (/zoom|pan|show|go to|focus|look at|take me|fly|where('s| is)|what'?s (happening|going on) (at|on|in)|analytics|status of|how('s| is) (the|t-?\d)/.test(low)) {
    const target = focusOf(low, ctx.viewing);
    if (target) {
      const report = siteReport(ctx.viewing, target);
      return { text: `${sayReport(report, target)} ${target.kind === 'truck' ? 'The camera is following it; its card updates live.' : 'Live analytics are pinned on the map; they update as the shift runs.'}`, steps: [{ kind: 'focus', target }] };
    }
    if (/zoom|pan|go to|focus|take me|fly/.test(low)) return { text: 'Where to? I know the north pit, west face, crusher, waste dump, ready line, the roads, and each truck.', steps: [], suggestions: ['Zoom into the crusher', 'Show me the north pit', 'Show me T-03', 'Zoom out'] };
  }

  if (/load (the )?example|example (history|memories)/.test(low)) return { text: 'Added the example storm history: the same storm run three ways. Ask “what did we try last time?” during a storm.', steps: [{ kind: 'examples' }] };
  if (/open memory|show memory|memory tab/.test(low)) return { text: 'Opening Manual → Memory.', steps: [{ kind: 'manual', tab: 'memory' }] };
  if (/new run|start over|restart|reset/.test(low)) return { text: 'Starting a fresh run with the current settings.', steps: [{ kind: 'restart', config: cloneConfig(state.config) }] };
  if (/last time|similar|before|history|memory|what (did|have) we (try|do)|past (shift|run)s?|remember/.test(low)) {
    const found = recall(state.config, ctx.stored, ctx.linkedId);
    if (!found.length) {
      const any = ctx.stored.filter((r) => r.summary.status !== 'running').length;
      return { text: any ? `None of the ${any} shifts in memory match today closely enough (same weather plus at least four of: road problem, cut, fleet, job). Save this run when it ends and it becomes the first.` : 'Memory is empty. Save runs as you go, or load the example storm history to see recall at work.', steps: [], suggestions: any ? ['Save this run'] : ['Load the example history'] };
    }
    const lines = found.slice(0, 3).map((r) => `• “${r.run.name}”: ${pct(r.episode.progress)} of target. Tried: ${decisionsLine(r.episode)}`);
    return { text: `Memory holds ${found.length} similar past shift${found.length > 1 ? 's' : ''}, best first:\n${lines.join('\n')}\nOpen Manual → Memory to replay or compare one.`, steps: [], suggestions: ['Open memory'] };
  }

  if (/how are we|status|on track|progress|doing|summary|kpi|numbers|report/.test(low)) {
    const m = metrics(state);
    const left = state.config.shiftHours * 3600 - state.time;
    const projected = m.processed + m.processRate * left / 3600;
    const closed = segments.filter((s) => !state.config.roads[s.id].open).map((s) => s.label + (state.config.protests?.includes(s.id) ? ' (protest)' : ''));
    const queues = [m.queue.loader && `${m.queue.loader} at the excavators`, m.queue.crusher && `${m.queue.crusher} at the crusher`, m.queue.road && `${m.queue.road} held on the road`, m.queue.blocked && `${m.queue.blocked} with no open route`].filter(Boolean) as string[];
    return {
      text: `At ${simClock(state.time, state.config)}: ${tonnes(m.processed)} processed of ${tonnes(state.config.target)} (${pct(m.progress)}), ${Math.round(m.processRate)} t/h over the last 10 minutes.${state.time > 900 && state.status === 'running' ? ` At this rate the shift ends near ${tonnes(Math.min(projected, 1e7))}, ${projected >= state.config.target ? 'on target' : `${tonnes(state.config.target - projected)} short`}.` : ''} ${m.moving} of ${state.trucks.length} trucks moving${queues.length ? `; waiting: ${queues.join(', ')}` : ''}.${closed.length ? ` Closed: ${closed.join(', ')}.` : ''} (Simulated.)`,
      steps: [], suggestions: ['Zoom into the crusher', 'What did we try last time?'],
    };
  }

  if (/^(play|start|go|resume|run)\b/.test(low)) return { text: 'Running the shift.', steps: [{ kind: 'play' }] };
  if (/^(pause|stop|hold|freeze)\b/.test(low)) return { text: 'Paused.', steps: [{ kind: 'pause' }] };
  const speed = low.match(/(\d+)\s*(x|×|times)/);
  if (speed || /faster|slower|speed/.test(low)) {
    const want = speed ? Number(speed[1]) : /slower/.test(low) ? 1 : 60;
    const value = SPEEDS.reduce((best, s) => Math.abs(s - want) < Math.abs(best - want) ? s : best, SPEEDS[0]);
    return { text: `Speed set to ${value}×.`, steps: [{ kind: 'speed', value }] };
  }
  const when = low.match(/(?:rewind|go back|jump|seek|back)\D*(\d{1,2})[:.](\d{2})\s*(am|pm)?/);
  if (when) {
    let h = Number(when[1]) % 24;
    if (when[3] === 'pm' && h < 12) h += 12;
    const shown = ctx.viewing.config, edge = ctx.edge ?? state.time, what = ctx.mode === 'memory' ? 'This memory' : 'The live run';
    const time = (h - shown.startHour) * 3600 + Number(when[2]) * 60;
    if (time < 0 || time > edge) return { text: `${what} covers ${simClock(0, shown)} to ${simClock(edge, shown)}. Pick a time in that range.`, steps: [] };
    return { text: `Rewound to ${simClock(time, shown)}. Nothing is lost: “Back to live” returns to the edge, or branch from here to try something else.`, steps: [{ kind: 'pause' }, { kind: 'seek', time }] };
  }
  if (/back to live|live edge|return to live/.test(low)) return { text: 'Back at the live edge.', steps: [{ kind: 'live' }] };
  if (/^save|save (this|the) (run|shift)|keep this/.test(low)) return { text: 'Saved this run to memory.', steps: [{ kind: 'save' }] };
  if (/hand-?off|handover|next shift/.test(low)) return { text: 'Here is the shift handoff, built from this run’s events, notes, and decisions.', steps: [{ kind: 'handoff' }] };

  const target = focusOf(low, ctx.viewing);
  if (target) return { text: sayReport(siteReport(ctx.viewing, target), target), steps: [{ kind: 'focus', target }] };
  return { text: 'I didn’t catch that. I can change the shift (closures, protests, rain, routing, the grader), move the camera, and answer from the simulation and memory.', steps: [], suggestions: ['Help', ...STARTERS.slice(0, 3)] };
}

/** The places a person can jump to with one click, in the order they sit along the haul. */
export const SITES: { label: string; target: FocusTarget }[] = [
  { label: 'North pit', target: { kind: 'node', id: 'north' } },
  { label: 'West face', target: { kind: 'node', id: 'west' } },
  { label: 'Ready line', target: { kind: 'node', id: 'ready' } },
  { label: 'Narrow cut', target: { kind: 'segment', id: 'narrow-cut' } },
  { label: 'Crusher', target: { kind: 'node', id: 'crusher' } },
  { label: 'Waste dump', target: { kind: 'node', id: 'waste' } },
];

/** One live figure and a tone for a site button: alert when the place is blocked, warn when trucks queue there. */
export function siteChip(state: SimState, target: FocusTarget): { metric: string; tone: 'ok' | 'warn' | 'alert' } {
  const held = (seg: SegmentId) => state.config.protests?.includes(seg) ? 'protest' : !state.config.roads[seg].open ? 'closed' : null;
  if (target.kind === 'segment') {
    const block = held(target.id), road = state.roads[target.id];
    if (block) return { metric: block, tone: 'alert' };
    return { metric: road.softSpot ? 'soft spot' : `${Math.round(road.wetness * 100)}% wet`, tone: road.softSpot || road.wetness > 0.5 ? 'warn' : 'ok' };
  }
  if (target.kind === 'truck') return { metric: '', tone: 'ok' };
  const id = target.id;
  if (id === 'north' || id === 'west') {
    const access = id === 'north' ? 'north-access' : 'west-access';
    const block = held(access);
    if (block) return { metric: `access ${block}`, tone: 'alert' };
    const queued = state.trucks.filter((t) => t.phase === 'approaching' && t.assignment === id).length;
    const loading = state.loaders[id].loading;
    return { metric: loading ? `loading ${loading}` : queued ? `${queued} waiting` : 'idle', tone: queued > 1 ? 'warn' : 'ok' };
  }
  if (id === 'crusher') {
    const m = metrics(state), block = held('crusher-approach');
    return { metric: `${Math.round(m.processRate)} t/h${block ? ` · approach ${block}` : ''}`, tone: block ? 'alert' : state.time > 900 && m.buffer < 1 ? 'warn' : 'ok' };
  }
  if (id === 'waste') return { metric: `${Math.round(state.wasteReceived).toLocaleString('en-US')} t`, tone: held('waste-haul') ? 'alert' : 'ok' };
  if (id === 'ready') {
    const out = state.trucks.filter((t) => t.phase === 'unavailable').length;
    return { metric: out ? `${out} in service` : 'all trucks out', tone: 'ok' };
  }
  return { metric: '', tone: 'ok' };
}
