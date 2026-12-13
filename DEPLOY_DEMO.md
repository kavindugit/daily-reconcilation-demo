# Deploying the Demo on a Server / VM

The demo is a standalone Docker Compose project (`kth_demo`): its own Postgres
database and volume, own backend, own frontend. It shares nothing with the live
product (no container names, volumes, ports or DB).

Requirements: Linux VM, 2 vCPU, 4 GB RAM (+4 GB swap), ~15 GB disk
(the backend image installs PyTorch CPU, the first build takes several minutes).

## 1. Prepare the VM (once)
```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/kavindugit/daily-reconcilation-demo.git /opt/kth_demo
cd /opt/kth_demo
sudo bash deploy/server-setup.sh      # installs Docker, swap, firewall rules
```
The repo is private: use a GitHub personal access token (or a deploy key) when cloning.

## 2. Configure (once)
```bash
cd /opt/kth_demo
cp .env.example .env                  # DB password, bind address, domain
cp backend/.env.example backend/.env  # secret key, OpenAI key, etc.
nano .env backend/.env
```
Never reuse live secrets. No SMTP/email settings are used in the demo. Leave `INVOICE_API_URL` empty until the demo data source is in place.

## 3. Start
```bash
./deploy.sh
curl -s http://127.0.0.1:8081/api/health
```

## 4. Expose it on the demo domain
Create a DNS A record for the demo domain pointing at the server, then choose one:

**A. Dedicated demo VM (automatic HTTPS with Caddy)**
Add to the root `.env`:
```
COMPOSE_FILE=docker-compose.yml:docker-compose.caddy.yml
DEMO_DOMAIN=demo.example.com
```
then run `./deploy.sh --no-pull`.

**B. Same server as the live product**
Live nginx owns 80/443, so forward the demo domain to the demo stack with
`deploy/host-nginx-demo.conf.example` (instructions inside the file). This adds a
server block only, nothing in the live stack is changed.

## Updating the demo
```bash
cd /opt/kth_demo && ./deploy.sh
```

## Useful commands
```bash
docker compose ps
docker compose logs -f backend
docker compose down            # stop (data kept)
docker compose down -v         # stop AND wipe the demo database
```
