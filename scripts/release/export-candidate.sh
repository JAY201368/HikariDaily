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
  --label "org.opencontainers.image.revision=$GITHUB_SHA" \
  --metadata-file "$RUNNER_TEMP/build.json" .
manifest=$(jq -er '."containerimage.digest" | select(test("^sha256:[0-9a-f]{64}$"))' "$RUNNER_TEMP/build.json")
image=$(docker image inspect --format '{{.Id}}' "$tag")
# The containerd image store exposes a manifest ID, the classic store a config ID.
config=$(jq -er '."containerimage.config.digest" | select(test("^sha256:[0-9a-f]{64}$"))' "$RUNNER_TEMP/build.json")
[[ "$image" == "$manifest" || "$image" == "$config" ]]

container=$(docker run -d --network none -e HIKARI_PUBLIC_DEMO=1 -e HIKARI_DEMO_WEB_ONLY=1 "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
docker exec -u node "$container" node scripts/release/check-demo.mjs "$GITHUB_SHA"

# Preserve the same loadable Docker image for manual preflight and deployment.
docker save "$tag" | gzip -1 > "$out/image.tar.gz"
jq -n --arg source "${SOURCE_SHA:?}" --arg candidate "$GITHUB_SHA" --arg tag "$tag" \
  --arg manifest "$manifest" --arg config "$config" --arg imageId "$image" \
  '{source: $source, candidate: $candidate, tag: $tag, manifest: $manifest, config: $config, imageId: $imageId}' > "$out/revision.json"
(cd "$out" && sha256sum image.tar.gz revision.json > SHA256SUMS)
cat "$out/revision.json"
