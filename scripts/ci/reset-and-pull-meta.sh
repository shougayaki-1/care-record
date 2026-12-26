#!/usr/bin/env bash
set -euo pipefail

# CLI 2.108.0 hardcodes ECR for type generation. Pull from GHCR during
# the disposable reset, then expose the local alias only after both succeed.
image=supabase/postgres-meta:v0.96.1
docker pull "ghcr.io/$image" &
pull_pid=$!
reset_status=0
pull_status=0
supabase db reset || reset_status=$?
wait "$pull_pid" || pull_status=$?
echo "db reset status=$reset_status, Postgres Meta pull status=$pull_status, elapsed=${SECONDS}s"
if ((reset_status != 0)); then exit "$reset_status"; fi
if ((pull_status != 0)); then exit "$pull_status"; fi
docker tag "ghcr.io/$image" "public.ecr.aws/$image"
