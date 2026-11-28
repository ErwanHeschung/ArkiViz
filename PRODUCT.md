# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + React + `@xyflow/react` (custom nodes and edges) + `elkjs` in a web worker; plain CSS modules and CSS variables; native `<dialog>`, `popover`, `<details>`; `lucide-react` icons; one self-hosted variable font. Static site built from git, one per branch, no backend. Core logic shared with the CLI lives in `packages/core`. Decided with the user, see `PLAN.md`.

## Users

Engineers and tech leads on teams where AI agents now write most of the low-level code. They need the big picture: what exists, how it connects, which paths matter, without reading the code.

## Product Purpose

ArkiViz keeps a human-readable architecture map of one or many repos, at zoomable levels (landscape → system → container → component, never code), with step-through simulation of real paths such as a card payment or a sign-up. Success: a reader understands a system or a change faster from the map than from the code, and trusts that the map is current.

## Positioning

The map is kept current by agents and reviewed by humans: each structural PR gets an architecture-impact note, the model updates itself after merge, and flows are validated against real relations so they cannot silently drift. Diagram tools are drawn by hand and go stale; code-visualizers show code, not architecture.

## Operating Context

People open the viewer in four moments:

- **PR review**: from a PR comment link, to see the diagram diff of a change.
- **Onboarding and exploring**: learning an unfamiliar system, drilling down, following flows.
- **Meetings and presenting**: screen-shared walkthroughs of a flow or a decision.
- **Incidents**: "what breaks if X is down?", under time pressure.

The model lives in git (an orphan `arkiviz` branch per repo plus a workspace repo); the viewer is read-only, edits go through git.

## Capabilities and Constraints

- Element levels: system, container, component, external, actor; containers have a free `kind` (service, database, queue, ui, job…). Unloaded repos appear as stubs.
- Views lift relations to the current zoom level; outside elements appear as context nodes; edges merge with counts and labels; async edges are distinct.
- M1 viewer: canvas, drill-down + breadcrumb, details panel, ⌘K search, tag and owner filters, focus mode, impact view, SVG/PNG export, light and dark.
- Later: flow player (M2), multi-repo landscape (M3), branch switcher and diff mode (M4).
- No in-browser editing, no manual layout, no auth in the first versions.
- Terminology: workspace, slice (one repo's model), element, relation, flow, step, branch (flow alternative), stub.

## Brand Commitments

Name: **ArkiViz** (playful misspelling of "archi viz", the user likes that tone). Open source, for any team: the viewer is the project's public face.

## Evidence on Hand

- Example model: `examples/shop` (web, payments, catalog slices, workspace with a `customer` actor and the *Card payment* flow).
- No users, testimonials, benchmarks, logo or brand assets yet. Do not invent them.

## Product Principles

1. **Understanding over drawing.** Every screen answers a question a human has about the system; nothing is decoration.
2. **Trust is the feature.** Show what is stale, stubbed, or unvalidated instead of hiding it.
3. **One level at a time.** Never show the whole graph; zoom is the way to more detail.
4. **Instant, alive, never in the way.** The UI responds immediately. Motion explains: the camera flies into what you open and back out when you go up, traffic runs along every line in the direction of the call, a lit route runs its lamps. It never delays input, and reduced motion turns all of it off.
5. **Readable by a stranger.** A new engineer, a reviewer from another team, or a meeting audience must follow without explanation.

## Accessibility & Inclusion

Keyboard navigation of the canvas and panels, WCAG AA contrast in both themes, relation kinds and diff states never encoded by colour alone, `prefers-reduced-motion` respected.
