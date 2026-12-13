# KTH Daily Sales Reconciliation — Demo App

Standalone demo build of the Kandy Tyre House **Sales Summary Report & Daily Reconciliation** module.
Supplier Invoice Processing, Supplier Payments, Admin DB Control, live ERP calls, and SMTP e-mails are excluded/disabled.

## Highlights
- **Direct Sales Summary showcase**: lands straight on Daily Sales Reconciliation with quick-fill role cards on the login screen.
- **Zero live dependencies**: `/api/invoices` serves synthetic daily sales from a local demo Postgres table (with automatic date backfill so any selected date works), fictional bank accounts are used in `allowed_accounts.py`, and SMTP is completely disabled.
- **Live OCR ready**: includes a built-in **Sample Slips & Demo Toolkit** drawer with downloadable synthetic bank deposit, card settlement, AMEX, credit bill (stamped & signed), and commission slips so presenters can test live OCR upload end-to-end.
- **Pre-seeded realistic scenarios**: ~30 days of reconciled sessions, shortages, surpluses, settled discrepancies, a completed surplus transfer (with PDF vouchers), pending Handwriting Review Queue items, pending Cancellation Discrepancies, Accountant Activity, and Audit Logs.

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

## Deploying to a Server / VM
See [DEPLOY_DEMO.md](DEPLOY_DEMO.md) for full Docker Compose, Caddy HTTPS, and host-nginx deployment instructions.
