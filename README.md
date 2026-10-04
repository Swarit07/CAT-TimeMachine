<div align="center">

# Cat Track · Jobsite Time Machine

**Don't just monitor your jobsite. Remember it.**

A 3D quarry simulator with a memory. Talk to the site, watch every truck second by second, rewind any moment, and ask why last Monday went wrong.

[![License: MIT](https://img.shields.io/badge/license-MIT-f3b23f)](LICENSE)
![Tests](https://img.shields.io/badge/tests-74%20passing-8fd08a)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![React Three Fiber](https://img.shields.io/badge/3D-three.js%20%2B%20R3F-111)
![Data](https://img.shields.io/badge/data-simulated-a39a8b)

[**What it does**](#what-it-does) · [**Run it**](#run-it-in-2-minutes) · [**Try these**](#things-to-try) · [**MCP connector**](#-plug-it-into-ai-tools-mcp) · [**How it works**](#how-it-works) · [**Demo video**](docs/media/cat-track-promo-30s.mp4)

<img src="docs/images/hero.jpg" alt="The Cat Track app window, surrounded by its features: site assistant, protest sit-ins, live site analytics, exact replay, weather, branching, auto re-routing, site database, MCP connector, shift handoff, Littlebird notes, and JSON/CSV export" width="900">

</div>

> **Built in 48 hours** for the [UIUC Product Hackathon](https://product-hackathon-uiuc.devpost.com/) *Hack to the Future* (October 2026), Caterpillar track: **"Cat Track: Memory for Physical AI."**
> Every number, truck, and event here comes from a simulation. It is an independent student prototype, **not affiliated with Caterpillar Inc.**, and it uses no Caterpillar data, logos, or trade dress.

---

## The idea

Jobsites lose their memory every shift. When a storm softens a clay road, or protesters sit down across the access road, the crew that solves it goes home, and the next crew starts from zero. The challenge asked how machines and sites could **learn from their own history**.

Cat Track is our answer: **a time machine for one quarry.**

- **It records everything.** Each truck, load, and decision is captured, so any second of a shift can be replayed exactly.
- **It remembers.** When today starts to look like an earlier shift, it shows what was tried then and how it ended.
- **You can talk to it,** in plain language, inside the app. Other AI tools can query the same memory through an MCP connector.

## What it does

### 🗣️ Talk to your jobsite
The right side opens on a **site assistant**. Type what's happening:
- *"Protesters are blocking the north pit access"*
- *"close the narrow cut"*
- *"make it a storm"*

The simulation reacts. Trucks re-route, cut-off pits stop, and the assistant tells you what changed, for example *"North pit → crusher: cut off (was 1,060 m)"*. Every change is recorded at its exact second, so you can replay it later.

<img src="docs/images/assistant.jpg" alt="A protest sit-in typed into the chat: the north pit access road is blocked, a crowd sits on the road, and the assistant explains the re-routing" width="900">

### 🧍 Protests and road closures
Protest sit-ins are simulated. A crowd gathers on the shoulder, waits for the trucks on that road to clear, then sits across the road and blocks it. Trucks route around it, or wait if there's no other way. Say *"the protest has cleared"* and the road reopens.

### 📍 One click to any site
Buttons under the job cards jump to each part of the quarry:
- North pit and West face
- Ready line
- Narrow cut
- Crusher
- Waste dump

Each button shows a live figure, such as `loading T-01`, `240 t/h` or `access protest`, with a green, amber, or red dot. Click one and the camera flies there, then pins that site's live analytics.

<img src="docs/images/sites.jpg" alt="The site buttons with live figures; the Crusher is selected and its live analytics card shows throughput, buffer, and queue" width="900">

### 🧠 Ask the site's memory
A small **site database** holds the past week: Monday to Friday, every shift simulated second by second. Ask *"Why was production down on Monday?"* and you get:
- **The drop:** −31% in the model, measured against the same day re-simulated without the sit-in.
- **Where and how long:** North pit access, 8:05–9:20 AM.
- **The weather then:** 55 °F, overcast, dry.
- **Why it happened:** neighbors objecting to truck dust after a blasting notice.
- **Who was stuck:** T-01, held 74 minutes with 41 t of ore.
- **Knock-on effects:** the crusher fell from 616 to 33 t/h.

Then export it as JSON or CSV, or replay the whole day.

<img src="docs/images/why-monday.jpg" alt="The assistant explaining Monday's production drop with the roadblock's location, duration, weather, reason, trucks held, and crusher rate, plus Download JSON, Download CSV, and Replay Monday buttons" width="900">

### ⏪ Replay, branch, compare, hand off
- **Rewind** to any second, then **branch** from it to try a different decision.
- **Save** runs to memory, then **compare** two runs side by side. Same storm, one routing decision changed: **79% → 95%** of target in the model.
- **Recall** kicks in when the live shift looks like a past one (same weather, road problem, closures, fleet, job). It shows what was tried and how it ended, best result first.
- **Shift handoff:** one click writes a summary of the shift for the next crew.
- **Notes become memory.** Paste or upload a timed shift log, for example from a Littlebird summary or a superintendent's notes. Cat Track rebuilds that day into a replayable shift.

<img src="docs/images/memory.jpg" alt="Manual → Memory tab comparing the live run with a saved storm run, with differences per measure, and the compared memory drawn on the timeline" width="900">

### 🔌 Plug it into AI tools (MCP)
A small [MCP](https://modelcontextprotocol.io) server gives Claude, or any MCP client, read access to the site database and timelines. You can then ask questions like:
- *"Use cat-track: which trucks were stuck on Friday?"*
- *"Where was every truck at 9:50 AM?"*
- *"Write an incident report for the sit-ins."*

<img src="docs/images/mcp.jpg" alt="A terminal showing the cat-track MCP server connected and answering why Monday's production was down" width="700">

```bash
claude mcp add cat-track -- node --experimental-strip-types /path/to/cat-track/mcp/server.ts
```

It has six tools: `list_days`, `explain_production`, `find_roadblocks`, `get_day`, `get_timeline` and `get_snapshot`. `get_snapshot` re-simulates any day to give the exact state at any second. The server has no dependencies and runs locally. → [mcp/README.md](mcp/README.md)

## Run it in 2 minutes

You need **Node 22.18+** (24 LTS recommended) and a desktop browser with **WebGL 2**.

```bash
git clone https://github.com/Swarit07/ProductSpaceHackathon.git cat-track
cd cat-track
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**, tick *"Include an example site history"* on the welcome screen, and press **Run simulation**. Press `?` in the app for keyboard shortcuts.

```bash
npm test          # 74 tests: engine, replay, memory, assistant, site database, MCP server
npm run build     # type-check + production build
npm run preview   # serve the build at http://127.0.0.1:4173
```

No API keys, accounts, or backend: everything runs in your browser, and saved memories stay on your device.

## Things to try

| Type this in the Assistant tab | What happens |
| --- | --- |
| `Protesters are blocking the north pit access` | A sit-in closes the road; the camera flies there; the north pit is cut off |
| `The protest has cleared` | The road reopens, and the assistant reports the restored routes |
| `Zoom into the crusher` / `Show me T-03` | The camera flies there, with live analytics or a truck to follow |
| `How are we doing?` | Throughput, projection, queues, and closures right now |
| `Why was production down on Monday?` | The roadblock data points from the site database, with export buttons |
| `Which days had roadblocks this week?` | A summary of the past week |
| `Make it a storm` | Loads a recorded July rainstorm; the clay cut softens at 9:30 |
| `What did we try last time it stormed?` | Recalls similar past shifts, best result first |
| `Rewind to 7:30` / `Speed 120x` / `Shift handoff` | Time travel and reports |

To upload a file instead, use **Upload a shift file** (or the 📎 in the chat). Samples are in [`public/samples/`](public/samples).

## How the memory answers the challenge

| The challenge asked for… | Cat Track's answer |
| --- | --- |
| **Persistent machine memory** | Every second of every truck is recorded as keyframes plus decisions, and replays exactly. |
| **Self-improving systems** | Recall finds similar past shifts and shows what was tried and how it ended, best first. |
| **Learning from failures** | "Why was production down?" lines up the roadblock, the weather, the trucks held, and the tonnes lost. |
| **Humans + AI agents working together** | People talk to the in-app assistant. AI agents query the same memory over MCP. Team notes (Littlebird, logs) become replayable shifts. |
| **Novel interfaces** | A 3D time machine you can scrub, branch, and talk to, with one-click site views. |

## How it works

```mermaid
flowchart LR
    you["You<br/>chat · site buttons · panels"] -- decisions --> engine["Simulation engine<br/>deterministic 1-second steps"]
    logs["Shift logs<br/>typed · uploaded · Littlebird"] --> engine
    engine --> rec["Recording<br/>keyframes + decisions"]
    rec --> mem["Memory<br/>saved shifts in your browser"]
    mem --> recall["Recall · compare · handoff"]
    engine --> db[("Site database<br/>the past week")]
    db --> chat["In-app assistant"]
    db --> mcp["MCP server"] --> ai["Claude & other AI tools"]
```

- **Engine** (`src/simulator/engine.ts`): five haul trucks, two excavators, a crusher, and eight haul roads.
  - It uses published Cat 745 and 730 articulated-truck specs and a recorded rainstorm.
  - The same settings plus the same decisions always give exactly the same shift, so memories replay exactly and "what if" comparisons are fair.
- **Assistant** (`src/simulator/assistant.ts`): a fixed-rule interpreter. It is not a language model, so it needs no key and sends nothing anywhere.
  - Each request becomes the same recorded decision the manual panels make, and every reply says exactly what changed.
- **Site database** (`src/simulator/sitedb.ts` → `src/data/siteHistory.json`): each day is rebuilt by the engine from its shift log.
  - Run `npm run db:build` to regenerate it.
  - A test fails if the file and the engine ever disagree.
- **3D scene** (`src/scene/`): three.js through React Three Fiber.
  - Procedural terrain and roads, instanced trucks, an articulated excavator, rain, and the protest crowd.

<details>
<summary><b>Project structure</b></summary>

```
src/
  simulator/        engine, model, recording, memory & recall, assistant, site database, UI panels
  scene/            the 3D quarry: terrain, roads, trucks, excavators, protest crowd, camera
  data/             site database (siteHistory.json) and the original prototype's data
  components/       the original 2D prototype (open the app with ?view=prototype)
mcp/                MCP server + setup guide
scripts/            site database generator
public/samples/     sample shift logs to upload
docs/images/        screenshots in this README
docs/media/         30-second promo video
docs/build-log/     the original briefs, specs, and build notes (see below)
VERSIONS.md         version history (each version is a git tag)
```
</details>

## Honest about the data

- **Simulated, not measured.** No live telemetry and no Caterpillar systems are involved.
- **The model is illustrative**, built on stated assumptions. It is not calibrated engineering physics.
- **Every source is listed** in the app under **Simulated data → Assumptions & sources**:
  - truck payloads and speeds come from published Cat 745 and 730 specifications;
  - the storm is [Open-Meteo](https://open-meteo.com/) historical rainfall for Peoria, IL, from 8 July 2025 (CC BY 4.0).
- **The week in the site database is a simulated example.** That includes its weather, protest details, and every figure.
- **"Down 31%" is a result inside the model**, comparing a day with and without the roadblock. It is not a real-world causal claim.

## Versions

Each milestone is a git tag, so you can check out any earlier state. See [VERSIONS.md](VERSIONS.md) for details.

| Tag | What it added |
| --- | --- |
| `prototype-v1` | The original 2D "what changed?" prototype (still in the app at `?view=prototype`) |
| `simulator-v1` | The first second-by-second 3D simulator |
| `v1-working` | Memory, recall of similar shifts, compare, handoff, Littlebird notes import |
| `v2-assistant` | The site assistant, protest sit-ins, zoom with live analytics, shift-file upload |
| `v3-site-db-mcp` | The past-week site database, "why was production down?", export, MCP server |
| `v4-site-buttons` | One-click site buttons with live figures |

The original prototype:

<img src="docs/images/prototype.jpg" alt="The original Cat Track prototype: a 2D schematic site with a 'What changed?' timeline of insights" width="700">

## How it was built

This is a 48-hour hackathon build, made with AI coding agents:
- ChatGPT and Codex for planning and early milestones;
- Claude Code for the simulator, memory, assistant, and the final polish.

The original briefs, specs, handoffs, and checkpoint notes are kept in [`docs/build-log/`](docs/build-log/) for anyone curious about the process.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Good first ideas:
- real weather forecasts for pre-shift planning;
- more incident types;
- a "today → site database" export.

## License

[MIT](LICENSE) © 2026 Swarit07 and contributors.

"Caterpillar", "Cat", and related marks belong to Caterpillar Inc. They appear here only to name the hackathon challenge. This project is not affiliated with, endorsed by, or sponsored by Caterpillar Inc.

## Thanks

- Product Space UIUC for running [*Hack to the Future*](https://product-hackathon-uiuc.devpost.com/).
- The challenge sponsors, for the "Memory for Physical AI" prompt.
- Littlebird for the notes-to-memory idea.
- [Open-Meteo](https://open-meteo.com/) for historical weather data.
- [three.js](https://threejs.org/), [React Three Fiber](https://r3f.docs.pmnd.rs/), [Vite](https://vite.dev/), and [Lucide](https://lucide.dev/) icons.
