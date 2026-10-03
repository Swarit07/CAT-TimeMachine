# BUILD HANDOFF: Cat Track, Jobsite Time Machine

**How to use:** Put `SPEC.md` (Rony's full product spec, saved exactly as written) and this file in the repo root. SPEC.md defines the story, data, UI and acceptance test. THIS FILE contains overrides and the build order. If they conflict, this file wins.

---

## 1. Rules for the builder
1. Inspect the repo first. Then build, run, fix and verify. Do not stop at a plan.
2. No backend, network calls, API keys, LLM, database or auth. Everything is local and deterministic and must work offline.
3. `npm run build` must pass after every milestone. Commit after every milestone (`git commit -m "M3: scene bound to timeline"`).
4. When fixing bugs, make minimal changes: no refactors, no renames, no new dependencies unless the fix needs one.
5. If the 3D scene is not recognizable 90 minutes after starting M2, switch to the 2.5D/SVG fallback described in SPEC.md and keep going.

## 2. Stack (pin it; mismatched versions are the #1 failure)
- Vite + React + TypeScript.
- Match fiber to React: `@react-three/fiber` 8.x with React 18, or 9.x with React 19. Use the matching `@react-three/drei` major (drei 9 with fiber 8, drei 10 with fiber 9). Verify with `npm ls react three @react-three/fiber @react-three/drei`.
- `three`, `framer-motion`, `lucide-react`, `@fontsource/inter` (fonts bundled locally, no CDN or Google Fonts link).
- Plain CSS with CSS variables. No Tailwind.
- TypeScript: don't burn time on type perfection. `any` is acceptable in scene code.

## 3. Overrides to SPEC.md

### 3.1 Naming and branding
- App title: **Cat Track: Jobsite Time Machine**. Tagline: "Don't just monitor your jobsite. Remember it."
- No Caterpillar logo, wordmark, Power Edge trade dress or decals anywhere, including on 3D machines. Machines are generic ("Excavator E-17", "Truck T-01").
- Palette (replaces the suggested one; the accent is amber, not Cat's exact yellow):
  `--bg:#0D0F10; --surface:#171A1D; --surface2:#202429; --accent:#F2A900; --text:#F5F5F5; --text2:#AEB4BA; --warn:#FF6B35; --critical:#E5484D; --ok:#3FB950;`
- A footer chip is ALWAYS visible: `SIMULATED DATA · Independent university prototype · Not affiliated with Caterpillar Inc.`

### 3.2 Honesty labels
- Rename the panel from "AI INSIGHTS" to **INSIGHTS** with the subtitle "Data-grounded site changes" and a small tag "Narrated from site event log · prototype".
- A small `SIMULATED` chip sits next to the header clock.
- Never use the words "caused by", "predicts" or "AI-powered" in the UI.

### 3.3 Date labels
- Replace "TUE" with **TODAY**. Header: `TODAY · 2:18 PM`. Historical: `SEP 18 · 10:47 AM`. (Sept 18 is about two weeks before the demo date, which matches the pitch line.)

### 3.4 Logic fix: where the queue forms
A queue of trucks plus an idle excavator "waiting for trucks" only makes sense if the queue is NOT at the loader.
- The queue forms **on East Haul Road** (trucks bunch behind a slow, wet section).
- At 1:49 and 2:06 the **loading zone is empty** and the excavator sits idle with no truck beside it.
- At 2:18 the queue partially clears (2 trucks) but the excavator still shows idle periods.

### 3.5 Add one small "What worked last time" card (Priority 7.5; cut it if behind schedule)
Inside the Sept 18 episode, show a card:
`RESOLUTION RECORDED · Site Superintendent (human note): Road blading dispatched 10:52. East Haul Road speed back to 18 mph by 11:07. Production recovering (365 t/hr).`
This covers the challenge's "learning from past decisions" and "human + agent collaboration" goals with almost no extra work. All values are simulated.

### 3.6 Required (not optional)
- Play/pause: 1:20 to 2:18 over about 28 seconds. `Space` toggles. `R` resets. Left/right arrows step the timeline.
- "Demo Reset" returns to TODAY, 2:18 PM, panel open, camera default, historical mode off.
- Loading screen: "Reconstructing site memory…"

### 3.7 Reliability
- No runtime network use at all (fonts, textures and models are bundled or procedural).
- Target 60 fps on a laptop: no shadows by default, no postprocessing, rain <= 1,500 instanced segments, `dpr={[1, 1.5]}`.
- Demo mode is `npm run build && npm run preview`. Also deploy the static build (Vercel or Netlify) as a backup link.

## 4. State model (critical: it must scrub backward perfectly)
- Everything on screen is a **pure function of `minute` and `episode`**. No `useFrame` accumulation for positions or values.
- `getState(minute, episode)` linearly interpolates numeric fields between the six keyframes in SPEC.md. Discrete fields (queue count) round.
- **Truck pose = f(minute, truckIndex).** Precompute a lookup table of cumulative distance at 0.25-minute steps by integrating the speed schedule (21 mph baseline, falling to about 15 mph after minute 21 (1:41)). Then `progress = (cumDist(minute)/loopLength + phaseOffset) mod 1`. Between minute 29 and about 50, blend each truck's progress toward a fixed queue slot on East Haul Road using smoothstep, then partially release by minute 58.
- **Rain:** instanced line segments. Count and opacity scale with `rainfall`. Positions come from `hash(i) + time`, with no stored state.
- **Road material:** color lerps from dry to wet using `roadMoisture`.
- **Play:** advance `minute` with `requestAnimationFrame`, about 2 minutes per second, and pause at the end.

## 5. Historical episode: suggested keyframes (simulated)
Window 10:14 to 11:07 AM, Sept 18. Landing time 10:47 AM.

| Time | Rain | Speed | Queue | Idle | Production |
|---|---|---|---|---|---|
| 10:14 | 0 | 20 | 1 | 12% | 405 |
| 10:22 | 7 | 20 | 1 | 12% | 402 |
| 10:29 | 7 | 15 | 1 | 14% | 390 |
| 10:36 | 7 | 15 | 3 | 20% | 360 |
| 10:42 | 6 | 15 | 3 | 32% | 335 |
| 10:47 | 6 | 15 | 3 | 32% | 320 |
| 11:07 | 4 | 18 | 1 | 18% | 365 |

Transition: a 1.2 second overlay "Rewinding to September 18…" with a date ticker counting back from TODAY. Cross-fade the scene, change the header, show a visible **RETURN TO TODAY** button. Use a slightly different light tone (morning) and different truck phase offsets.

## 6. Milestones and prompts (give these to the builder one at a time)

**M1: Scaffold, layout, data (no 3D yet)**
> Read SPEC.md and BUILD_HANDOFF.md. Scaffold Vite + React + TS with the pinned stack. Build the dark layout (header with clock + SIMULATED chip, production metric, collapsible INSIGHTS panel, timeline with 5 event markers and play/pause, footer disclaimer). Create `data/timeline.ts`, `data/historicalEpisode.ts`, `data/insights.ts` and a pure `getState(minute, episode)`. Wire the timeline so it updates all metric chips. Run `npm run build`. Commit. Done when dragging the timeline updates every number correctly.

**M2: 3D site (static)**
> Add the R3F scene: terrain, East Haul Road loop, loading zone, dump zone, stockpile, procedural excavator, three procedural haul trucks, cones, subtle floating labels. Fixed isometric-ish camera (about 45 degrees) with mild orbit. No logos. Run build, commit. Done when the site looks intentional at 1366x768 and 1920x1080.

**M3: Bind scene to timeline**
> Make trucks follow `getState` using the stateless lookup-table approach in section 4, add rain, wet-road color, queue on East Haul Road, empty loading zone and IDLE marker on the excavator at the right times. Scrub back and forth 20 times with no drift. Run build, commit.

**M4: Insights**
> Build the five insight cards plus the "What changed?" chronological summary. Clicking a card jumps the timeline with easing, highlights the relevant entity (road glow, truck outlines, excavator ring, production pulse) and eases the camera slightly. Run build, commit.

**M5: Memory**
> Add the SIMILAR EVENT FOUND card (87% match, Sept 18, 10:14 to 11:07, five matched signals), the rewind transition, the historical episode from section 5, the RETURN TO TODAY control, and the resolution card (3.5). Run build, commit. Verify refresh never breaks state.

**M6: Polish**
> Add motion (panel slide, number count-ups, marker animations, hover states), loading screen, keyboard shortcuts, Demo Reset, final disclaimer chips. Do not add features. Run build, commit.

**M7: QA**
> Run the full acceptance test in SPEC.md (28 steps) plus: 20 rapid scrubs, 3 full plays, offline mode, no console errors, `npm run build` passes. Report anything failing and fix with minimal diffs.

## 7. Bug-fix prompt template
> Bug: [what happened]. Expected: [what should happen]. Error/console output: [paste]. File(s): [paste full current file(s)]. Make the **smallest possible change**. No refactoring, no renaming, no new dependencies unless required. Then run `npm run build` and tell me exactly which lines changed.

## 8. Cut order if time runs short
Fancy terrain, dozer, excavator arm animation, free camera, true interpolation (use discrete states), then the resolution card. **Never cut:** 3D site (or 2.5D fallback), timeline, rain/physical change, truck slowdown and queue, insights, historical jump, production metric.
