# ArkiViz

Architecture maps for humans, kept up to date by agents.

Zoom from landscape to components, step through real paths (payment, user journey), across many repos, one website per git branch.

Status: M1–M5 of [`PLAN.md`](PLAN.md) built (viewer, flows and payloads, multi-repo workspace, branches and deploy, the agent that keeps maps current); the agent has not yet run against the real API.

## Use it

```sh
npm install -g arkiviz      # Node 26 or later
arkiviz setup               # once: the AI the agent uses (your Claude subscription through Claude Code, an API key, Ollama…)
cd your-repo
arkiviz init                # the map on its own arkiviz branch, then a first draft from the code
arkiviz dev .               # see it in the browser, reloading on save
```

On GitHub, the actions keep it current and publish it: [`action/`](action/README.md) (`@v0` follows the latest 0.x release).

From this repo: `nvm use && npm install && node packages/cli/main.ts dev examples/shop/workspace` (http://localhost:5173).

A real one: [`examples/otel-demo`](examples/otel-demo/workspace/arkiviz.yaml) maps the
[OpenTelemetry Demo](https://github.com/open-telemetry/opentelemetry-demo) (20 services in ten languages, Kafka, Postgres,
feature flags, an LLM assistant) from its code, with the gRPC payloads from `demo.proto` and four flows.
[See it](https://erwanheschung.github.io/ArkiViz/otel-demo/).

## Commands

```
arkiviz                                  in a terminal: a menu of what you can do
arkiviz init [dir]                       set a code repo up: its model on the orphan arkiviz branch, in .arkiviz/
arkiviz draft [dir] [--replace]          the first map, written by the AI from the code (one call, checked)
arkiviz check <dir...>                   validate (a repo's model.yaml, or a workspace's arkiviz.yaml and its repos)
arkiviz dev <dir...> [--compare <dir>]   the viewer, reloading on save; --compare shows what changed against <dir>
arkiviz build <dir...> -o out [--branch <name>]
arkiviz publish <built> --site <dir> --branch <name>     add a branch to a multi-branch site (GitHub Pages)
arkiviz query element|dependents|path|flow … [--json]    answers for people and agents
arkiviz propose [dir] --base <ref> [--pr <n>] [--dry-run]   what a change does to the map (free filter, then one Claude call)
arkiviz apply [dir] (--pr <n> | --patch <file>)          after a merge: write the change into .arkiviz/model.yaml
arkiviz sweep [dir] [--since <date>] [--dry-run]         nightly drift check through the Batch API
arkiviz setup                            choose the agent's AI once, saved for next time: your Claude subscription through
                                         Claude Code (no API key), Claude by API key, or any OpenAI-compatible API
  --local <repo>=<path>                  use a local checkout for one of the workspace's repos
```

Models: a repo's [`model.yaml`](examples/shop/payments/model.yaml), a workspace's
[`arkiviz.yaml`](examples/shop/workspace/arkiviz.yaml) with [`flows/`](examples/shop/workspace/flows) and
[`repos/`](examples/shop/workspace/repos). Publishing per branch and the agent: [`action/`](action/README.md). First map of a repo: `arkiviz draft` (one call, any AI), or the [`arkiviz-init`](skills/arkiviz-init/SKILL.md) skill when you want Claude Code to read the code in depth.
