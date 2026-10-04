# Contributing to Cat Track

Thanks for taking a look! Cat Track started as a 48-hour hackathon project, and ideas, bug reports, and pull requests are all welcome.

## Getting set up

```bash
npm ci
npm run dev     # http://127.0.0.1:5173
npm test        # engine, replay, memory, assistant, site database, MCP server
npm run build   # type-check + production build
```

You need Node 22.18 or later (24 LTS recommended) and a desktop browser with WebGL 2.

## Ground rules

- **Keep it honest.**
  - Everything shown is simulated; keep the "Simulated data" disclosure visible.
  - Don't present modeled numbers as real telemetry.
  - Describe what happened in what order, without claiming real-world cause and effect.
- **Keep it deterministic.** The engine runs in fixed 1-second steps, so the same settings and decisions must always produce the same shift. That is what lets memories replay exactly.
  - If you change the engine, bump `ENGINE_VERSION` in `src/simulator/model.ts`. Then regenerate the site database with `npm run db:build`.
- **Record decisions, don't fake results.** New features that change a run should go through recorded actions, the same way the assistant and the manual panels do.
- **No brand assets.** No Caterpillar logos, the "CAT" wordmark, or trade dress.
- **Test what you touch.** Add a test next to the code (`*.test.ts`) and run `npm test` and `npm run build` before opening a pull request. For 3D or layout changes, include a screenshot.

## Where things live

| Area | Files |
| --- | --- |
| Simulation engine and model | `src/simulator/engine.ts`, `model.ts`, `recording.ts` |
| Memory, recall, handoff | `src/simulator/episodes.ts`, `storage.ts` |
| Site assistant | `src/simulator/assistant.ts`, `src/simulator/ui/AssistantPanel.tsx` |
| Site database | `src/simulator/sitedb.ts`, `src/data/siteHistory.json`, `scripts/build-site-db.ts` |
| Shift logs (Littlebird, uploads) | `src/simulator/shiftlog.ts` |
| 3D scene | `src/scene/` |
| MCP server | `mcp/server.ts` |

## Ideas we'd love help with

- Real weather forecasts (Open-Meteo) for pre-shift "what if" runs
- More incident types: equipment breakdowns, fuel deliveries, blasting windows
- Export today's live run into the site database, so the MCP server can see it
- Accessibility and mobile layout improvements
