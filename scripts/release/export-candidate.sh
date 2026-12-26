#!/usr/bin/env bash
# Only the image job runs this, after source ancestry and the candidate CI have passed.
set -euo pipefail
out="${RUNNER_TEMP:?}/candidate"
tag="hikari-public-demo:${GITHUB_SHA:?}"
mkdir "$out"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test -z "$(git status --porcelain)"
docker buildx build --load --provenance=false --tag "$tag" \
  --build-arg "HIKARI_BUILD_REVISION=$GITHUB_SHA" --build-arg HIKARI_INSTALL_CODEX=0 \
  --label "org.opencontainers.image.revision=$GITHUB_SHA" .
image=$(docker image inspect --format '{{.Id}}' "$tag")

container=$(docker run -d --network none -e HIKARI_PUBLIC_DEMO=1 -e HIKARI_DEMO_WEB_ONLY=1 "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
docker exec -u node "$container" node scripts/release/check-demo.mjs "$GITHUB_SHA"

# Preserve the same loadable Docker image for manual preflight and deployment.
archive="$RUNNER_TEMP/image.tar"
docker save -o "$archive" "$tag"
node scripts/release/image-identity.mjs "$archive" "$image" |
  jq -e --arg source "${SOURCE_SHA:?}" --arg candidate "$GITHUB_SHA" --arg tag "$tag" \
    '. + {source: $source, candidate: $candidate, tag: $tag}' > "$out/revision.json"
gzip -1 -c "$archive" > "$out/image.tar.gz"
(cd "$out" && sha256sum image.tar.gz revision.json > SHA256SUMS)
cat "$out/revision.json"
