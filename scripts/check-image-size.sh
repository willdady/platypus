#!/usr/bin/env bash
# Builds one Docker image and fails if its layers add up to more than its limit:
#
#     scripts/check-image-size.sh backend
#
# Over the limit? The output lists what is biggest. Remove what crept in, or
# raise the limit below in the same PR and say why.
set -euo pipefail

image=${1:-}
case "$image" in
  backend) limit=210 ;;
  frontend) limit=145 ;;
  *) echo "usage: $0 backend|frontend" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
tag="platypus-$image:size-check"
docker build --provenance=false --load -t "$tag" -f "apps/$image/Dockerfile" .

# `docker image inspect` reports compressed or unpacked size depending on how
# Docker stores images, so add up the unpacked layers instead.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
docker save "$tag" | tar -xf - -C "$tmp"
bytes=$(find "$tmp/blobs" -type f -exec gzip -dcf {} + | wc -c)
mb=$((bytes / 1000000))

summary="$image image ($(uname -m)): $mb MB, limit $limit MB"
echo "$summary"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$summary" >>"$GITHUB_STEP_SUMMARY"; fi
[ "$mb" -gt "$limit" ] || exit 0

echo; echo "Layers:"
docker history --format '{{.Size}}\t{{.CreatedBy}}' "$tag" | grep -v '^0B' | cut -c1-120
echo; echo "Biggest packages and folders (kB):"
docker run --rm --user root --entrypoint sh "$tag" -c \
  'du -sk /app/node_modules/.pnpm/* /app/apps/*/* /app/apps/*/.next/* /usr/bin /usr/lib /usr/share /usr/local 2>/dev/null | sort -rn | head -25'
[ -z "${GITHUB_ACTIONS:-}" ] || echo "::error::$summary"
exit 1
