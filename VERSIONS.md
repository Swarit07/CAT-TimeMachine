# Version history

Each version is a git tag. To go back to one: `git checkout <tag>`.

| Version | Tag | Commit | What it is |
| --- | --- | --- | --- |
| v0 | `prototype-v1` | (earlier) | The original prototype, still at `?view=prototype`. |
| v0.5 | `simulator-v1` | (earlier) | First second-by-second simulator. |
| v1 | `v1-working` | `77c941a` | The working build before the assistant: 3D site, exact replay, memory and recall of similar shifts, compare, shift handoff, demo path, Littlebird notes import, presentation mode. |
| v2 | `v2-assistant` | see tag | The site assistant (below). |
| v3 | `v3-site-db-mcp` | see tag | Site database of the past week, history questions in chat, data export, and the MCP server (below). |
| v4 | `v4-site-buttons` | see tag | One-click site buttons with live figures (below). |
| v4.1 | `v4.1-public` | see tag | Layout fixes while following a truck, and the repo prepared for open source (below). |

## v2: site assistant

**What changed for the person using it**
- **Assistant tab first.** The right side opens on a chat. The old Conditions, Machines, and Memory panels are under the **Manual** tab, unchanged.
- **Change the shift by typing.** Examples: "close the narrow cut", "reopen the cut", "send the grader to the waste road", "route to avoid the cut", "make it a storm", "rain 8 mm/hr". Each change becomes a recorded decision at that second, the same as using the manual panels. So the shift still replays exactly, and can be rewound and branched.
- **Road closures re-route the haul, and the assistant says how.** It reports the shortest open route from each loading face before and after the change, for example "West face → crusher: 1,100 m → 1,540 m via the ring road", or "cut off".
- **Protest sit-ins.**
  - Typing "protesters are blocking the north pit access" puts a seated crowd on that road, with signs and a banner.
  - The protesters wait on the shoulder until the trucks on the road have cleared it, then sit across the road. The road is closed to traffic.
  - The camera zooms to the protest. The event log records "Protest sit-in blocks …".
  - "The protest has cleared" reopens the road.
  - If memory holds a past shift with a sit-in on the same road, the assistant says how that shift ended and what was tried.
- **Zoom into any part of the site.**
  - "Zoom into the crusher", "show me the north pit", "show me T-03" (follows the truck), "zoom out".
  - The view flies there and pins a live analytics card for that place. The card shows crusher throughput, buffer, and queue; excavator activity and queue; and a road's wetness, rutting, closure, and protest status.
- **Questions.** "How are we doing?" answers with throughput, projection, queues, and closures. "What did we try last time?" answers from memory. "How does this work?" explains the model.
- **Upload a shift file.**
  - Use the "Upload a shift file" button or the paperclip.
  - A **.txt** shift log shows what each line became, then offers two choices: **Replay it as a memory** (rebuilt second by second, then recalled later), or **Run live from its conditions** (you make the decisions).
  - A **.json** scenario starts a run.
  - Samples are built in, and are also in `public/samples/`.
- **Memory speaks up in the chat.** When the live shift starts to look like a past one, the assistant says which past shift it is, how it ended, and what was tried.

**How it is built**
- `src/simulator/assistant.ts`: a fixed-rule interpreter. It runs in the browser with no API key, and nothing typed leaves the page.
  - Its outputs are steps (apply, restart, grade, note, focus, play, seek, and so on) that call the same simulator functions as the manual panels.
  - It also contains `routeImpact` (open-road distances) and `siteReport` (live analytics).
- **Protest field.** `SimConfig.protests` is optional; older runs have no such field, so they replay unchanged and the engine version stays 6.
  - A protest is always also a closed road. Reopening the road ends the protest.
  - The engine records it with its own event titles.
  - The shift-log reader understands "protesters blocking <road>" and "protest cleared on <road>".
- `src/scene/Terrain.tsx`, `Crowd`: the sit-in in 3D. `src/scene/World.tsx`: camera framing for a named place or road.
- **Tests:** 69 (4 new in `assistant.test.ts`), covering protest apply, clear, and replay; closure re-routing; zoom; status; recall; and guards while viewing history.

## v3: site database and MCP connector

**Site database.** `src/data/siteHistory.json` holds the past week (Mon Sep 28 to Fri Oct 2, 2026), simulated:
- Each day is rebuilt by the engine from its shift log.
- Monday has a protest sit-in on North pit access, 8:05 to 9:20.
- Friday has two: Crusher approach 7:35 to 8:10, and West face access 9:45 to 10:40.
- Wednesday has rain and a soft spot.

For each roadblock it stores:
- location, start, end and duration;
- weather at the time (temperature, sky, rain, wind) and road wetness;
- the reason for the protest, the group, headcount, trigger and how it ended;
- trucks held, with their loads;
- trucks reassigned to the other face;
- crusher rate before and during;
- tonnes lost in the model, measured against the same day re-simulated without that roadblock.

**Chat.** It answers from the database and never acts on these questions:
- "Why was production down on Monday?"
- "Was there a roadblock today?" This checks the live run against a typical day's pace.
- "Which days had roadblocks this week?"
- "What happened 10/2?"

Day answers come with buttons:
- **Download data points (JSON)**
- **Download CSV**
- **Replay <day>**, which rebuilds the day into memory so you can rewind to the sit-in.

**MCP server.** `mcp/server.ts` has six tools and two resources; see `mcp/README.md`. It speaks JSON-RPC over stdio with no dependencies, and is tested by spawning it in `sitedb.test.ts`.

**Tests:** 73.

## v4: site buttons

**What the bar does**
- A bar under the job cards has one button per site: Whole site, North pit, West face, Ready line, Narrow cut, Crusher, and Waste dump.
- Each button shows a live figure, such as "loading T-01", "3 waiting", "820 t/h", "42% wet", or "access protest".
- Each button has a dot: green when normal, amber when trucks queue or the road is wet, red when blocked by a closure or protest.

**What a click does**
- The camera flies to that site and the live analytics card is pinned for it.
- A second click, or Whole site, returns to the overview.

## v4.1: layout fixes and open-source release

**Layout**
- The truck card now sits below the site buttons (measured), so it never covers them.
- The card is wide enough for its status, and its close button stays inside.
- A site card and a truck card never show at the same time.
- The followed truck's floating label is hidden while its card is open.
- The assistant's truck replies read naturally: "T-01 is being loaded at North pit, 0 km/h, empty."

**Open source**
- New README with screenshots, quick start, things to try, architecture, and data notes.
- MIT `LICENSE` and `CONTRIBUTING.md`.
- Package metadata filled in.
- The original briefs and build notes moved out of the root (now `docs/process/`).
- A local file path removed from the notes.

## Unreleased: hackathon context

- The README now leads with the hackathon:
  - the event, the format, and the sponsors;
  - the challenge prompt, quoted verbatim;
  - our 1st-place result;
  - a build timeline taken from the commit history;
  - what's real and what's simulated.
- The original spec and build handoff are in `docs/process/`.
- Internal notes and coding-agent instruction files are no longer published; they are kept locally and ignored by git.
- Package metadata updated (description, homepage, keywords).
