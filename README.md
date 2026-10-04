<div align="center">

# Cat Track · Jobsite Time Machine

**A 3D quarry simulator with a memory: talk to the jobsite, replay any second, and ask why production was down.**

### 🏆 1st Place — TODO: track (Caterpillar Track or General Track) · UIUC Product Hackathon 2026 · hosted by Product Space UIUC · Challenge by Caterpillar

[![1st place](https://img.shields.io/badge/%F0%9F%8F%86_1st_place-UIUC_Product_Hackathon_2026-f3b23f)](#about-the-hackathon)
[![Challenge](https://img.shields.io/badge/challenge-Cat_Track%3A_Memory_for_Physical_AI-24190a)](#the-challenge)
[![License: MIT](https://img.shields.io/badge/license-MIT-8fd08a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-74_passing-8fd08a)
![Stack](https://img.shields.io/badge/stack-React_·_three.js_·_TypeScript-3178c6)

**Devpost:** [CAT Time Machine](https://devpost.com/software/cat-time-machine) · **Demo video:** [YouTube](https://youtu.be/Bbg42CzStTQ) · **Live demo:** TODO: link

<img src="docs/images/hero.jpg" alt="The Cat Track app window surrounded by its features: site assistant, protest sit-ins, live site analytics, exact replay, weather, branching, auto re-routing, site database, MCP connector, shift handoff, notes import, and JSON/CSV export" width="900">

</div>

---

## About the hackathon

- **The event:** **UIUC Product Hackathon, "Hack to the Future"** (*Dream It. Design It. Deliver It.*), hosted by **Product Space UIUC** at the University of Illinois Urbana-Champaign. Dates: TODO: event dates.
- **The format:** a 48-hour, in-person **product** hackathon, open to UIUC students in teams and beginner-friendly. It is not a pure coding contest. Teams tackle a real-world product challenge revealed at the launch, build a solution with low/no-code or AI-assisted tools, and present it to a panel of industry professionals.
- **Sponsors** (as listed on the [event's Devpost page](https://product-hackathon-uiuc.devpost.com/)): Caterpillar, Krasan Consulting, Noshbox, Hudson River Trading, Littlebird, Colosseum.
- **Prize tracks:** General Track, Caterpillar Track, and Best Use of Littlebird.
- **Our challenge:** we took on Caterpillar's challenge, **Cat Track: Memory for Physical AI**, and won **1st place** (TODO: track). This was a company-sponsored hackathon challenge, not a job application, and implies no affiliation with Caterpillar.

## The challenge

> **Cat Track: Memory for Physical AI**
>
> **Problem Statement:** Modern Caterpillar equipment & job sites generate vast amounts of data through telematics, inspections, maintenance records, sensor streams, images, videos, fault codes, and operator interactions. However, this information is often siloed, making it difficult for humans and AI systems to leverage historical context for better decision-making.
>
> **Challenge:** Build Cat Track, an intelligent memory layer for Caterpillar assets or Jobsites that enables every machine to continuously learn from its operational history, maintenance events, environmental conditions, and user interactions. The platform should provide:
> - **Persistent Machine Memory:** A digital memory for every asset across its lifecycle.
> - **Personalized Intelligence:** Tailored insights for operators, technicians, and fleet managers.
> - **Self-Improving Systems:** Learning from past decisions, failures, and repairs to improve future recommendations.
> - **Human + Agent Collaboration:** Enable AI agents and humans to interact with machine knowledge through natural language and autonomous workflows.
> - **Novel Interfaces:** Explore conversational, cognitive cartography, multimodal, AR/VR, voice, or agentic experiences that make machine intelligence accessible and actionable.
>
> **Vision:** Move beyond asset tracking to create machines & job sites that can remember, reason, learn, and assist, transforming equipment data into a continuously evolving intelligence layer for the future of Physical AI.
>
> **Guiding Question:** How might we give every Caterpillar machine a digital memory that enables personalized experiences, self-improving intelligence, and seamless collaboration between humans and AI agents?

## Our solution

Jobsites forget. When a storm softens a clay haul road or protesters block an access road, the crew that handled it goes home and the next shift starts from zero. Protest roadblocks are a real risk for mine sites; our [Devpost write-up](https://devpost.com/software/cat-time-machine) explains the inspiration.

**Cat Track is a time machine for one quarry.**
- It **records** every truck, load, and decision second by second, so any moment can be replayed exactly.
- It **remembers**: when today starts to look like an earlier shift, it shows what was tried then and how it ended.
- People can **talk to it** in plain language. AI agents can query the same memory through an **MCP server**.

| The challenge asked for… | What Cat Track does |
| --- | --- |
| **Persistent machine memory** | Every run is recorded as keyframes plus timed decisions and replays exactly, down to the second. Saved runs persist in the browser. |
| **Personalized intelligence** | Live analytics per site and per truck, a superintendent-style assistant, and a one-click shift handoff for the next crew. |
| **Self-improving systems** | "Similar past shifts" recall surfaces what was tried in comparable conditions and how it ended, best result first. Compare any two runs side by side. |
| **Human + agent collaboration** | Natural-language requests change the simulation as recorded decisions. An MCP server lets AI agents (e.g. Claude) query days, roadblocks, and per-second snapshots. Team notes become replayable shifts. |
| **Novel interfaces** | A 3D time machine you can scrub, rewind, branch, and talk to, with one-click flights to each part of the site. |

## What we built

### Talk to the jobsite
The right panel opens on a **site assistant**. Type *"Protesters are blocking the north pit access"*, *"close the narrow cut"*, or *"make it a storm"*:
- The simulation changes at that second, as a recorded decision.
- Trucks re-route around the change.
- The assistant reports the effect, e.g. *"North pit → crusher: cut off (was 1,060 m)."*

The assistant is a deterministic, rule-based interpreter, not a language model: it needs no API key and sends nothing over the network.

<img src="docs/images/assistant.jpg" alt="A protest sit-in typed into the chat: the north pit access road is blocked and the assistant explains how the haul re-routes" width="900">

### Ask why production was down
A built-in **site database** holds a simulated past week: five day shifts, each rebuilt second by second by the same engine. Ask *"Why was production down on Monday?"* and the answer covers:
- **The drop:** in the model, Monday was down 31% against the same day re-simulated without the roadblock.
- **The roadblock:** the protest sit-in's location and duration.
- **Conditions at the time:** the weather, and why the protest happened.
- **The trucks held:** which ones, with their loads.
- **The crusher rate:** before and during.

Each answer can be exported as JSON or CSV, or replayed as a full day.

<img src="docs/images/why-monday.jpg" alt="The assistant explaining Monday's production drop with the roadblock's data points and Download JSON, Download CSV, and Replay Monday buttons" width="900">

### One click to any site
Buttons for the North pit, West face, Ready line, Narrow cut, Crusher, and Waste dump each show a live figure and a status dot:
- **Green:** normal.
- **Amber:** trucks queuing, or a wet road.
- **Red:** blocked.

A click flies the camera there and pins that site's live analytics.

<img src="docs/images/sites.jpg" alt="Site buttons with live figures; the Crusher is selected and its analytics card shows throughput, buffer, and queue" width="900">

### Replay, branch, compare, remember
- **Rewind** to any second, then **branch** to try a different decision.
- **Save** runs and **compare** them side by side. In the included example history, the same storm run with one routing change reaches **79% → 95%** of target (in the model).
- **Recall** of similar past shifts, plus a **shift handoff** summary.
- **Notes become memory:** a timed shift log (typed, uploaded, or written by a work-memory assistant such as Littlebird) is rebuilt into a replayable shift.

<img src="docs/images/memory.jpg" alt="The Memory tab comparing the live run with a saved storm run, measure by measure" width="900">

### Plug memory into AI tools (MCP)
`mcp/server.ts` is a dependency-free [Model Context Protocol](https://modelcontextprotocol.io) server over stdio. It has six tools:
- `list_days`
- `explain_production`
- `find_roadblocks`
- `get_day`
- `get_timeline`
- `get_snapshot` (which re-simulates a day to return the exact site state at any second)

Setup is in [mcp/README.md](mcp/README.md). A 30-second promo cut is in [`docs/media/`](docs/media/cat-track-promo-30s.mp4).

## Timeline

All times are CDT on Saturday, October 3, 2026, taken from this repo's commit history.

| Time | Milestone | Tag |
| --- | --- | --- |
| 00:18 – 00:49 | Kickoff: the first prototype, a scripted 2D "What changed?" timeline of one site ([process docs](docs/process/)) | `prototype-v1` |
| 02:02 – 03:11 | Pivot to a configurable 3D simulator with recorded history | `simulator-v1` |
| 04:46 – 13:33 | The quarry job: a road network, finite work, exact replay, truck models and grades, road-by-road weather, an assumptions catalog, and four QA rounds | |
| 13:42 – 14:22 | Memory: recall of similar past shifts, a guided demo path, presentation mode, and notes-to-memory | `v1-working` |
| 16:19 – 16:28 | The site assistant, protest sit-ins, the past-week site database with "why was production down?", the MCP server, and the site buttons | `v2-assistant`, `v3-site-db-mcp`, `v4-site-buttons` |
| 17:00 | Submission deadline | |
| 22:35 | After the event: layout fix and open-source preparation | `v4.1-public` |
| TODO: date | 🏆 **1st Place, TODO: track** | |

The first prototype is still built into the app: open it with `?view=prototype`.

## What's real vs. simulated

| Real | Simulated |
| --- | --- |
| The software: a deterministic engine (fixed 1-second steps), exact replay, memory and recall, the assistant, the site database, and the MCP server, covered by 74 automated tests | **All** machine, site, and event data: truck positions, loads, throughput, queues, road wear, and weather effects |
| Truck payloads and speeds based on published Cat 745 and Cat 730 articulated-truck specifications | The 3D quarry ("Ridgeway Quarry") and its road network |
| A storm profile from [Open-Meteo](https://open-meteo.com/) historical rainfall (Peoria, IL, 8 July 2025; CC BY 4.0) | The past-week site database, including its temperatures, protest details, and every figure |
| Assumptions that cite public guidance (MSHA powered-haulage safety, USGS elevation, NRCS soil survey) | "Down 31%" and similar figures: results inside the model, not real-world measurements |

There is no live telemetry, no Caterpillar system or data, and no backend. The notes import reads pasted or uploaded text; it does not connect to any external service. Every assumption and source is listed in the app under **Simulated data → Assumptions & sources**.

## Run it locally

You need Node 22.18 or later (24 LTS recommended, see `.nvmrc`) and a desktop browser with WebGL 2.

```bash
git clone https://github.com/Swarit07/ProductSpaceHackathon.git cat-track
cd cat-track
npm ci
npm run dev        # http://127.0.0.1:5173
```

On the welcome screen, tick **Include an example site history** and press **Run simulation**. Then try these in the Assistant tab:
- *"Protesters are blocking the north pit access"*
- *"Zoom into the crusher"*
- *"Why was production down on Monday?"*
- *"What did we try last time it stormed?"* (after *"Make it a storm"*)

Press `?` for keyboard shortcuts. Sample shift logs to upload are in [`public/samples/`](public/samples).

```bash
npm test           # 74 tests: engine, replay, memory, assistant, site database, MCP server
npm run build      # type-check + production build
npm run preview    # serve the build at http://127.0.0.1:4173
npm run db:build   # regenerate the past-week site database from its shift logs
npm run mcp        # start the MCP server on stdio
```

## Tech stack

- **App:** React 19, TypeScript (strict), Vite 8, plain CSS
- **3D:** three.js 0.186 via React Three Fiber 9, with procedural terrain and instanced trucks
- **Simulation:** a custom deterministic engine (fixed 1-second steps) with keyframe recording and exact replay
- **Memory:** runs stored in the browser's localStorage, plus a JSON site database generated by the engine
- **AI interop:** a Model Context Protocol server over stdio (JSON-RPC 2.0, no dependencies)
- **Tests:** the Node.js built-in test runner (`node --test`), 74 tests
- **Icons:** Lucide

The team built this with AI-assisted tools, as the hackathon's format allows.

## Project structure

```
src/
  simulator/          engine, model, recording/replay, memory & recall, assistant, site database, shift-log reader
    ui/               side panels: assistant, conditions, machines, memory, onboarding, timeline, stage
  scene/              the 3D quarry: terrain, roads, trucks, excavators, protest crowd, camera
  components/         the original 2D prototype (?view=prototype)
  data/               site database (siteHistory.json) and the prototype's data
mcp/                  MCP server and setup guide
scripts/              site database generator
public/samples/       sample shift logs to upload
docs/images/          screenshots used in this README
docs/media/           30-second promo video
docs/process/         original spec and build handoff from the hackathon
VERSIONS.md           version history (each version is a git tag)
```

## Team

Built by the **CAT Time Machine** team:

- **Rehan Hashim**: [Devpost](https://devpost.com/rhashim2)
- **Rony R**: [Devpost](https://devpost.com/ronith-raha)
- **Ayaan Chawla**: [Devpost](https://devpost.com/recalculator)
- **Swarit Sheel**: [GitHub](https://github.com/Swarit07) · [Devpost](https://devpost.com/Swarit07)

TODO: GitHub/LinkedIn links for each teammate.

**My contribution:** TODO: 1 to 2 sentences.

## Acknowledgements

- **Product Space UIUC** for hosting the UIUC Product Hackathon.
- **Caterpillar** for the "Cat Track: Memory for Physical AI" challenge.
- The other event sponsors, and the industry professionals who judged.
- Open source: [three.js](https://threejs.org/), [React Three Fiber](https://r3f.docs.pmnd.rs/), [Vite](https://vite.dev/), [Lucide](https://lucide.dev/), and [Open-Meteo](https://open-meteo.com/) historical weather data.

## License

[MIT](LICENSE). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

---

<sub>Independent university hackathon project. Not affiliated with, endorsed by, or sponsored by Caterpillar Inc. Caterpillar and Cat are trademarks of Caterpillar Inc. Built for the UIUC Product Hackathon hosted by Product Space UIUC. All machine and site data shown is simulated; the model's assumptions cite public sources (published truck specifications, historical rainfall, and public safety, elevation, and soil guidance), listed in the app.</sub>
