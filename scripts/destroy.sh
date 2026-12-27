#!/usr/bin/env bash
set -euo pipefail
# Usage: scripts/destroy.sh preview|production
# Must match the names in cloudflare.config.ts; the deploy names the KV namespace <worker>-session
case "${1:-}" in
  preview) NAME="andytrip-xvx-cz-preview" ;;
  production) NAME="andytrip-xvx-cz" ;;
  *)
    echo "Usage: ${0} preview|production" >&2
    exit 1
    ;;
esac
cf() { pnpm exec cf "$@"; }

# The Worker delete also removes its secrets and Durable Object namespace
if cf workers list --per-page 100 | jq -e --arg n "${NAME}" 'any(.[]; (.name // .id) == $n)' > /dev/null; then
  cf workers delete "${NAME}" --force
fi

if cf r2 buckets list --name-contains "${NAME}-media" | jq -e --arg n "${NAME}-media" 'any(.. | objects | select(has("name")); .name == $n)' > /dev/null; then
  # A bucket must be empty before it can be deleted
  while KEYS=$(cf r2 objects list --bucket-name "${NAME}-media" --per-page 1000 | jq -c '[.[].key]') && [[ "${KEYS}" != "[]" ]]; do
    cf r2 objects bulk-delete --bucket-name "${NAME}-media" --force --body "${KEYS}"
  done
  cf r2 buckets delete "${NAME}-media" --force
fi

D1_UUID=$(cf d1 list --name "${NAME}" | jq -r --arg n "${NAME}" '.[] | select(.name == $n) | .uuid')
if [[ -n "${D1_UUID}" ]]; then
  cf d1 delete "${D1_UUID}" --force
fi

KV_ID=$(cf kv namespaces list --per-page 100 | jq -r --arg t "${NAME}-session" '.[] | select(.title == $t) | .id')
if [[ -n "${KV_ID}" ]]; then
  cf kv namespaces delete "${KV_ID}" --force
fi
