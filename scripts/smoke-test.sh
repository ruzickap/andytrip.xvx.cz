#!/usr/bin/env bash
set -euo pipefail
# Usage: scripts/smoke-test.sh BASE_URL [PATH...]
# Checks HTTP status codes of the main pages; every extra PATH must return 200
URL="${1:?Usage: ${0} BASE_URL [PATH...]}"
shift
FAILED=0

check() {
  local CODE
  # A failed transfer (refused, timeout, truncated body) fails the check, not the whole script
  CODE=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 30 "${URL}${1}") ||
    CODE="curl exit ${?}"
  if [[ "${CODE}" == "${2}" ]]; then
    echo "OK   ${CODE} ${1}"
  else
    echo "FAIL ${CODE} ${1} (expected ${2})"
    FAILED=1
  fi
}

check / 200
check /posts 200
check /rss.xml 200
check "/search?q=test" 200
check /_emdash/admin 302
check /this-page-does-not-exist 404
# cookieless-analytics page script, served by its Astro integration
check /_/e.js 200
for P in "$@"; do
  check "${P}" 200
done

exit "${FAILED}"
