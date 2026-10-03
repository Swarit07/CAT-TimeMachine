import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { interpret } from './assistant.ts';
import { recordStep, startRecording } from './recording.ts';
import { cloneConfig, defaultConfig } from './model.ts';
import { buildSiteDb, dayIn, explainDay, incidentRows } from './sitedb.ts';
import type { SiteDb } from './sitedb.ts';

const stored = JSON.parse(readFileSync(new URL('../data/siteHistory.json', import.meta.url), 'utf8')) as SiteDb;

test('the site database file is exactly what the engine rebuilds from the week’s shift logs', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(buildSiteDb())), stored, 'run npm run db:build after changing the week or the engine');
});

test('roadblock days explain the drop with the data points at the time', () => {
  const monday = dayIn('why was production down on monday?', stored)!;
  assert.equal(monday.date, '2026-09-28');
  assert.equal(dayIn('what happened 10/2', stored)!.weekday, 'Friday');
  assert.equal(dayIn('sep 30', stored)!.weekday, 'Wednesday');
  assert.ok(monday.downPctInModel! > 10, 'the sit-in costs production in the model');
  const block = monday.incidents[0];
  assert.equal(block.roadLabel, 'North pit access');
  assert.equal(block.minutes, 75);
  assert.ok(block.trucksBlocked.length > 0 && block.weather.tempF > 0 && block.reason.length > 0);
  const text = explainDay(monday, stored);
  for (const part of ['down', 'North pit access', '8:05 AM', '°F', 'Why:', 'Trucks held', 'Crusher']) assert.ok(text.includes(part), part);
  assert.equal(stored.days.find((d) => d.weekday === 'Friday')!.incidents.length, 2);
  assert.equal(incidentRows(monday).split('\n').length, 2);
});

test('the assistant answers history questions from the database and does not act on them', () => {
  const rec = startRecording(cloneConfig(defaultConfig));
  while (rec.end.time < 300) recordStep(rec);
  const ctx = { live: rec.end, viewing: rec.end, mode: 'live' as const, stored: [], linkedId: null, db: stored };
  const why = interpret('Why was production down on Monday?', ctx);
  assert.deepEqual(why.steps, []);
  assert.deepEqual(why.data, { kind: 'day', date: '2026-09-28' });
  assert.match(why.text, /protest sit-in blocked North pit access/);
  assert.deepEqual(interpret('Was there a protest on Friday?', ctx).steps, [], 'a question about a protest never starts one');
  assert.match(interpret('Was there a roadblock today?', ctx).text, /No roadblocks today/);
  assert.match(interpret('Which days had roadblocks this week?', ctx).text, /Monday.*protest roadblock/);
});

test('the MCP server speaks JSON-RPC over stdio: initialize, list tools, explain a day, and a snapshot', async () => {
  const child = spawn(process.execPath, ['--experimental-strip-types', new URL('../../mcp/server.ts', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'ignore'] });
  const replies = new Map<number, Record<string, any>>();
  let buffer = '';
  child.stdout.on('data', (chunk) => { buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1); replies.set(m.id, m); } });
  const ask = (id: number, method: string, params: object = {}) => new Promise<Record<string, any>>((resolve) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const wait = () => replies.has(id) ? resolve(replies.get(id)!) : setTimeout(wait, 20);
    wait();
  });
  try {
    const init = await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const list = await ask(2, 'tools/list');
    assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ['list_days', 'explain_production', 'find_roadblocks', 'get_day', 'get_timeline', 'get_snapshot']);
    const why = await ask(3, 'tools/call', { name: 'explain_production', arguments: { date: 'Monday' } });
    assert.match(why.result.content[0].text, /North pit access from 8:05 AM to 9:20 AM/);
    const snap = await ask(4, 'tools/call', { name: 'get_snapshot', arguments: { date: '2026-09-28', time: '8:30 AM' } });
    const data = snap.result.structuredContent;
    assert.equal(data.roads.find((r: { road: string }) => r.road === 'North pit access').protest, true);
    assert.equal(data.trucks.length, 5);
    const bad = await ask(5, 'tools/call', { name: 'get_day', arguments: { date: 'Sunday' } });
    assert.equal(bad.result.isError, true);
    assert.equal((await ask(6, 'nope')).error.code, -32601);
    const res = await ask(7, 'resources/read', { uri: 'cat-track://day/2026-10-02' });
    assert.equal(JSON.parse(res.result.contents[0].text).weekday, 'Friday');
  } finally { child.kill(); }
});
