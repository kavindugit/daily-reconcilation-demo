"""
Demo data seeder.

Generates fully synthetic data so the Sales Summary demo works without the live ERP:
  * demo users (one per role / branch)
  * synthetic sales invoices per SBU per day  (-> demo_sales_invoices, served by /api/invoices)
  * ~30 days of reconciliation history: reconciled days, open shortages & surpluses,
    settled issues, surplus transfers with generated PDF vouchers, cancelled invoices,
    pending cancel-mismatch queue items, and pending handwriting-review queue items
  * slip images (rendered with Pillow) so every slip in history opens in the preview viewer
  * sample slips (including stamped credit bills) + manifest for testing live OCR upload

Usage (inside the backend container / venv):
    python -m app.demo_seed            # seed only if empty
    python -m app.demo_seed --reset    # wipe demo data and regenerate (relative to today)
"""
import hashlib
import json
import os
import random
import shutil
import sys
import uuid
from datetime import date, datetime, timedelta, timezone

from app import auth, models
from app.config import BASE_UPLOADS_DIR
from app.config.allowed_accounts import ALLOWED_ACCOUNTS
from app.database import Base, SessionLocal, engine
from app.demo import DEMO_ACCOUNTS, DEMO_PASSWORD, DemoSalesInvoice
from app.services.receipt_generator import generate_transfer_receipt

COLOMBO = timezone(timedelta(hours=5, minutes=30))
SEED_DAYS = int(os.getenv("DEMO_SEED_DAYS", "30"))
RECENT_DAYS = 12  # sessions newer than this keep open issues / pending queue items

SLIPS_DIR = BASE_UPLOADS_DIR / "reconciliation_slips"
SETTLE_DIR = BASE_UPLOADS_DIR / "reconciliation_settlements"
SAMPLES_DIR = BASE_UPLOADS_DIR / "demo_samples"

# One "stream" = one branch's daily reconciliation session.
# Spareparts has three sub-branch streams that share the "spareparts" SBU.
STREAMS = [
    dict(key="borella", label="Borella", sbu="borella", branch=None, auditor="borella@kth",
         mgr=list(range(1, 7)), n=(16, 24), amt=(6000, 150000), base=210000),
    dict(key="maradana", label="Maradana", sbu="maradana", branch=None, auditor="maradana@kth",
         mgr=list(range(1, 7)), n=(12, 20), amt=(5000, 130000), base=220000),
    dict(key="panchikawaththa", label="Panchikawaththa", sbu="panchikawaththa", branch=None,
         auditor="panchikawaththa@kth", mgr=list(range(1, 6)), n=(10, 16), amt=(4000, 110000), base=230000),
    dict(key="sp_borella", label="Spareparts (Borella)", sbu="spareparts", branch="borella",
         auditor="borella@kth", mgr=list(range(1, 11)), n=(8, 12), amt=(1500, 60000), base=240000),
    dict(key="sp_maradana", label="Spareparts (Maradana)", sbu="spareparts", branch="maradana",
         auditor="maradana@kth", mgr=list(range(11, 21)), n=(8, 12), amt=(1500, 60000), base=250000),
    dict(key="sp_spareparts", label="Spareparts (Division)", sbu="spareparts", branch="spareparts",
         auditor="spareparts@kth", mgr=list(range(21, 31)), n=(8, 12), amt=(1500, 60000), base=260000),
]

CUSTOMERS = [
    "Lanka Transport (Pvt) Ltd", "Ceylon Haulage", "Perera & Sons", "Silva Motors",
    "Island Logistics", "Kandy Bus Services", "Rajarata Freight", "Fernando Auto Care",
]
VARIANCE_NOTES = [
    "Bank deposit short - cashier error, confirmed with branch manager",
    "Card batch settled next business day, bank statement attached",
    "POS terminal variance - acquirer confirmation on file",
    "Cash counted short at deposit, adjusted by journal",
]


def _r2(x):
    return round(float(x), 2)


def _dt(day: date, hour=18, minute=30) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=COLOMBO)


def _iso(day: date, hour=18, minute=30) -> str:
    return _dt(day, hour, minute).isoformat()


def _today() -> date:
    return datetime.now(COLOMBO).date()


# ---------------------------------------------------------------------------
# Image rendering
# ---------------------------------------------------------------------------
def _font(size: int):
    from PIL import ImageFont
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _draw_doc(path, title, rows, amount_text, handwritten=False, credit_stamp=False):
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (600, 780), "white")
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, 589, 769], outline=(40, 40, 40), width=2)
    d.rectangle([10, 10, 589, 82], fill=(20, 40, 90))
    d.text((26, 22), "DEMO BANK PLC", fill="white", font=_font(30))
    d.text((26, 56), "FICTIONAL DOCUMENT - DEMO DATA", fill=(200, 210, 240), font=_font(14))
    d.text((26, 100), title, fill=(10, 10, 10), font=_font(26))

    y = 152
    for label, value in rows:
        if value in (None, ""):
            continue
        d.text((26, y), str(label), fill=(90, 90, 90), font=_font(18))
        d.text((230, y), str(value), fill=(0, 0, 0), font=_font(20))
        y += 38

    d.line([26, y + 10, 574, y + 10], fill=(120, 120, 120), width=1)
    d.text((26, y + 28), "AMOUNT (LKR)", fill=(90, 90, 90), font=_font(18))
    d.text((26, y + 58), amount_text, fill=(30, 30, 170) if handwritten else (0, 0, 0), font=_font(42))

    # Draw official credit stamp + manager/consultant signatures so live OCR validates credit bills
    if credit_stamp:
        sy = max(y + 130, 470)
        d.rectangle([30, sy, 570, sy + 185], outline=(180, 20, 20), width=3)
        d.rectangle([36, sy + 6, 564, sy + 44], fill=(250, 235, 235), outline=(180, 20, 20), width=1)
        d.text((125, sy + 14), "CREDIT / INSURANCE APPROVED", fill=(180, 20, 20), font=_font(20))
        # Two signature strokes
        d.line([(60, sy + 115), (95, sy + 92), (125, sy + 118), (165, sy + 96), (225, sy + 112)],
               fill=(25, 45, 130), width=3)
        d.line([(345, sy + 112), (380, sy + 90), (415, sy + 116), (455, sy + 94), (515, sy + 110)],
               fill=(25, 45, 130), width=3)
        d.line([50, sy + 132, 250, sy + 132], fill=(60, 60, 60), width=1)
        d.line([335, sy + 132, 545, sy + 132], fill=(60, 60, 60), width=1)
        d.text((68, sy + 142), "Branch Manager", fill=(30, 30, 30), font=_font(18))
        d.text((345, sy + 142), "Technical Consultant", fill=(30, 30, 30), font=_font(18))

    d.text((26, 734), "SAMPLE DOCUMENT - NOT A REAL TRANSACTION", fill=(150, 150, 150), font=_font(14))
    img.save(path, format="PNG", compress_level=1)


def _file_hash(path) -> str:
    with open(path, "rb") as fh:
        return hashlib.md5(fh.read()).hexdigest()


# ---------------------------------------------------------------------------
# Invoice generation
# ---------------------------------------------------------------------------
def _allocate(rng, total):
    z = dict(cash=0.0, card=0.0, amex=0.0, credit=0.0, cancel=0.0, driver_commission=0.0)
    r = rng.random()
    if r < 0.02:
        z["cancel"] = total
    elif r < 0.45:
        z["cash"] = total
    elif r < 0.72:
        z["card"] = total
    elif r < 0.80:
        z["amex"] = total
    elif r < 0.90:
        z["credit"] = total
    elif r < 0.96:
        part = _r2(total * rng.choice([0.3, 0.4, 0.5, 0.6]))
        z["cash"], z["card"] = part, _r2(total - part)
    else:
        dc = _r2(total * 0.05)
        z["cash"], z["driver_commission"] = _r2(total - dc), dc
    return z


def gen_invoices(stream, day: date, start: date):
    """Deterministic invoices (with a planned payment split) for a stream/day."""
    rng = random.Random(f"inv|{stream['key']}|{day.isoformat()}")
    count = rng.randint(*stream["n"])
    idx = (day - start).days
    out = []
    for i in range(count):
        total = _r2(round(rng.uniform(*stream["amt"]) / 50.0) * 50 + rng.choice([0, 0, 0, 0.5]))
        out.append({
            "invoice_id": str(stream["base"] + (idx % 900) * 50 + i),
            "total_amount": total,
            "manager_name": f"Manager_{rng.choice(stream['mgr']):02d}",
            "allocations": _allocate(rng, total),
        })
    return out


# ---------------------------------------------------------------------------
# Session building
# ---------------------------------------------------------------------------
class SlipFactory:
    def __init__(self, rng, stream, day, out_dir, url_prefix, file_prefix, user_name, user_id, write=True):
        self.rng, self.stream, self.day = rng, stream, day
        self.out_dir, self.url_prefix, self.file_prefix = out_dir, url_prefix, file_prefix
        self.user_name, self.user_id, self.write = user_name, user_id, write
        self.accts = ALLOWED_ACCOUNTS[stream["sbu"]]
        self.files = []

    def make(self, method, amount, rows, title, invoice_id=None, credit_stamp=False, **extra):
        slip_id = f"slip-{uuid.uuid4().hex[:10]}"
        fname = f"{self.file_prefix}{method}_{slip_id}.png"
        path = self.out_dir / fname
        if self.write:
            _draw_doc(path, title, rows, f"{amount:,.2f}", credit_stamp=credit_stamp)
        self.files.append({
            "filename": fname,
            "method": method,
            "amount": _r2(amount),
            "url": f"{self.url_prefix}/{fname}",
        })
        d = self.day.isoformat()
        slip = {
            "slip_id": slip_id,
            "filename": fname,
            "payment_method": method,
            "extracted_amount": _r2(amount),
            "uploaded_at": _iso(self.day, 18, 30),
            "url": f"{self.url_prefix}/{fname}",
            "file_path": str(path),
            "account_no": None, "vehicle_no": None, "reference_no": None,
            "file_hash": _file_hash(path) if self.write and path.exists() else uuid.uuid4().hex,
            "invoice_id": invoice_id,
            "uploader_sbu": self.stream["auditor"].split("@")[0],
            "date": d, "slip_date": d, "remarks": None, "description": None,
            "terminal_id": None, "batch_no": None, "invoice_no": None,
            "customer_name": None, "customer_phone": None, "debtor_code": None,
            "supervisor": None, "po_ref": None, "line_items": None,
            "is_delayed": False, "delay_reason": None,
            "uploaded_by": self.user_id, "uploaded_by_name": self.user_name,
        }
        slip.update(extra)
        return slip

    def cash(self, amount):
        acct = self.accts["cash"][0]
        ref = f"DEP{self.rng.randint(100000, 999999)}"
        return self.make(
            "cash", amount,
            [("Date", self.day.isoformat()), ("Account No", acct),
             ("Deposit No", ref), ("Type", "CASH DEPOSIT")],
            "CASH DEPOSIT SLIP", account_no=acct, reference_no=ref, remarks="Cash deposit",
        )

    def card(self, amount, method="card"):
        acct = self.accts["card" if method == "card" else "amex"][0]
        tid = f"{self.rng.randint(10000000, 99999999)}"
        batch = f"{self.rng.randint(100, 999)}"
        ref = f"RRN{self.rng.randint(10**8, 10**9 - 1)}"
        title = "CARD SETTLEMENT" if method == "card" else "AMEX SETTLEMENT"
        return self.make(
            method, amount,
            [("Date", self.day.isoformat()), ("Merchant A/C", acct),
             ("Terminal ID", tid), ("Batch No", batch), ("Ref No", ref)],
            title, account_no=acct, terminal_id=tid, batch_no=batch, reference_no=ref,
        )

    def credit(self, amount, inv):
        cust = self.rng.choice(CUSTOMERS)
        debtor = f"DB{self.rng.randint(1000, 9999)}"
        return self.make(
            "credit", amount,
            [("Date", self.day.isoformat()), ("Invoice No", inv["invoice_id"]),
             ("Customer", cust), ("Debtor Code", debtor), ("Terms", "30 days")],
            "CREDIT SALE INVOICE", invoice_id=inv["invoice_id"], invoice_no=inv["invoice_id"],
            customer_name=cust, debtor_code=debtor, reference_no=inv["invoice_id"],
            credit_stamp=True,
        )

    def driver_commission(self, amount):
        ref = f"DC{self.rng.randint(10000, 99999)}"
        return self.make(
            "driver_commission", amount,
            [("Date", self.day.isoformat()), ("Voucher No", ref), ("Paid to", "Driver / Agent")],
            "COMMISSION VOUCHER", reference_no=ref, description="Driver commission",
        )

    def cancel_pair(self, inv, mismatch):
        veh = f"CAB-{self.rng.randint(1000, 9999)}"
        veh2 = f"CAD-{self.rng.randint(1000, 9999)}" if mismatch else veh
        out = []
        for n, (title, v) in enumerate([("CANCELLATION REQUEST", veh), ("MANAGER APPROVAL", veh2)], 1):
            out.append(self.make(
                "cancel", inv["total_amount"],
                [("Date", self.day.isoformat()), ("Invoice Ref", inv["invoice_id"]),
                 ("Vehicle No", v), ("Document", f"{n} of 2")],
                title, invoice_id=inv["invoice_id"], vehicle_no=v, reference_no=inv["invoice_id"],
            ))
        return out


def _compute_issues(breakdown, slips, stream):
    declared = dict(cash=0.0, card=0.0, amex=0.0, credit=0.0, driver_commission=0.0)
    for inv in breakdown:
        for k in declared:
            declared[k] += inv["allocations"][k]
    verified = dict.fromkeys(declared, 0.0)
    for s in slips:
        m = s["payment_method"].lower()
        if m in verified:
            verified[m] += s["extracted_amount"]
    issues = []
    for m in declared:
        var = verified[m] - declared[m]
        if (declared[m] > 0 or verified[m] > 0) and abs(var) > 0.01:
            display_method = f"{m} - {stream['branch']}" if (stream["sbu"] == "spareparts" and stream["branch"]) else m
            issues.append({
                "issue_id": f"issue-{uuid.uuid4().hex[:8]}",
                "payment_method": display_method,
                "expected_amount": _r2(declared[m]),
                "verified_amount": _r2(verified[m]),
                "variance": _r2(var),
                "status": "UNRESOLVED",
                "resolved_at": None, "resolution_note": None, "resolution_action": None,
            })
    totals = {
        "expected_revenue": _r2(sum(i["total_amount"] for i in breakdown)),
        "declared_ledger": _r2(sum(declared.values())),
        "verified_ocr": _r2(sum(verified.values())),
        "variance": _r2(sum(verified.values()) - sum(declared.values())),
    }
    return issues, totals


def build_session(stream, day, today, start, *, scenario=None, forced_method=None, forced_delta=None,
                  out_dir=SLIPS_DIR, url_prefix="/uploads/reconciliation_slips",
                  file_prefix="demo_", write=True, allow_cancel=True):
    """Return (session_dict, queue_rows, slip_factory, invoices) for a stream/day."""
    srng = random.Random(f"scn|{stream['key']}|{day.isoformat()}")
    age = (today - day).days
    if scenario is None:
        r = srng.random()
        scenario = (
            "ok" if r < 0.52 else
            "short" if r < 0.64 else
            "surplus" if r < 0.70 else
            "settled" if r < 0.84 else
            "cancel_mismatch" if r < 0.91 else
            "ok_with_cancel"
        )
        if age > RECENT_DAYS and scenario in ("short", "surplus"):
            scenario = "settled"

    user_name = {
        "borella": "Borella Branch",
        "maradana": "Maradana Branch",
        "panchikawaththa": "Panchikawaththa Branch",
        "spareparts": "Spareparts Branch",
    }[stream["auditor"].split("@")[0]]

    invoices = gen_invoices(stream, day, start)
    if scenario in ("cancel_mismatch", "ok_with_cancel") and allow_cancel:
        inv = srng.choice(invoices)
        inv["allocations"] = dict(cash=0.0, card=0.0, amex=0.0, credit=0.0,
                                  cancel=inv["total_amount"], driver_commission=0.0)
    elif not allow_cancel:
        for inv in invoices:
            if inv["allocations"]["cancel"] > 0:
                inv["allocations"] = dict(cash=inv["total_amount"], card=0.0, amex=0.0, credit=0.0,
                                          cancel=0.0, driver_commission=0.0)

    f = SlipFactory(random.Random(f"slip|{stream['key']}|{day.isoformat()}"), stream, day,
                    out_dir, url_prefix, file_prefix, user_name, stream["auditor"], write=write)
    slips, queue_rows = [], []

    # Cash: split into deposit slips of at most ~200k
    cash_total = _r2(sum(i["allocations"]["cash"] for i in invoices))
    if cash_total > 0:
        parts = max(1, int(cash_total // 200000) + (1 if cash_total % 200000 else 0))
        remain = cash_total
        for p in range(parts):
            amt = _r2(remain if p == parts - 1 else cash_total / parts)
            remain = _r2(remain - amt)
            slips.append(f.cash(amt))

    card_total = _r2(sum(i["allocations"]["card"] for i in invoices))
    if card_total > 0:
        if card_total > 120000 and srng.random() < 0.6:
            a = _r2(card_total * 0.55)
            slips += [f.card(a), f.card(_r2(card_total - a))]
        else:
            slips.append(f.card(card_total))

    amex_total = _r2(sum(i["allocations"]["amex"] for i in invoices))
    if amex_total > 0:
        slips.append(f.card(amex_total, method="amex"))

    for inv in invoices:
        if inv["allocations"]["credit"] > 0:
            slips.append(f.credit(inv["allocations"]["credit"], inv))

    dc_total = _r2(sum(i["allocations"]["driver_commission"] for i in invoices))
    if dc_total > 0:
        slips.append(f.driver_commission(dc_total))

    for inv in invoices:
        if inv["allocations"]["cancel"] > 0:
            mismatch = scenario == "cancel_mismatch"
            pair = f.cancel_pair(inv, mismatch)
            slips += pair
            if mismatch:
                queue_rows.append({
                    "queue_id": f"cmq-{uuid.uuid4().hex[:8]}",
                    "session_date": day.isoformat(), "sbu": stream["sbu"],
                    "branch": stream["branch"], "invoice_id": inv["invoice_id"],
                    "mismatch_note": f"Vehicle mismatch: {pair[0]['vehicle_no']} vs {pair[1]['vehicle_no']}.",
                    "uploaded_slips": [{k: v for k, v in s.items() if k != "file_path"} for s in pair],
                    "status": "PENDING" if age <= RECENT_DAYS else "REVIEWED",
                    "reviewed_by": None if age <= RECENT_DAYS else "accountant_higher@kth",
                    "reviewed_at": None if age <= RECENT_DAYS else _dt(day + timedelta(days=1), 10, 15),
                })

    # Perturb one slip for discrepancy / surplus scenarios
    if scenario in ("short", "settled", "surplus"):
        target_methods = (forced_method,) if forced_method else ("cash", "card")
        candidates = [s for s in slips if s["payment_method"] in target_methods]
        if candidates:
            victim = srng.choice(candidates)
            delta = float(forced_delta) if forced_delta is not None else srng.choice([500.0, 1000.0, 1500.0, 2500.0, 3200.5, 4000.0])
            delta = abs(delta) if scenario == "surplus" else -min(abs(delta), victim["extracted_amount"] / 2)
            victim["extracted_amount"] = _r2(victim["extracted_amount"] + delta)
            if write:
                p = out_dir / victim["filename"]
                _draw_doc(
                    p,
                    "CASH DEPOSIT SLIP" if victim["payment_method"] == "cash" else "CARD SETTLEMENT",
                    [("Date", day.isoformat()), ("Account No", victim.get("account_no")),
                     ("Reference", victim.get("reference_no")), ("Terminal ID", victim.get("terminal_id"))],
                    f"{victim['extracted_amount']:,.2f}",
                )
                victim["file_hash"] = _file_hash(p)

    breakdown = [{
        "invoice_id": i["invoice_id"], "customer": "Walk-in", "total_amount": i["total_amount"],
        "manager_name": i["manager_name"],
        "allocations": {k: _r2(v) for k, v in i["allocations"].items()},
    } for i in invoices]
    issues, totals = _compute_issues(breakdown, slips, stream)
    status = "DISCREPANCY" if issues else "RECONCILED"

    if scenario == "settled" and issues:
        for iss in issues:
            adj = _r2(iss["expected_amount"] - iss["verified_amount"])
            slips.append({
                "slip_id": f"settle-virtual-{uuid.uuid4().hex[:8]}",
                "filename": f"Settlement_Journal_{iss['payment_method'].upper()}_MANUAL_ADJUSTMENT.pdf",
                "payment_method": iss["payment_method"].upper(), "extracted_amount": adj,
                "uploaded_at": _iso(day + timedelta(days=1), 11, 5), "is_settlement": True, "url": None,
                "uploaded_by": "accountant@kth", "uploaded_by_name": "Demo Accountant",
            })
            note = srng.choice(VARIANCE_NOTES)
            iss.update(
                status="RESOLVED", resolved_at=_iso(day + timedelta(days=1), 11, 5),
                resolution_note=note, resolution_action="MANUAL_ADJUSTMENT",
                resolution_documents=[], verified_amount=iss["expected_amount"], variance=0.0,
                resolved_by="accountant@kth", resolved_by_name="Demo Accountant",
            )
            iss["settlement_log"] = [{
                "by": "accountant@kth", "by_name": "Demo Accountant",
                "at": _iso(day + timedelta(days=1), 11, 5), "action": "MANUAL_ADJUSTMENT",
                "note": note, "files": [], "amount_added": adj, "resulting_status": "RESOLVED",
            }]
        totals["verified_ocr"] = _r2(sum(
            s["extracted_amount"] for s in slips if s["payment_method"].lower() != "cancel"
        ))
        totals["variance"] = _r2(totals["verified_ocr"] - totals["declared_ledger"])
        status = "SETTLED"

    session = {
        "date": day.isoformat(),
        "sbu": stream["sbu"],
        "status": status,
        "submission_status": "SUBMITTED",
        "submitted_branches": [stream["branch"]] if stream["branch"] else [],
        "created_at": _iso(day, 18, 30),
        "updated_at": _iso(day + timedelta(days=1), 11, 5) if scenario == "settled" else _iso(day, 18, 30),
        "auditor_id": stream["auditor"],
        "totals": totals,
        "breakdown": breakdown,
        "uploaded_slips": [{k: v for k, v in s.items() if k != "file_path"} for s in slips],
        "issues": issues,
        "spareparts_breakdown": [],
    }
    return session, queue_rows, f, invoices, slips


def _apply_demo_transfer(sender_session, receiver_session, method, amount, tx_day):
    """Apply a realistic surplus transfer between two seeded sessions (with PDF receipts)."""
    tx_id = f"tx-{uuid.uuid4().hex[:8]}"
    transfers_for_pdf = [{"method": method, "amount": amount}]
    sender_url, sender_fn = generate_transfer_receipt(
        tx_id, sender_session["date"], receiver_session["date"], transfers_for_pdf, True
    )
    receiver_url, receiver_fn = generate_transfer_receipt(
        tx_id, sender_session["date"], receiver_session["date"], transfers_for_pdf, False
    )
    at_iso = _iso(tx_day, 11, 20)
    performed = {
        "performed_by": "accountant_higher@kth",
        "performed_by_name": "Demo Accountant (Higher)",
        "performed_at": at_iso,
    }

    # Sender OUT
    sender_session["uploaded_slips"].append({
        "slip_id": f"transfer-out-{tx_id}-{method}",
        "filename": sender_fn, "payment_method": method, "extracted_amount": -amount,
        "uploaded_at": at_iso, "url": sender_url, "account_no": f"To {receiver_session['date']}",
        "vehicle_no": None, **performed,
    })
    for iss in sender_session.get("issues", []):
        if iss.get("payment_method") == method:
            iss["variance"] = _r2(iss["variance"] - amount)
            iss["verified_amount"] = _r2(iss["verified_amount"] - amount)
            if abs(iss["variance"]) < 0.01:
                iss["variance"] = 0.0
                iss["status"] = "RESOLVED"
                iss["resolved_at"] = at_iso
                iss["resolution_action"] = "TRANSFERRED_OUT"
    sender_session["totals"]["verified_ocr"] = _r2(sender_session["totals"]["verified_ocr"] - amount)
    sender_session["totals"]["variance"] = _r2(sender_session["totals"]["variance"] - amount)
    if all(i.get("status") == "RESOLVED" for i in sender_session.get("issues", [])):
        sender_session["status"] = "SETTLED"

    # Receiver IN
    receiver_session["uploaded_slips"].append({
        "slip_id": f"transfer-in-{tx_id}-{method}",
        "filename": receiver_fn, "payment_method": method, "extracted_amount": amount,
        "uploaded_at": at_iso, "url": receiver_url, "account_no": f"From {sender_session['date']}",
        "vehicle_no": None, **performed,
    })
    for iss in receiver_session.get("issues", []):
        if iss.get("payment_method") == method:
            iss["variance"] = _r2(iss["variance"] + amount)
            iss["verified_amount"] = _r2(iss["verified_amount"] + amount)
            if abs(iss["variance"]) < 0.01:
                iss["variance"] = 0.0
                iss["status"] = "RESOLVED"
                iss["resolved_at"] = at_iso
                iss["resolution_action"] = "TRANSFERRED_IN"
    receiver_session["totals"]["verified_ocr"] = _r2(receiver_session["totals"]["verified_ocr"] + amount)
    receiver_session["totals"]["variance"] = _r2(receiver_session["totals"]["variance"] + amount)
    if all(i.get("status") == "RESOLVED" for i in receiver_session.get("issues", [])):
        receiver_session["status"] = "SETTLED"

    items_log = [{"method": method, "amount": amount}]
    for sess_obj, direction in ((sender_session, "OUT"), (receiver_session, "IN")):
        sess_obj.setdefault("transfers", []).append({
            "transaction_id": tx_id,
            "direction": direction,
            "from_date": sender_session["date"],
            "to_date": receiver_session["date"],
            "sbu": sender_session["sbu"],
            "items": items_log,
            **performed,
        })


def _db_key(session):
    if session["sbu"] == "spareparts":
        branch = session["submitted_branches"][0] if session["submitted_branches"] else "all"
        return f"spareparts_{branch}_{session['date']}"
    return f"{session['sbu']}_{session['date']}"


# ---------------------------------------------------------------------------
# Orchestration
# ---------------------------------------------------------------------------
def _wipe(db):
    for model in (
        DemoSalesInvoice,
        models.SalesReconciliationSession,
        models.CancelMismatchQueue,
        models.HandwritingReviewQueue,
        models.ReconciliationSlip,
        models.AuditLog,
        models.User,
    ):
        db.query(model).delete()
    db.commit()
    for d in (SLIPS_DIR, SETTLE_DIR, SAMPLES_DIR):
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)


def seed(reset=False):
    Base.metadata.create_all(bind=engine)
    for d in (SLIPS_DIR, SETTLE_DIR, SAMPLES_DIR):
        d.mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    try:
        if reset:
            print("[demo-seed] wiping existing demo data ...")
            _wipe(db)
            for d in (SLIPS_DIR, SETTLE_DIR, SAMPLES_DIR):
                d.mkdir(parents=True, exist_ok=True)

        today = _today()
        open_day = today - timedelta(days=1)  # yesterday stays open for live reconciliation testing
        start = today - timedelta(days=SEED_DAYS + 2)
        last_session_day = today - timedelta(days=2)
        print(f"[demo-seed] seeding {SEED_DAYS} days up to {last_session_day} (open={open_day}, today={today})")

        # 1. Demo users
        pw_hash = auth.get_password_hash(DEMO_PASSWORD)
        for acc in DEMO_ACCOUNTS:
            if not db.query(models.User).filter(models.User.username == acc["username"]).first():
                db.add(models.User(
                    username=acc["username"],
                    hashed_password=pw_hash,
                    role=acc["role"],
                    full_name=acc["full_name"],
                ))
        db.commit()

        # Pick guaranteed showcase days (non-Sunday) inside recent history
        recent_open_days = [
            d for d in (last_session_day - timedelta(days=k) for k in range(14))
            if d.weekday() != 6
        ]
        # Showcase 1: Borella live open Surplus + Shortage pair (so presenter can demo Share Surplus!)
        live_surplus_day = recent_open_days[0]
        live_short_day = recent_open_days[1]
        # Showcase 2: Borella completed Transfer pair (so Accountant Activity shows TRANSFER!)
        tx_sender_day = recent_open_days[4]
        tx_receiver_day = recent_open_days[5]
        # Showcase 3: Guaranteed PENDING Cancel Mismatch on Maradana
        cancel_showcase_day = recent_open_days[2]

        # 2. Sales invoices + reconciliation sessions
        day = start
        sessions_by_key = {}
        raw_slips_to_store = []
        n_sessions = 0
        while day <= today:
            # Always seed invoices for yesterday & today (even on Sunday) so the demo never 404s
            is_open_day = day in (open_day, today)
            if day.weekday() != 6 or is_open_day:
                for stream in STREAMS:
                    invs = gen_invoices(stream, day, start)
                    for i in invs:
                        db.add(DemoSalesInvoice(
                            sbu=stream["sbu"],
                            date=day,
                            invoice_id=i["invoice_id"],
                            total_amount=i["total_amount"],
                            manager_name=i["manager_name"],
                        ))

                    if day <= last_session_day and day >= today - timedelta(days=SEED_DAYS) and day.weekday() != 6:
                        forced_scn, forced_method, forced_delta = None, None, None
                        if stream["key"] == "borella" and day == live_surplus_day:
                            forced_scn, forced_method, forced_delta = "surplus", "cash", 2500.0
                        elif stream["key"] == "borella" and day == live_short_day:
                            forced_scn, forced_method, forced_delta = "short", "cash", 2500.0
                        elif stream["key"] == "borella" and day == tx_sender_day:
                            forced_scn, forced_method, forced_delta = "surplus", "cash", 3000.0
                        elif stream["key"] == "borella" and day == tx_receiver_day:
                            forced_scn, forced_method, forced_delta = "short", "cash", 3000.0
                        elif stream["key"] == "maradana" and day == cancel_showcase_day:
                            forced_scn = "cancel_mismatch"

                        session, queue_rows, _, _, raw_slips = build_session(
                            stream, day, today, start,
                            scenario=forced_scn, forced_method=forced_method, forced_delta=forced_delta,
                        )
                        sessions_by_key[(stream["key"], day)] = session
                        raw_slips_to_store.extend(raw_slips)
                        for q in queue_rows:
                            db.add(models.CancelMismatchQueue(**dict(q)))
                        n_sessions += 1
            day += timedelta(days=1)
        db.commit()

        # Apply the seeded Surplus Transfer between tx_sender_day and tx_receiver_day on Borella
        s_send = sessions_by_key.get(("borella", tx_sender_day))
        s_recv = sessions_by_key.get(("borella", tx_receiver_day))
        if s_send and s_recv:
            _apply_demo_transfer(s_send, s_recv, "cash", 3000.0, tx_sender_day + timedelta(days=1))

        # Attach spareparts sub-branch breakdowns to borella / maradana sessions
        for (key, d), sess in sessions_by_key.items():
            if key in ("borella", "maradana"):
                sp = sessions_by_key.get((f"sp_{key}", d))
                if sp:
                    sess["spareparts_breakdown"] = list(sp["breakdown"])

        for (key, d), sess in sessions_by_key.items():
            db.add(models.SalesReconciliationSession(date=_db_key(sess), session_data=sess))

        # Store historical slips in ReconciliationSlip table for daily_slips & enrichment queries
        seen_slip_ids = set()
        for s in raw_slips_to_store:
            sid = s.get("slip_id")
            if not sid or sid in seen_slip_ids or s.get("is_settlement"):
                continue
            seen_slip_ids.add(sid)
            db.add(models.ReconciliationSlip(
                slip_id=sid,
                reference_no=s.get("reference_no"),
                amount=s.get("extracted_amount"),
                extracted_data=s,
            ))
        db.commit()
        print(f"[demo-seed] {n_sessions} reconciliation sessions created")

        # 3. Handwriting review queue (anchored to real recent sessions!)
        hw_specs = [
            ("borella", "cash", recent_open_days[2], 32500.00),
            ("maradana", "card", recent_open_days[3], 48750.00),
            ("panchikawaththa", "cash", recent_open_days[4], 19400.00),
        ]
        for sbu, method, d, amount in hw_specs:
            qid = f"hrq-{uuid.uuid4().hex[:8]}"
            fname = f"demo_handwritten_{qid}.png"
            acct = ALLOWED_ACCOUNTS[sbu][method][0]
            ref = f"HW-{random.Random(qid).randint(10000, 99999)}"
            _draw_doc(
                SLIPS_DIR / fname,
                f"{method.upper()} DEPOSIT SLIP (HANDWRITTEN)",
                [("Date", d.isoformat()), ("Account No", acct), ("Reference", f"{ref} (handwritten)")],
                f"{amount:,.2f}",
                handwritten=True,
            )
            db.add(models.HandwritingReviewQueue(
                queue_id=qid,
                slip_id=f"slip-{uuid.uuid4().hex[:10]}",
                filename=fname,
                file_path=str(SLIPS_DIR / fname),
                file_url=f"/uploads/reconciliation_slips/{fname}",
                file_hash=_file_hash(SLIPS_DIR / fname),
                extracted_data={
                    "amount": amount,
                    "extracted_amount": amount,
                    "payment_method": method,
                    "date": d.isoformat(),
                    "slip_date": d.isoformat(),
                    "account_no": acct,
                    "reference_no": ref,
                    "uploader_sbu": sbu,
                },
                payment_method=method,
                sbu=sbu,
                session_date=d.isoformat(),
                suspected_fields=["amount", "reference_no"],
                status="PENDING",
            ))
        db.commit()

        # 4. Initial audit log entries so Audit Logs page is populated immediately
        seed_audits = [
            ("borella@kth", "DATA_MODIFICATION", "COMMIT_RECONCILIATION", "/api/v2/reconciliation/commit",
             _dt(last_session_day, 18, 35), {"sbu": "borella", "date": last_session_day.isoformat()}),
            ("maradana@kth", "DATA_MODIFICATION", "COMMIT_RECONCILIATION", "/api/v2/reconciliation/commit",
             _dt(last_session_day, 18, 42), {"sbu": "maradana", "date": last_session_day.isoformat()}),
            ("accountant@kth", "DATA_MODIFICATION", "SETTLE_DISCREPANCY", "/api/v2/reconciliation/history/settle",
             _dt(today - timedelta(days=1), 10, 15), {"sbu": "panchikawaththa", "action": "MANUAL_ADJUSTMENT"}),
            ("accountant_higher@kth", "DATA_MODIFICATION", "SHARE_SURPLUS", "/api/v2/reconciliation/history/share",
             _dt(tx_sender_day + timedelta(days=1), 11, 20),
             {"sbu": "borella", "from": tx_sender_day.isoformat(), "to": tx_receiver_day.isoformat(), "amount": 3000.0}),
            ("superadmin@kth", "AUTHENTICATION", "DEMO_SEED_READY", "/api/demo/info",
             datetime.now(COLOMBO), {"sessions": n_sessions}),
        ]
        for uid, cat, act, res, ts, meta in seed_audits:
            db.add(models.AuditLog(
                correlation_id=f"demo-{uuid.uuid4().hex[:8]}",
                user_id=uid,
                timestamp=ts,
                ip_address="127.0.0.1",
                user_agent="KTH Demo Seeder",
                event_category=cat,
                event_action=act,
                action_status="SUCCESS",
                resource_accessed=res,
                payload=meta,
            ))
        db.commit()

        # 5. Live-demo helpers: sample slips + cheat sheet + manifest.json for yesterday (open_day)
        manifest_branches = []
        for stream in STREAMS:
            _, _, factory, invs, _ = build_session(
                stream, open_day, today, start,
                scenario="ok",
                out_dir=SAMPLES_DIR,
                url_prefix="/uploads/demo_samples",
                file_prefix=f"{stream['key']}_",
                allow_cancel=False,
            )
            cheat_fn = f"{stream['key']}_{open_day}_cheatsheet.txt"
            lines = [
                f"LIVE DEMO CHEAT SHEET - {stream['label']} - {open_day}",
                "Select this SBU + date, allocate each invoice to the payment type below,",
                "then upload the matching sample slip images to test live OCR.",
                "",
            ]
            totals_by_method = {}
            for inv in invs:
                a = inv["allocations"]
                kinds = ", ".join(f"{k.upper()} {v:,.2f}" for k, v in a.items() if v > 0)
                lines.append(f"Invoice {inv['invoice_id']} ({inv['manager_name']}) {inv['total_amount']:,.2f} -> {kinds}")
                for k, v in a.items():
                    if v > 0:
                        totals_by_method[k] = _r2(totals_by_method.get(k, 0.0) + v)
            lines += ["", "Sample slips:"] + [
                f"  {s['filename']}  [{s['method']}]  LKR {s['amount']:,.2f}" for s in factory.files
            ]
            (SAMPLES_DIR / cheat_fn).write_text("\n".join(lines), encoding="utf-8")

            manifest_branches.append({
                "key": stream["key"],
                "label": stream["label"],
                "sbu": stream["sbu"],
                "date": open_day.isoformat(),
                "cheatsheet_url": f"/uploads/demo_samples/{cheat_fn}",
                "totals": totals_by_method,
                "slips": factory.files,
            })

        (SAMPLES_DIR / "manifest.json").write_text(
            json.dumps({"open_date": open_day.isoformat(), "branches": manifest_branches}, indent=2),
            encoding="utf-8",
        )
        print(f"[demo-seed] sample slips + manifest written to {SAMPLES_DIR}")
        print(f"[demo-seed] done. Login password for all demo users: {DEMO_PASSWORD}")
    finally:
        db.close()


def seed_if_empty():
    db = SessionLocal()
    try:
        has_users = db.query(models.User).filter(models.User.username == "admin@kth").first() is not None
        has_sales = db.query(DemoSalesInvoice).first() is not None
        has_sessions = db.query(models.SalesReconciliationSession).first() is not None
    finally:
        db.close()
    if has_users and has_sales and has_sessions:
        print("[demo-seed] demo data already present, skipping")
        return
    seed(reset=has_users or has_sales or has_sessions)


if __name__ == "__main__":
    seed(reset="--reset" in sys.argv)
