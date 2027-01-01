#!/usr/bin/env bash
set -euo pipefail
# Runs the last build (mise run build) on a throwaway local D1 seeded from seed/seed.json
# and smoke tests it - no Cloudflare credentials needed
MAX_GZIP_KIB=3000
PORT=4399
PERSIST_STATE_DIR=$(mktemp -d)
export PERSIST_STATE_DIR

preview() { pnpm exec astro preview --mode "${MODE:-production}" --port "${PORT}" "$@"; }
# Not curl --retry: it honors the 60 s Retry-After of EmDash's "migrations pending" 503
wait_ready() {
  for _ in {1..30}; do
    curl --silent --output /dev/null --max-time 5 "http://localhost:${PORT}/" && return
    sleep 1
  done
  echo "Preview server did not start" >&2
  return 1
}
cleanup() {
  preview stop > /dev/null 2>&1 || true
  rm -rf "${PERSIST_STATE_DIR}"
}
# Astro allows one preview per project; the cleanup would stop a preview started by hand
if grep -q "Preview server running" <<< "$(pnpm exec astro preview status 2>&1)"; then
  echo "An astro preview is already running, stop it first: pnpm exec astro preview stop" >&2
  exit 1
fi
trap cleanup EXIT

# Workers Free rejects a Worker over 3 MiB gzip at upload; Renovate pull requests get no deploy, so check it here
if ! DRY_RUN=$(pnpm exec cf deploy --prebuilt --dry-run --mode "${MODE:-production}" 2>&1); then
  echo "${DRY_RUN}" >&2
  echo "FAIL cf deploy --dry-run" >&2
  exit 1
fi
GZIP_KIB=$(sed -nE 's/.*gzip: ([0-9.]+) KiB.*/\1/p' <<< "${DRY_RUN}")
if [[ -z "${GZIP_KIB}" ]] || awk -v SIZE="${GZIP_KIB}" -v MAX="${MAX_GZIP_KIB}" 'BEGIN { exit !(SIZE > MAX) }'; then
  echo "FAIL Worker bundle ${GZIP_KIB:-unknown} KiB gzip, limit ${MAX_GZIP_KIB} KiB (Workers Free: 3 MiB)" >&2
  exit 1
fi
echo "OK   Worker bundle ${GZIP_KIB} KiB gzip (limit ${MAX_GZIP_KIB})"

# The first request creates the local D1 file; seeding also applies the EmDash migrations
preview --background
wait_ready
preview stop
DB=$(find "${PERSIST_STATE_DIR}/v3/d1" -name '*.sqlite' ! -name metadata.sqlite)
[[ -f "${DB}" ]] || {
  echo "Expected one local D1 file, found: ${DB}" >&2
  exit 1
}
pnpm exec emdash seed seed/seed.json --database "${DB}" --skip-media

preview --background
wait_ready
# Slugs of the sample content in seed/seed.json - update them when the seed changes;
# /_/e.js: cookieless-analytics page script (production builds only, default script settings)
SCRIPT_PATH=()
[[ "${MODE:-production}" == "preview" ]] || SCRIPT_PATH=(/_/e.js)
scripts/smoke-test.sh "http://localhost:${PORT}" \
  /posts/notes-on-simplicity /pages/about /category/development /tag/webdev "${SCRIPT_PATH[@]}"
