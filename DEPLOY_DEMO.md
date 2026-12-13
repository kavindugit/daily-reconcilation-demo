# Deploying the Sales Summary Demo on a Server / VM

The demo is a standalone Docker Compose project (`kth_demo`): its own Postgres
database and volume, own backend, and own frontend. It shares nothing with the live
product (no container names, volumes, ports, database, ERP endpoints, or SMTP).

## What's included in the demo
- **Sales Summary Report** (all 4 SBUs: Borella, Maradana, Panchikawaththa, Spareparts)
- **Live OCR extraction** (uses your `OPENAI_API_KEY` from `backend/.env`)
- **History, Discrepancy Settlement, Surplus Sharing** (with PDF transfer vouchers)
- **Handwriting Exceptions Queue** & **Cancellation Discrepancies Queue**
- **Accountant Activity** & **Audit Logs**
- **Automatic first-boot seeding** of ~30 days of synthetic data, fictional bank accounts, demo users, and downloadable sample slips (`Sample Slips & Demo Toolkit` in the top bar)
- **Removed / disabled:** Supplier Invoices, Supplier Payments, Admin DB Control, live ERP calls, and SMTP e-mail sending.

---

## Requirements
- Linux VM (Ubuntu/Debian), **2 vCPU, 4 GB RAM (+ 4 GB swap), ~15 GB free disk**
  (the backend Docker image installs PyTorch CPU, so the first build takes a few minutes).

## 1. Clone and prepare the VM (once)
```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/kavindugit/daily-reconcilation-demo.git /opt/kth_demo
cd /opt/kth_demo
sudo bash deploy/server-setup.sh      # installs Docker, 4 GB swap, firewall rules
```
*(If the repo is private, authenticate with a GitHub personal access token or deploy key.)*

## 2. Configure `.env` files (once)
```bash
cd /opt/kth_demo
cp .env.example .env
cp backend/.env.example backend/.env
```
Edit both files:
- **`.env`**: set a strong alphanumeric `DEMO_DB_PASSWORD` (letters, digits, `- _ .` only).
- **`backend/.env`**:
  - Set `SECRET_KEY` to a freshly generated value (`openssl rand -hex 32`) — never reuse the live key.
  - Set `OPENAI_API_KEY` for live OCR slip extraction.
  - Keep `DEMO_MODE=true` and `INVOICE_API_URL=` empty.
  - Optionally customize `DEMO_USER_PASSWORD` (defaults to `Demo@2026`).

## 3. Build and start
```bash
./deploy.sh
curl -s http://127.0.0.1:8081/api/health
curl -s http://127.0.0.1:8081/api/demo/info
```
On first boot, the backend automatically creates all tables and seeds the demo database + sample slips in the background (takes ~5–15 seconds).

## 4. Expose on your demo domain
Create a DNS `A` record for your demo domain (e.g. `demo.kth.sltdigitallab.lk`) pointing to the VM's public IP, then choose **one** option:

### Option A — Dedicated demo VM (automatic HTTPS via Caddy)
Add these two lines to `/opt/kth_demo/.env`:
```env
COMPOSE_FILE=docker-compose.yml:docker-compose.caddy.yml
DEMO_DOMAIN=demo.example.com
```
Then run:
```bash
./deploy.sh --no-pull
```

### Option B — Same server as the live app (live nginx forwards the demo domain)
Live nginx already owns ports `80`/`443`. Use `deploy/host-nginx-demo.conf.example` to add a server block for the demo domain forwarding to `http://127.0.0.1:8081` (or `http://172.17.0.1:8081` if live nginx runs in Docker). This adds one server block and never touches the live app or DB.

---

## Resetting demo data
- **From the UI:** Sign in as `admin@kth` or `superadmin@kth`, open **Sample Slips & Demo Toolkit** in the top demo bar, and click **Reset Demo Data**.
- **From the CLI:**
  ```bash
  cd /opt/kth_demo
  docker compose exec backend python -m app.demo_seed --reset
  ```
- **Optional nightly auto-reset (cron):**
  ```bash
  # Runs every day at 02:30 AM server time
  30 2 * * * cd /opt/kth_demo && docker compose exec -T backend python -m app.demo_seed --reset >> /var/log/kth-demo-reset.log 2>&1
  ```

## Updating & troubleshooting
```bash
cd /opt/kth_demo
./deploy.sh                     # pull latest main, rebuild, restart
docker compose ps               # check container health
docker compose logs -f backend  # tail backend & seed logs
docker compose down             # stop containers (keep demo DB)
docker compose down -v          # stop AND wipe demo DB volume
```
