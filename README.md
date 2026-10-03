# Cat Track: Jobsite Time Machine

A configurable 3D jobsite simulator with rewindable operational memory, built for the Cat Track: Memory for Physical AI hackathon challenge. All assets and telemetry are simulated; this is an independent university prototype.

## Current state

The `simulation-lab` branch contains the simulator: a procedural 3D quarry with an instanced haul fleet and an articulated excavator, generated truck cycles and production, editable conditions, a timeline you can rewind, branch, and annotate, and saved memories you can replay and compare.

Verified on October 3, 2026: 28 model/memory tests, a clean production build, and headed-browser QA of the full journey with performance measurements on the development machine (see [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md)). The engine is illustrative, not calibrated engineering physics. There is no live data, backend, or AI; "closest conditions" is a transparent settings match.

Mandatory push requirements are in [AGENTS.md](AGENTS.md). Claude Code has a short entry point in [CLAUDE.md](CLAUDE.md).

## Run locally

Use Node 24 LTS (`.nvmrc`) and npm. Dependencies are pinned in `package-lock.json`.

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173/>. First visits start with a short welcome; pick a scenario and press Run simulation. Press `?` in the app for keyboard shortcuts.

```sh
npm test
npm run build
npm run preview
```

The built preview uses <http://127.0.0.1:4173/>. All runtime assets are bundled locally; no API key is required. Browser offline behavior is not yet verified and no service worker is implemented.

## Saved original

The earlier scripted 2D prototype is preserved at `?view=prototype`, in Git tag `prototype-v1`, and in the sibling `cat-track-prototype-v1.zip`. Its components/data remain in the source tree. New simulator files are in `src/simulator/` and `src/scene/`.

## Product references

`SPEC.md`, `BUILD_HANDOFF.md`, and `CONTEXT_BRIEF.md` are the unchanged supplied references. They describe the earlier scripted concept; the user's later request for customizable simulation supersedes that implementation scope. [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) records verification status.

## Git and deployment

Remote: [Swarit07/ProductSpaceHackathon](https://github.com/Swarit07/ProductSpaceHackathon). Select branch `simulation-lab` for the migration checkpoint. `main` contains the earlier prototype. Inspect current Git status before continuing work.

No deployment exists. A future Vercel deployment is optional: installing its CLI with `npm i -g vercel` enables environment, deployment, and log commands. It is not required for local development or presentation.
