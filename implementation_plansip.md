# Branch-Wise Supplier Invoice Processing — Implementation Plan

## Background

The system currently has 4 branch users (borella, maradana, panchikawatta, spareparts) and a superadmin/accountant. Supplier invoices are uploaded without any branch attribution — all users see all invoices and the Supplier Payments tab shows no branch context.

**Goal**: When a branch user uploads an invoice, tag it to their branch. Branch users must be fully isolated to their own branch's data (invoices, payments, slips, system invoices). The admin (accountant/superadmin) views must show invoices grouped first by branch, then by supplier within each branch. Suppliers must be fetched from the **live ERP per branch** instead of the current 3 hardcoded dummies.

---

## User Review Required

> [!IMPORTANT]
> Please review this final plan. If it looks good, I am ready to begin execution immediately.

---

## Proposed Changes

### Component 1 — Dynamic Branch Inference (No extra implementation)

Instead of modifying the JWT token payload, the login process, or `AuthContext`, we will dynamically extract the branch from the existing username string. This exactly mirrors how the Sales Summary report identifies branches, ensuring 100% compatibility and zero extra overhead.

#### [MODIFY] [supplier_invoice.py](file:///f:/SLT/kth_automation/backend/app/routers/supplier_invoice.py)

Add a helper function to extract the branch from the username:

```python
def get_branch_from_username(username: str) -> str | None:
    if not username: return None
    u = username.lower()
    if "borella" in u: return "borella"
    if "maradana" in u: return "maradana"
    if "panchikawatta" in u or "panchikawaththa" in u: return "panchikawaththa"
    if "spareparts" in u: return "spareparts"
    return None
```

All backend endpoints will use this helper on `current_user.username` (obtained via the standard `get_current_user` dependency) to determine the branch.

---

### Component 2 — Database Migration

#### [MODIFY] [main.py](file:///f:/SLT/kth_automation/backend/app/main.py)

Add the `branch` and `erp_supplier_id` column migrations in the `lifespan` startup block:

```diff
conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS erp_supplier_invoice_data JSONB"))
conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS grn_data JSONB"))
+ conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS branch VARCHAR(100) DEFAULT NULL"))
+ conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS erp_supplier_id VARCHAR(100) DEFAULT NULL"))
```

#### [MODIFY] [models.py](file:///f:/SLT/kth_automation/backend/app/models.py)

Add `branch` and `erp_supplier_id` fields to the `SupplierInvoice` model:

```diff
class SupplierInvoice(Base):
    ...
    ocr_error = Column(Text)
    grn_data = Column(JSONB)
    erp_supplier_invoice_data = Column(JSONB)
+   branch = Column(String(100), nullable=True)
+   erp_supplier_id = Column(String(100), nullable=True)  # e.g. "TT", "AAS"
```

---

### Component 4 — Supplier Invoice Upload — Branch Tagging & Isolation

#### [MODIFY] [supplier_invoice.py](file:///f:/SLT/kth_automation/backend/app/routers/supplier_invoice.py)

**Upload endpoint** — inject branch from JWT token:

```diff
- @router.post("/v2/supplier-invoices/upload")
- async def upload_supplier_invoice(background_tasks: BackgroundTasks, file: UploadFile = File(...)):
+ @router.post("/v2/supplier-invoices/upload")
+ async def upload_supplier_invoice(
+     background_tasks: BackgroundTasks,
+     file: UploadFile = File(...),
+     current_user: dict = Depends(get_current_user_branch)
+ ):
     ...
     record: dict = {
         ...
+        "branch": get_branch_from_username(current_user.username),
     }
```

**`_save_db()` / `_load_db()`** — include `branch` and `erp_supplier_id` fields in the serialization/deserialization cycle.

**List endpoint (`/v2/supplier-invoices`)** — strictly filter by branch for non-admin users. This ensures branch users only see their own invoices, achieving full data isolation. Admins see all invoices (existing unassigned invoices will appear here with `branch=null`).

```python
@router.get("/v2/supplier-invoices")
async def list_supplier_invoices(current_user: User = Depends(get_current_user)):
    branch = get_branch_from_username(current_user.username)
    all_invoices = _load_db()
    if branch:
        return [inv for inv in all_invoices if inv.get("branch") == branch]
    return all_invoices
```

**Single GET endpoints (`/v2/supplier-invoices/{id}`, etc.)** — Enforce access control. Ensure a branch user cannot access an invoice belonging to another branch.

---

### Component 5 — ERP-Backed Supplier List (Per Branch)

#### [MODIFY] [erp_adapter.py](file:///f:/SLT/kth_automation/backend/app/services/erp_adapter.py)

Add a new function to fetch the supplier list for a given SBU from the ERP:

```python
async def fetch_suppliers_for_branch(sbu: str) -> list:
    """
    Fetches the live supplier list from ERP for a given SBU.
    ERP action: get_suppliers
    Returns a normalized list of dicts.
    """
    params = {"action": "get_suppliers", "sbu": sbu}
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(ERP_API_URL, params=params)
        resp.raise_for_status()
        data = resp.json()
    if data.get("status") != "success":
        return []
    return [
        {
            "supplier_id":     s.get("supplier_id"),
            "supplier_name":   s.get("supplier_name"),
            # ... other fields
        }
        for s in data.get("data", [])
    ]
```

#### [MODIFY] [suppliers.py](file:///f:/SLT/kth_automation/backend/app/routers/suppliers.py)

Replace the 3 hardcoded dummy suppliers with a **branch-aware ERP supplier fetch**:

```python
# New branch → ERP SBU mapping (single source of truth)
BRANCH_ERP_SBU_MAP = {
    "borella":        "borella",
    "maradana":       "maradana",
    "panchikawaththa":"panchikawaththa",
    "spareparts":     "spareparts",
}

@router.get("/v2/suppliers")
async def list_suppliers(current_user: User = Depends(get_current_user)):
    branch = get_branch_from_username(current_user.username)
    if branch and branch in BRANCH_ERP_SBU_MAP:
        # Return suppliers for the logged-in branch from ERP
        sbu = BRANCH_ERP_SBU_MAP[branch]
        return await fetch_suppliers_for_branch(sbu)
    else:
        # Admin/accountant: return suppliers for ALL branches (deduplicated)
        all_suppliers = {}
        for sbu in BRANCH_ERP_SBU_MAP.values():
            for s in await fetch_suppliers_for_branch(sbu):
                all_suppliers[s["supplier_id"]] = s
        return list(all_suppliers.values())
```

---

### Component 6 — Supplier Payments & UI Context

#### [MODIFY] [supplier_invoice.py — `list_unpaid_invoices`](file:///f:/SLT/kth_automation/backend/app/routers/supplier_invoice.py)

Rewrite the `/unpaid` endpoint to correctly format data based on user role:

1. Query all `UNPAID` + `adjustment_status=SENT` invoices from DB.
2. Read `branch` and `erp_supplier_id`/`erp_supplier_name` from each.
3. If caller is **admin**: return a hierarchical list grouped by `branch`, then by supplier. Existing invoices without a branch will go under an "Unassigned" branch group.
4. If caller is **branch user**: filter strictly to their own branch, and return a flat list grouped by supplier (matching the current frontend expectation).

#### [MODIFY] [SupplierPayments.jsx](file:///f:/SLT/kth_automation/frontend/src/pages/SupplierPayments.jsx)

Redesign for the admin view. The page will dynamically infer the branch from the `AuthContext`'s `user` variable (e.g. `"borella@kth"` -> `"borella"`). If `user` matches `admin` or `accountant`, `branch` will be null, triggering the hierarchical view.

**Branch User View** (Strictly isolated flat list):
```
┌────────────────────────────────────────┐
│  Unpaid Suppliers         (your branch) │
│  ├── TENAT TRADING         2 invoices  │
│  └── AAS AUTO SPARES       1 invoice   │
└────────────────────────────────────────┘
```

**Admin View** (Hierarchical branch accordion):
```
┌────────────────────────────────────────────────────┐
│  ▼ BORELLA BRANCH                                  │
│     ├── TENAT TRADING          LKR 245,000   [Pay] │
│     └── AAS AUTO SPARES        LKR 89,500    [Pay] │
│  ▶ MARADANA BRANCH                                 │
│  ▶ PANCHIKAWATTA BRANCH                            │
│  ▶ SPAREPARTS DIVISION                             │
│  ▶ UNASSIGNED (Legacy)                             │
└────────────────────────────────────────────────────┘
```

#### [MODIFY] [SupplierInvoiceProcessing.jsx](file:///f:/SLT/kth_automation/frontend/src/pages/SupplierInvoiceProcessing.jsx)

The **Supplier Invoice list tab** should show a branch badge on each invoice row (visible only to admins):

```diff
{/* Invoice / Supplier column */}
<p className="font-black text-neutral-900">...</p>
+ {!branch && inv.branch && (
+   <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 text-[9px] font-black rounded uppercase">
+     {inv.branch}
+   </span>
+ )}
```

The **Upload Zone** will show the current branch context to branch users:
```
📦 Upload Supplier Invoice — Borella Branch
```

#### [MODIFY] [SupplierInvoiceV2Modal.jsx](file:///f:/SLT/kth_automation/frontend/src/components/SupplierInvoiceV2Modal.jsx)

**Tab 1 — Invoice Data**: Replace the broken dummy supplier dropdown with the live ERP supplier dropdown (populated via the updated `/v2/suppliers` endpoint). The selected value will be the `erp_supplier_id` (e.g., `"TT"`).

Update the associated PUT endpoint call to save `erp_supplier_id` (and optionally `erp_supplier_name`).

---

### Component 7 — Supplier-to-Invoice Assignment (ERP ID linkage)

#### [MODIFY] [supplier_invoice.py — `update_supplier` endpoint](file:///f:/SLT/kth_automation/backend/app/routers/supplier_invoice.py)

Update the `PUT /v2/supplier-invoices/{id}/supplier` endpoint to accept `erp_supplier_id`:

```python
class UpdateSupplierRequest(BaseModel):
    supplier_id: str | None = None       # Legacy UUID (keep for backward compat)
    erp_supplier_id: str | None = None   # NEW: ERP supplier_id string e.g. "TT"
    erp_supplier_name: str | None = None # NEW: display name for the payment grouping
```

The `/unpaid` grouping logic will use `erp_supplier_id` + `erp_supplier_name` to accurately group invoices by supplier.

---

## Verification Plan

### Automated Tests (Local checks)
- Start backend with `uvicorn app.main:app`
- Login as `borella@kth` → assert response includes `"branch": "borella"`
- Upload invoice as `borella@kth` → GET `/v2/supplier-invoices` → assert all returned invoices have `branch: "borella"`
- Login as `maradana@kth` → GET `/v2/supplier-invoices` → assert no borella invoices returned (Strict Isolation)
- Login as `superadmin@kth` → GET `/v2/supplier-invoices/unpaid` → assert response is branch-grouped array
- GET `/v2/suppliers` as `borella@kth` → assert real ERP supplier list returned (not dummies)

### Manual Verification
1. Log in as `borella@kth` → upload an invoice → confirm it appears in the list.
2. Log in as `maradana@kth` → confirm the Borella invoice does **not** appear.
3. Log in as `superadmin@kth` → open Supplier Payments → confirm branch accordion with branch totals.
4. Click a branch → expand → see supplier rows → select invoices → confirm bulk payment form works.
5. Confirm the supplier dropdown in the Invoice Modal shows real ERP suppliers for the active branch.
6. Verify existing invoices (pre-migration) appear as "Unassigned" in Admin views and do not break the UI.
