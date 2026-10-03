# Version history

Each version is a git tag on `quarry-job`. To go back to one: `git checkout <tag>`.

| Version | Tag | Commit | What it is |
| --- | --- | --- | --- |
| v0 | `prototype-v1` | (earlier) | The original prototype, still at `?view=prototype`. |
| v0.5 | `simulator-v1` | (earlier) | First second-by-second simulator. |
| v1 | `v1-working` | `77c941a` | The working build before the assistant: 3D site, exact replay, memory and recall of similar shifts, compare, shift handoff, demo path, Littlebird notes import, presentation mode. |
| v2 | `v2-assistant` | (this commit, after review) | The site assistant (below). |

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
