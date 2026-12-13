#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

echo "======================================"
echo "Starting Deployment Process..."
echo "======================================"

# 1. Fetch latest changes from remote
echo "Fetching latest changes from origin..."
git fetch origin

# 2. Reset local branch to match remote main branch exactly (Warning: discards local changes!)
echo "Pulling latest code from main branch..."
git checkout main
git reset --hard origin/main

# 3. Rebuild and restart the Docker containers
echo "Rebuilding and restarting Docker containers..."
docker compose down
docker compose up -d --build

# 4. Clean up old unused Docker images to save disk space
echo "Cleaning up old Docker images..."
docker image prune -f

echo "======================================"
echo "Deployment Completed Successfully!"
echo "======================================"
