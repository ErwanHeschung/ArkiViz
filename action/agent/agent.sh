#!/usr/bin/env bash
# Runs one ArkiViz agent command in a code repo's checkout, with its map checked out in .arkiviz/.
set -euo pipefail
bot=(-c user.name="arkiviz[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com")

case "$COMMAND" in
  propose)
    node "$ARKIVIZ" propose . --base "$BASE" --head "$HEAD" --pr "$PR" ${PREVIEW:+--preview "$PREVIEW"}
    ;;
  apply)
    summary=$(node "$ARKIVIZ" apply . --pr "$PR" --base HEAD^1)
    echo "$summary"
    if git -C .arkiviz diff --quiet; then exit 0; fi
    git -C .arkiviz "${bot[@]}" commit --quiet -am "arkiviz: $summary"
    git -C .arkiviz push --quiet origin HEAD:arkiviz
    ;;
  sweep)
    body=$(mktemp)
    node "$ARKIVIZ" sweep . --since "$SINCE" > "$body"
    cat "$body"
    if git -C .arkiviz diff --quiet; then exit 0; fi
    branch="arkiviz-sweep/$(date -u +%Y-%m-%d)"
    git -C .arkiviz switch --quiet -c "$branch"
    git -C .arkiviz "${bot[@]}" commit --quiet -am "arkiviz: nightly sweep"
    git -C .arkiviz push --quiet --force origin "HEAD:refs/heads/$branch"
    gh pr create --base arkiviz --head "$branch" --title "Architecture map: changes the nightly sweep found" --body-file "$body"
    ;;
  *) echo "command must be propose, apply or sweep" >&2; exit 2 ;;
esac
