// Writes the simulated past-week site database read by the assistant and the MCP server: npm run db:build
import { writeFileSync } from 'node:fs';
import { buildSiteDb } from '../src/simulator/sitedb.ts';

const db = buildSiteDb();
writeFileSync(new URL('../src/data/siteHistory.json', import.meta.url), JSON.stringify(db, null, 1) + '\n');
console.log(db.days.map((d) => `${d.weekday} ${d.processed} t (${d.pctOfTarget}%) incidents=${d.incidents.length} down=${d.downPctInModel}`).join('\n'));
