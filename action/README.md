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
| `remove` | `false` | `true` takes the branch off the site |
| `token` | none | reads private member repos on github.com |

Try it without GitHub: `bash action/publish.sh` with `ARKIVIZ`, `WORKSPACE`, `BRANCH`, `DEFAULT_BRANCH`,
`PAGES_BRANCH` and `REMOVE` set, from a clone whose `origin` you can push to.
