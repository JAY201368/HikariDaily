#!/usr/bin/env bash
# Validate the exact dispatch commit, even if the demo branch moves during CI.
set -euo pipefail
if [[ ${GITHUB_REF:-} != refs/heads/codex/public-demo-singapore ]]; then
  echo 'Dispatch the candidate workflow on codex/public-demo-singapore.' >&2
  exit 1
fi
if [[ ! ${SOURCE_SHA:-} =~ ^[0-9a-f]{40}$ || $(git cat-file -t "$SOURCE_SHA") != commit ]]; then
  echo 'source_sha must be the full SHA of an existing commit.' >&2
  exit 1
fi
if [[ $(git rev-parse HEAD) != "${GITHUB_SHA:?}" ]] || ! git merge-base --is-ancestor "$SOURCE_SHA" HEAD; then
  echo 'Candidate HEAD must match the dispatch SHA and contain the tested source.' >&2
  exit 1
fi
printf 'Verified source %s in candidate %s\n' "$SOURCE_SHA" "$GITHUB_SHA"
