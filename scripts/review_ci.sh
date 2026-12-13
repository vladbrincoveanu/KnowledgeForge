#!/usr/bin/env bash
# Run from the repository under review. Use a trusted KnowledgeForge build.
set -euo pipefail
umask 077
if [[ $# -lt 1 || $# -gt 3 ]]; then
  echo 'Usage: bash review_ci.sh BASE [HEAD [OUTPUT_DIRECTORY]]' >&2
  exit 2
fi
scripts=$(cd "$(dirname "$0")" && pwd)
base=$(git rev-parse --verify --end-of-options "$1^{commit}")
head=$(git rev-parse --verify --end-of-options "${2:-HEAD}^{commit}")
out=${3:-.cache/knowledgeforge/review}
merge_base=$(git merge-base "$base" "$head")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$(git rev-parse --show-toplevel)"
repo=$(basename "$PWD")
if [[ -z "${KF_BUILD_DIR:-}" ]]; then
  export KF_BUILD_DIR="$tmp/site"
  npm run build:workspace --prefix "$scripts/../sources/UI" -- --outDir "$KF_BUILD_DIR" >&2
fi
# Skip KnowledgeForge's bundled third-party extraction benchmarks only.
paths=(.)
if [[ -f sources/UI/e2e/export-map.mjs && -d sources/demo ]]; then
  repo=KnowledgeForge
  paths+=(':(exclude)sources/demo')
fi
archive="$tmp/$repo.zip"
scan() {
  git archive --format=zip --prefix=project/ --output="$archive" "$1" -- "${paths[@]}"
  node "$scripts/../sources/UI/e2e/export-map.mjs" "$archive" "$tmp/$2.json"
}
scan "$merge_base" base
scan "$head" proposed
uv run --script "$scripts/review_mr.py" "$tmp/base.json" \
  --base "$merge_base" --head "$head" --head-map "$tmp/proposed.json" \
  --summary "$tmp/summary.md" > "$tmp/knowledgeforge-impact.json"
mkdir -p "$out"
cp "$tmp/summary.md" "$tmp/knowledgeforge-impact.json" "$out/"
cat "$tmp/summary.md"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  cat "$tmp/summary.md" >> "$GITHUB_STEP_SUMMARY"
fi
