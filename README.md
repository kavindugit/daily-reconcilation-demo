# KTH Daily Sales Reconciliation — Demo App (Next.js + Supabase)

Full-stack **Next.js (App Router)** demo of the Kandy Tyre House **Sales Summary Report & Daily Reconciliation** module, built for **\$0/month deployment on Vercel + Supabase Postgres** (no Docker, no VM, no external file bucket).

## Highlights
- **Single Next.js codebase:** Frontend UI + all 27 API Route Handlers live in one project (`src/app/`).
- **Zero live dependencies:** Serves synthetic daily sales from Supabase Postgres (with on-the-fly backfill for any date), uses fictional bank account numbers, and has zero SMTP/ERP connections.
- **Temporary 2-hour DB file storage:** Uploaded slip images and generated PDF vouchers are stored in Supabase Postgres (`demo_files`) with a 2-hour TTL (`TEMP_FILE_TTL_HOURS=2`) and auto-purged. Images are resized client-side and uploaded 1-by-1 so they stay well under Vercel's 4.5 MB request body limit.
- **Auto-seeded on first visit:** Automatically creates schema + 30 days of realistic sessions (`RECONCILED`, `DISCREPANCY`, `SETTLED`, surplus transfers with PDF vouchers, pending Handwriting Review Queue, pending Cancellation Discrepancies, Accountant Activity, Audit Logs) plus downloadable PNG sample slips for live OCR testing.

## Demo Accounts (default password: `Demo@2026`)
| Username | Role | Access |
|---|---|---|
| `borella@kth` | `branch_user` | Borella + Borella Spareparts |
| `maradana@kth` | `branch_user` | Maradana + Maradana Spareparts |
| `panchikawaththa@kth` | `branch_user` | Panchikawaththa |
| `spareparts@kth` | `branch_user` | Spareparts division |
| `accountant@kth` | `accountant` | All branches, discrepancy settlement & surplus transfer |
| `accountant_higher@kth` | `accountant_higher` | Approver for Handwriting & Cancel queues + surplus transfer |
| `admin@kth` | `admin` | All-branch oversight, Accountant Activity & Demo Reset |
| `superadmin@kth` | `superadmin` | Full Sales Summary access, Audit Logs & Demo Reset |

## Deploy to Vercel + Supabase
See [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md) for the 4-minute deployment checklist.
