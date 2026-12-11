#!/usr/bin/env bash
# CI and publication must agree about code left by a superseded push.
set -euo pipefail
commit="$1"
candidates="$(curl -fsS -H 'Accept: application/vnd.github+json' \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/releases?per_page=100" |
  jq -r '.[] | select(.draft == false and (.target_commitish | test("^[a-f0-9]{40}$"))
    and .tag_name == ("runtime-" + .target_commitish)) | .target_commitish')"
released=false
previous=""
for candidate in $candidates; do
  if [[ "$candidate" == "$commit" ]]; then
    released=true
  elif git merge-base --is-ancestor "$candidate" "$commit" &&
    { [[ -z "$previous" ]] || git merge-base --is-ancestor "$previous" "$candidate"; }; then
    previous="$candidate"
  fi
done
echo "released=$released"
echo "commit=$previous"
if [[ "$GITHUB_EVENT_NAME" != workflow_dispatch && -n "$previous" ]] &&
  bash .github/scripts/instructions-only.sh "$previous" "$commit"; then
  echo "unchanged=true"
fi
