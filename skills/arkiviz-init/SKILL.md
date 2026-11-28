---
name: arkiviz-init
description: Write the first ArkiViz architecture model (model.yaml) of a code repository by reading its code, for a human to review. Use when the user asks to set up ArkiViz in a repo, to bootstrap or generate its architecture map, or runs /arkiviz-init.
---

# Bootstrap a repo's ArkiViz model

You write `.arkiviz/model.yaml`: the map of this repo that people read to understand it, and that the ArkiViz agent keeps
current afterwards. It runs here, with a human reviewing; never from CI.

## 1. Set up

Run `arkiviz init` at the repo root (or `node <arkiviz>/packages/cli/main.ts init`). It checks out the orphan `arkiviz`
branch in `.arkiviz/` with a starter `model.yaml`. If `.arkiviz/model.yaml` already has content, ask before replacing it.

## 2. Read the code for its shape, not its details

Find, in this order, and stop reading a part once you know what it is:
- What gets deployed: Dockerfiles, compose files, k8s/helm, serverless configs, `cmd/` or `apps/` folders, package scripts. Each separately deployed thing is a **container** (`kind`: ui, mobile, gateway, service, function, worker), and so is each datastore it owns (database, cache, queue, storage).
- What each container talks to: HTTP and RPC clients, queue producers and consumers, database drivers, SDKs of outside services, URL settings (`*_URL`, `*_HOST`, brokers, buckets). Each is a **relation**; outside services are **externals**; other repos of the company are refs like `catalog:api`.
- Inside a container, **components** only where a reader gains something: the few modules that own a job (checkout, fraud, ledger), never one per file or class.

## 3. Write model.yaml

```yaml
system: payments                 # short id, used in refs from other repos
name: Payments
desc: Takes the money and keeps the books
owner: team-payments
containers:
  api:
    kind: service
    tech: Go
    desc: Takes card payments and records them
    components:
      checkout: { desc: Runs a payment from start to finish }
  db: { kind: database, tech: Postgres, desc: Ledger and payment records }
externals:
  stripe: { desc: Charges the card on our behalf }
relations:
  - { from: api.checkout, to: stripe, label: charge card }
  - { from: api.checkout, to: catalog:api, label: reserve stock }
  - { from: api, to: events, label: payment.settled, kind: async }
```

- Every `desc` is one line in plain words for someone new to the team: what it does, not how.
- Labels say what travels ("charge card", "payment.settled"), not the protocol alone.
- One relation per route or event. When a contract exists (OpenAPI, AsyncAPI, JSON Schema), give it a payload that points
  into it, from `.arkiviz/`: `payload: { request: "../openapi.yaml#/components/schemas/PayRequest", response: "../openapi.yaml#/components/schemas/PayResult" }`.
  It then follows the code with no update needed. Without a contract, write the fields inline: `{ amount: integer, "note?": string }`.
- Only what the code shows. Mark anything you inferred rather than read with a `# check:` comment for the reviewer.

## 4. Check, show, hand over

- `arkiviz check .` until it passes.
- `arkiviz dev .` and give the user the URL to look at the map.
- Summarise what you mapped and every `# check:` point. Commit in `.arkiviz/` only when the user agrees
  (`git -C .arkiviz add -A && git -C .arkiviz commit -m "arkiviz: first map"`), then `git -C .arkiviz push -u origin arkiviz`.
