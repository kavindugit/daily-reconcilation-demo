#!/usr/bin/env bash
# Deploy / update the DEMO stack on the server.
#   ./deploy.sh            pull latest main, rebuild, restart
#   ./deploy.sh --no-pull  rebuild and restart the code already on disk
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ]         || { echo "Missing .env         -> cp .env.example .env and edit it"; exit 1; }
[ -f backend/.env ] || { echo "Missing backend/.env -> cp backend/.env.example backend/.env and edit it"; exit 1; }

echo "======================================"
echo " KTH DEMO deployment"
echo "======================================"

if [ "${1:-}" != "--no-pull" ]; then
  echo "Pulling latest code..."
  git fetch origin
  git checkout main
  git pull --ff-only origin main
fi

echo "Building and starting containers (project: kth_demo)..."
docker compose up -d --build --remove-orphans

echo "Cleaning up unused images..."
docker image prune -f

echo
docker compose ps
echo
echo "Done. Health check:  curl -s http://127.0.0.1:8081/api/health"
