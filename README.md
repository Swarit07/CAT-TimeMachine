# Cat Track: Jobsite Time Machine

Don't just monitor your jobsite. Remember it.

A local university hackathon prototype that lets a site superintendent rewind a simulated production slowdown. All assets, observations, and events are simulated. The project is independent of Caterpillar Inc.

## Current milestone: M1

- Dark industrial layout with a labeled 2D site schematic.
- Scrubbable timeline from 1:20 PM to 2:18 PM.
- Production, rainfall, road speed, queue, and excavator idle metrics.
- Five clickable event cards with schematic highlights and chronological narration.
- Play/pause, one-minute keyboard stepping, baseline rewind, and Demo Reset.
- Pure state interpolation and both current/historical datasets.
- Locally bundled fonts and assets; no backend, account, API key, or external runtime data.

The 3D scene and historical-event navigation are upcoming milestones. The current schematic is not a finished 3D demo. Historical data is prepared but not yet reachable from the interface.

## Run locally

Use Node 24 LTS (`.nvmrc`) and npm. Dependencies are pinned in `package-lock.json`.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. For the built demo:

```sh
npm run build
npm run preview
```

Open http://127.0.0.1:4173. Keep this local server running for an internet-disconnected presentation. No service worker or cold-load offline cache is implemented.

## Controls

| Control | Result |
| --- | --- |
| Drag timeline | Change the current time and pause playback |
| Click an event card or timeline marker | Jump to that time and highlight its schematic feature |
| Space | Play/pause when focus is outside an interactive control |
| Left/right arrows | Step one minute when focus is outside an interactive control |
| R or Demo Reset | Return to 2:18 PM, pause, open insights, clear highlight |
| Rewind button | Return to 1:20 PM baseline |
| Panel button | Collapse/reopen insights |

Native controls retain their standard keyboard behavior when focused.

## Check

```sh
npm test
npm run build
```

Eight tests cover exact episode keyframes, rain onset, forward/backward determinism, bounded interpolation, invalid input, timestamps, and chronology. The production build and a React render/server smoke check passed at M1. Visual browser QA remains pending because the configured gstack browser could not launch under the current macOS sandbox permissions.

## Structure

```text
src/
  App.tsx                    Playback and selection state
  components/                Header, timeline, insights, metrics, site schematic
  data/
    timeline.ts              Today's episode and pure getState(minute, episode)
    historicalEpisode.ts     September 18 and recorded resolution
    insights.ts              Simulated event cards and chronological summaries
    timeline.test.ts         State and chronology checks
  styles.css                 Local fonts, colors, layout, responsive rules
```

Product references are preserved in `SPEC.md`, `BUILD_HANDOFF.md`, and `CONTEXT_BRIEF.md`. Current milestone decisions and remaining work are in `docs/BUILD_STATUS.md`.

## Next milestone

M2 replaces the central schematic with a procedural 3D site: excavator, three haul trucks, East Haul Road, loading and dump areas. Use React Three Fiber 9 and Drei 10 with the current React 19 installation, confirming peer dependencies at installation. The data and controls are already separated from the renderer.

## Git and deployment

The project uses branch `main` with `origin` pointing to [Swarit07/ProductSpaceHackathon](https://github.com/Swarit07/ProductSpaceHackathon). No deployment has been created.

The production output is the `dist/` directory. For a future Vercel deployment, installing the CLI with `npm i -g vercel` enables deployment and log commands. It is not needed to develop or present this local prototype.

Official setup references: [Vite](https://vite.dev/guide/), [React](https://react.dev/reference/react/useEffect), [Vercel project configuration](https://vercel.com/docs/project-configuration).
