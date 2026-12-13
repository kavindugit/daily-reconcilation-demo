import os
from typing import Any
from datetime import datetime

import httpx
from fastapi import APIRouter, HTTPException

from app.demo import DEMO_MODE, get_demo_invoices

router = APIRouter()

INVOICE_API_URL = os.getenv("INVOICE_API_URL")
INVOICE_API_TIMEOUT = int(os.getenv("INVOICE_API_TIMEOUT", "10"))


def _normalize_invoice(raw: Any) -> dict | None:
    """Normalize invoice payloads from different API response shapes."""
    if not isinstance(raw, dict):
        return None

    invoice_id = raw.get("invoice_id") or raw.get("invoiceId") or raw.get("id")
    total_amount = raw.get("total_amount") or raw.get("totalAmount") or raw.get("amount")
    manager_name = raw.get("manager_name") or raw.get("managerName")

    if invoice_id is None or total_amount is None:
        return None

    # Handle if total_amount is nested dict (e.g. {"total": 2000, "manager_name": "Manager_01"})
    if isinstance(total_amount, dict):
        if not manager_name:
            manager_name = total_amount.get("manager_name") or total_amount.get("manager")
        total_amount = total_amount.get("total") or total_amount.get("amount")

    try:
        total = float(total_amount)
    except (TypeError, ValueError):
        return None

    res = {
        "invoice_id": str(invoice_id),
        "total_amount": total,
    }
    if manager_name is not None:
        res["manager_name"] = str(manager_name)
    return res



@router.get("/invoices")
async def get_invoices(
    date: str,
    action: str = "get_sales_list_by_date",
    sbu: str = "borella",
):
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")

    # Demo build: serve synthetic sales from the local demo table, never the live ERP.
    if DEMO_MODE:
        return get_demo_invoices(sbu, date)

    # Map 'spareparts' frontend SBU to 'legacy_old_spareparts' for external API
    mapped_sbu = sbu
    if sbu and sbu.strip().lower() == "spareparts":
        mapped_sbu = "legacy_old_spareparts"

    # Prefer external invoice API when configured.
    if INVOICE_API_URL:
        try:
            async with httpx.AsyncClient(timeout=INVOICE_API_TIMEOUT) as client:
                response = await client.get(
                    INVOICE_API_URL,
                    params={
                        "action": action,
                        "sbu": mapped_sbu,
                        "date": date,
                    },
                )
                response.raise_for_status()
                payload = response.json()
        except httpx.HTTPStatusError as exc:
            raise HTTPException(
                status_code=exc.response.status_code,
                detail=f"Invoice API returned an error: {exc.response.text}",
            ) from exc
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Failed to reach invoice API: {str(exc)}",
            ) from exc
        except ValueError:
            raise HTTPException(
                status_code=502,
                detail="Invoice API returned invalid JSON",
            )

        # Support the exact response structure you shared:
        # {"status": "success", "date": ..., "sales": {"2400": 1100, ...}}
        if isinstance(payload, dict) and payload.get("status") == "error":
            raise HTTPException(
                status_code=400,
                detail=payload.get("message") or "Invoice API returned an error",
            )

        if isinstance(payload, dict) and isinstance(payload.get("sales"), dict):
            raw_invoices = [
                {
                    "invoice_id": str(invoice_id),
                    "total_amount": amount,
                }
                for invoice_id, amount in payload["sales"].items()
            ]
        elif isinstance(payload, list):
            raw_invoices = payload
        elif isinstance(payload, dict):
            raw_invoices = (
                payload.get("invoices")
                or payload.get("data")
                or payload.get("results")
                or []
            )
        else:
            raw_invoices = []

        if not isinstance(raw_invoices, list):
            raise HTTPException(
                status_code=502,
                detail="Invoice API returned an unexpected response format",
            )

        formatted_invoices = []
        for item in raw_invoices:
            normalized = _normalize_invoice(item)
            if normalized is not None:
                formatted_invoices.append(normalized)

        if not formatted_invoices:
            raise HTTPException(status_code=404, detail="No invoices found for this date")

        return {
            "date": payload.get("date", date) if isinstance(payload, dict) else date,
            "invoices": formatted_invoices,
        }

    # Fallback: if no endpoint is configured, return a helpful error instead of silently using DB.
    raise HTTPException(
        status_code=500,
        detail="INVOICE_API_URL is not configured. Set the external invoice API endpoint first.",
    )
