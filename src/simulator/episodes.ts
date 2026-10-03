import { clip } from './engine.ts';
import { cloneConfig, duration, presets, rainTotal, routingLabels, shiftSeconds, simClock } from './model.ts';
import type { SimConfig, SimEvent, SimState } from './model.ts';
import { replay } from './recording.ts';
import type { Action } from './recording.ts';
import { segmentById } from './site.ts';
import { encodeRun, summarize } from './storage.ts';
import type { RunSummary, StoredRun } from './storage.ts';

/** One moment in a shift, at its simulated clock time. */
export interface Moment { time: number; clock: string; text: string }

/**
 * A shift as a superintendent would recount it: the situation, what happened, what was seen, what was decided, how it
 * ended, and what the record cannot say. Derived only from the run's own settings, event log, and summary.
 */
export interface Episode {
  situation: string[];
  happened: Moment[];
  observations: Moment[];
  decisions: Moment[];
  outcome: string;
  /** Share of the processed target reached, 0 to 1. */
  progress: number;
  limitations: string[];
}

const moment = (config: SimConfig, e: SimEvent, text = `${e.title}${e.detail ? `: ${e.detail}` : ''}`): Moment => ({ time: e.time, clock: simClock(e.time, config), text: clip(text, 220) });
/** What was decided, in a few words: the change itself for a changed setting, the title otherwise. */
const decision = (e: SimEvent) => e.title === 'Operating decision changed' ? e.detail : e.title;
/** Repeats of the same notice (a queue noted every few minutes) are told once, with how often and until when. */
function collapse(config: SimConfig, events: SimEvent[]): Moment[] {
  const out: { first: SimEvent; last: SimEvent; count: number }[] = [];
  for (const e of events) {
    const open = out.find((o) => o.first.title === e.title);
    if (open) { open.last = e; open.count += 1; } else out.push({ first: e, last: e, count: 1 });
  }
  return out.sort((a, b) => a.first.time - b.first.time).map(({ first, last, count }) => moment(config, first, count > 1 ? `${first.title} (${count} times, last at ${simClock(last.time, config)}): ${first.detail}` : undefined));
}
/** Events worth retelling at handoff: weather and road conditions, queues, stalls, blocked routes, and the job's milestones. */
const notable = (e: SimEvent) => e.kind === 'environment' || (e.kind === 'operation' && /queue|stalled|No open route|buffer full|exhausted|Shift ended|target reached|Grading finished|due for service/i.test(e.title));

export function situationOf(config: SimConfig): string[] {
  const rain = rainTotal(config.rain);
  const models = [...new Set(config.trucks.map((t) => t.model))].map((m) => `Cat ${m}`).join(' and ');
  return [
    `Job: ${config.target.toLocaleString()} t through the crusher in ${config.shiftHours} h from ${simClock(0, config)}.`,
    `Fleet: ${config.trucks.length} trucks (${models}).`,
    `Weather: ${rain ? `${Number(rain.toFixed(1))} mm of rain over the shift (${config.weather})` : 'dry'}.`,
    `Road problem: ${config.issue ? `soft spot on ${segmentById[config.issue.segment].label} from ${simClock(config.issue.at * 60, config)}` : 'none scheduled'}.`,
    `Narrow cut ${config.roads['narrow-cut'].open ? 'open' : 'closed'} at the start; routing rule: ${routingLabels[config.routing].toLowerCase()}.`,
  ];
}

export function outcomeText(summary: RunSummary, config: SimConfig) {
  const reached = `${Math.round(summary.processed).toLocaleString()} of ${summary.target.toLocaleString()} t processed`;
  if (summary.status === 'complete') return `Target met at ${simClock(summary.duration, config)} (${reached}).`;
  if (summary.status === 'deadline') return `Shift ended at ${Math.round(summary.processed / summary.target * 100)}% of target (${reached}).`;
  if (summary.status === 'exhausted') return `Material ran out at ${simClock(summary.duration, config)} (${reached}).`;
  return `In progress at ${simClock(summary.duration, config)}, +${duration(summary.duration)} (${reached}).`;
}

/** The episode of a run from its starting settings, event log, and summary. Works for memories from any engine version. */
export function episodeOf(config: SimConfig, events: SimEvent[], summary: RunSummary): Episode {
  return {
    situation: situationOf(config),
    happened: collapse(config, events.filter(notable)),
    observations: events.filter((e) => e.kind === 'note').map((e) => moment(config, e, e.detail)),
    decisions: events.filter((e) => e.kind === 'intervention' && e.title !== 'Scenario renamed').map((e) => moment(config, e, decision(e))),
    outcome: outcomeText(summary, config),
    progress: Math.min(1, summary.processed / summary.target),
    limitations: [
      'Simulated with an operating model and stated assumptions; not observed site telemetry.',
      'Events are listed in order. The order alone does not show what caused what.',
    ],
  };
}
export const episodeOfRun = (run: StoredRun) => episodeOf(run.config, run.events, run.summary);
export const episodeOfState = (state: SimState, start: SimConfig) => episodeOf(start, state.events, summarize(state));

/** One inspectable reason a past shift is, or is not, like this one. */
export interface Signal { key: 'weather' | 'problem' | 'cut' | 'fleet' | 'job'; label: string; matched: boolean }

/**
 * How a past shift's starting conditions compare with the conditions here: five visible rules, no learned model or
 * score. Weather matches when both are dry, or both wet within 5 mm over the shift; the road problem when both have
 * none or the same road's soft spot; the narrow cut when it is open (or closed) in both; the fleet within one truck;
 * the job when the target and shift length are the same.
 */
export function signals(here: SimConfig, past: SimConfig): Signal[] {
  const a = rainTotal(here.rain), b = rainTotal(past.rain);
  return [
    { key: 'weather', label: b ? `Rain ${Number(b.toFixed(1))} mm` : 'Dry', matched: (a === 0) === (b === 0) && Math.abs(a - b) <= 5 },
    { key: 'problem', label: past.issue ? `Soft spot on ${segmentById[past.issue.segment].label}` : 'No road problem', matched: (here.issue?.segment ?? null) === (past.issue?.segment ?? null) },
    { key: 'cut', label: `Cut ${past.roads['narrow-cut'].open ? 'open' : 'closed'}`, matched: here.roads['narrow-cut'].open === past.roads['narrow-cut'].open },
    { key: 'fleet', label: `${past.trucks.length} trucks`, matched: Math.abs(here.trucks.length - past.trucks.length) <= 1 },
    { key: 'job', label: `${past.target.toLocaleString()} t in ${past.shiftHours} h`, matched: here.target === past.target && here.shiftHours === past.shiftHours },
  ];
}

/** A past shift is similar when its weather matches and at least four of the five rules do. */
export const isSimilar = (s: Signal[]) => s.find((x) => x.key === 'weather')!.matched && s.filter((x) => x.matched).length >= 4;

export interface Recalled { run: StoredRun; signals: Signal[]; episode: Episode }

/** Saved shifts similar to `here`, most similar first, then by how much of their target they processed. */
export function recall(here: SimConfig, stored: StoredRun[], exclude: string | null = null): Recalled[] {
  return stored
    .filter((run) => run.id !== exclude && run.summary.status !== 'running')
    .map((run) => ({ run, signals: signals(here, run.config), episode: episodeOfRun(run) }))
    .filter((r) => isSimilar(r.signals))
    .sort((a, b) => b.signals.filter((s) => s.matched).length - a.signals.filter((s) => s.matched).length || b.episode.progress - a.episode.progress);
}

/** A one-line summary of what a past shift tried, for the recall card. */
export function decisionsLine(ep: Episode) {
  if (!ep.decisions.length) return 'No decisions recorded: the shift ran as planned.';
  return ep.decisions.map((d) => `${d.clock} ${d.text}`).join(' · ');
}

/** Plain-text shift handoff: what the next superintendent needs, in the order it happened. */
export function handoffText(name: string, state: SimState, start: SimConfig) {
  const ep = episodeOfState(state, start);
  const list = (items: Moment[], none: string) => items.length ? items.map((m) => `- ${m.clock}  ${m.text}`) : [`- ${none}`];
  return [
    `SHIFT HANDOFF: ${name}`,
    `As of ${simClock(state.time, start)} (+${duration(state.time)}). Simulated run, not site telemetry.`,
    '',
    'SITUATION', ...ep.situation.map((s) => `- ${s}`),
    '',
    'WHAT HAPPENED, IN ORDER', ...list(ep.happened, 'Nothing notable recorded.'),
    '',
    'OBSERVATIONS', ...list(ep.observations, 'No notes pinned.'),
    '',
    'DECISIONS', ...list(ep.decisions, 'None: the shift ran as planned.'),
    '',
    'OUTCOME', `- ${ep.outcome}`,
    '',
    'LIMITS OF THIS RECORD', ...ep.limitations.map((s) => `- ${s}`),
  ].join('\n');
}

/**
 * A small example site history: the morning storm three ways, each with a superintendent's note. Generated by the
 * engine like any run, so each replays exactly; named as examples so they are never mistaken for a real site's past.
 */
export function exampleHistory(savedAt = new Date().toISOString()): StoredRun[] {
  const storm = cloneConfig(presets.find((p) => p.id === 'wet')!.config);
  const note = (at: number, text: string): Action => ({ kind: 'note', at, pinned: at, text });
  const shifts: { id: string; name: string; actions: Action[] }[] = [
    { id: 'example-storm-as-planned', name: 'Example · storm, ran as planned', actions: [note(9000, 'Cut queue building since the rain picked up. Loaded trucks crawling on the wet clay.')] },
    { id: 'example-storm-fastest', name: 'Example · storm, fastest routing at 8:30', actions: [note(5400, 'Rain picking up. Switching to fastest routing to keep loaded trucks off the clay cut.'), { kind: 'config', at: 5400, config: { ...storm, routing: 'fastest' } }] },
    { id: 'example-storm-graded', name: 'Example · storm, graded the cut at 9:40', actions: [note(9600, 'Soft spot on the cut since 9:30. Sending the grader.'), { kind: 'grade', at: 9600, segment: 'narrow-cut' }] },
  ];
  return shifts.map((s) => encodeRun(replay(storm, s.actions, shiftSeconds(storm)), s.name, s.id, savedAt));
}
