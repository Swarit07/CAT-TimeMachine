# Cat Track MCP server

The MCP server lets any MCP client query Cat Track's site database and simulation timeline: Claude Desktop, Claude Code, Cursor, or your own agent.

- **No dependencies.** It needs only Node 22.18 or later.
- **Local only.** It talks over stdio and makes no network calls.
- **Simulated data.** Every value is from a simulated example week, not real records.

## Connect

**Claude Code:**

```bash
claude mcp add cat-track -- node --experimental-strip-types /path/to/cat-time-machine/mcp/server.ts
```

**Claude Desktop:** add this to `claude_desktop_config.json`:

```json
{ "mcpServers": { "cat-track": { "command": "node", "args": ["--experimental-strip-types", "/path/to/cat-time-machine/mcp/server.ts"] } } }
```

## Tools

| Tool | What it returns |
| --- | --- |
| `list_days` | The past week: production, % of target, roadblocks, and weather for each day. |
| `explain_production` | Why a day was down. The drop is measured in the model, against the same day re-simulated without the roadblocks. It also gives each roadblock's location, duration, weather, protest reason, group and headcount, trucks held with their loads, and crusher rate. |
| `find_roadblocks` | Every protest roadblock, filtered by road or day. Returns JSON or CSV. |
| `get_day` | One day in full: weather by hour, events, decisions, notes, production every 5 minutes, and its shift log. |
| `get_timeline` | Events and production between two clock times. |
| `get_snapshot` | The exact site state at any second: every truck, the crusher, and every road. The day is re-simulated deterministically. |

**Resources:**
- `cat-track://site-history` is the whole database.
- `cat-track://day/<date>` is one day.

Try asking your client: *"Use cat-track: why was production down on Monday, and which trucks were held?"*

## Data

The database lives in `src/data/siteHistory.json`. It is generated from the shift logs in `src/simulator/sitedb.ts` by:

```bash
npm run db:build
```

A test fails if the file and the engine ever disagree. The days are:

| Date | Day | What happened |
| --- | --- | --- |
| 2026-09-28 | Monday | Protest sit-in on North pit access |
| 2026-09-29 | Tuesday | Normal |
| 2026-09-30 | Wednesday | Rain, and a soft spot on the narrow cut |
| 2026-10-01 | Thursday | Normal |
| 2026-10-02 | Friday | Two sit-ins: Crusher approach, then West face access |
