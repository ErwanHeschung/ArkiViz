# ArkiViz — plan

## Why
AI agents now write most low-level code, and humans lose the big picture. ArkiViz keeps a **human-readable architecture map** of one or many repos:

- zoomable levels: landscape → system → container → component (no code level, that's the agents' job);
- **step-through simulation of paths** (payment, user journey), with branches;
- one website per git branch, with diagram diffs;
- an **agent loop that keeps the map current** at minimal LLM cost.

## Decisions
| Topic | Decision |
|---|---|
| Source of truth | git. Each code repo keeps its slice on an **orphan `arkiviz` branch**, never in `main` diffs. Locally that branch is a git worktree at `.arkiviz/` (gitignored on main). A **workspace repo** holds the manifest, cross-repo flows, actors/externals, and descriptions of repos we can't write to. |
| Updates | PR → one upserted "architecture impact" comment, only when structural → after merge a bot commits the patch to the `arkiviz` branch → site rebuilds. Nightly drift sweep as safety net. Humans edit meaning and "why" anytime. |
| Language | **TypeScript** everywhere. The zoom and flow logic must run in the browser too, so one `core` package serves CLI and viewer. Runtime cost is dominated by git, network and LLM calls, not parsing. Revisit Go/Rust only for single-binary distribution or whole-repo code analysis. |
| Runtime | Node 26 LTS (`.nvmrc`) with native type stripping (no build step in dev, `erasableSyntaxOnly`), npm workspaces, `node:test`, `node:util parseArgs`, `fs.watch`. |
| Model files | YAML (`yaml`) validated by **zod**, the single source of truth for types, also exported as JSON Schema for editor autocomplete. |
| Git | the `git` CLI, no library. |
| CI and hosting | GitHub Actions + GitHub Pages. |
| LLM | one structured Messages call per structural PR (not an agent loop), `claude-opus-5-5` at low effort, returns patch ops. Haiku 5.5 only if chosen after an eval. |

## UI
Clean, modern, pro. **Every viewer step goes through `impeccable`**: direction → comp → build → finish review. Canvas nodes and edges are fully custom, never React Flow defaults.

| Layer | Choice |
|---|---|
| Build / dev | Vite (reused by `arkiviz dev`) |
| Framework | React |
| Canvas | `@xyflow/react`, custom nodes and edges |
| Layout | `elkjs` in a web worker, layouts precomputed at build time |
| Styling | plain CSS, CSS modules, CSS variables from impeccable's `DESIGN.md`; light/dark by swapping variables |
| Primitives | native `<dialog>`, `popover`, `<details>`, `<input type="search">` |
| Search | ⌘K palette on `<dialog>` with a small fuzzy filter |
| Icons | `lucide-react` |
| Font | self-hosted variable font via `@fontsource`, picked by impeccable |
| Motion | instant UI; motion only for state changes (drill in/out via View Transitions API, flow steps via CSS transitions) |
| State | React state, the URL holds the view (`?view=payments.api&flow=card-payment&step=3`) |
| Data | static `model.json`, no backend |

## Repo layout (grows per milestone, nothing scaffolded ahead)
```
ArkiViz/
  packages/core/      pure TS, runs in Node and browser
    schema.ts         zod: Slice, Relation (later Flow, Workspace, PatchOp)
    graph.ts          slices → one graph with full ids `scope:container.component`;
                      duplicate ids, dangling refs, foreign sources, self loops, stubs for unloaded repos
    lift.ts           view(focus) → visible nodes + aggregated edges
    flow.ts           flatten branches, project steps onto a view
    query.ts          dependents, path A→B, flows through X
    diff.ts           (M4) model A vs model B
    patch.ts          (M5) apply PatchOp[] to a slice
  packages/cli/       check, build, dev, query, init, propose, sweep
  packages/viewer/    Vite SPA reading model.json; DESIGN.md + theme tokens
  examples/shop/      3 repo slices + workspace, used by tests, dev and design
  action/             reusable GitHub Action (M4–M5)
  skills/arkiviz-init/  Claude Code skill to bootstrap a slice from code (M5)
```

## Model format
A **slice** describes one repo (see `examples/shop/payments/model.yaml`):

```yaml
system: payments
name: Payments
owner: team-payments
containers:
  api:
    kind: service            # person | ui | mobile | gateway | service | function | worker | database | cache | queue | storage
    tech: Go
    components:
      checkout: { desc: Handles /pay }
      ledger:   { desc: Double-entry records }
  db: { kind: database, tech: Postgres }
externals:
  stripe: { desc: Card processor }
relations:
  - { from: api.checkout, to: api.ledger, label: writes entry }
  - { from: api.checkout, to: stripe, label: charge card }
```

- **Ids** resolve inside the file's own scope. Other scopes use a prefix: `payments:api.checkout`. The workspace scope is `workspace` (actors, shared externals).
- Relations are declared in the slice of the **caller**, at the most detailed level known.
- Explicit `{ from, to }` objects only, no arrow-string shorthand.
- **`desc` is the element's role in one line** ("Records every money movement"), written for a newcomer. The viewer prints it on the plate under the name; the status popover reports coverage ("23 of 25 describe their role"). The agent loop proposes a `desc` for every element it adds, and the bootstrap skill writes one for each.

**Lifting (the core of zoom).** In a view focused on F, an endpoint inside F maps to its ancestor that is a direct child of F. An endpoint outside F maps to its ancestor that is a child of its lowest common ancestor with F, and is shown as a context node. Self-loops are dropped; duplicate edges merge, keeping count and labels.

**Payloads.** A relation can say what travels on it: `request` / `response` for a call, `message` for an async event. Prefer a **ref** into a contract the repo already has (OpenAPI, AsyncAPI, JSON Schema, by file + JSON pointer), so the code stays the source of truth and agents never re-type fields. Inline fields are the fallback when no contract file exists.

```yaml
relations:
  - from: api.checkout
    to: stripe
    label: charge card
    payload:
      request: contracts/stripe.yaml#/components/schemas/Charge
      response: contracts/stripe.yaml#/components/schemas/ChargeResult
  - from: api.ledger
    to: events
    label: payment.settled
    kind: async
    payload:
      message: { paymentId: string, amount: integer, currency: string }
```

`build` resolves refs (with nested `$ref`s) and embeds the resolved schema in `model.json`, so the static site needs no access to the repo. `check` fails on a ref that doesn't resolve.

 `a → b` is valid if and only if some relation connects them, in either direction (replies and consumed events travel back along the same relation), where each endpoint matches by ancestry: x is a or an ancestor or descendant of a, same for y and b. So flows can be written more or less detailed than the relations, but can't drift from reality. Steps are projected with the same lifting; consecutive steps that collapse inside one node render as an internal pulse. `branch:` blocks hold alternatives (success / declined / timeout).

## Milestones

### M0 — Bootstrap
- [x] Repo, `PLAN.md`, `README.md`, `.gitignore`, root `package.json`.
- [x] `examples/shop`: web, payments, catalog slices + workspace with one flow.
- [ ] Optional: `arkiviz.dev` domain, `arkiviz` npm placeholder.

### M1 — One repo + viewer
1. [x] core: `schema` (fixed kind set), `graph`, `lift`, `query` (dependents/impact), with tests.
2. [x] cli: `arkiviz check <dir...>`, `arkiviz build <dir...> -o out/` (model.json + viewer), `arkiviz dev <dir...>` (Vite, reloads on model.yaml changes).
3. [x] **impeccable direction**: started as a signal-box mimic, revised with the user into a schema look (kind shapes, colour on outlines, role lines, key for kinds and lines, motion). Contract in `packages/viewer/.impeccable/surfaces/index-html.md`, system in `packages/viewer/DESIGN.md`.
4. [x] viewer: open/up with camera flights + breadcrumb, details panel (role, owner, tech, repo, dependents, calls), ⌘K find, tag/owner filters, hover/selection route lighting, impact view, SVG/PNG export, light/dark, phone. Layout runs in the browser (elk in a worker); precompute at build if big models get slow.
5. [x] **impeccable finish review** and fixes.

### M2 — Flows
- [x] Flow schema with `branch:` blocks; every step must have a relation behind it (either direction, any detail); steps project onto every level.
- [x] Flow player (impeccable): list from the desk and from "Flows through it", step ←/→, branch picker, current step lit at any level (trail for steps done, traffic runs the way the step travels), step notes, "show where it happens" / "open it" when a step is off-level or inside one plate. State in the URL.
- [x] Path finder A→B ("Trace a path to…"), plays like a flow; events travel from the queue to its consumers.
- [x] `arkiviz query element|flow|dependents|path [--json] [--pick k=v] -i <dir>`, the future MCP surface.
- [x] **Payloads**: `payload` on relations (request / response / message; contract refs incl. another repo's `payments:contracts/…`, nested and circular `$ref`; inline fallback), resolved and embedded at build.
  - [x] Viewer (impeccable): lines that carry a payload show a `{ }` mark on their label. Clicking a line opens it in the details panel: from → to, then a collapsible field tree (name, type, required, enum, nested objects and arrays) and a link to the contract file. A lifted line lists each relation it merges.
  - [x] The flow player shows the payload of the current step (a reply leads with the response).
  - Agent loop: refs need no LLM to stay current; the gate only re-checks that they still resolve. Protobuf / Avro later, on demand.

### M3 — Multi-repo workspace
- [x] `arkiviz.yaml`: `repos: { name: { path } | { git, branch? } | {} }`. Git remotes: shallow fetch of the `arkiviz` branch (or `branch`) into `.arkiviz/repos/<name>`, once per run; an unreachable remote reuses the last copy, or becomes a warning and a stub. `--local payments=../payments` on every command (and `dev`).
- [x] Merge slices, resolve prefixes, workspace-described repos (`repos/<name>.yaml`, for repos we can't write to), workspace actors/externals/relations and `flows/`. A repo whose `system:` differs from its workspace name is a warning.
- [x] Viewer: the landscape already shows one plate per repo; Repos filter beside Tags and Owners. Grouping the landscape by owner (team lanes) is left for when a real landscape gets crowded.

### M4 — Branches and deploy
- [x] `arkiviz init`: orphan `arkiviz` branch (created, or the existing local/remote one) checked out at `.arkiviz/`, a starter `model.yaml`, `.arkiviz/` added to `.gitignore`. Commands find `.arkiviz/model.yaml` from the repo root.
- [x] Branch models: a feature branch's model lives on `arkiviz-on/<branch>` (git can't hold `arkiviz/<x>` next to `arkiviz`). `build --branch B` fetches each repo's `arkiviz-on/B` when it exists, `arkiviz` otherwise (`B` itself when the repo sets `branch:`); `meta.repos` records each ref and commit.
- [x] `core/diff.ts` (`compare`: added / removed / changed elements and relations, field-level, removed parts kept drawable; repos not loaded on one side don't count). Viewer: Changes mode on any non-default branch (outline colour + word, unchanged parts step back, "N inside" on containers, what-changed in the schedule, a changes list on the desk), branch switcher from `branches.json`. `dev --compare <dir>` for local work.
- [x] `arkiviz publish` + `action/` (composite: build, then commit the branch's folder into `gh-pages` with retries; `remove` on branch delete), example workflows for the workspace (push, delete, `repository_dispatch`, nightly) and for member repos (dispatch on push to `arkiviz` / `arkiviz-on/**`). Tested locally against a bare remote; a real Pages run needs a sandbox repo.

### M5 — Agent loop (cost-optimized)
- [x] **Gate** (`cli/agent/gate.ts`), $0 for most PRs: dependencies added or removed in manifests (not version bumps), deployment files, imports of client libraries (HTTP/RPC, queues, databases, caches, storage, outside APIs) on one side of the diff only (not moved lines), endpoint settings (`*_URL`, `*_HOST`, brokers, buckets…), top-level folders added or removed. Tests, docs and lockfiles never count. `agent.structural` / `agent.ignore` globs in model.yaml.
- [x] **propose**: through any model (`cli/agent/llm.ts`: Claude by default, or any OpenAI-compatible server with `ARKIVIZ_LLM_URL`); with Claude, one `client.beta.messages.parse` call, `claude-opus-5-5`, effort `low`, structured output `{summary, ops: PatchOp[]}` (`core/patch.ts`, applied with the `yaml` Document API so comments survive), `fallbacks: "default"`. Prompt: instructions → format → this repo's model (`cache_control`) → gate reasons + matched hunks (capped at 120k chars). The patch is applied to a copy and loaded like `check`: new errors get one retry with them; flow steps it breaks are kept and reported as alerts. `--dry-run` estimates the call.
- [x] **PR comment**: one comment (`<!-- arkiviz -->`) upserted through `gh api`: summary, ops in words, flow alerts, preview link, why it was looked at, cost; hidden state = head sha, blob of each file the patch came from, the patch, calls so far. A push that leaves those blobs alone reuses the patch with no call.
- [x] **apply** (after merge): reuses the stored patch when the files' blobs at the merge are the same and it still fits the model; otherwise gates and proposes again on `HEAD^1..HEAD`. The action commits it to `arkiviz` and pushes.
- [x] **sweep**: nightly through the **Batch API** (half price, no fallbacks there), commits of the last 25 h (`--since`) instead of a stored `lastSweptSha` (a skipped night stays unswept), opens a pull request against `arkiviz` with alerts in its body.
- [x] **Payloads per route**: the agent writes them (`payload` on `add_relation`, `set_payload`: a ref into a contract, or inline fields), one relation per route. The gate sees routes served (Express/Fastify/Gin/Echo/chi/Flask/FastAPI, Spring, Nest, Rails, net/http) and called (fetch, axios, got, ky, requests, httpx, Go http) on one side of the diff, and contract files (OpenAPI, AsyncAPI, proto, Avro, GraphQL, JSON Schema) the model doesn't already point at. A contract the model points at needs no call; a ref the change breaks is posted as a warning, still without a call.
- [x] **Refs into the code** (`../openapi.yaml#/…` from `.arkiviz/`): at build, a fetched repo reads them from its code branch (the branch being built when it has it, else the default) through a shallow, blob-less clone, so payloads follow the code with no model call.
- [x] **Bootstrap**: `skills/arkiviz-init` (Claude Code, human reviews).
- [x] **Caps**: per-run budget (diff capped, `max_tokens` 16k, at most 2 calls), `agent.monthlyCalls` counted from this month's ArkiViz comments, Console spend limit (set by you).
- [x] `action/agent` (composite: `propose` | `apply` | `sweep`) + `action/examples/agent.yml`.
- [ ] Real-API check on 5 recorded diffs (needs your OK to spend ≈ $0.50), and `cache_read_input_tokens > 0` on a second push. Note: a small repo's model is under the model's minimum cacheable prefix, so caching only starts paying on larger models; that's fine, those calls are cheap anyway.
- Target: ≈ $0.10 per structural PR, ≈ $4–5/month for 200 PRs. Optional eval (recorded diffs → expected patches) to compare Opus-low with Haiku 5.5.

### Later, only on demand
MCP server wrapping `query` · in-browser editing · manual layout pins · auth for private sites · runtime traces (OpenTelemetry) for drift detection · Radix or similar if native primitives fall short · Playwright e2e after M2.

## Verification
- `npm test`: lift (inside/outside focus, LCA context nodes, dedupe), validate (dangling ref, duplicate id, invalid flow step), flow projection, payload ref resolution (nested `$ref`, missing pointer), patch apply, gate rules.
- `arkiviz check examples/shop/payments` passes; a broken ref gives a clear error and a non-zero exit.
- `arkiviz dev examples/shop/payments`: drill down, breadcrumb back, focus, impact, search; M2: play *Card payment* at every zoom level.
- impeccable finish review passes at M1 and M2.
- M4: a test branch in a sandbox repo gets its own Pages URL; diff mode shows the change.
- M5: `propose` on 5 recorded diffs (real API, ask before spending), patches validate, `cache_read_input_tokens > 0` on the second push of the same PR.
