---
name: ArkiViz viewer
description: An architecture schema you can walk into; shape and colour code say what each element is, lit lines say what it touches.
colors:
  panel-grey: "#e1e5e7"
  panel-grey-night: "#1c2320"
  seam: "#cfd5d8"
  surface: "#ffffff"
  surface-night: "#161b19"
  sheet: "#f5f7f8"
  sheet-rule: "#d3d9dc"
  fringe: "#f5f7f8"
  hatch: "#b8c0c4"
  ink: "#1b201d"
  ink-2: "#49514b"
  line-grey: "#7c868d"
  line-strong: "#3e474d"
  desk: "#232925"
  desk-raised: "#2d3430"
  desk-rule: "#3a423d"
  desk-ink: "#e7ebe7"
  desk-ink-2: "#a3ada6"
  id-plate: "#141816"
  id-plate-ink: "#f1f3ef"
  lamp-route: "#e39a0b"
  lamp-occupied: "#d2392b"
  lamp-ok: "#2e9e5b"
  lamp-off: "#59625c"
  kind-system: "#3f4bb8"
  kind-person: "#7a5230"
  kind-ui: "#c2366f"
  kind-mobile: "#9c2fa0"
  kind-gateway: "#a14a12"
  kind-service: "#1f66c4"
  kind-function: "#087a99"
  kind-worker: "#4f6b1a"
  kind-component: "#35627a"
  kind-database: "#0b7a5c"
  kind-cache: "#a3352a"
  kind-queue: "#7342c9"
  kind-storage: "#876400"
  kind-external: "#66707a"
typography:
  display:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 680
    letterSpacing: "0.03em"
    fontVariation: "'wdth' 82"
  headline:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 680
    lineHeight: 1.1
    letterSpacing: "0.05em"
    fontVariation: "'wdth' 80"
  title:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    lineHeight: 1
    letterSpacing: "0.05em"
    fontVariation: "'wdth' 80"
  body:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "17px"
    fontFeature: "'tnum'"
  label:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 560
    lineHeight: 1
    letterSpacing: "0.06em"
    fontVariation: "'wdth' 88"
  ui:
    fontFamily: "Archivo Variable, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 520
  mono:
    fontFamily: "ui-monospace, SF Mono, Cascadia Mono, Menlo, monospace"
    fontSize: "0.92em"
rounded:
  tag: "2px"
  control: "3px"
  sheet: "4px"
  swatch: "5px"
  overlay: "6px"
  chip: "7px"
  plate: "8px"
  system: "10px"
  phone: "14px"
  pill: "999px"
spacing:
  tile: "48px"
  half-tile: "24px"
  inset: "12px"
  plate-gap: "10px"
  desk-height: "56px"
  sheet-width: "360px"
components:
  plate:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plate}"
    padding: "0 12px"
    height: "56px"
  plate-chip:
    rounded: "{rounded.chip}"
    size: "30px"
  open-button:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 8px"
    height: "26px"
  track-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  desk-button:
    backgroundColor: "{colors.desk-raised}"
    textColor: "{colors.desk-ink}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "34px"
  sheet-action:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "36px"
  schedule:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sheet}"
    padding: "18px 18px 22px"
    width: "360px"
  key:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.overlay}"
    padding: "9px 14px"
  breadcrumb-plate:
    backgroundColor: "{colors.id-plate}"
    textColor: "{colors.id-plate-ink}"
    rounded: "{rounded.control}"
    height: "36px"
  find-input:
    backgroundColor: "{colors.desk-raised}"
    textColor: "{colors.desk-ink}"
    rounded: "{rounded.overlay}"
    padding: "0 18px"
    height: "52px"
---

# Design System: ArkiViz viewer

## Overview

**Creative North Star: "The Lit Schema"**

Every level reads like a real architecture schema: each element is drawn in its kind's standard shape (cylinder, pipe, browser window, hexagon, bucket) with its kind's colour code on the outline and icon, carries a one-line role, and every question (what is this, what does it touch, what breaks) is answered by lighting the lines. Colour lives on outlines, icons and lit lines; the surface under everything is one quiet neutral.

Lineage: the world began as a railway signal-box mimic panel and was revised at the user's direction after the first build (too sober, kinds not distinguishable). Kept from the mimic: lit routes, lamps whose shape carries state, dashed fringe plates for the outside world, the dark control desk and the dark breadcrumb identifier plate. Day and night themes share every rule; night only swaps neutrals and lifts kind codes.

**Key Characteristics:**
- Fixed kind set: shape + colour code + lucide icon per kind, listed in the key only when present on the level.
- Thin grey orthogonal lines with rounded bends; dashed for async; traffic dots run in the call's direction.
- State is lamp shape + colour + a word, never colour alone.
- One face (Archivo variable): condensed caps for names, normal width for the role line, tabular figures.
- Readable first: the camera never fits below reading size.

## Colors

A cool grey panel with neutral surfaces; fourteen kind codes appear only as strokes and icons; amber and red appear only when something is lit.

### Primary
- **Route Amber** (`lamp-route`): the selection's route and hover route, on-route lamps, the active filter border, the Find caret, text selection, the desk count badge. The one "look here" colour.
- **Impact Red** (`lamp-occupied`): what depends on the selection: red lines, the square impact lamp, the D-distance badge, the impact action lamp.

### Secondary
- **Kind codes** (`kind-*`): one per kind, every one at least 4.5:1 on white. Used for the plate outline, the shape's accent stroke, the icon and the key swatch border. At night they are mixed with white (`--kind-strength: 60%`) so they read on the dark panel.
- **Clear Green** (`lamp-ok`): the status lamp on the desk when the panel is complete.

### Neutral
- **Panel Grey** (`panel-grey` / `panel-grey-night`): the canvas, ruled by a 48px **Seam** (`seam`) line grid.
- **Surface** (`surface` / `surface-night`): body fill of every plate and every line-label pill.
- **Sheet** (`sheet`, rule `sheet-rule`): the key, the schedule, the zoom stack. Matches `surface-night` at night.
- **Fringe** (`fringe`) and **Hatch** (`hatch`): fill of dashed context plates, and of not-loaded stubs.
- **Ink / Ink 2** (`ink`, `ink-2`): text and secondary text (kind·tech line, labels, dt cells).
- **Line Grey / Line Strong** (`line-grey`, `line-strong`): unlit relation strokes and arrowheads; traffic dots.
- **Desk** (`desk`, `desk-raised`, `desk-rule`, `desk-ink`, `desk-ink-2`): the control desk and the Find dialog; dark in both themes.
- **Identifier Plate** (`id-plate`, `id-plate-ink`): the breadcrumb plate, dark in both themes.
- **Lamp Off** (`lamp-off`): disabled action lamps and breadcrumb separators.

### Named Rules
**The Outline Rule.** A kind's colour goes on strokes, icons and dots. A plate's body is always the neutral surface; the only kind-tinted areas are the icon chip (13%) and the shape's accent part such as a cylinder lid (14%).

**The Two Lamps Rule.** Amber and red are reserved for lit state. Nothing decorative is amber or red, and no kind code is lit.

**The Night Lift Rule.** Dark theme never redefines a kind code; it mixes it with white at `--kind-strength: 60%`.

## Typography

**Display Font:** Archivo Variable (self-hosted via @fontsource, width axis), fallback system-ui
**Body Font:** Archivo Variable
**Label/Mono Font:** ui-monospace stack for ids (`payments:api`)

**Character:** One face doing two jobs: condensed tracked caps for names reads as an engineering label; normal-width sentence case for the role line reads as prose. Tabular figures everywhere.

### Hierarchy
- **Display** (680, 1.5rem, wdth 82, caps): full-screen notice titles only.
- **Headline** (680, 1.125rem, wdth 80, caps, 0.05em): the schedule's element title.
- **Title** (650, 0.9375rem, wdth 80, caps, 0.05em): plate names; Find results and schedule relation names use the same treatment at 0.8125/0.75rem.
- **Body** (400, 0.8125rem, 17px line): plate role line (two-line clamp), desk text, schedule rows. Schedule description is 0.9375rem / 1.5, max 60ch.
- **Label** (560-650, 0.6875rem, wdth 86-88, caps, 0.06-0.08em): kind·tech line, schedule dt cells and section titles, tags, D badge.
- **UI** (520, 0.75rem): line-label pills, key rows, hints, breadcrumb (620, wdth 78, caps, 0.08em).

### Named Rules
**The Role Line Rule.** Every plate carries three lines: NAME in condensed caps, one role sentence, KIND · TECH in small caps. A plate without a role line is a gap the status reports, not a style.

## Layout

One level fills the screen above a 56px desk. Elements are placed by elk's layered algorithm, direction RIGHT or DOWN chosen to fit the screen, on a 48px tile: 48px between nodes, 4 tiles between layers (2 when DOWN), half a tile between parallel lines and between lines and plates. Plate widths come in whole tiles (minimum 4); heights come from the kind (56-68px).

- **Overlays sit 12px from the panel edges:** breadcrumb top-left, key top-right, zoom stack bottom-right, schedule (360px) on the right; at 900px and up the panel shrinks by 384px when the schedule is open.
- **Fit floor 0.85, ceiling 1.25.** A level is fitted with 84px top padding and 48px elsewhere, never below reading size; pan for the rest. Manual zoom ranges 0.25-3.
- **Selection framing floor 0.7.** On select, the camera frames the selection with everything lit, steps back no further than 0.7, and nudges so the selected plate is never cut.
- **Phone (under 760px):** opens on one plate at zoom 1, centred under the breadcrumb (72px from top); desk drops hints, shortcuts and meta. Under 900px the schedule becomes a bottom sheet (8px inset, max 62vh) and framing uses only the area above it. Under 520px filters and export leave the desk.

## Elevation & Depth

Hybrid: the panel is flat; floating sheets (key, schedule, zoom, breadcrumb) share one soft ambient shadow, plates float on drop-shadows that deepen on hover, dialogs on the desk use heavier dark shadows. Glow belongs only to lit lamps and lit lines.

### Shadow Vocabulary
- **Sheet** (`--shadow`): key, schedule, zoom stack, breadcrumb plate.
- **Plate rest / hover** (two stacked drop-shadows on the outline): lifts with the plate on hover. Dashed context plates have none.
- **Desk popover / Find** (`0 8px 24px` / `0 16px 48px` black): only on the dark desk layer.
- **Lamp glow** (`0 0 8px` lamp colour; lit lines `drop-shadow 0 0 4px` at 55%): state only.

### Named Rules
**The Glow Means Lit Rule.** A glow appears only on amber or red state. Nothing at rest glows.

## Shapes

Shapes are semantic, not decorative: each kind's silhouette is its standard diagram symbol.

| Kind | Label | Shape | Colour code | Icon (lucide) | Height |
|---|---|---|---|---|---|
| system | System | thick box (3px stroke, 10px radius) | `kind-system` | Boxes | 56 |
| person | Person | pill | `kind-person` | User | 56 |
| ui | Web app | browser window (title bar + 3 dots) | `kind-ui` | AppWindow | 64 |
| mobile | Mobile app | phone (14px radius, speaker slot) | `kind-mobile` | Smartphone | 64 |
| gateway | Gateway | hexagon | `kind-gateway` | Network | 56 |
| service | Service / API | box (8px radius) | `kind-service` | Server | 56 |
| function | Function | cut-corner box | `kind-function` | SquareFunction | 56 |
| worker | Worker | double box | `kind-worker` | Cog | 56 |
| component | Component | box | `kind-component` | Component | 56 |
| database | Database | cylinder | `kind-database` | Database | 68 |
| cache | Cache | cylinder | `kind-cache` | Zap | 68 |
| queue | Queue / topic | horizontal pipe | `kind-queue` | Rows3 | 56 |
| storage | Storage | bucket | `kind-storage` | Archive | 60 |
| external | External | dashed box | `kind-external` | Globe | 56 |
| stub | Not loaded | dashed box on hatch | `kind-external` | CircleDashed | 56 |

Outline stroke 1.75px (selected 3.5px). Context plates (other systems, externals, stubs) are dashed `5 4` at 1.5px with no surface of their own. Controls are near-square (2-4px); floating sheets 4-6px; pills only for line labels and the Open button.

## Components

### Plate (signature)
Shape outline in the kind colour on the surface; a 30px icon chip; NAME / role line / KIND · TECH; a lamp; an always-visible **Open** button (Maximize2 icon + child count) when the element has an inside; a red **D*n*** badge on the top-right corner in impact mode, outside the text flow. Hover lifts 2px. Dimmed plates drop to 28% opacity.

### Lamps

| State | Lamp | Outline / extra |
|---|---|---|
| off | hollow 9px ring, 55% ink | 1.75px kind outline |
| selected | filled dot in kind colour | outline 3.5px, solid |
| route (on the selection's or hover's route) | filled amber dot + glow | amber lines |
| occupied (depends on selection) | filled red square + glow | red lines, D-distance badge |
| status ok / warn (desk) | green dot / amber diamond | "Panel complete N/M described" or the gap named |
| disabled action | Lamp Off square | |

### Lines (Track) and the key

| Line | Stroke | Traffic dots |
|---|---|---|
| Call | 1.75px Line Grey, rounded bends (14px), small arrowhead | every 26px, 1.5s loop |
| Event (async) | same, dashed `6 5` | every 44px, 2.6s loop |
| Selected route | 3px amber + soft glow | surface-coloured, 0.9s loop |
| Depends on selection | 3px red + soft glow | surface-coloured, 0.9s loop |
| Current step (flow player) | 3px amber + soft glow | surface-coloured, runs the way the step travels (reversed for replies and consumed events) |
| Steps done | 2.25px amber, no glow | none |
| Steps to come | 2px amber dotted `2 5`, arrowhead at 60% | none |
| Open line | 3px ink | surface-coloured |

Labels are UI-size pills on the surface with a 1px sheet-rule border, placed clear of plates; a lit label takes the lamp colour on its border. Labels are buttons: clicking one (or the line) opens the line sheet. A line that carries a payload ends its label with a mono `{ }` mark, and hovering (or keyboard-focusing) the label shows a **payload preview** under it: a small sheet (schedule surface, sheet rule, `--shadow`) with, per relation that carries something, its label when the line says more than it, each side in caps (schema title in mono at the right), and up to 12 rows of mono field name, `?` when optional, type right-aligned in Ink 2, nested fields indented two levels deep, then "+N more fields" and a "Click for details" foot; at most three relations. Instant, no motion; hidden on dimmed lines. The **key** (top-right sheet) lists only the kinds and line types present on the level, drawn with the panel's own strokes and a 20px swatch per kind.

### Control desk
Dark 56px strip: Find (Ctrl/Cmd K), Tags and Owners filters, a one-line hint (or the impact banner with Done), status button, export, theme. Buttons: 34px, 3px radius, desk-raised with desk-rule border; hover brightens the border; an active filter takes an amber border. Popovers anchor above their button.

### Schedule
Details sheet on the right (bottom sheet on phones): title, mono id, role sentence, a ruled dl (caps dt), outlined actions (Open its N parts; Show / Hide impact with a red lamp), and relation lists by direction with async marked by a dashed tag.

### Flow player
Takes the schedule's place (same sheet; 46vh bottom sheet on phones). Title + "Flow · N steps · forks" meta; a current-step card with a 1px amber border: prev / "Step n of N" / next (34px), FROM → TO as underlined caps links, label, note, a contextual action (show where it happens / open it), the payload. Then a ruled numbered step list: number rings go amber for done, filled amber for now (row tinted 12%); forks sit before their first step as "Then" plus pill options, the chosen one amber. Plates of the current step take an amber 3px outline. The whole flow is drawn at once and numbered like the list: each line's label lists its steps, each number followed by that step's own label (a reply reads "5 402 card declined", not the call's label), and arrowheads sit where the played steps arrive (both ends when a line is travelled both ways), and a plate carries (top-left, on its outline) the numbers of steps that happen inside it on this level; 18px rings, amber for done, Sheet Rule for to come, filled amber with glow for now. Stepping never re-lays out or moves the camera unless the current step is out of view; only the current line redraws. Desk hint: "Playing X · ← → to step · Esc to stop". Keys: ←/→ step, Esc stops.

### Line sheet and payloads
The line sheet (same sheet) lists each relation a line merges: FROM → TO links, label, async tag, payload. A payload is a stack of native `<details>` (Request / Response / Message, schema title in mono at the right), each a ruled field tree: mono field name, type in Ink 2 (enums as `a | b`, arrays as `T[]`, format after a dot), "optional" in italics, description below, nested fields indented behind a 1px rule; the contract ref sits at the bottom in mono. Only the first side starts open, and only on wide screens.

### Branches and changes
A branch switcher on the desk (GitBranch icon + branch name; popover lists every branch with "default", build age and commit) when the site has several. On a non-default branch, a **Changes** button (GitCompare + `+a −r ~c` in the desk change colours) opens: "Compared with <default>", a "Show changes on the panel" switch (URL `diff=0` when off), and every change as a row (UPPERCASE word in its colour, name, changed fields) that jumps to it. On the panel: Added = 2.5px Diff Add outline, Removed = dashed Diff Del outline on the fringe fill with the name struck through, Changed = 2.5px Diff Change outline, each with a small uppercase word badge on the top-right of the outline; a container with changes below carries a neutral "N inside" badge; lines take the same colours (removed dashed, no traffic, label struck through); everything unchanged drops to 50% (lines 40%). Lit states (route, impact, flow) still win over change colours. The schedule opens with a bordered "Changed since <default>" box listing each field as struck-through before → underlined after. The key adds an Added / Removed / Changed group in changes mode.

### Find
Modal dialog on the desk layer: 52px input, results show NAME, kind line and id; the active row gets an amber dot. Arrow keys and Enter.

### Motion

| Motion | Value | Reduced motion |
|---|---|---|
| Plates stagger in | 380ms, 45ms per plate, rise 8px + scale 0.96 | off |
| Plate hover lift | 2px, 160ms | off |
| Rails draw in / async fade in | 520ms / 400ms after 160ms | off |
| Traffic dots | 1.5s / 2.6s / lit 0.9s, linear, infinite | hidden |
| Lamp step | 60ms per hop of distance from the selection | 0ms |
| Level swap (view transition) | 160ms, scale 0.985 in / 1.015 out | off |
| Camera: open flight / arrive / framing | 300ms / 420ms from 0.6x or 1.6x / 320ms | instant |
| Dim, control hover | 160ms / 120ms | kept (state feedback) |

Easing: `cubic-bezier(0.16, 1, 0.3, 1)` throughout; lamps step linear.

## Do's and Don'ts

### Do:
- **Do** draw a new element with its kind's shape, colour code and icon from the fixed table; an unknown kind falls back to its level (container to service).
- **Do** keep every plate body on the neutral surface and put the kind colour on the stroke, icon and chip tint only.
- **Do** give every element a role line, and pair every state colour with a lamp shape or a word.
- **Do** list in the key only what is on the current level.
- **Do** keep camera fits at or above 0.85 and selection framing at or above 0.7.
- **Do** route motion through `--step`, `--swap` and the reduced-motion query so it can be turned off in one place.

### Don't:
- **Don't** fill a plate body with a kind colour or tint it beyond the 13-14% chip and accent parts.
- **Don't** use amber or red for anything but lit state, or add glow to anything at rest.
- **Don't** give context elements (other systems, externals, stubs) a surface of their own; they stay dashed.
- **Don't** add a second typeface; names are Archivo condensed caps, ids are mono.
- **Don't** hide Open behind double-click only; the Open button is always visible on elements with an inside.
- **Don't** open a new kind of overlay for a new detail: flows, paths and lines all use the schedule sheet.
- **Don't** show a change by colour alone: every added / removed / changed mark carries its word.
