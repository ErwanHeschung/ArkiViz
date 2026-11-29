<a id="readme-top"></a>

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ErwanHeschung/ArkiViz/main/docs/images/logo-dark.png" />
  <img src="https://raw.githubusercontent.com/ErwanHeschung/ArkiViz/main/docs/images/logo.png" alt="ArkiViz logo" width="120" />
</picture>

# ArkiViz

**Architecture maps for humans, kept up to date by agents.**

[See the live demo](https://erwanheschung.github.io/ArkiViz/otel-demo/)
·
[Report a Bug](https://github.com/ErwanHeschung/ArkiViz/issues)
·
[Request a Feature](https://github.com/ErwanHeschung/ArkiViz/issues)

<br />

[![npm](https://img.shields.io/npm/v/arkiviz?logo=npm&color=CB3837)](https://www.npmjs.com/package/arkiviz)
[![CI](https://github.com/ErwanHeschung/ArkiViz/actions/workflows/ci.yml/badge.svg)](https://github.com/ErwanHeschung/ArkiViz/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node-%E2%89%A526-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Status: experimental](https://img.shields.io/badge/status-experimental-orange)](#readme-top)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

<br />

<img src="https://raw.githubusercontent.com/ErwanHeschung/ArkiViz/main/docs/images/flow.png" alt="ArkiViz stepping through the OpenTelemetry Demo's checkout, step 4 of 19, with the request fields of each call" width="100%" />

</div>

> [!WARNING]
> **ArkiViz is experimental.** The map format and the commands may still change between 0.x releases.
> [Contributions](#contributing) and feedback are welcome.

## Table of Contents

- [About The Project](#about-the-project)
- [Built With](#built-with)
- [Getting Started](#getting-started)
- [Usage](#usage)
  - [Choose the AI](#1-choose-the-ai)
  - [Map a repository](#2-map-a-repository)
  - [Read and edit the map](#3-read-and-edit-the-map)
  - [Keep it current on GitHub](#4-keep-it-current-on-github)
  - [One site for all your repositories](#5-one-site-for-all-your-repositories)
  - [Ask questions](#6-ask-questions)
  - [Commands](#commands)
- [How the agent works](#how-the-agent-works)
- [Testing](#testing)
- [Architecture](#architecture)
- [Privacy](#privacy)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)
- [Acknowledgments](#acknowledgments)

## About The Project

AI agents now write a large share of the code, and the people around it lose the big picture: which service calls
which, what a payment goes through, what breaks if the queue is down. Architecture diagrams used to answer that, and
they were out of date a month after someone drew them.

ArkiViz keeps the map next to the code, as a small YAML file per repository, and keeps it true: on every pull request
that changes the architecture, an agent says what changes on the map, and writes it after the merge. People get a
website they can zoom through, step through and share, one per git branch.

Key capabilities:

- **Zoom by level.** From the landscape (systems and people), into a system's services, databases and queues, down to
  a service's components. Lines between levels add up, so every level stays readable.
- **Flows you can step through.** A payment, a sign-up, a failure scenario: written once as steps, played on the map
  one call at a time, with forks (paid / declined) and the payload each call carries.
- **Payloads from your contracts.** A line can point at a schema in an OpenAPI, AsyncAPI or JSON Schema file, so the
  fields shown are the real ones and stay current with the contract; or list the fields inline.
- **Many repositories, one map.** Each repository keeps its own part; a workspace puts them together, with the people
  and outside systems around them and the flows that cross repositories.
- **A site per branch.** A branch that changes the architecture gets its own site, showing what it adds, removes and
  changes compared with the default branch.
- **An agent that keeps it true.** A free filter skips the pull requests that don't touch the architecture; the others
  cost one AI call, checked before anyone sees it.
- **Any AI.** Your Claude subscription through Claude Code, Claude by API key, or any OpenAI-compatible server
  (OpenAI, Mistral, OpenRouter, Ollama on your own machine…).
- **Questions from the terminal.** Who depends on this service, how does a shopper reach the database, what does a
  flow do: for people, and as JSON for scripts and agents.

<p align="center">
  <img src="https://raw.githubusercontent.com/ErwanHeschung/ArkiViz/main/docs/images/component.png" alt="A service selected: what it is, the flows through it and the 11 elements that depend on it" width="49%" />
  <img src="https://raw.githubusercontent.com/ErwanHeschung/ArkiViz/main/docs/images/dark.png" alt="The dark theme, stepping through a question to the shopping assistant" width="49%" />
</p>

The live demo maps the [OpenTelemetry Demo](https://github.com/open-telemetry/opentelemetry-demo): 20 services in ten
languages, Kafka, Postgres, feature flags and an LLM assistant, with the gRPC payloads taken from `demo.proto` and four flows.
[Open it](https://erwanheschung.github.io/ArkiViz/otel-demo/), or read its source in
[`examples/otel-demo`](examples/otel-demo/workspace/arkiviz.yaml).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Built With

| Part | Technologies |
|------|--------------|
| Model | YAML, [zod](https://zod.dev) |
| CLI | Node.js 26, TypeScript, [@clack/prompts](https://github.com/bombshell-dev/clack), git |
| Viewer | React 19, [React Flow](https://reactflow.dev), [ELK](https://eclipse.dev/elk/) for the layout, Vite |
| Agent | [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript), Claude Code, any OpenAI-compatible API |
| Automation | GitHub Actions, GitHub Pages |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 26 or later
- git
- For the agent, one of: [Claude Code](https://claude.com/claude-code) logged in with your Claude subscription, an
  [Anthropic API key](https://console.anthropic.com/), or any OpenAI-compatible server
  ([Ollama](https://ollama.com) runs one on your machine for free). Reading and drawing maps needs no AI.

### Installation

```bash
npm install -g arkiviz
```

### Quick start

```bash
arkiviz setup        # once: pick the AI the agent uses (it finds Claude Code, API keys and Ollama on this computer)
cd your-repo
arkiviz init         # the map on its own arkiviz branch, then offers to draft it from the code
arkiviz dev .        # open it in the browser, reloading on every save
```

Run `arkiviz` on its own for a menu of everything it can do.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Usage

### 1. Choose the AI

```bash
arkiviz setup
```

```
┌   arkiviz setup
│
◆  Which AI should the agent use?
│  ● Claude Code (your Claude subscription, no API key)
│  ○ Claude, with an API key
│  ○ Another AI
└
```

The choice is saved in `~/.config/arkiviz/config.json`, readable only by you. `arkiviz setup --auto` takes the first
AI found without asking; `--key`, `--url`, `--model` and `--price` set it from a script. Environment variables
(`ANTHROPIC_API_KEY`, `ARKIVIZ_LLM_URL`…) always win over the saved choice.

Through Claude Code, each question is one `claude -p` call with no tools and none of your settings: it counts against
your subscription's limits, not a bill. It is for your own machine; CI uses an API key or another provider.

### 2. Map a repository

```bash
cd payments
arkiviz init
```

`init` creates an orphan `arkiviz` branch, checked out in `.arkiviz/` (and ignored on your code branch), so the map
never shows up in your code's diffs. It then offers to draft the map:

```bash
arkiviz draft            # or later, any time; --dry-run shows the size of the call, --show the exact text
```

The draft reads your committed code for free (dependencies, the clients used, the routes served and called, the services
and events named, settings, Docker and Kubernetes files, API contracts, and which of your own packages use which), then
makes one AI call that writes the first map. The result is checked like any change before it is written, and clues
the map left out (a service the code calls with no line to it, events with no queue, a client of Stripe or Postgres with
no line to them, an address in a compose file's env, a service a compose file runs, a component on no line) get one more try.
It is a first draft: review it. A library, with nothing that runs on its own, gets no map.

Then the flows, the journeys through the map:

```bash
arkiviz flows            # --dry-run and --show as for draft; --replace writes over flows/ when it has some
```

One call picks the business journeys from the code's entry points (routes and gRPC services served, events consumed,
jobs on a timer), then one call per journey writes its steps from that code. Each step names the file and line that
shows it (in its `note`), each its own line, and must follow a relation of the map. A flow that doesn't, after one retry,
is kept up to its last step that holds, with `stops:` saying where the journey goes on unshown (the viewer marks it
partial); with fewer than two such steps it is left out.
When the code moves on, a pull request's comment says which flow steps lost their relation: run `arkiviz flows --replace`
to write them again.

Share it when it looks right:

```bash
git -C .arkiviz add -A && git -C .arkiviz commit -m "First map" && git -C .arkiviz push -u origin arkiviz
```

### 3. Read and edit the map

```bash
arkiviz dev .
```

The map is plain YAML in `.arkiviz/model.yaml`, and the browser reloads on every save:

```yaml
system: payments
name: Payments
desc: Takes the money and keeps the books
owner: team-payments
containers:
  api:
    kind: service          # person, ui, mobile, gateway, service, function, worker, database, cache, queue, storage
    tech: Go
    desc: Takes card payments and records them
    components:
      checkout: { desc: Runs a payment from start to finish }
      ledger: { desc: Records every money movement }
  db: { kind: database, tech: Postgres, desc: Ledger and payment records }
  events: { kind: queue, tech: Kafka, desc: Tells other teams a payment settled }
externals:
  stripe: { desc: Charges the card on our behalf }
relations:
  - from: api.checkout
    to: stripe
    label: charge card
    payload:
      request: ../openapi.yaml#/components/schemas/Charge     # or the fields inline
  - { from: api.ledger, to: db, label: SQL }
  - { from: api.ledger, to: events, label: payment.settled, kind: async }
```

`arkiviz check .` validates it: unknown references, duplicate ids, payloads that don't resolve, flow steps with no
line behind them.

In the viewer: click to inspect, open a box to go inside, Esc to go up. **Find** searches everything, **Flows** plays
a flow step by step, **Tags**, **Owners** and **Repos** filter, and a selected element shows what depends on it and
traces a path to any other. The current view, or an area of it dragged out like a screenshot, exports as SVG, a 4× PNG, or a PNG copied to the clipboard.

### 4. Keep it current on GitHub

Copy [`action/examples/agent.yml`](action/examples/agent.yml) to `.github/workflows/arkiviz-agent.yml` on your default
branch, and add an `ANTHROPIC_API_KEY` secret (or `llm-url`, `llm-model` and `llm-key` for another provider):

```yaml
- uses: ErwanHeschung/ArkiViz/action/agent@v0
  with:
    command: propose
    anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

From then on:

- a pull request that changes the architecture gets one comment saying what changes on the map, updated on each push;
- after the merge, the change is written to the `arkiviz` branch;
- every night, a sweep opens a pull request for anything the pull requests missed.

### 5. One site for all your repositories

A **workspace** is a repository that lists the others, with the people and outside systems around them, and the flows
that cross repositories:

```yaml
# arkiviz.yaml
name: Acme
repos:
  payments: { git: https://github.com/acme/payments }    # reads its arkiviz branch
  web: { git: https://github.com/acme/web }
  legacy-billing: {}                                     # no map of its own: described in repos/legacy-billing.yaml
actors:
  customer: { desc: Person buying on the store }
relations:
  - { from: customer, to: web:frontend, label: browses and buys }
```

```yaml
# flows/card-payment.yaml
name: Card payment
actor: customer
steps:
  - { from: customer, to: web:frontend.cart, label: clicks Pay }
  - { from: web:frontend.cart, to: payments:api.checkout, label: POST /pay }
  - { from: payments:api.checkout, to: payments:stripe, label: charge card }
  - branch:
      paid:
        - { from: payments:api.checkout, to: payments:api.ledger, label: record payment }
      declined:
        - { from: payments:api.checkout, to: web:frontend.cart, label: "402 card declined" }
```

[`action/examples/workspace.yml`](action/examples/workspace.yml) publishes it to GitHub Pages, one folder per branch,
and rebuilds when any repository's map changes. The setup, tokens included, is in [`action/README.md`](action/README.md).
To host it elsewhere, `arkiviz build <workspace> -o site` writes a static site for any web server.

### 6. Ask questions

```bash
arkiviz query element checkout                 # what it is, what it calls, who calls it
arkiviz query dependents product-catalog       # who is affected if it goes down
arkiviz query path shopper astronomy-db        # how one reaches the other
arkiviz query flow place-order                 # a flow's steps
```

Add `--json` for scripts and agents.

### Commands

| Command | What it does |
|---------|--------------|
| `arkiviz` | In a terminal: a menu of what you can do |
| `arkiviz setup` | Choose the agent's AI once (`--auto`, or `--key` / `--url` / `--model` / `--price`) |
| `arkiviz init [dir]` | Set a repository up: the map on the orphan `arkiviz` branch, in `.arkiviz/` |
| `arkiviz draft [dir]` | The first map, written by the AI from the code (`--replace`, `--dry-run`, `--show`) |
| `arkiviz flows [dir]` | The main journeys, written by the AI from the code's entry points, each step at a line (`--replace`, `--dry-run`, `--show`) |
| `arkiviz check <dir...>` | Validate a repository's map, or a workspace and all its repositories |
| `arkiviz dev <dir...>` | The viewer, reloading on save (`--compare <dir>` shows what changed against another map) |
| `arkiviz build <dir...> -o <out>` | A static site for any web server (`--branch <name>`) |
| `arkiviz publish <built> --site <dir> --branch <name>` | Add a branch to a multi-branch site |
| `arkiviz query element\|dependents\|path\|flow …` | Answers for people, or `--json` |
| `arkiviz propose [dir] --base <ref>` | What a change does to the map (`--pr <n>` comments on the pull request, `--dry-run`) |
| `arkiviz apply [dir]` | After a merge: write the change into the map (`--pr <n>` or `--patch <file>`) |
| `arkiviz sweep [dir]` | Find what the map is missing since a date (`--since`, `--dry-run`) |

`--local <repo>=<path>` uses a local checkout for one of a workspace's repositories.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## How the agent works

1. **A free filter first.** Most pull requests don't change the architecture. A set of rules reads the diff for new
   or removed dependencies, clients, routes served and called, settings that point at other services, deployment
   files, API contracts and top-level folders. No match: no call, no cost.
2. **One call when it matters.** The model gets the map as it stands and only the parts of the diff that matter, and
   returns the change as a list of operations (add this service, this line, this payload), not as rewritten YAML.
3. **Checked before anyone sees it.** The operations are applied to a copy of the map and validated. A change that
   doesn't fit gets one retry with the errors; flows it would break are flagged on the pull request.
4. **Reused, not repaid.** The proposal is stored in the pull request comment. After the merge it is reused as is
   when the files it came from haven't changed since.

Costs stay small and visible: `--dry-run` shows the size of a call before making it, the map's cached part is billed
at the cached rate, the nightly sweep uses Claude's Batch API at half price, and `agent.monthlyCalls` in the map caps
the calls per repository.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Testing

```bash
git clone https://github.com/ErwanHeschung/ArkiViz.git
cd ArkiViz
nvm use && npm install
npm test             # node:test, no network and no AI calls
npx tsc              # type check
```

| Area | What is covered |
|------|----------------|
| Model | Schema, references across levels and repositories, duplicate ids, payload references |
| Zoom | How lines add up between levels, context around the current view |
| Flows | Forks, steps checked against the lines, paths between two elements |
| Agent | The filter's rules per language, patch application, the retry, comments and state, setup |
| CLI | `init`, `draft` with a fake AI, `query`, publishing a branch to a site |

The CI runs them on every push, and checks both examples.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Architecture

```
ArkiViz/
  packages/
    core/                The model: schema, loading, zoom levels, flows, queries, diffs, patches
    cli/                 The arkiviz command
      agent/             Filter, AI providers, propose / apply / sweep, draft, setup
      serve.ts           The viewer server for `dev` when installed from npm
    viewer/              The website (React, React Flow, ELK)
  action/                GitHub Actions: the site (action.yml) and the agent (agent/)
    examples/            Workflows to copy into your repositories
  examples/
    shop/                A small three-repository shop, used by the tests
    otel-demo/           The OpenTelemetry Demo, mapped from its code
  skills/arkiviz-init/   A Claude Code skill for an in-depth first map
```

The core runs in Node and in the browser, so the CLI and the website read maps the same way. A repository's map lives
on its own orphan branch; a workspace fetches each repository's branch and assembles them. A built site is static
files plus one `model.json`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Privacy

- Reading, checking and drawing maps never calls an AI.
- The agent sends the chosen AI the map and the parts of a change the filter selected, and the draft sends a summary
  of the code plus deployment files, settings files and contracts (`arkiviz draft --show` prints it); `arkiviz flows`
  sends that summary's entry points, then the source files of each journey (`--show` prints the first call). Nothing else leaves
  your machine or your CI.
- Secrets are hidden before anything is sent: values of settings named like passwords, tokens and keys, passwords in
  URLs, private keys, and tokens with a known shape. It catches the usual places, not every one: keep secrets out of git.
- With Ollama or another local server, nothing leaves at all. Through Claude Code, the call has no tools: it can't read
  or run anything on your machine.
- API keys saved by `arkiviz setup` stay in a file only you can read. Pull requests from forks get no secrets and are
  left to the nightly sweep.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Contributing

Contributions are welcome and greatly appreciated.

1. Fork the project.
2. Create your feature branch (`git checkout -b feature/my-feature`).
3. Commit your changes (`git commit -m "Add my feature"`).
4. Push to the branch (`git push origin feature/my-feature`).
5. Open a pull request.

Please make sure `npm test` and `npx tsc` pass before opening a pull request. To work on the viewer,
`node packages/cli/main.ts dev examples/shop/workspace` runs it from source with hot reload.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## License

Released under the [MIT License](LICENSE).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Contact

Erwan Heschung - contact@traum.team

Project link: [https://github.com/ErwanHeschung/ArkiViz](https://github.com/ErwanHeschung/ArkiViz)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Acknowledgments

- [The C4 model](https://c4model.com), for the levels
- [React Flow](https://reactflow.dev) and [ELK](https://eclipse.dev/elk/)
- [The OpenTelemetry Demo](https://github.com/open-telemetry/opentelemetry-demo), the example
- [clack](https://github.com/bombshell-dev/clack)
- [Best-README-Template](https://github.com/othneildrew/Best-README-Template)

<p align="right">(<a href="#readme-top">back to top</a>)</p>
