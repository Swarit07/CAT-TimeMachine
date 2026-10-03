You are the lead engineer, product designer, UX designer, and demo architect for a hackathon project. Your job is to BUILD THE ENTIRE WORKING PROTOTYPE, not just give me advice, architecture, pseudocode, or a plan.

Do not ask me clarifying questions unless you are literally blocked from proceeding. Make sensible decisions yourself. Optimize aggressively for a polished, reliable, emotionally compelling hackathon demo rather than production-grade architecture.

We have approximately 13 hours total, so scope discipline matters enormously.

============================================================
PROJECT
============================================================

Project name:

CAT JOBSITE TIME MACHINE

Core one-line pitch:

“Don’t just monitor your jobsite. Remember it.”

Alternative description:

“Jobsite Time Machine is a visual memory of a physical jobsite. It lets a jobsite manager rewind the site through time, see exactly what physically changed, receive data-grounded AI insights about those changes, and recognize when a similar pattern has happened before.”

This project is for a Caterpillar hackathon challenge about “Memory for Physical AI.”

The challenge asks for an intelligent memory layer for Caterpillar machines/jobsites that can learn from:
- operational history
- environmental conditions
- maintenance/events
- physical changes
- user/machine interactions

The challenge specifically wants concepts involving:
- persistent machine/jobsite memory
- personalized intelligence
- learning from past situations
- human + AI collaboration
- novel interfaces
- multimodal experiences
- “cognitive cartography”

Our interpretation of cognitive cartography:

Instead of remembering jobsite history as rows in a table or points on a chart, the system remembers it spatially. The manager can literally revisit the physical site at a previous moment.

DO NOT make “cognitive cartography” a separate feature. The 3D rewindable jobsite itself IS the spatial memory interface.

============================================================
THE PRODUCT THESIS
============================================================

A modern construction site may have huge amounts of telemetry and environmental information.

The problem is not simply that data does not exist.

The problem is:

WHEN SOMETHING CHANGES, IT IS HARD TO RECONSTRUCT THE PHYSICAL STORY OF HOW THE SITE GOT THERE.

A manager may know:

“Production is down 23%.”

But that does not immediately tell them:

- what changed first
- where it changed
- what changed afterward
- which machines were affected
- whether the same pattern has happened before

Jobsite Time Machine solves that.

The main user is:

JOB SITE MANAGER / SITE SUPERINTENDENT

The central product question is:

“WHAT CHANGED?”

The UI answers that visually.

============================================================
THE IMPORTANT PRODUCT PRINCIPLE
============================================================

AI does NOT invent the story.

Everything should appear to derive from observable data.

We are NOT claiming causal certainty.

Bad wording:

“Rain caused the productivity drop.”

Good wording:

“Rainfall increased at 1:32 PM. Nine minutes later, average haul speed on East Haul Road had fallen 29%. Truck queue length increased afterward, followed by increased excavator idle time.”

The AI layer explains the DATA SEQUENCE.

It should not claim unsupported causation.

A strong pitch line is:

“AI doesn’t decide what happened. It explains what the data shows.”

============================================================
THIS IS A MOCK PROTOTYPE
============================================================

IMPORTANT:

DO NOT waste time obtaining real Caterpillar telemetry.

DO NOT build a real backend unless absolutely necessary.

DO NOT build a real event-detection ML pipeline.

DO NOT require an LLM API.

DO NOT require authentication.

DO NOT require a database.

DO NOT require networking.

DO NOT require any API keys.

DO NOT overengineer this.

All data may be hardcoded.

All “AI insights” may be deterministic/hardcoded based on known demo events.

All historical matching may be hardcoded or calculated from a tiny predetermined set of numbers.

The value comes from the EXPERIENCE and STORY.

This is a polished simulation of how the finished product would work.

============================================================
THE DEMO STORY — THIS IS THE MOST IMPORTANT PART
============================================================

Design the entire product around one 60–90 second demo.

The manager opens the site at approximately:

2:18 PM

The headline metric says:

PRODUCTION
315 t/hr
↓ 23% from baseline

The manager says:

“I can see production is down. But what changed?”

They drag the timeline backward.

The 3D environment rewinds.

The manager watches the physical state of the site change.

Then they move forward through the sequence:

1:20 PM
Normal operation.

1:32 PM
Rain begins.

1:41 PM
Trucks slow significantly on East Haul Road.

1:49 PM
A queue forms.

2:06 PM
The excavator starts spending significantly more time idle waiting for trucks.

2:18 PM
Production reaches 315 t/hr, roughly 23% below its earlier level.

The insights panel summarizes the sequence.

Then:

SIMILAR EVENT FOUND
September 18
87% match

The user clicks it.

The site “travels” back to September 18 and shows a similar event.

That is the final wow moment.

Pitch line:

“This is where history becomes memory.”

============================================================
THE ENTIRE MVP
============================================================

There are only FOUR essential features.

1. A polished stylized 3D construction site.

2. A draggable timeline that changes the state of that site.

3. A collapsible AI Insights panel with timestamped data-grounded insights.

4. One “similar historical event” interaction that jumps to an older event.

Anything beyond these four features is optional.

DO NOT compromise these four features because you wanted to add more.

============================================================
VISUAL DESIGN
============================================================

The app should immediately look like a premium industrial control product.

Think:

- Caterpillar-inspired
- dark industrial UI
- black / charcoal
- warm CAT-like yellow accents
- clean white typography
- restrained use of orange/red for warnings
- sophisticated spatial visualization
- high contrast
- minimal visual clutter

Do NOT copy Caterpillar branding assets if they are unavailable.

A CAT-inspired palette is enough.

Suggested colors:

background:
#0D0F10 / near-black

surface:
#171A1D

secondary surface:
#202429

primary yellow:
#FFCC00 or similar

text:
#F5F5F5

secondary text:
#AEB4BA

warning:
orange

critical:
red

healthy:
green, used sparingly

Typography:
Use Inter, Geist, system sans, or similar.

The app should feel more like:
industrial command center + digital twin

and less like:
student dashboard.

============================================================
APP LAYOUT
============================================================

Desktop-first.

16:9 demo optimized.

Approximate structure:

┌──────────────────────────────────────────────────────────┐
│ CAT JOBSITE TIME MACHINE              TUE · 2:18 PM     │
│                                                          │
│  PRODUCTION                                              │
│  315 t/hr ↓23%                                           │
│                                                          │
│                                ┌───────────────────────┐ │
│                                │ AI INSIGHTS           │ │
│                                │                       │ │
│        LARGE 3D SITE           │ 1:32 Rain increased │ │
│                                │                       │ │
│                                │ 1:41 Speed ↓29%      │ │
│                                │                       │ │
│                                │ 1:49 Queue formed    │ │
│                                │                       │ │
│                                │ 2:06 Idle ↑          │ │
│                                │                       │ │
│                                │ Similar event found  │ │
│                                └───────────────────────┘ │
│                                                          │
│  1:20 ─────●─────●────●─────●────────●──── 2:18        │
│            rain  slow  queue  idle     ↓production      │
└──────────────────────────────────────────────────────────┘

The 3D environment is the primary interface.

The AI panel should be COLLAPSIBLE.

When collapsed, the 3D site gets more visual breathing room.

============================================================
3D SITE
============================================================

Use React Three Fiber + Drei if the project is React.

If another simple 3D solution is substantially more reliable in the existing environment, you can use it.

Do NOT spend hours sourcing assets.

If external 3D assets are easy to obtain and license, great.

Otherwise BUILD STYLIZED LOW-POLY MACHINES PROCEDURALLY using basic geometry.

Reliability > realism.

We need approximately:

- 1 excavator
- 3 haul trucks
- optional dozer
- excavation/loading area
- East Haul Road
- dump area
- dirt/stockpile
- simple terrain
- maybe barriers/cones/flags
- environmental weather effects

The scene should look visually intentional.

Use simple shapes but make them recognizable.

For example:

Haul truck:
- rectangular chassis
- four/six wheels
- raised dump bed
- cabin

Excavator:
- tracked base
- rotating cabin
- articulated boom
- bucket

Stockpile:
- cone/irregular mound geometry

Road:
- long flattened geometry or spline/path

Site terrain:
- large textured or colored plane with some elevation variation if easy

============================================================
CAMERA
============================================================

Start from an appealing fixed isometric-ish perspective.

Maybe around 40–50 degrees looking down.

The site should fit mostly in frame.

Allow subtle orbit/pan if easy, but the demo should NOT rely on the user manually navigating the camera.

If possible:

Clicking an insight should smoothly focus or highlight the relevant area.

For example:

Click:
“1:41 PM — East Haul Road speed ↓29%”

Then:
- timeline moves to 1:41
- East Haul Road glows/highlights
- relevant trucks highlight
- optional subtle camera movement

Even just highlighting is enough.

============================================================
HARDCODED JOBSITE DATA
============================================================

We only need six principal time states.

Use these.

------------------------------------------------------------
STATE 1
1:20 PM — BASELINE
------------------------------------------------------------

rainfall:
0 mm/hr

road moisture:
low

East Haul Road average speed:
21 mph

queue:
0 or 1 truck

excavator:
working

production:
410 tons/hr

visual:
- dry environment
- trucks moving normally
- no warning state
- excavator active

------------------------------------------------------------
STATE 2
1:32 PM — RAIN BEGINS
------------------------------------------------------------

rainfall:
8 mm/hr

road moisture:
increasing

speed:
approximately 21 mph

queue:
0

excavator:
working

production:
408 tons/hr

visual:
- rain begins
- ground slightly darkens
- insight marker appears

AI insight:

ENVIRONMENTAL CHANGE
1:32 PM

“Rainfall increased from 0 to 8 mm/hr.”

------------------------------------------------------------
STATE 3
1:41 PM — HAUL SPEED DECLINES
------------------------------------------------------------

rainfall:
8 mm/hr

road moisture:
high

East Haul Road speed:
15 mph

baseline:
21 mph

change:
approximately -29%

queue:
1

excavator:
working

production:
395 tons/hr

visual:
- trucks visibly move slower on East Haul Road
- road looks darker/muddier
- road can highlight

AI insight:

MOBILITY CHANGE
1:41 PM

“Average truck velocity on East Haul Road fell 29%.”

------------------------------------------------------------
STATE 4
1:49 PM — QUEUE FORMS
------------------------------------------------------------

rainfall:
8 mm/hr

East Haul Road speed:
14 mph

queue:
3 trucks

excavator:
working but increasingly starved

production:
372 tons/hr

visual:
- three trucks physically bunch together
- obvious line/queue
- maybe warning halo around road

AI insight:

CONGESTION DETECTED
1:49 PM

“Truck queue length increased from 1 to 3 vehicles.”

------------------------------------------------------------
STATE 5
2:06 PM — EXCAVATOR IDLE
------------------------------------------------------------

rainfall:
7 mm/hr

speed:
14 mph

queue:
3

excavator:
idle more often

excavator idle metric:
from approximately 11% to 34%

production:
344 tons/hr

visual:
- excavator stops moving
- small IDLE status marker
- loading zone looks inactive

AI insight:

UTILIZATION CHANGE
2:06 PM

“Excavator E-17 idle time increased from 11% to 34%.”

------------------------------------------------------------
STATE 6
2:18 PM — PRODUCTION DOWN
------------------------------------------------------------

rainfall:
6 mm/hr

speed:
15 mph

queue:
2

excavator:
still experiencing idle periods

production:
315 tons/hr

baseline:
410 tons/hr

change:
approximately -23%

visual:
- production metric prominent
- timeline event
- state looks impaired

AI insight:

PRODUCTION CHANGE
2:18 PM

“Site production fell from 410 to 315 tons/hr.”

============================================================
TIMELINE
============================================================

The timeline is one of the hero interactions.

It should be large, intuitive, and draggable.

Range:

1:20 PM → 2:18 PM

Display event markers at:

1:32
1:41
1:49
2:06
2:18

Each marker may have a tiny icon:

rain
truck
warning
excavator
production/down arrow

Requirements:

- dragging the slider changes current time
- site changes smoothly enough to feel like replaying history
- values interpolate where reasonable
- machine positions can interpolate
- environmental appearance can interpolate
- if continuous interpolation is difficult, discrete state transitions are acceptable as long as visually polished

Show current timestamp prominently.

Add:
Play / pause

if easy.

If play is implemented:
it should automatically animate from 1:20 → 2:18.

This could make the demo extremely compelling.

============================================================
TRUCK MOVEMENT
============================================================

DO NOT implement real traffic simulation.

Use predetermined paths.

Each truck can have a progress value from 0 to 1 along a predefined route.

Possible path:

Loading zone
→ East Haul Road
→ Dump zone
→ Return path
→ Loading zone

During baseline:
progress changes quickly.

After 1:41:
progress changes slower.

At 1:49:
hardcode truck positions so they bunch together.

At 2:06:
trucks are delayed enough that excavator has no truck at loading zone.

All of this can be fake.

We only need the visual story.

============================================================
WEATHER / PHYSICAL STATE
============================================================

Rain can be a simple particle system.

If that takes too long:
- animate lines/points falling
- use simple instanced particles
- or even overlay weather effects in screen-space

At baseline:
no rain.

At 1:32:
rain appears.

After rainfall:
road material becomes darker.

OPTIONAL:
slight reflective/muddy sheen.

The site must visibly feel different when scrubbing backward and forward.

That is important.

============================================================
PRODUCTION DISPLAY
============================================================

Put a large metric somewhere unobtrusive but clearly visible.

Example:

PRODUCTION
315 t/hr
↓23%

At baseline:

410 t/hr

When timeline moves:
animate this value between states.

This makes the business impact obvious.

============================================================
AI INSIGHTS PANEL
============================================================

Right side.

Collapsible.

Title:

AI INSIGHTS

Subtitle if desired:

“Data-grounded site changes”

Include five timestamped insight cards.

Each card must be clickable.

CARD 1

1:32 PM
Environmental Change

Rainfall increased from 0 → 8 mm/hr.

CARD 2

1:41 PM
Mobility Change

Average truck velocity on East Haul Road fell 29%.

CARD 3

1:49 PM
Congestion Detected

Queue length increased from 1 → 3 trucks.

CARD 4

2:06 PM
Utilization Change

Excavator E-17 idle time increased from 11% → 34%.

CARD 5

2:18 PM
Production Change

Site production fell from 410 → 315 tons/hr.

When clicking a card:

- timeline jumps to its timestamp
- associated part of site highlights
- if easy, pulse the affected entity
- update current metric panels

Make these interactions feel very smooth.

============================================================
AI SUMMARY
============================================================

At the top or bottom of the Insights panel include:

WHAT CHANGED?

Example summary:

“The earliest major change occurred at 1:32 PM when rainfall increased to 8 mm/hr.

At 1:41 PM, average truck velocity through East Haul Road was 29% below the earlier baseline.

By 1:49 PM, three trucks were queued on the route.

At 2:06 PM, Excavator E-17 idle time had increased from 11% to 34%.

By 2:18 PM, site production had fallen from 410 to 315 tons per hour.”

Do not say:

“Rain caused everything.”

Use chronological language.

============================================================
HISTORICAL MEMORY
============================================================

This is ESSENTIAL.

After current insights show, display:

SIMILAR EVENT FOUND

September 18
10:14 AM – 11:07 AM

87% MATCH

Similar signals:

✓ heavy rainfall
✓ East Haul Road slowdown
✓ truck queue formation
✓ increased excavator idle
✓ production decline

Button:

VIEW PREVIOUS EVENT →

Clicking should switch the app into a historical episode.

A nice transition would help:

“Rewinding to September 18…”

Then change:

TUE · 2:18 PM

to

SEP 18 · 10:47 AM

Use the same site but slightly modify:
- truck placement
- production values
- rain values
- perhaps camera or environment subtly

The site does NOT need a completely separate full simulation.

The objective is emotional:

THE MANAGER CAN TRAVEL TO A PREVIOUS OCCURRENCE.

Include a visible control:

RETURN TO TODAY

============================================================
HISTORICAL EVENT DATA
============================================================

Use something roughly like:

September 18

rain increase:
0 → 7 mm/hr

truck speed:
20 → 15 mph
~25% decline

queue:
1 → 3

excavator idle:
12% → 32%

production:
405 → 320 t/hr
~21% decline

Similarity:
87%

You can literally hardcode the 87%.

If you want to calculate it simply for credibility, use weighted normalized feature similarity.

But DO NOT spend meaningful time on this.

The number is not the product.

The transition into historical memory is the product.

============================================================
MEMORY CONCEPT
============================================================

Internally, think:

RAW WORLD STATE
→ CHANGE
→ EVENT
→ EPISODE
→ MEMORY

But we do not need to implement a full backend.

Conceptually:

World state contains:
- time
- machine position
- machine state
- weather
- road condition
- queue
- production

Significant differences become events.

Related events become an episode.

Episodes can be compared.

That is the architecture story.

============================================================
MOCK DATA STRUCTURE
============================================================

You may use a simple array like:

const timelineStates = [
 {
   minute: 0,
   time: "1:20 PM",
   rainfall: 0,
   roadMoisture: 0.1,
   truckSpeed: 21,
   queue: 0,
   excavatorIdle: 11,
   production: 410,
   ...
 },
 ...
]

Machines can contain:

{
 id: "TRUCK_01",
 type: "haulTruck",
 position: [x,y,z],
 rotation: ...,
 speed: ...
}

Events:

{
 id: "rain",
 timeMinute: 12,
 timestamp: "1:32 PM",
 category: "environment",
 title: "Environmental Change",
 description: "Rainfall increased from 0 to 8 mm/hr.",
 affected: ["eastHaulRoad"]
}

Do not overcomplicate schemas.

============================================================
OPTIONAL METRIC CHIPS
============================================================

If visually useful, show small live chips:

RAIN
8 mm/hr

EAST ROAD
15 mph

QUEUE
3 trucks

EXCAVATOR
34% idle

PRODUCTION
315 t/hr

These should update with timeline.

But avoid clutter.

============================================================
VISUAL HIGHLIGHTING
============================================================

This could dramatically improve the demo.

Clicking an insight should temporarily highlight:

Environmental:
whole site/rain indicator

Mobility:
East Haul Road + trucks

Congestion:
three queued trucks

Utilization:
excavator

Production:
production display + maybe whole site

Use:
- outline
- glow
- pulsing ring
- emissive material
- floating label

Whatever is easiest and stable.

============================================================
FLOATING LABELS
============================================================

If useful:

E-17
EXCAVATOR

T-01
T-02
T-03

EAST HAUL ROAD

DUMP ZONE

LOADING ZONE

Labels should feel like a digital-twin interface.

Keep them subtle.

============================================================
INTERACTION POLISH
============================================================

Prioritize:

- easing
- subtle animation
- hover states
- timeline marker animations
- card transitions
- number count animations
- panel slide-in/out
- 3D highlights
- smooth historical jump

A simple app with excellent motion will outperform a complicated ugly app.

============================================================
VERY IMPORTANT: DON'T OVERBUILD
============================================================

Do NOT add:

- auth
- multiple users
- CRUD
- settings
- notifications
- real Caterpillar APIs
- real weather APIs
- machine-learning training
- RAG
- vector databases
- autonomous agents
- chat interface
- full GIS
- photogrammetry
- real physics
- realistic mud simulation
- multiplayer
- excessive dashboard charts

Unless everything essential is already perfect.

============================================================
NO CHATBOT
============================================================

Do NOT turn the product into:

“Ask AI about your jobsite.”

That is generic.

The innovation is:

THE PHYSICAL SITE ITSELF IS THE MEMORY INTERFACE.

AI supports that interface.

AI should navigate/explain the memory, not replace it.

============================================================
TECH STACK
============================================================

Preferred if starting fresh:

- Vite
- React
- TypeScript
- React Three Fiber
- Drei
- Tailwind OR simple CSS modules
- Lucide icons
- Framer Motion if useful

Avoid dependencies unless they materially improve speed.

Keep it deployable with something like:

npm install
npm run dev

and preferably:

npm run build

must succeed.

If an existing repo is present:

INSPECT IT FIRST.

Preserve working infrastructure where possible.

============================================================
ASSET STRATEGY
============================================================

Do not let missing models block development.

Fallback hierarchy:

1. Existing usable assets in repo
2. Quickly obtainable free GLB assets
3. Procedurally created low-poly machines
4. Stylized placeholder geometry

It is better to have a polished stylized truck built from boxes than spend two hours debugging an imported GLB.

============================================================
RESPONSIVENESS
============================================================

Desktop first.

The hackathon presentation will likely be shown from a laptop.

Support at least:

1366×768
1440×900
1920×1080

Mobile support is NOT important.

============================================================
PITCH-DRIVEN DETAILS
============================================================

The UI should support these spoken lines during the demo:

OPENING:

“Every second, this jobsite changes.”

“Machines move. Roads degrade. Weather changes. Queues form. Production changes.”

“When something goes wrong, managers see the result—but not always the story.”

Point to production:

“Right now production is down 23%.”

“I know where we ended up. But how did we get here?”

DRAG TIMELINE BACKWARD.

“Instead of digging through historical dashboards, I can rewind the physical jobsite.”

PLAY FORWARD.

“At 1:32, rainfall increases.”

“At 1:41, average truck velocity falls 29% on the East Haul Road.”

“At 1:49, the queue builds.”

“At 2:06, the excavator begins spending significantly more time idle.”

“Every insight is tied to a time, a location, and the underlying data.”

CLICK AI PANEL.

“The AI doesn’t invent what happened. It explains what the data shows.”

THEN SHOW HISTORICAL MATCH.

“But memory becomes much more valuable when this happens…”

Click:
SIMILAR EVENT FOUND.

“Two weeks earlier, this site experienced the same pattern.”

HISTORICAL SITE APPEARS.

“This is where history becomes memory.”

FINAL:

“Today, systems tell us what the jobsite looks like.”

“Jobsite Time Machine shows us how we got here.”

“Don’t just monitor your jobsite. Remember it.”

The app should visually support these exact beats.

============================================================
PITCH SLIDES / STORY CONTEXT
============================================================

We may later create slides around this narrative:

1.
EVERY SECOND, A JOBSITE CHANGES

2.
MANAGERS SEE THE OUTCOME.
NOT ALWAYS THE STORY.

3.
PRODUCTION ↓23%
WHAT CHANGED?

4.
WHAT IF YOU COULD REWIND THE JOBSITE?

5.
LIVE DEMO

6.
DATA → CHANGES → EPISODES → MEMORY

7.
WE'VE SEEN THIS BEFORE.

8.
TODAY:
What changed?

NEXT:
Have we seen this before?

FUTURE:
What worked last time?

EVENTUALLY:
What may happen next?

9.
DON'T JUST MONITOR YOUR JOBSITE.
REMEMBER IT.

The product should make this presentation natural.

============================================================
“IMPRESSIVE” MEANS THIS
============================================================

Do NOT interpret “technically impressive” as requiring huge infrastructure.

The judges need to experience:

1. immediate understanding
2. visible physical change
3. timeline manipulation
4. a satisfying “rewind” interaction
5. spatially grounded AI insights
6. recognition of a previous pattern
7. obvious connection to real-world jobsite operations

The wow moment should be:

“I can literally rewind the construction site.”

The second wow moment:

“It remembers that this happened before.”

============================================================
RELIABILITY
============================================================

This is a live hackathon demo.

Favor deterministic behavior.

No dependency should be capable of ruining the demo because:
- API unavailable
- network down
- LLM slow
- model response changes
- login expires
- service rate limits

The whole demo should work locally after npm install.

============================================================
DEMO MODE
============================================================

If helpful, add a discreet “Demo Reset” control.

It can instantly reset:

date:
Today

time:
2:18 PM

AI panel:
open

historical mode:
off

camera:
default

This is extremely useful for presentation rehearsals.

Could also support keyboard shortcuts if trivial:

R = reset
Space = play/pause
Left/right = timeline

Optional.

============================================================
LOADING
============================================================

If startup takes any time, create a tasteful loading screen:

CAT JOBSITE TIME MACHINE

“Reconstructing site memory…”

Then transition into the site.

No ugly loading flashes.

============================================================
EMPTY/ERROR STATES
============================================================

Not important.

This is a controlled demo.

Optimize for the golden path.

============================================================
ACCESSIBILITY
============================================================

Not the central hackathon track, but still:

- readable text
- high contrast
- sensible click targets
- avoid tiny fonts

============================================================
CODE QUALITY
============================================================

Keep code clean enough to maintain during the hackathon.

Prefer components like:

App
JobsiteScene
Terrain
HaulRoad
HaulTruck
Excavator
Weather
Timeline
InsightsPanel
InsightCard
MetricDisplay
HistoricalMemoryCard

Possible files:

src/
  App.tsx
  data/
    timeline.ts
    historicalEpisode.ts
  components/
    Header.tsx
    Timeline.tsx
    InsightsPanel.tsx
    MetricCard.tsx
  scene/
    JobsiteScene.tsx
    HaulTruck.tsx
    Excavator.tsx
    Terrain.tsx
    Weather.tsx
    HaulRoad.tsx
  styles/

But adapt to whatever structure is appropriate.

============================================================
IMPLEMENTATION ORDER
============================================================

Work in THIS priority order:

PRIORITY 1
Make the app boot and render the polished main layout.

PRIORITY 2
Create recognizable 3D site.

PRIORITY 3
Make timeline control current state.

PRIORITY 4
Make physical changes visible when timeline changes.

PRIORITY 5
Create AI insight cards.

PRIORITY 6
Clicking insight jumps/highlights.

PRIORITY 7
Historical memory card + jump.

PRIORITY 8
Visual polish / animation.

PRIORITY 9
Optional extras.

Never spend substantial time on Priority 9 while 1–8 are unfinished.

============================================================
ACCEPTANCE TEST
============================================================

Before declaring success, verify this exact sequence works:

1. Launch app.

2. I immediately see a good-looking construction site.

3. I see:
315 t/hr
↓23%

4. I drag timeline backward to 1:20.

5. Rain disappears.

6. Trucks are operating normally.

7. Production returns around 410 t/hr.

8. I move to 1:32.

9. Rain appears.

10. I click:
“1:41 PM — Mobility Change.”

11. Timeline moves to 1:41.

12. East Haul Road and/or trucks visually highlight.

13. Trucks appear slower.

14. I click:
“1:49 PM — Congestion Detected.”

15. Three trucks visibly queue.

16. I click:
“2:06 PM — Utilization Change.”

17. Excavator visibly appears idle.

18. I return to 2:18.

19. Production shows 315 t/hr / ↓23%.

20. I see:
SIMILAR EVENT FOUND — SEPTEMBER 18 — 87% MATCH

21. I click it.

22. Interface transitions to September 18.

23. Historical site state appears.

24. There is an obvious:
RETURN TO TODAY
control.

25. I click Return to Today.

26. App reliably returns to current episode.

27. Refreshing the page does not break anything.

28. npm run build succeeds.

============================================================
SUCCESS CRITERIA
============================================================

A judge should understand the product in under 10 seconds.

A judge should say something mentally equivalent to:

“Oh, it's Google Maps/Time Machine for the construction site.”

or:

“Oh, you can rewind the jobsite.”

The project should NOT require a long explanation before the demo becomes interesting.

============================================================
IF YOU HAVE TO CUT FEATURES
============================================================

Cut in this order:

1. extra charts
2. free camera movement
3. dozer
4. fancy terrain
5. calculated similarity
6. true interpolation
7. extra environmental metrics
8. animated excavator arm

DO NOT CUT:

- 3D site
- timeline
- rain/physical state changes
- visible truck slowdown/queue
- AI insight panel
- historical event jump
- production impact

============================================================
IF 3D BECOMES A PROBLEM
============================================================

Do NOT spend the whole project fighting Three.js.

A polished 2.5D/isometric environment is acceptable as fallback.

For example:
SVG / Canvas / CSS scene with:
- illustrated machines
- pathways
- animated truck positions
- dynamic weather
- spatial highlighting

The EXPERIENCE matters more than the renderer.

But attempt proper 3D first if it is straightforward.

============================================================
OPTIONAL WOW DETAILS
============================================================

Only after MVP works:

- animated rain intensity
- dynamic shadows
- wet road material
- timeline trail
- tiny heatmap overlay
- camera easing to event
- particle highlight
- glowing site labels
- “reconstructing memory…” transition when jumping dates
- historical/current split comparison
- ghost positions showing previous machine movement
- subtle scrub sound if appropriate
- mini “before / after” metric badges

Do not let these endanger reliability.

============================================================
IMPORTANT LANGUAGE
============================================================

Use:

“memory”
“physical state”
“episode”
“historical pattern”
“observable change”
“data-grounded”
“spatial-temporal”
“rewind”
“reconstruct”
“similar episode”

Avoid excessive:
“AI-powered”
“revolutionary”
“predictive”
“caused by”
“digital twin” everywhere
“agentic” buzzwords

We want it to sound credible.

============================================================
PRODUCT ROADMAP — NOT MVP
============================================================

If there is a small Future / Vision section somewhere, the natural progression is:

TODAY
“What changed?”

NEXT
“Have we seen this before?”

THEN
“What worked last time?”

FUTURE
“What may happen next?”

Production future data sources could include:

- Caterpillar telematics
- machine GPS
- payload data
- operating state
- idle time
- faults
- environmental sensors
- weather
- cameras
- drone imagery
- LiDAR
- terrain scans
- site planning systems

But none are necessary in the prototype.

============================================================
FINAL INSTRUCTION
============================================================

DO NOT respond to me with a giant design document.

DO NOT stop after creating a plan.

DO NOT merely provide code snippets.

INSPECT THE REPOSITORY / ENVIRONMENT YOU HAVE.

THEN ACTUALLY BUILD THE APPLICATION.

Make reasonable decisions without waiting for permission.

Run it.

Fix errors.

Run the build.

Verify the golden demo path.

If something is unavailable, choose the simplest reliable fallback and continue.

The target is a polished, deterministic hackathon prototype that tells an unforgettable story:

A manager sees production down 23%.

They ask:

“What changed?”

They drag backward through time.

They watch rain arrive, trucks slow, a queue form, an excavator idle, and production decline.

AI organizes the evidence into a timestamped story.

Then the site says:

“We’ve seen this before.”

The manager jumps back to a similar event from weeks earlier.

That is Jobsite Time Machine.

DON’T JUST MONITOR YOUR JOBSITE.

REMEMBER IT.

Now build it.
