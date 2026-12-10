#!/usr/bin/env bash
# Runs ON THE VPS at the end of a CD deploy.
#
# Waits until the deployed container reports healthy, then reclaims disk by
# removing every tag of the deployed image repositories except the deployed
# tags. Images arrive as a loaded tarball (no registry), so `docker image
# prune -f` alone never removes superseded tags.
#
# Usage: vps-post-deploy.sh <container> <attempts> <repo>:<tag>...
#   <container>  container name to wait for, from the compose file
#   <attempts>   health polls, 2s apart
#   <repo>:<tag> keep reference, one per image in the stack
#
# Exit status: 0 when the container is healthy and the tags are pruned.
set -uo pipefail

container="$1"
attempts="$2"
shift 2

status="missing"
for _ in $(seq 1 "${attempts}"); do
  status="$(docker inspect \
    -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
    "${container}" 2>/dev/null || echo missing)"
  case "${status}" in
    healthy|running|missing) break ;;
  esac
  sleep 2
done

echo "${container}: ${status}"
case "${status}" in
  healthy|running) ;;
  *)
    docker logs --tail 60 "${container}" 2>&1 || true
    exit 1
    ;;
esac

for keep in "$@"; do
  repo="${keep%:*}"
  echo "Removing ${repo} tags other than ${keep}"
  stale="$(
    docker images --format '{{.Repository}}:{{.Tag}}' \
      | grep -F "${repo}:" \
      | grep -v -x "${keep}" \
      || true
  )"
  for ref in ${stale}; do
    docker rmi -f "${ref}" >/dev/null 2>&1 || true
  done
done

docker image prune -f
