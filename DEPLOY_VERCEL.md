# Deploying the Sales Summary Demo on Vercel + Supabase ($0/month)

Zero Docker, zero VM, zero Supabase Storage bucket setup.
All data — including temporary uploaded slip images (auto-deleted after **2 hours**) — lives inside a single free **Supabase PostgreSQL** database.

---

## 1. Create a free Supabase project (2 minutes)
1. Go to [supabase.com](https://supabase.com) and create a new project (Free plan).
2. Open **Project Settings → Database → Connection string** (or click **Connect** at the top).
3. Select **Transaction pooler** (port `6543`, URI format) and copy the connection string:
   ```text
   postgresql://postgres.<project-ref>:<YOUR_DB_PASSWORD>@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```
   *(Replace `[YOUR-PASSWORD]` with your database password. If your password contains special characters like `@` or `#`, URL-encode them or stick to letters & digits.)*

> **No SQL setup needed:** On the very first request after deploy, the app automatically creates all 9 tables (including `demo_files` with 2-hour TTL) and seeds 30 days of synthetic Sales Summary data, demo users, PDF vouchers, and downloadable OCR sample slips.

---

## 2. Deploy to Vercel (2 minutes)
1. Go to [vercel.com](https://vercel.com) → **Add New… → Project**.
2. Import your GitHub repository: `kavindugit/daily-reconcilation-demo` (Framework Preset auto-detects **Next.js**).
3. Add these **Environment Variables**:

   | Variable | Required | Value |
   |---|---|---|
   | `DATABASE_URL` | **Yes** | Your Supabase Transaction Pooler URI from Step 1 |
   | `SECRET_KEY` | **Yes** | A fresh random 64-char hex string (`openssl rand -hex 32`) |
   | `OPENAI_API_KEY` | Optional* | Your OpenAI API key for live OCR slip extraction |
   | `DEMO_USER_PASSWORD` | Optional | Default is `Demo@2026` |
   | `TEMP_FILE_TTL_HOURS` | Optional | Default is `2` (auto-purges user-uploaded files after 2 hours) |
   | `SALES_OCR_PRIMARY_MODEL` | Optional | Defaults to `gpt-6-luna` (set e.g. `gpt-4o-mini` if preferred) |
   | `SALES_OCR_FALLBACK_MODEL` | Optional | Defaults to `gpt-6-sol` (set e.g. `gpt-4o` if preferred) |

   *\*Without `OPENAI_API_KEY`, the entire app (login, synthetic invoices, 30-day history, queues, surplus transfer, settlement journals, audit logs) still runs normally — only live OCR slip upload returns a friendly config error.*

4. Click **Deploy**.
5. Once live, open `https://<your-vercel-domain>/api/health` to confirm `"database": "connected"`, then open `https://<your-vercel-domain>/login` — the login page triggers automatic first-boot seeding (~3–5 seconds on the first visit) and displays clickable Quick Demo Account cards.

---

## 3. Attach your custom demo domain (optional, $0)
In Vercel → **Project Settings → Domains**, add your demo domain (e.g. `demo.sales-reconciliation.example.com`) and add the `CNAME` / `A` record Vercel gives you. HTTPS certificates are provisioned automatically.

---

## 4. Keep-awake & temp file cleanup
- [vercel.json](vercel.json) registers a free daily Vercel Cron job hitting `/api/health` just after midnight in Colombo (`19:05 UTC`). This rebuilds the sample data so the open day is always yesterday, prevents Supabase Free from auto-pausing after 7 days of inactivity, and purges expired (`> 2 hours`) temporary uploads from `demo_files`.
- **Reset demo data anytime:** Sign in as `admin@demo` or `superadmin@demo`, open **Sample slips and help** in the top demo bar, and click **Reset Demo Data**.

---

## Local development
```bash
cp .env.example .env.local
# Fill DATABASE_URL, SECRET_KEY, and OPENAI_API_KEY in .env.local
npm install
npm run dev
# Open http://localhost:3000
```
