# ArkiViz

Architecture maps for humans, kept up to date by agents.

Zoom from landscape to components, step through real paths (payment, user journey), across many repos, one website per git branch.

Status: M1–M4 of [`PLAN.md`](PLAN.md) done (viewer, flows and payloads, multi-repo workspace, branches and deploy); next is the agent loop.

## Try it

```sh
nvm use && npm install
node packages/cli/main.ts dev examples/shop/workspace      # http://localhost:5173
```

## Commands

```
arkiviz init [dir]                       set a code repo up: its model on the orphan arkiviz branch, in .arkiviz/
arkiviz check <dir...>                   validate (a repo's model.yaml, or a workspace's arkiviz.yaml and its repos)
arkiviz dev <dir...> [--compare <dir>]   the viewer, reloading on save; --compare shows what changed against <dir>
arkiviz build <dir...> -o out [--branch <name>]
arkiviz publish <built> --site <dir> --branch <name>     add a branch to a multi-branch site (GitHub Pages)
arkiviz query element|dependents|path|flow … [--json]    answers for people and agents
  --local <repo>=<path>                  use a local checkout for one of the workspace's repos
```

Models: a repo's [`model.yaml`](examples/shop/payments/model.yaml), a workspace's
[`arkiviz.yaml`](examples/shop/workspace/arkiviz.yaml) with [`flows/`](examples/shop/workspace/flows) and
[`repos/`](examples/shop/workspace/repos). Publishing per branch: [`action/`](action/README.md).
