import { cloneConfig, defaultConfig, rainLimits, shiftSeconds, validateConfig } from './model.ts';
import type { Routing, SimConfig } from './model.ts';
import { recordAction, recordStep, startRecording } from './recording.ts';
import type { Action } from './recording.ts';
import { segmentById } from './site.ts';
import type { SegmentId } from './site.ts';
import { encodeRun } from './storage.ts';
import type { StoredRun } from './storage.ts';

/**
 * Reconstruct a shift from a plain-text log of what happened: one event per line, starting with its clock time. A
 * superintendent can ask a work-memory assistant such as Littlebird, which already holds the day's meetings, radio
 * notes, and messages, to write the log with `LOG_PROMPT`, then paste it here. Cat Track never connects to that
 * assistant or any account: it reads only the pasted text, deterministically, and says what each line became.
 */

export const LOG_PROMPT = `From today's meetings, radio notes, and messages about the quarry shift, list what happened as one line per event, each starting with its clock time (for example "8:30 AM"). Use only these kinds of events, worded like this:
- rain 5 mm/hr (the rate for that hour)
- soft spot on <road>
- routing changed to fastest | shortest | avoid the cut
- grader sent to <road>
- closed <road> / reopened <road>
- protesters blocking <road> / protest cleared on <road>
- T-04 service at 9:00 AM for 45 min, or T-04 service postponed to 10:30 AM
- note: <what someone observed or decided, in their words>
Roads: north pit access, west face access, ready line spur, narrow cut, crusher approach, south ring road, east ring road, waste haul road.
Include only what was actually said or recorded. Do not guess times or add events.`;

export const EXAMPLE_LOG = `Shift log, Ridgeway Quarry, day shift
7:00 AM shift start
8:00 AM rain 5.1 mm/hr
8:20 AM note: Cut queue building, loaded trucks slow on the wet clay
8:30 AM routing changed to fastest
9:00 AM rain 7.1 mm/hr
9:30 AM soft spot on narrow cut
9:40 AM grader sent to narrow cut
10:00 AM rain 0.3 mm/hr
10:05 AM note: Cut graded and draining; keep fastest routing for the rest of the shift`;

const ROADS: [RegExp, SegmentId][] = [
  [/north (pit )?access|north road/, 'north-access'],
  [/west (face )?access|west road/, 'west-access'],
  [/ready( line)?( spur)?|spur/, 'ready-line'],
  [/narrow cut|the cut\b|\bcut\b/, 'narrow-cut'],
  [/crusher approach/, 'crusher-approach'],
  [/south ring|ring south|ring road south/, 'ring-south'],
  [/east ring|ring east|ring road east/, 'ring-east'],
  [/waste haul|waste road|dump road/, 'waste-haul'],
];
const roadIn = (text: string) => ROADS.find(([re]) => re.test(text))?.[1] ?? null;

/** Clock time at the start of a line, as seconds after the shift starts. */
function timeOf(line: string, config: SimConfig): { at: number; rest: string } | null {
  const m = line.match(/^\s*(?:[-*•]\s*)?(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?\s*[-–—:]?\s*(.*)$/i);
  if (!m) return null;
  let h = Number(m[1]) % 24;
  const min = Number(m[2]);
  if (min > 59) return null;
  const ampm = m[3]?.toLowerCase().replace(/\./g, '');
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  return { at: (h - config.startHour) * 3600 + min * 60, rest: m[4].trim() };
}

export interface LogLine { line: string; became: string; ok: boolean }
export interface ShiftLog { config: SimConfig; actions: Action[]; lines: LogLine[]; events: number }

/** A name for the reconstructed shift: the log's first line without a clock time, if it has one. */
export function logTitle(text: string) {
  const first = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^\s*(?:[-*•]\s*)?\d{1,2}[:.]\d{2}/.test(l));
  return `Reconstructed · ${(first ?? 'shift from notes').replace(/^shift log[,:\s-]*/i, '') || 'shift from notes'}`.slice(0, 70);
}

/** Read a pasted shift log against a starting scenario (the default job unless given). Never throws on bad lines. */
export function parseShiftLog(text: string, base: SimConfig = defaultConfig): ShiftLog {
  const config = cloneConfig(base);
  config.rain = Array(config.shiftHours).fill(0);
  config.issue = null;
  config.weather = 'From a pasted shift log';
  const end = shiftSeconds(config);
  const lines: LogLine[] = [];
  const timed: { at: number; apply: (c: SimConfig) => SimConfig | null; action?: Action }[] = [];
  const change = (at: number, edit: (c: SimConfig) => void) => timed.push({ at, apply: (c) => { const next = cloneConfig(c); edit(next); return next; } });

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const t = timeOf(line, config);
    if (!t) { lines.push({ line, became: 'No clock time at the start: skipped', ok: false }); continue; }
    const at = Math.round(t.at);
    if (at < 0 || at > end) { lines.push({ line, became: 'Outside the shift: skipped', ok: false }); continue; }
    const rest = t.rest, low = rest.toLowerCase();
    const road = roadIn(low);
    let m: RegExpMatchArray | null;
    if (/^shift (start|begins|started)/.test(low)) { lines.push({ line, became: 'Shift start', ok: true }); continue; }
    // A note is someone's words, kept as written even when it mentions a road or a decision.
    if (/^note\s*[:\-–]/i.test(rest)) {
      const text = rest.replace(/^note\s*[:\-–]\s*/i, '').trim().slice(0, 400);
      if (text) { timed.push({ at, apply: () => null, action: { kind: 'note', at, pinned: at, text } }); lines.push({ line, became: 'Note pinned at this moment', ok: true }); }
      continue;
    }
    if ((m = low.match(/rain[^0-9]*(\d+(?:\.\d+)?)\s*mm/))) {
      const hour = Math.floor(at / 3600);
      const rate = Math.min(rainLimits[1], Number(m[1]));
      if (hour < config.rain.length) { config.rain[hour] = rate; lines.push({ line, became: `Rain ${rate} mm/hr for hour ${hour + 1} of the shift`, ok: true }); }
      else lines.push({ line, became: 'Rain after the shift: skipped', ok: false });
      continue;
    }
    if (/soft spot|soft patch|pumping|rutted badly/.test(low) && road) {
      if (config.issue) { lines.push({ line, became: 'A second road problem: only the first is modeled', ok: false }); continue; }
      config.issue = { segment: road, at: Math.round(at / 60) };
      lines.push({ line, became: `Soft spot on ${segmentById[road].label}`, ok: true });
      continue;
    }
    if (/routing|route (all|trucks)|reroute/.test(low)) {
      const rule: Routing | null = /avoid/.test(low) ? 'avoid-cut' : /fast/.test(low) ? 'fastest' : /short/.test(low) ? 'shortest' : null;
      if (!rule) { lines.push({ line, became: 'Routing change without a rule: skipped', ok: false }); continue; }
      change(at, (c) => { c.routing = rule; });
      lines.push({ line, became: `Decision: routing → ${rule === 'avoid-cut' ? 'avoid the narrow cut' : rule === 'fastest' ? 'fastest for conditions' : 'shortest distance'}`, ok: true });
      continue;
    }
    if (/grad(er|ing|ed|e)\b/.test(low) && road) {
      timed.push({ at, apply: () => null, action: { kind: 'grade', at, segment: road } });
      lines.push({ line, became: `Decision: grade ${segmentById[road].label}`, ok: true });
      continue;
    }
    if (/protest|sit-?in|demonstrat|blockade|blocking/.test(low) && road) {
      if (/clear|ended|end\b|left|dispers|over\b|lifted|moved off/.test(low)) {
        change(at, (c) => { c.roads[road].open = true; c.protests = (c.protests ?? []).filter((id) => id !== road); });
        lines.push({ line, became: `Protest cleared: ${segmentById[road].label} reopened`, ok: true });
      } else {
        change(at, (c) => { c.roads[road].open = false; c.protests = [...(c.protests ?? []).filter((id) => id !== road), road]; });
        lines.push({ line, became: `Protest sit-in blocks ${segmentById[road].label}`, ok: true });
      }
      continue;
    }
    if (/\b(re-?opened|reopen)\b/.test(low) && road) { change(at, (c) => { c.roads[road].open = true; }); lines.push({ line, became: `Decision: reopen ${segmentById[road].label}`, ok: true }); continue; }
    if (/\b(closed|close|shut)\b/.test(low) && road) { change(at, (c) => { c.roads[road].open = false; }); lines.push({ line, became: `Decision: close ${segmentById[road].label}`, ok: true }); continue; }
    if ((m = rest.match(/\b(T-?\d{1,2})\b/i)) && /service/.test(low)) {
      const id = `T-${m[1].replace(/\D/g, '').padStart(2, '0')}`;
      const index = config.trucks.findIndex((x) => x.id === id);
      const when = low.match(/(?:at|to)\s+(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?/);
      if (index < 0 || !when) { lines.push({ line, became: index < 0 ? `${id} is not in this fleet: skipped` : 'Service without a time: skipped', ok: false }); continue; }
      const svc = timeOf(`${when[1]}:${when[2]} ${when[3] ?? ''}`, config)!;
      const minutes = Math.max(0, Math.round(svc.at / 60));
      const length = Number(low.match(/(\d+)\s*min/)?.[1] ?? config.trucks[index].serviceMinutes);
      if (/postpon|moved|delay|resched/.test(low)) { change(at, (c) => { c.trucks[index].serviceAt = minutes; }); lines.push({ line, became: `Decision: ${id} service moved to ${when[1]}:${when[2]}`, ok: true }); }
      else { config.trucks[index].serviceAt = minutes; config.trucks[index].serviceMinutes = length; lines.push({ line, became: `${id} scheduled for service`, ok: true }); }
      continue;
    }
    const note = rest.replace(/^note\s*[:\-–]\s*/i, '').trim();
    if (note) { timed.push({ at, apply: () => null, action: { kind: 'note', at, pinned: at, text: note.slice(0, 400) } }); lines.push({ line, became: 'Note pinned at this moment', ok: true }); }
  }

  // Decisions become recorded actions at their moments, applied in order to the settings in effect then.
  const actions: Action[] = [];
  const valid = validateConfig(config);
  let live = cloneConfig(valid);
  for (const step of [...timed].sort((a, b) => a.at - b.at)) {
    if (step.action) { actions.push(step.action); continue; }
    const next = step.apply(live);
    if (next) { live = validateConfig(next); actions.push({ kind: 'config', at: step.at, config: cloneConfig(live) }); }
  }
  return { config: valid, actions, lines, events: lines.filter((l) => l.ok).length };
}

/**
 * Simulate the logged shift to its end and keep it as a memory. A logged decision the model cannot carry out at that
 * moment (sending the grader to a road already in good condition) is left out and reported, so the memory still
 * replays exactly from what it kept.
 */
export function reconstructShift(log: ShiftLog, name: string, savedAt = new Date().toISOString()): { run: StoredRun; skipped: string[] } {
  const named = { ...log.config, name: name.slice(0, 70) };
  const ordered = log.actions.map((a) => a.kind === 'config' ? { ...a, config: { ...a.config, name: named.name } } : a).sort((a, b) => a.at - b.at);
  const rec = startRecording(named), skipped: string[] = [];
  const apply = (a: Action) => { try { recordAction(rec, a); } catch (error) { skipped.push(error instanceof Error ? error.message : 'A logged decision could not be applied.'); } };
  let next = 0;
  while (next < ordered.length && ordered[next].at <= 0) apply(ordered[next++]);
  while (rec.end.status === 'running' && rec.end.time < shiftSeconds(named)) {
    recordStep(rec);
    while (next < ordered.length && ordered[next].at <= rec.end.time) apply(ordered[next++]);
  }
  while (next < ordered.length) apply(ordered[next++]);
  return { run: encodeRun(rec, name, `reconstructed-${Date.parse(savedAt).toString(36)}`, savedAt), skipped };
}

export const EXAMPLE_PROTEST_LOG = `Shift log, Ridgeway Quarry, protest morning
7:00 AM shift start
7:40 AM protesters blocking north pit access
7:45 AM note: About 30 people sitting across the north access road; security on site, crews told to keep clear
8:10 AM routing changed to fastest
9:15 AM protest cleared on north pit access
9:20 AM note: North access reopened after the group left; trucks back on both faces`;
