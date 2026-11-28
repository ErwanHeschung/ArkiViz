# ArkiViz GitHub Action

Builds the architecture site for one branch and publishes it to GitHub Pages, in its own folder next to
the other branches. The site's root opens the default branch; every other branch shows what it changes
against it.

```
gh-pages
├── index.html        → redirects to the default branch
├── branches.json     every branch on the site (the viewer's branch switcher)
├── main/             the default branch
└── feature-wallet/   feature/wallet: its repos' arkiviz-on/feature/wallet models where they exist, arkiviz elsewhere
```

## Set up

1. **Each member repo**: `arkiviz init` (orphan `arkiviz` branch in `.arkiviz/`), describe it, push it:
   `git -C .arkiviz push -u origin arkiviz`. For a feature branch's model:
   `git -C .arkiviz switch -c arkiviz-on/<branch>`.
2. **The workspace repo**: `arkiviz.yaml` listing the repos (`git: …` remotes), and
   [`examples/workspace.yml`](examples/workspace.yml) as `.github/workflows/arkiviz.yml`.
   Settings → Pages → Deploy from a branch → `gh-pages`, `/ (root)`.
3. **Rebuild when a member repo's model changes** (optional, the nightly run catches up anyway):
   [`examples/repo.yml`](examples/repo.yml) committed on each member repo's `arkiviz` branch, with an
   `ARKIVIZ_DISPATCH_TOKEN` secret that may dispatch to the workspace repo.
4. **Private member repos**: an `ARKIVIZ_READ_TOKEN` secret in the workspace repo that can read them.

## Inputs

| Input | Default | |
|---|---|---|
| `branch` | (required) | the branch to build |
| `workspace` | `.` | folder holding `arkiviz.yaml` |
| `default-branch` | the repo's default | where the root opens, and what branches are compared with |
| `pages-branch` | `gh-pages` | the branch Pages serves |
| `folder` | `""` | The folder on the pages branch for this site, to keep several sites side by side |
| `remove` | `false` | `true` takes the branch off the site |
| `token` | none | reads private member repos on github.com |

Try it without GitHub: `bash action/publish.sh` with `ARKIVIZ`, `WORKSPACE`, `BRANCH`, `DEFAULT_BRANCH`,
`PAGES_BRANCH` and `REMOVE` set, from a clone whose `origin` you can push to.

## The agent: keep each repo's map current

[`agent/`](agent/action.yml) runs in each **code** repo, from [`examples/agent.yml`](examples/agent.yml):

- **On a pull request**: a free filter decides whether the change touches the map (dependencies, clients of other
  services, endpoint settings, deployment files, top-level folders). Most don't, and stop there. One that does gets a
  single Claude call (Opus, low effort) that proposes the change to the map, checked against the model, and posted as one
  comment that later pushes update. Pushes that leave the relevant files alone reuse it without a call.
- **After the merge**: the change is committed to the repo's `arkiviz` branch.
- **Nightly**: a sweep through the Batch API (half price) catches what pull requests missed, as a pull request
  against `arkiviz`.

Any model: Claude by default (`anthropic-api-key`), or any OpenAI-compatible server with `llm-url`, `llm-model` and
`llm-key` (OpenAI, Mistral, Groq, OpenRouter, Gemini's compatible endpoint, a self-hosted Ollama or vLLM). Claude adds
server-side fallbacks and the Batch API for the sweep; elsewhere the sweep makes a normal call. Pick a model that follows
a JSON schema well: the patch is checked against the model either way, and a bad one gets one retry, then is dropped.

Secrets: `ANTHROPIC_API_KEY` (or the other server's key); optionally `ARKIVIZ_DISPATCH_TOKEN` plus the `ARKIVIZ_WORKSPACE` variable to rebuild the
site after a merge. Caps: `agent.monthlyCalls` in model.yaml, and a spend limit on the API key in the Console.
Pull requests from forks get no secrets and are left to the sweep.
