#!/usr/bin/env bash
# Build $BRANCH's site(s) and commit them into $PAGES_BRANCH, one folder per branch (see `arkiviz publish`).
# WORKSPACE: one site per line, "<workspace folder> [folder on the pages branch]"; all go out in one commit,
# so one push and one Pages deploy. Runs from the workspace repo's checkout.
# Needs: ARKIVIZ, WORKSPACE, BRANCH, DEFAULT_BRANCH, PAGES_BRANCH, REMOVE.
set -euo pipefail
tmp="${RUNNER_TEMP:-$(mktemp -d)}"
site="$tmp/arkiviz-site"
mapfile -t sites < <(printf '%s\n' "$WORKSPACE" | sed '/^[[:space:]]*$/d')

if [ "$REMOVE" != "true" ]; then
  for i in "${!sites[@]}"; do
    read -r ws _ <<<"${sites[$i]}"
    rm -rf "$tmp/arkiviz-built-$i"
    node "$ARKIVIZ" build "$ws" --branch "$BRANCH" -o "$tmp/arkiviz-built-$i"
  done
fi

# Up to three tries: another branch's run may push the pages branch in between.
for try in 1 2 3; do
  git worktree remove --force "$site" 2>/dev/null || rm -rf "$site"
  if git ls-remote --exit-code --heads origin "$PAGES_BRANCH" >/dev/null; then
    git fetch --quiet --depth 1 origin "$PAGES_BRANCH"
    git worktree add --quiet --detach "$site" FETCH_HEAD
  else
    git worktree add --quiet --detach "$site"
    git -C "$site" checkout --quiet --orphan arkiviz-pages-tmp
    git -C "$site" rm -rqf --ignore-unmatch .
  fi

  for i in "${!sites[@]}"; do
    read -r _ folder <<<"${sites[$i]}"
    out="$site${folder:+/$folder}"
    if [ "$REMOVE" = "true" ]; then
      node "$ARKIVIZ" publish --site "$out" --branch "$BRANCH" --default "$DEFAULT_BRANCH" --remove
    else
      node "$ARKIVIZ" publish "$tmp/arkiviz-built-$i" --site "$out" --branch "$BRANCH" --default "$DEFAULT_BRANCH"
    fi
  done

  git -C "$site" add -A
  if git -C "$site" diff --cached --quiet; then
    echo "site unchanged for $BRANCH"
    exit 0
  fi
  done_what=$([ "$REMOVE" = true ] && echo "removed" || echo "published")
  git -C "$site" -c user.name="arkiviz[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit --quiet -m "arkiviz: $done_what $BRANCH"
  if git -C "$site" push --quiet origin "HEAD:refs/heads/$PAGES_BRANCH"; then
    echo "$done_what $BRANCH on $PAGES_BRANCH"
    exit 0
  fi
  echo "push raced another run, retrying ($try)"
done
exit 1
