#!/usr/bin/env bash
set -euo pipefail

# Match apps/cli-go/pkg/config/templates/Dockerfile at CLI v2.108.0.
# Warm only the local image store, while the original locked install runs.
# The isolated CLI still selects, starts and verifies all its services.
images=(
  postgres:17.6.1.139 storage-api:v1.61.3 realtime:v2.108.0
  gotrue:v2.191.0 kong:2.8.1 postgrest:v14.13 mailpit:v1.30.2 imgproxy:v3.8.0
)
prefetch_pid=''
if [[ "${SUPABASE_INTERNAL_IMAGE_REGISTRY:-}" == ghcr.io ]] && command -v timeout >/dev/null 2>&1; then
  timeout --kill-after=5s 45s xargs -P 4 -I % docker pull -q ghcr.io/supabase/% < <(printf '%s\n' "${images[@]}") &
  prefetch_pid=$!
fi

npm_status=0
npm ci || npm_status=$?
if ((npm_status != 0)); then
  if [[ -n "$prefetch_pid" ]]; then
    kill "$prefetch_pid" 2>/dev/null || :
    wait "$prefetch_pid" 2>/dev/null || :
  fi
  exit "$npm_status"
fi
echo "npm ci completed in ${SECONDS}s"
if [[ -n "$prefetch_pid" ]] && ! wait "$prefetch_pid"; then
  echo "::warning::Incomplete prefetch. Supabase CLI will fetch missing images."
fi
