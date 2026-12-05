#!/usr/bin/env bash
set -Eeuo pipefail

expected_sha="${1:-}"
if [[ ! "$expected_sha" =~ ^[[:xdigit:]]{40}$ ]]; then
  echo "Usage: bash scripts/deploy-vps.sh <40-character-main-commit-sha>" >&2
  exit 2
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

if [[ "$(git branch --show-current)" != "main" ]]; then
  echo "Deployment checkout must be on the main branch." >&2
  exit 1
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Deployment checkout has tracked changes; refusing to deploy." >&2
  exit 1
fi

git fetch --prune origin main
remote_sha="$(git rev-parse refs/remotes/origin/main)"
if [[ "$remote_sha" != "$expected_sha" ]]; then
  echo "Skipping stale deployment: origin/main is $remote_sha, requested $expected_sha."
  exit 0
fi

sudo -n systemctl stop myr-crm.service

restart_service_on_failure() {
  local status=$?
  trap - EXIT
  git restore --source=HEAD --worktree -- frontend/next-env.d.ts || \
    echo "Could not restore the generated frontend/next-env.d.ts file." >&2
  if (( status != 0 )); then
    echo "Deployment failed; attempting to start the CRM service." >&2
    sudo -n systemctl start myr-crm.service || \
      echo "Could not start myr-crm.service; inspect it with journalctl." >&2
  fi
  exit "$status"
}
trap restart_service_on_failure EXIT

git merge --ff-only origin/main
npm ci --include=dev
export NODE_ENV=production
export API_PROXY_URL=http://127.0.0.1:8080/api/v1
npm run db:generate
npm run build:all

# Next.js updates this tracked file with build-only type paths.
git restore --source=HEAD --worktree -- frontend/next-env.d.ts

npm run db:deploy
sudo -n systemctl restart myr-crm.service

ready=false
for attempt in {1..150}; do
  if curl --fail --silent --output /dev/null http://127.0.0.1:8080/health/ready; then
    ready=true
    break
  fi
  sleep 2
done

if [[ "$ready" != true ]]; then
  echo "CRM gateway did not become ready; inspect with: sudo journalctl -u myr-crm.service -n 100 --no-pager" >&2
  exit 1
fi

trap - EXIT
echo "Deployed $expected_sha successfully."
