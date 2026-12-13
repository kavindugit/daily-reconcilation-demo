#!/usr/bin/env bash
# One-time preparation of a fresh Ubuntu/Debian VM for the demo.
#   sudo bash deploy/server-setup.sh
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "Run as root (sudo)."; exit 1; fi

# 1. Docker (engine + compose plugin)
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# 2. Swap: the backend image installs torch/opencv, builds can exhaust small VMs
if ! swapon --show | grep -q .; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 3. Firewall (only if ufw is present): SSH + web
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH || true
  ufw allow 80/tcp  || true
  ufw allow 443/tcp || true
fi

echo "Server ready. Next:"
echo "  git clone https://github.com/kavindugit/daily-reconcilation-demo.git /opt/kth_demo"
echo "  cd /opt/kth_demo && cp .env.example .env && cp backend/.env.example backend/.env"
echo "  nano .env backend/.env && ./deploy.sh"
