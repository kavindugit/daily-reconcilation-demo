# Implementation Plan: Two Accountant Logins and Activity Tracking

## Goals
1. Two normal accountant logins: **Amal** and **Shaluka**. Role is `accountant`, not `accountant_higher`.
2. Remove hard-coded `accountant@kth` username checks. Access should come from the **role**.
3. Record **which accountant** did each:
   - fund transfer
   - settlement upload or resolution
4. Do not break any existing login. Every change is backward compatible and can be rolled back.

> [!IMPORTANT]
> Line numbers below are from today's code. They will shift as edits are made. I re-locate each spot by its content, not only by number.

## Current behaviour (what we found)
- The role is already stored in the DB (`users.role`), put in the JWT, returned by `/auth/login` and saved in the browser (`AuthContext.role`).
- Many screens still compare the username string. A new login such as `amal@kth` would be treated like a **branch user**. That means hidden slips, no editing, and missing filters. It would not crash, but the screens would look empty.
- `GET /v2/reconciliation/history` decides access from a `user` query parameter. An unknown username is **not filtered**, so it sees everything. That works by accident.
- `POST .../history/{date}/settle` has **no login dependency**, so it can't tell who is calling.
- `share_surplus` knows the user from the token but doesn't save it.
- `AuditMiddleware` always logs `Anonymous`. Audit rows are deleted after 30 days (`main.py:40`).

## Design decisions
| Topic | Decision |
|---|---|
| Role model | Keep existing roles. Add helper lists: `FULL_ACCESS_ROLES = admin, accountant, accountant_higher, superadmin` and `ACCOUNTANT_ROLES = accountant, accountant_higher`. |
| Compatibility | Frontend helper checks role **or** the legacy username list, so old sessions without a saved role keep working. |
| Display names | New nullable `users.full_name` column (additive migration). UI shows "Amal", not "amal@kth". |
| Tracking storage | Stored **inside the session / issue / slip JSON** that already exists. It is permanent and not affected by the 30-day audit purge. |
| Old records | Show "Not recorded (before tracking)". |
| Branch users | The `user.split('@')[0]` branch logic for borella / maradana / panchikawatta / spareparts is **not touched**. |

## Phase 0: Safety baseline
- Commit all current changes (the approver-role work) as a baseline: `git add -A; git commit -m "baseline before accountant tracking"`.
- Create a branch for the new work.
- DB changes are additive only (one new column), so no data is lost on rollback.

## Phase 1: Permission helpers (no behaviour change)

### Backend
**[auth.py](file:///f:/SLT/kth_automation/backend/app/routers/auth.py)**
- Add `FULL_ACCESS_ROLES`, `ACCOUNTANT_ROLES` constants next to `APPROVER_ROLES`.
- `get_current_auditor_or_admin` (line ~47): use `FULL_ACCESS_ROLES`.
- `/login` (lines ~23-25): also return `full_name` in the response and in the token payload.

**[models.py](file:///f:/SLT/kth_automation/backend/app/models.py) `User` (line 30)**
- Add `full_name = Column(String(100), nullable=True)`.

**[main.py](file:///f:/SLT/kth_automation/backend/app/main.py)**
- Startup migrations (lines 29-31): add `ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(100)`.

### Frontend
**New file `frontend/src/utils/permissions.js`** with:
- `FULL_ACCESS_ROLES`, `LEGACY_FULL_ACCESS_USERS = ['admin@kth','accountant@kth','accountant_higher@kth','superadmin@kth']`
- `hasFullAccess(user, role)`: role in `FULL_ACCESS_ROLES` or user in the legacy list
- `isAccountant(user, role)`, `isAdminRole(user, role)`
- `canTransferSurplus(user, role)`: accountant, accountant_higher, superadmin
- `canApprove(user, role)`: handwriting queue and cancel mismatch (accountant_higher, superadmin)
- `canApproveInvoice(user, role)`: admin, accountant_higher, superadmin

**[AuthContext.jsx](file:///f:/SLT/kth_automation/frontend/src/context/AuthContext.jsx)**
- Store and expose `fullName` (`localStorage 'fullName'`). Update the `login(...)` signature with an optional 4th parameter.

**[Login.jsx](file:///f:/SLT/kth_automation/frontend/src/pages/Login.jsx) line 31**
- Pass `response.data.full_name`.

## Phase 2: Replace hard-coded checks

Each replacement keeps today's result for existing users.

### Backend
| File : line | Change |
|---|---|
| [reconciliation.py:256](file:///f:/SLT/kth_automation/backend/app/routers/reconciliation.py#L256) `is_admin = u in (...)` | Look up the user's role in the DB; `is_admin = role in FULL_ACCESS_ROLES`. Fall back to the old username tuple if the lookup fails. |
| reconciliation.py:258-269 | Branch logic stays as is. |
| reconciliation.py:868 (`share_surplus`) | Already role-based. Use the `ACCOUNTANT_ROLES + superadmin` constants. |
| [supplier_invoice.py:707](file:///f:/SLT/kth_automation/backend/app/routers/supplier_invoice.py#L707) and 1158 | Use the shared constants. Same behaviour. |
| [admin.py:35](file:///f:/SLT/kth_automation/backend/app/routers/admin.py#L35) | **Leave.** Superadmin-only on purpose. |

### Frontend: queues, routes, layout
| File : line | Change |
|---|---|
| [AuditorRoute.jsx:7](file:///f:/SLT/kth_automation/frontend/src/components/AuditorRoute.jsx#L7) `ALLOWED = [...]` | `hasFullAccess(user, role)` |
| [MainLayout.jsx:21-22](file:///f:/SLT/kth_automation/frontend/src/components/MainLayout.jsx#L21) `getDisplayName` | Use `fullName` first, then the existing switch as fallback. |
| MainLayout.jsx:30 `REVIEW_QUEUE_USERS` | `hasFullAccess(user, role)` |
| MainLayout.jsx:114 | Leave (superadmin only). |
| [HistoryFilterBar.jsx:14](file:///f:/SLT/kth_automation/frontend/src/components/HistoryFilterBar.jsx#L14) `isAdminOrAccountant` | `hasFullAccess(user, role)` |
| [HandwritingReviewQueue.jsx](file:///f:/SLT/kth_automation/frontend/src/components/HandwritingReviewQueue.jsx) and [CancelMismatchQueue.jsx](file:///f:/SLT/kth_automation/frontend/src/components/CancelMismatchQueue.jsx) `canApprove` | Use `canApprove(user, role)` helper. Same result. |
| [OwnerApprovalModal.jsx:12](file:///f:/SLT/kth_automation/frontend/src/components/OwnerApprovalModal.jsx#L12), SupplierInvoiceProcessing.jsx:527, SupplierPayments.jsx:70 | Use helper constants. Same result. |
| AdminDashboard.jsx:210, ReviewQueuePage.jsx:15, CancelMismatchQueuePage.jsx:15 | **Leave.** Only default props. The backend ignores them. |

### Frontend: [SalesSummaryReport.jsx](file:///f:/SLT/kth_automation/frontend/src/pages/SalesSummaryReport.jsx)
Add `const { user, role } = useContext(AuthContext)` at line 549.
| Line | Current | New |
|---|---|---|
| 555, 598 | `!user \|\| admin \|\| accountant[...] \|\| spareparts` | `!user \|\| hasFullAccess(user, role) \|\| user === 'spareparts@kth'` |
| 569 | allowed SBUs for admin/accountant | `hasFullAccess(user, role)` |
| 580, 676 | editable checks | `hasFullAccess(user, role)` |
| 698, 2121 | `user === 'admin@kth'` UI | `isAdminRole(user, role)` |
| 1029 | `userBranch.startsWith('accountant')` | `hasFullAccess(user, role)`. This removes the fragile prefix check. |
| 556, 600, 1148, 1166, 1209, 1422, 1791 | branch logic | **Leave.** |

### Frontend: [HistorySession.jsx](file:///f:/SLT/kth_automation/frontend/src/components/HistorySession.jsx)
Receive `role` as a prop (passed from `SalesSummaryReport.jsx:2463`) or read it from the context.
| Line | Change |
|---|---|
| 553, 567, 578, 596, 657-658 | `hasFullAccess(user, role)` |
| 1191 | `hasFullAccess(user, role)` instead of `userBranch.startsWith('accountant')` |
| 2277, 2358 | `!hasFullAccess(user, role) && user !== 'spareparts@kth'` |
| 2728 `isAccountant` | `canTransferSurplus(user, role)` |
| 554, 598, 1185, 1741, 1838 | branch logic. **Leave.** |

> [!NOTE]
> After this phase, existing logins must behave exactly as before. This is the checkpoint before anything new is added.

## Phase 3: Create the two accountant logins
**[main.py](file:///f:/SLT/kth_automation/backend/app/main.py) seed list (lines 46-54)**
```python
{"username": "amal@kth",    "password": "<set>", "role": "accountant", "full_name": "Amal"},
{"username": "shaluka@kth", "password": "<set>", "role": "accountant", "full_name": "Shaluka"},
```
- Update the seed loop (lines 56-67) to also set `full_name`.
- Add a role/name fix-up block, like the existing ones at lines 69-95, so the role and name stay correct.
- The usernames `amal` and `shaluka` contain no branch keywords (`borella`, `maradana`, `spareparts`, `panchikawatta`), so `get_branch_from_username` won't mistake them for a branch user.
- Decide what happens to the old `accountant@kth` login (open question 3).

## Phase 4: Track fund transfers
**[reconciliation.py `share_surplus`](file:///f:/SLT/kth_automation/backend/app/routers/reconciliation.py#L866)**
- The user is already available as `current_user`. Add the display name.
- In the sender slip (~lines 960-969) and receiver slip (~lines 988-997): add `performed_by`, `performed_by_name`, `performed_at`.
- After the loop, append to `sender_session["transfers"]` and `receiver_session["transfers"]`:
```json
{"transaction_id": "tx-..", "direction": "OUT|IN", "from_date": "...", "to_date": "...",
 "items": [{"method": "cash", "amount": 1000}],
 "performed_by": "amal@kth", "performed_by_name": "Amal", "performed_at": "ISO"}
```
- Include the same fields in the response.
- Optional: print "Transferred by" on the PDF from `generate_transfer_receipt`.

**UI: [HistorySession.jsx](file:///f:/SLT/kth_automation/frontend/src/components/HistorySession.jsx)**
- Slip cards (~line 2497-2505): when a slip id starts with `transfer-`, show "Transferred by <name> on <date>".
- Add a small "Fund Transfers" list near the surplus form (~line 2728) showing each entry in `session.transfers`.

## Phase 5: Track settlement uploads
**[reconciliation.py `settle_reconciliation_issue`](file:///f:/SLT/kth_automation/backend/app/routers/reconciliation.py#L1039)**
- Add `current_user = Depends(get_current_user)` to the signature (lines 1040-1046). The frontend already sends the token through the global fetch interceptor, so existing calls keep working.
- Store on the issue:
  - `resolved_by`, `resolved_by_name`, `resolved_at` where the issue becomes `RESOLVED` (~lines 1337 and 1364)
  - and for the cancel path at ~line 1323 (`VERIFIED`)
  - `last_updated_by` on partial uploads (~line 1343)
  - `settlement_log` list, appended on every call: `{by, by_name, at, action, files, amount_added}`
- Store `uploaded_by`, `uploaded_by_name` on:
  - each `uploaded_docs` entry (~line 1243)
  - each settlement slip dict (~lines 1254-1267 and virtual slip ~1353-1361)
  - `ReconciliationSlip.extracted_data` (~lines 1277-1289)

**UI: [HistorySession.jsx](file:///f:/SLT/kth_automation/frontend/src/components/HistorySession.jsx)**
- Resolved issue block (~lines 2687-2714): add "Settled by <name>" next to "Resolved: <date>".
- Resolution documents (~line 2693): show the uploader per document.
- Settlement slip badge (~line 2505): show "Uploaded by <name>".
- [SalesSummaryReport.jsx](file:///f:/SLT/kth_automation/frontend/src/pages/SalesSummaryReport.jsx) has a duplicate settle/share handler (lines 774-860). The UI display lives in HistorySession, so only check that nothing there needs a change.

## Phase 6: Activity report (optional, recommended)
- **Backend:** new `GET /api/v2/reconciliation/accountant-activity?user=&from=&to=&type=`. It reads `transfers` and `settlement_log` from all sessions. Access: superadmin and admin.
- **Frontend:** new `pages/AccountantActivity.jsx` with a table (date, accountant, action, session date, SBU, amount) and filters. Add a route in [App.jsx](file:///f:/SLT/kth_automation/frontend/src/App.jsx) and a nav link in MainLayout (superadmin / admin).

## Phase 7: Fix the audit log user (optional)
**[audit_middleware.py](file:///f:/SLT/kth_automation/backend/app/core/audit_middleware.py) lines 62-64**
- Decode the `Authorization` bearer token (the same `jose` decode as `auth.py`) to set `user_id`. Fall back to `Anonymous` on any error.
- The 30-day purge at `main.py:40` stays. The business data above is what is kept permanently.

## Phase 8: History API hardening (optional, separate)
- `GET /v2/reconciliation/history` trusts the `user` query param. Switch to the token user.
- This changes behaviour, so it should be tested on its own, not mixed with the other phases.

## Risks and mitigations
| Risk | Mitigation |
|---|---|
| Existing login loses access after the helper swap | Helper includes the legacy username list. Phase 2 has its own test checkpoint. |
| Old browser sessions have no saved `role` | Legacy fallback. Users can also log in again. |
| New column fails on an old DB | `ADD COLUMN IF NOT EXISTS`, nullable. |
| Settle endpoint rejects calls without a token | Global fetch interceptor already adds it for `/api/` URLs. Checked in `main.jsx`. |
| JSON session shape grows | New keys are optional. Old sessions without them just show "Not recorded". |

**Rollback:** `git revert` / checkout the baseline commit. The extra `full_name` column is harmless to leave.

## Verification
1. After each phase: `npm run build` and `python -m py_compile` on the changed backend files. I can run these.
2. Manual test matrix (needs the running app):

| Login | Sales Summary | History (all branches) | Queues visible | Queue actions | Owner Approvals approve | Surplus transfer | Settle upload |
|---|---|---|---|---|---|---|---|
| borella / maradana / panchikawatta / spareparts | own branch only | own only | no | no | no | no | as today |
| accountant@kth (if kept) | yes | all | yes | view only | no | yes | yes |
| **amal@kth, shaluka@kth** | yes | all | yes | view only | no | yes | yes |
| accountant_higher@kth | yes | all | yes | yes | yes | yes | yes |
| admin@kth | history only | all | yes | view only | yes | no | yes |
| superadmin@kth | yes | all | yes | yes | yes | yes | yes |

3. Tracking checks: log in as Amal, transfer surplus and settle an issue. Then log in as Shaluka and do the same. Confirm each entry names the right person in History and (if built) the Activity report.

## Execution order
1. Phase 0, baseline commit.
2. Phase 1, helpers and `full_name`.
3. Phase 2, role-based refactor. **Checkpoint: test existing logins.**
4. Phase 3, create Amal and Shaluka.
5. Phases 4 and 5, tracking.
6. Phase 6 (and 7) if approved.
7. Final full test pass.

## Files touched
**Backend:** `auth.py`, `models.py`, `main.py`, `reconciliation.py`, `supplier_invoice.py`, plus `audit_middleware.py` (Phase 7).
**Frontend:** `permissions.js` (new), `AuthContext.jsx`, `Login.jsx`, `AuditorRoute.jsx`, `MainLayout.jsx`, `HistoryFilterBar.jsx`, `HistorySession.jsx`, `SalesSummaryReport.jsx`, `HandwritingReviewQueue.jsx`, `CancelMismatchQueue.jsx`, `OwnerApprovalModal.jsx`, `SupplierInvoiceProcessing.jsx`, `SupplierPayments.jsx`, plus `App.jsx` and `AccountantActivity.jsx` (Phase 6).

## Open questions
1. **Usernames:** are `amal@kth` and `shaluka@kth` fine?
2. **Passwords:** what initial passwords should I seed? I will not put real ones in code unless you say so. Existing seeds are in plain text in `main.py`, so I'd read them from environment variables if you prefer.
3. **Old `accountant@kth`:** keep it, or retire it once Amal and Shaluka are working? If kept, its activity can't be tied to a person.
4. **Phases 6, 7 and 8:** include the Activity report, the audit-log fix and the History API hardening now, or leave them for later?
