---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: []
---

# Viewer — surface brief

Scope: the ArkiViz viewer (static SPA reading model.json). Mode: **Operate**.
Audience and job: engineers and tech leads; first moment to serve is onboarding/exploring (calm reading, drilling, following paths). Also PR review, meetings, incidents.
Must not feel like: a generic SaaS dashboard, or a whiteboard / draw.io sketch.
M1 states: landscape, system, container views; hover; selection; impact; stubs; warnings; empty filter result; light and dark; phone.

## Direction contract

THESIS: Every view reads like a real architecture schema: each element is drawn in its kind's standard shape (cylinder, pipe, browser, hexagon…) with its kind's colour code on the outline, says in one line what role it plays, and every question (what is this, what does it touch, what breaks) is answered by lighting the track. It refuses both the colourless card grid and the colourful whiteboard: colour lives on outlines and icons, never on fills.

OWN-WORLD: Panel ground is cool light-grey with a 48px seam grid by day (#e1e5e7), deep grey-green by night; one neutral surface for plates, key, schedule and controls (white by day, #161b19 by night). Kinds are a fixed base set from the model schema, each with shape + colour code + lucide icon: system indigo (thick box), person brown (pill), ui pink (browser window), mobile magenta (phone), gateway burnt orange (hexagon), service blue (box), function cyan (cut-corner box), worker olive (double box), component steel (box), database green and cache brick (cylinders), queue violet (pipe), storage gold (bucket), external grey (dashed box). Codes are lightened by mixing with white at night (--kind-strength 60%). Context elements (other systems, externals, stubs) are dashed with no surface of their own. Relations are thin grey orthogonal lines with rounded bends and a small arrowhead (user asked for a more modern route look on 2026-11-28); async relations are dashed; small dots run along every line in the call's direction (slower and sparser for events). A lit route turns the line amber (route of the selection or hover) or red (depends on selection), heavier with a soft glow, and its dots run in the surface colour. Labels are small pills on the shared surface. Lamps on plates carry state with shape + colour: amber dot = on the route, red square = depends on selection with a D-distance badge on the outline corner, heavier outline = selected. One face: Archivo variable (condensed caps for names, normal for the role line), tabular figures; ids in ui-monospace. A dark control desk along the bottom.

STORY: The reader sees one level at a time, recognises what each element is from shape and colour before reading, reads its role line, follows the track to see who talks to whom, hovers or clicks to light its routes, and opens it to fly into its inside. Impact is one button in the schedule. They trust it because the status states what it was built from, what is missing, and how much of the map describes its role.

FIRST VIEWPORT: The level's elements laid out by elk (direction chosen to fit the screen), fitted at reading size (zoom floor 0.85, pan for the rest). Top-left breadcrumb plate (LANDSCAPE / PAYMENTS) with an up button. Top-right key: the kinds and the line types present on this level. Bottom-right zoom in / out / fit. A 56px control desk: Find (⌘K / Ctrl K), Tags and Owners filters, a one-line hint (or the impact banner with Done), status lamp with commit and coverage, export, theme. Selecting an element opens a 360px schedule on the right (a bottom sheet on phones). Every element with an inside carries a visible Open ⤢ N button; double-click and Enter also open. Motion: camera flies into the element on open and the new level grows out of it (zooms back on going up), plates stagger in, rails draw in, traffic dots run, lit routes run their lamps, hover lifts; reduced motion turns all of it off.

FORM: Started as the railway signal-box mimic panel (IMPECCABLE’S PICK, seed key 1bed348d); revised on 2026-11-28 at the user's direction after the first build ("too sober, no animation, too complicated to navigate, kinds not distinguishable", then "real schema with a base of items, a colour code each", then "colour on the border, not the fill" and "a legend for the lines"). Kept from the mimic: lit routes, lamps with shapes, fringe plates, control desk.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved
- Flow player (M2) lives on the control desk as a route list with step buttons.
- Payload schemas on relations (M2): `{ }` mark on labels, field tree in the schedule.
- Branch switcher and diff (M4) not designed yet.
