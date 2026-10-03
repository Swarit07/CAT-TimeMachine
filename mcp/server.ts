// Cat Track MCP server: lets any MCP client (Claude Desktop, Claude Code, an agent) query the site database (the
// past week of simulated shifts, their roadblocks and data points) and the exact simulated state at any second.
// Stdio transport, JSON-RPC 2.0, no dependencies. Run: node --experimental-strip-types mcp/server.ts
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { simClock } from '../src/simulator/model.ts';
import { stateAt } from '../src/simulator/recording.ts';
import type { Recording } from '../src/simulator/recording.ts';
import { parseShiftLog, reconstructShift } from '../src/simulator/shiftlog.ts';
import { dayIn, explainDay, incidentRows, weekText } from '../src/simulator/sitedb.ts';
import type { DayRecord, SiteDb } from '../src/simulator/sitedb.ts';
import { nodes, segmentById, segments } from '../src/simulator/site.ts';
import { decodeRun } from '../src/simulator/storage.ts';

const db = JSON.parse(readFileSync(new URL('../src/data/siteHistory.json', import.meta.url), 'utf8')) as SiteDb;
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

type Json = Record<string, unknown>;
const send = (message: Json) => process.stdout.write(`${JSON.stringify(message)}\n`);

function findDay(value: unknown): DayRecord {
  const text = String(value ?? '').trim();
  const day = db.days.find((d) => d.date === text) ?? dayIn(text, db);
  if (!day) throw new Error(`No day “${text}” in the database. Days: ${db.days.map((d) => `${d.date} (${d.weekday})`).join(', ')}.`);
  return day;
}
function seconds(clock: unknown) {
  const m = String(clock ?? '').match(/^\s*(\d{1,2})[:.](\d{2})\s*(am|pm)?\s*$/i);
  if (!m) throw new Error(`Times look like “8:30 AM”; got “${clock}”.`);
  let h = Number(m[1]) % 24;
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12;
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0;
  return (h - 7) * 3600 + Number(m[2]) * 60;
}
const recordings = new Map<string, Recording>();
function recordingOf(day: DayRecord) {
  if (!recordings.has(day.date)) recordings.set(day.date, decodeRun(reconstructShift(parseShiftLog(day.log), `${day.weekday} ${day.date}`, `${day.date}T16:00:00.000Z`).run).recording);
  return recordings.get(day.date)!;
}

const dateArg = { type: 'string', description: 'A date (2026-09-28) or weekday (Monday) from the database.' };
const tools = [
  { name: 'list_days', title: 'List days', description: 'The past week of shifts in the site database: production, % of target, roadblocks, and weather for each day.', inputSchema: { type: 'object', properties: {} } },
  { name: 'explain_production', title: 'Explain a day’s production', description: 'Why a day’s production was what it was: how far it was down (in the model, against the same day re-simulated without the roadblocks), and the data points at each roadblock: location, duration, weather, reason for the protest, trucks held with their loads, crusher rate.', inputSchema: { type: 'object', properties: { date: dateArg }, required: ['date'] } },
  { name: 'find_roadblocks', title: 'Find roadblocks', description: 'Every protest roadblock in the database with its data points, optionally for one road (e.g. "North pit access") or one day.', inputSchema: { type: 'object', properties: { road: { type: 'string' }, date: dateArg, format: { type: 'string', enum: ['json', 'csv'], description: 'json (default) or csv rows' } } } },
  { name: 'get_day', title: 'Get a day', description: 'The full record of one day: summary, weather by hour, roadblocks, decisions, notes, event log, production every 5 minutes, and the shift log it was rebuilt from.', inputSchema: { type: 'object', properties: { date: dateArg }, required: ['date'] } },
  { name: 'get_timeline', title: 'Get a timeline window', description: 'Events and production between two clock times on one day, e.g. from "8:00 AM" to "9:30 AM".', inputSchema: { type: 'object', properties: { date: dateArg, from: { type: 'string' }, to: { type: 'string' } }, required: ['date'] } },
  { name: 'get_snapshot', title: 'Site state at a moment', description: 'The exact simulated state of the site at one second of a day: every truck (task, place, load, speed, why it is waiting), the crusher, and each road (open, protest, wetness, rutting). The day is re-simulated deterministically.', inputSchema: { type: 'object', properties: { date: dateArg, time: { type: 'string', description: 'Clock time, e.g. "8:30 AM"' } }, required: ['date', 'time'] } },
];

function callTool(name: string, args: Json): { text: string; data?: Json } {
  switch (name) {
    case 'list_days':
      return { text: `${weekText(db)}\n${db.disclosure}`, data: { disclosure: db.disclosure, typicalProcessed: db.typicalProcessed, days: db.days.map((d) => ({ date: d.date, weekday: d.weekday, processed: d.processed, target: d.target, pctOfTarget: d.pctOfTarget, downPctInModel: d.downPctInModel, roadblocks: d.incidents.length, sky: d.weather.map((w) => w.sky), rainMmHr: d.weather.map((w) => w.rainMmHr) })) } };
    case 'explain_production': {
      const day = findDay(args.date);
      return { text: explainDay(day, db), data: { date: day.date, processed: day.processed, target: day.target, downPctInModel: day.downPctInModel, withoutIncidents: day.withoutIncidents, incidents: day.incidents } };
    }
    case 'find_roadblocks': {
      const days = args.date ? [findDay(args.date)] : db.days;
      const road = String(args.road ?? '').toLowerCase();
      const rows = days.flatMap((d) => d.incidents.filter((i) => !road || i.roadLabel.toLowerCase().includes(road)).map((i) => ({ date: d.date, weekday: d.weekday, ...i })));
      if (args.format === 'csv') return { text: days.map((d) => incidentRows({ ...d, incidents: d.incidents.filter((i) => !road || i.roadLabel.toLowerCase().includes(road)) })).map((csv, n) => n ? csv.split('\n').slice(1).join('\n') : csv).filter(Boolean).join('\n') };
      return { text: JSON.stringify(rows, null, 1), data: { roadblocks: rows } };
    }
    case 'get_day': { const day = findDay(args.date); return { text: JSON.stringify(day, null, 1), data: day as unknown as Json }; }
    case 'get_timeline': {
      const day = findDay(args.date);
      const from = args.from ? seconds(args.from) : 0, to = args.to ? seconds(args.to) : Infinity;
      const inWindow = (clock: string) => { const s = seconds(clock); return s >= from && s <= to; };
      const data = { date: day.date, from: args.from ?? 'shift start', to: args.to ?? 'shift end', events: day.events.filter((e) => inWindow(e.clock)), production: day.series.filter((p) => p.time >= from && p.time <= to) };
      return { text: JSON.stringify(data, null, 1), data };
    }
    case 'get_snapshot': {
      const day = findDay(args.date);
      const time = seconds(args.time);
      const rec = recordingOf(day);
      if (time < 0 || time > rec.end.time) throw new Error(`${day.weekday}’s shift runs 7:00 AM to ${simClock(rec.end.time, rec.config)}.`);
      const s = stateAt(rec, time);
      const data = {
        date: day.date, clock: simClock(time, s.config, true), disclosure: db.disclosure,
        weather: day.weather[Math.min(day.weather.length - 1, Math.floor(time / 3600))],
        crusher: { processedT: Math.round(s.crusher.processed), bufferT: Math.round(s.crusher.buffer), tipping: s.crusher.unloading },
        trucks: s.trucks.map((t) => ({ id: t.id, task: t.phase, at: t.route && t.route[t.leg] && (t.phase === 'hauling' || t.phase === 'returning') ? segmentById[t.route[t.leg].seg].label : nodes[t.node].label, loadT: Math.round(t.payload), material: t.material, speedKmh: Math.round(t.speed), waiting: t.wait, loadsDelivered: t.cycles })),
        roads: segments.map((g) => ({ road: g.label, open: s.config.roads[g.id].open, protest: !!s.config.protests?.includes(g.id), wetPct: Math.round(s.roads[g.id].wetness * 100), rutting: Math.round(s.roads[g.id].condition), softSpot: s.roads[g.id].softSpot })),
      };
      return { text: JSON.stringify(data, null, 1), data };
    }
  }
  throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
}

const resources = [
  { uri: 'cat-track://site-history', name: 'site-history', title: 'Site database (past week)', description: 'Every day with its roadblocks, weather, events, and production series.', mimeType: 'application/json' },
  ...db.days.map((d) => ({ uri: `cat-track://day/${d.date}`, name: `day-${d.date}`, title: `${d.weekday} ${d.date}`, description: `${d.processed} t, ${d.incidents.length} roadblock(s)`, mimeType: 'application/json' })),
];

function handle(msg: Json) {
  const { id, method } = msg as { id?: string | number; method?: string };
  const params = (msg.params ?? {}) as Json;
  if (id === undefined || id === null) return; // notifications, e.g. notifications/initialized
  const reply = (result: Json) => send({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => send({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    switch (method) {
      case 'initialize': {
        const asked = String(params.protocolVersion ?? '');
        return reply({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'cat-track', title: 'Cat Track site memory', version: '0.3.0' },
          instructions: 'Query the Cat Track site database: a simulated past week at Ridgeway Quarry with protest roadblocks on Monday and Friday. Start with list_days, then explain_production or find_roadblocks; use get_snapshot for the exact site state at any second. All values are simulated.',
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools });
      case 'tools/call': {
        const name = String(params.name ?? '');
        if (!tools.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
        try {
          const out = callTool(name, (params.arguments ?? {}) as Json);
          return reply({ content: [{ type: 'text', text: out.text }], ...(out.data ? { structuredContent: out.data } : {}) });
        } catch (error) {
          return reply({ content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true });
        }
      }
      case 'resources/list': return reply({ resources });
      case 'resources/templates/list': return reply({ resourceTemplates: [] });
      case 'resources/read': {
        const uri = String(params.uri ?? '');
        const body = uri === 'cat-track://site-history' ? db : db.days.find((d) => uri === `cat-track://day/${d.date}`);
        if (!body) return fail(-32002, `Resource not found: ${uri}`);
        return reply({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(body, null, 1) }] });
      }
      default: return fail(-32601, `Method not found: ${method}`);
    }
  } catch (error) {
    fail(-32603, error instanceof Error ? error.message : 'Internal error');
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let msg: Json;
  try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  handle(msg);
});
