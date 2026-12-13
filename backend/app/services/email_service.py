import smtplib
import os
import io
import json
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.mime.application import MIMEApplication
from typing import Dict, Any, List
from dotenv import load_dotenv
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

load_dotenv()


def _demo_mode_on() -> bool:
    return os.getenv("DEMO_MODE", "").strip().lower() in ("1", "true", "yes", "on")


class EmailService:
    def __init__(self):
        self.smtp_server = os.getenv("SMTP_SERVER", "smtp-relay.brevo.com")
        self.smtp_port = int(os.getenv("SMTP_PORT", 587))
        self.smtp_user = os.getenv("SMTP_USER")
        self.smtp_pass = os.getenv("SMTP_PASS")
        self.sender_email = os.getenv("SENDER_EMAIL")
        self.owner_email = os.getenv("OWNER_EMAIL")
        self.auditor_cc = os.getenv("AUDITOR_CC_EMAIL")

    def _generate_pdf_report(self, data: Dict[str, Any]) -> bytes:
        """Generates a professional corporate PDF audit manifest."""
        buffer = io.BytesIO()
        doc = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=40, leftMargin=40, topMargin=40, bottomMargin=18)
        elements = []
        
        styles = getSampleStyleSheet()
        title_style = ParagraphStyle(
            'TitleStyle',
            parent=styles['Heading1'],
            fontSize=18,
            textColor=colors.HexColor("#111827"),
            spaceAfter=10
        )
        
        # Header
        elements.append(Paragraph("KTH Financial Reconciliation Manifest", title_style))
        elements.append(Paragraph(f"Reference: {data.get('auditId', 'N/A')}", styles['Normal']))
        elements.append(Paragraph(f"Business Day: {data.get('fiscalDate', 'N/A')}", styles['Normal']))
        elements.append(Spacer(1, 20))
        
        # Summary Grid
        summary_data = [
            ["Metric", "Value"],
            ["Total Sales Figure", f"LKR {data.get('totalExpected', 0):,.2f}"],
            ["Total Bank Scans", f"LKR {data.get('totalVerified', 0):,.2f}"],
            ["Net Difference", f"LKR {data.get('netVariance', 0):,.2f}"]
        ]
        summary_table = Table(summary_data, colWidths=[150, 150])
        summary_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#f9fafb")),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor("#374151")),
            ('ALIGN', (0, 0), (-1, -1), 'LEFT'),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('BOTTOMPADDING', (0, 0), (-1, 0), 12),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.grey)
        ]))
        elements.append(summary_table)
        elements.append(Spacer(1, 30))
        
        # Detailed Breakdown Table
        elements.append(Paragraph("Channel Breakdown Details", styles['Heading2']))
        elements.append(Spacer(1, 10))
        
        breakdown_data = [["Payment Type", "Sales Figure", "Bank Scans", "Status"]]
        for item in data.get("breakdown", []):
            breakdown_data.append([
                item.get('label', 'N/A'),
                f"{item.get('sales', 0):,.2f}",
                f"{item.get('scans', 0):,.2f}",
                item.get('status', 'Unconfirmed')
            ])
            
        btable = Table(breakdown_data, colWidths=[120, 120, 120, 100])
        btable.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#111827")),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.whitesmoke),
            ('ALIGN', (0, 0), (-1, -1), 'LEFT'),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.grey),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.whitesmoke, colors.white])
        ]))
        elements.append(btable)
        
        doc.build(elements)
        pdf_bytes = buffer.getvalue()
        buffer.close()
        return pdf_bytes

    def _generate_html_template(self, data: Dict[str, Any]) -> str:
        """Generates a professional business-friendly HTML email template merging the dark header with detailed findings."""
        
        audit_id = data.get("auditId", "N/A")
        business_day = data.get("fiscalDate", "N/A")
        total_sales = data.get("totalExpected", 0)
        total_scans = data.get("totalVerified", 0)
        variance = data.get("netVariance", 0)
        is_balanced = variance == 0
        findings = data.get("findings", [])
        breakdown = data.get("breakdown", [])
        
        status_color = "#10b981" if is_balanced else "#ee1c24"
        status_text = "AUDIT MATCHED" if is_balanced else "AUDIT EXCEPTION DETECTED"

        # Construct Table Rows
        table_rows = ""
        for item in breakdown:
            row_color = "#fef2f2" if item.get('status') == 'Mismatch' else "transparent"
            text_color = "#ee1c24" if item.get('status') == 'Mismatch' else "#1f2937"
            table_rows += f"""
                <tr style="background-color: {row_color};">
                    <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; font-weight: 700; color: {text_color};">{item.get('label')}</td>
                    <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; text-align: right;">{item.get('sales'):,.2f}</td>
                    <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; text-align: right;">{item.get('scans'):,.2f}</td>
                    <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; text-align: center; color: {text_color}; font-size: 10px; font-weight: 900;">{item.get('status').upper()}</td>
                </tr>
            """

        html = f"""
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                body {{ font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #1a1a1a; margin: 0; padding: 0; background-color: #f9fafb; }}
                .container {{ max-width: 600px; margin: 20px auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e5e7eb; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); }}
                .header {{ background-color: #111827; padding: 40px; text-align: left; border-bottom: 4px solid #ee1c24; }}
                .logo-text {{ color: #ffffff; font-size: 24px; font-weight: 900; letter-spacing: -0.05em; text-transform: uppercase; }}
                .logo-accent {{ color: #9ca3af; }}
                .content {{ padding: 40px; }}
                .kpi-grid {{ display: flex; flex-wrap: wrap; margin-bottom: 30px; border: 1px solid #f3f4f6; border-radius: 12px; overflow: hidden; }}
                .kpi-item {{ flex: 1; padding: 20px; text-align: center; border-right: 1px solid #f3f4f6; }}
                .kpi-item:last-child {{ border-right: none; }}
                .kpi-label {{ font-size: 10px; font-weight: 800; color: #6b7280; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 8px; }}
                .kpi-value {{ font-size: 18px; font-weight: 800; color: #111827; }}
                .status-badge {{ background-color: {status_color}10; color: {status_color}; padding: 4px 12px; border-radius: 99px; font-size: 10px; font-weight: 900; letter-spacing: 0.1em; border: 1px solid {status_color}30; }}
                .data-table {{ width: 100%; border-collapse: collapse; margin: 25px 0; font-size: 14px; }}
                .data-table th {{ text-align: left; padding: 12px; background-color: #f9fafb; color: #6b7280; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }}
                .footer {{ background-color: #f9fafb; padding: 30px; text-align: center; border-top: 1px solid #e5e7eb; }}
                .footer-text {{ font-size: 11px; color: #9ca3af; line-height: 1.6; text-transform: uppercase; font-weight: 600; letter-spacing: 0.05em; }}
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo-text">KTH <span class="logo-accent">AUTOMATION</span></div>
                    <div style="color: #6b7280; font-size: 10px; margin-top: 5px; font-weight: 700;">CORPORATE AUDIT DIVISION</div>
                </div>
                
                <div class="content">
                    <h1 style="font-size: 22px; font-weight: 900; margin-bottom: 10px; color: #111827;">Daily Sales Reconciliation</h1>
                    <p style="font-size: 14px; color: #6b7280; margin-bottom: 30px;">
                        The reconciliation for <strong>{business_day}</strong> is complete.
                    </p>

                    {f'''
                    <div style="margin-bottom: 35px; padding: 25px; background-color: #fef2f2; border-radius: 16px; border: 2px solid #ee1c24;">
                        <div style="font-size: 12px; font-weight: 900; color: #ee1c24; text-transform: uppercase; margin-bottom: 15px; letter-spacing: 0.1em;">⚠️ ACTION REQUIRED: MISSING AMOUNTS</div>
                        {"".join([f'<div style="font-size: 15px; color: #111827; margin-bottom: 10px; font-weight: 700;">🔴 LKR {item.get("sales", 0) - item.get("scans", 0):,.2f} is MISSING from {item.get("label").upper()} payments.</div>' for item in breakdown if item.get('status') == 'Mismatch'])}
                        <p style="font-size: 12px; color: #ee1c24; margin-top: 10px; font-weight: 600;">Please investigate these payment types to resolve the discrepancies.</p>
                    </div>
                    ''' if any(item.get('status') == 'Mismatch' for item in breakdown) else f'''
                    <div style="margin-bottom: 35px; padding: 25px; background-color: #f0fdf4; border-radius: 16px; border: 2px solid #10b981;">
                        <div style="font-size: 12px; font-weight: 900; color: #10b981; text-transform: uppercase; margin-bottom: 5px; letter-spacing: 0.1em;">✅ RECONCILIATION MATCHED</div>
                        <div style="font-size: 15px; color: #111827; font-weight: 700;">All daily transactions have been fully verified.</div>
                    </div>
                    '''}

                    <div style="margin-bottom: 25px;">
                        <span class="status-badge">{status_text}</span>
                    </div>

                    <div class="kpi-grid">
                        <div class="kpi-item">
                            <div class="kpi-label">Sales Figures</div>
                            <div class="kpi-value">LKR {total_sales:,.2f}</div>
                        </div>
                        <div class="kpi-item">
                            <div class="kpi-label">Bank Scans</div>
                            <div class="kpi-value">LKR {total_scans:,.2f}</div>
                        </div>
                    </div>

                    <div style="margin-bottom: 10px; font-size: 12px;">
                        <span style="font-weight: 700; color: #374151;">Reference Number:</span>
                        <span style="font-family: monospace; color: #4b5563; background: #f3f4f6; padding: 2px 6px; border-radius: 4px;">{audit_id}</span>
                    </div>
                    <div style="margin-bottom: 30px; font-size: 12px;">
                        <span style="font-weight: 700; color: #374151;">Business Day:</span>
                        <span style="color: #4b5563;">{business_day}</span>
                    </div>

                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Payment Type</th>
                                <th style="text-align: right;">Sales Figures</th>
                                <th style="text-align: right;">Bank Scans</th>
                                <th style="text-align: center;">Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {table_rows}
                        </tbody>
                        <tfoot>
                            <tr style="background-color: #f9fafb; font-weight: 900;">
                                <td style="padding: 12px;">TOTAL SETTLEMENT</td>
                                <td style="padding: 12px; text-align: right;">{total_sales:,.2f}</td>
                                <td style="padding: 12px; text-align: right;">{total_scans:,.2f}</td>
                                <td style="padding: 12px; text-align: center; color: {status_color};">{f"Δ {variance:,.2f}" if variance != 0 else "MATCHED"}</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>

                <div class="footer">
                    <div class="footer-text">
                        KTH ERP Automated Notification<br>
                        This is a system-generated summary for business oversight.
                    </div>
                </div>
            </div>
        </body>
        </html>
        """
        return html

    def send_audit_report(self, audit_data: Dict[str, Any]):
        """Transmits the professional PDF and multi-part HTML report."""
        if _demo_mode_on():
            print("[DEMO_MODE] e-mail sending disabled: send_audit_report skipped.")
            return
        
        msg = MIMEMultipart("alternative")
        msg["From"] = f"KTH ERP Notifications <{self.sender_email}>"
        msg["To"] = self.owner_email
        msg["Cc"] = self.auditor_cc
        msg["Subject"] = f"Reconciliation Report: {audit_data.get('fiscalDate', 'N/A')}"

        # 1. Plain Text Version (Reduces Spam Scoring)
        text_content = f"""
        DAILY SALES RECONCILIATION SUMMARY
        Business Day: {audit_data.get('fiscalDate')}
        Total Sales: LKR {audit_data.get('totalExpected'):,.2f}
        Bank Scans: LKR {audit_data.get('totalVerified'):,.2f}
        
        A detailed PDF report has been attached to this email.
        Ref ID: {audit_data.get('auditId')}
        """
        
        # 2. HTML Version
        html_content = self._generate_html_template(audit_data)
        
        msg.attach(MIMEText(text_content, "plain"))
        msg.attach(MIMEText(html_content, "html"))
        
        has_unsubmitted = any(b.get("status_msg") or b.get("status") == "NOT SUBMITTED" for b in audit_data.get("branches", []))
        
        if not has_unsubmitted:
            try:
                pdf_bytes = self._generate_consolidated_pdf_report(audit_data)
                attachment = MIMEApplication(pdf_bytes)
                attachment.add_header('Content-Disposition', 'attachment', filename=f"KTH_Consolidated_Audit_{audit_data.get('fiscalDate', 'Report')}.pdf")
                msg.attach(attachment)
            except Exception as pdf_err:
                print(f"⚠️ PDF Generation Failed: {str(pdf_err)}")
        else:
            print("ℹ️ Unsubmitted alert email: Skipping PDF report attachment per Business Requirement 1.")

        # 3. PDF Attachment
        try:
            pdf_bytes = self._generate_pdf_report(audit_data)
            attachment = MIMEApplication(pdf_bytes)
            attachment.add_header('Content-Disposition', 'attachment', filename=f"KTH_Audit_{audit_data.get('fiscalDate', 'Report')}.pdf")
            msg.attach(attachment)
        except Exception as pdf_err:
            print(f"⚠️ PDF Generation Failed: {str(pdf_err)}")

        recipients = [self.owner_email, self.auditor_cc]

        try:
            server = smtplib.SMTP(self.smtp_server, self.smtp_port, timeout=30)
            server.set_debuglevel(1)
            server.starttls()
            server.login(self.smtp_user, self.smtp_pass)
            server.sendmail(self.sender_email, recipients, msg.as_string())
            server.quit()
            print(f"✅ Executive report for {audit_data.get('fiscalDate')} sent.")
            return True
        except Exception as e:
            print(f"❌ Transmission error: {str(e)}")
            raise e

    def _generate_consolidated_html_template(self, data: Dict[str, Any]) -> str:
        from datetime import datetime
        audit_id      = data.get("auditId", "N/A")
        business_day  = data.get("fiscalDate", "N/A")
        total_ledger  = data.get("totalExpected", 0)
        total_cancels = data.get("totalCancelDeductions", sum(b.get("cancel_total", 0) for b in data.get("branches", [])))
        gross_ledger  = data.get("totalGrossLedger", total_ledger + total_cancels)
        total_evidence= data.get("totalVerified", 0)
        net_var       = data.get("netVariance", 0)
        integrity     = data.get("integrityPct", 100.0)
        status        = data.get("status", "RECONCILED")
        branches      = data.get("branches", [])
        generated_at  = datetime.now().strftime("%d %B %Y, %I:%M %p")

        is_balanced   = status == "RECONCILED" and abs(net_var) < 0.01
        STATUS_COLOR  = "#16A34A" if is_balanced else "#DC2626"
        STATUS_BG     = "#F0FDF4" if is_balanced else "#FEF2F2"
        STATUS_BORDER = "#BBF7D0" if is_balanced else "#FECACA"

        def fmt(n):
            if n < 0:
                return f"({abs(n):,.2f})"
            return f"{n:,.2f}"

        def fmt_big(n):
            if n < 0:
                return f"({abs(n):,.0f})"
            return f"{n:,.0f}"

        breach_branches = [b for b in branches if b.get("variance", 0) < -0.01 or b.get("status") in ["DISCREPANCY", "NOT SUBMITTED"]]
        no_data_branches= [b for b in branches if b.get("status_msg") or b.get("status") == "NOT SUBMITTED"]

        if no_data_branches:
            nd_names = ", ".join([b.get("sbu","").title() for b in no_data_branches])
            if len(no_data_branches) == len(branches):
                return f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>KTH Audit Alert</title></head>
<body style="margin:0;padding:30px 0;background:#F1F5F9;font-family:'Segoe UI',Arial,sans-serif;">
<div style="max-width:700px;margin:0 auto;background:#FFFFFF;border-radius:4px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
  <div style="background:#0F172A;padding:24px 32px;display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #EE1C24;">
    <div>
      <div style="font-size:22px;font-weight:900;color:#FFFFFF;letter-spacing:-0.03em;">KTH <span style="color:#94A3B8;font-weight:700;">AUTOMATION</span></div>
      <div style="font-size:9px;font-weight:800;color:#64748B;letter-spacing:0.12em;margin-top:3px;">CORPORATE AUDIT DIVISION</div>
    </div>
  </div>
  <div style="padding:40px 32px;text-align:center;">
    <div style="font-size:40px;margin-bottom:20px;">⚠️</div>
    <div style="font-size:18px;font-weight:900;color:#0F172A;margin-bottom:10px;">ACTION REQUIRED: MISSING DATA</div>
    <p style="font-size:14px;color:#334155;line-height:1.7;">
      The branch user(s) for <strong>{nd_names}</strong> did <strong>NOT</strong> submit or fill out the daily sales allocation table for the fiscal date <strong>{business_day}</strong>.
    </p>
    <p style="font-size:14px;color:#334155;line-height:1.7;">
      No financial data is available to audit. Immediate management attention is required to ensure compliance.
    </p>
  </div>
</div>
</body>
</html>"""
            exec_summary = (
                f"⚠️ <strong>AUDIT ALERT &mdash; NON-SUBMISSION:</strong> Branch user(s) for <strong>{nd_names}</strong> "
                f"did NOT submit or fill out daily sales allocation table data for fiscal date {business_day}. "
                f"Immediate management attention and auditing intervention is required."
            )
            if breach_branches and len(breach_branches) > len(no_data_branches):
                exec_summary += f" Total Gross Ledger Sales recorded across active branches is LKR {fmt(gross_ledger)} with a net variance of LKR {fmt(net_var)}."
        elif is_balanced:
            exec_summary = (
                f"Total Gross Ledger Sales across all branches recorded LKR {fmt(gross_ledger)}. After deducting "
                f"LKR {fmt(total_cancels)} in Canceled Invoices, the <strong>Actual Net Realized Sales is LKR {fmt(total_ledger)}</strong>. "
                f"All branch units have fully reconciled daily sales for fiscal date {business_day} with zero outstanding variance."
            )
        else:
            exec_summary = (
                f"Total Gross Ledger Sales across all branches recorded LKR {fmt(gross_ledger)}. Total Canceled Invoices "
                f"across branches amounted to LKR {fmt(total_cancels)}, bringing the <strong>Actual Net Realized Sales to LKR {fmt(total_ledger)}</strong>. "
                f"{len(breach_branches)} of {len(branches)} branch unit(s) recorded an unreconciled variance of LKR {fmt(net_var)} due to missing evidence slips."
            )

        branch_rows_html = ""
        for idx, branch in enumerate(branches):
            sbu       = str(branch.get("sbu", "")).upper()
            b_ledger  = branch.get("expected_total", 0)
            b_evidence= branch.get("verified_total", 0)
            b_var     = branch.get("variance", 0)
            b_msg     = branch.get("status_msg")
            b_stat    = branch.get("status", "RECONCILED")
            b_ok      = b_stat == "RECONCILED" and abs(b_var) < 0.01 and b_msg is None

            s_color   = "#16A34A" if b_ok else "#DC2626"
            s_label   = "RECONCILED" if b_ok else ("NOT SUBMITTED" if (b_msg or b_stat == "NOT SUBMITTED") else "DISCREPANCY")
            s_badge   = f'<span style="background:{s_color};color:#fff;padding:3px 10px;border-radius:99px;font-size:9px;font-weight:800;letter-spacing:0.08em;">{s_label}</span>'
            row_bg    = "#FFFFFF" if idx % 2 == 0 else "#F8FAFC"

            branch_rows_html += f"""
            <tr style="background:{row_bg};">
                <td style="padding:14px 20px;font-weight:800;font-size:13px;color:#1E293B;border-bottom:1px solid #F1F5F9;">{sbu}</td>
                <td style="padding:14px 20px;text-align:right;font-family:monospace;font-size:13px;color:#1E293B;border-bottom:1px solid #F1F5F9;">{fmt(b_ledger)}</td>
                <td style="padding:14px 20px;text-align:right;font-family:monospace;font-size:13px;color:#1E293B;border-bottom:1px solid #F1F5F9;">{fmt(b_evidence)}</td>
                <td style="padding:14px 20px;text-align:right;font-family:monospace;font-size:13px;font-weight:800;color:{"#DC2626" if b_var < -0.01 else "#16A34A" if b_var > 0.01 else "#64748B"};border-bottom:1px solid #F1F5F9;">{fmt(b_var)}</td>
                <td style="padding:14px 20px;text-align:center;border-bottom:1px solid #F1F5F9;">{s_badge}</td>
            </tr>"""

            if b_msg or b_stat == "NOT SUBMITTED":
                branch_rows_html += f"""
            <tr style="background:#FFF7F7;">
                <td colspan="5" style="padding:10px 20px 14px 40px;font-size:11px;color:#DC2626;font-weight:800;font-style:italic;border-bottom:1px solid #F1F5F9;">
                    ⚠️ Branch user did not enter or submit payment allocation data for this fiscal date.
                </td>
            </tr>"""
            elif branch.get("breakdown"):
                sub_rows = ""
                for pm in branch["breakdown"]:
                    logic      = pm.get("audit_logic", "BALANCED")
                    logic_color= "#16A34A" if logic == "BALANCED" else ("#D97706" if logic == "EXCESS EVIDENCE" else "#DC2626")
                    pm_var     = pm.get("variance", 0)
                    sub_rows += f"""
                <tr>
                    <td style="padding:6px 20px 6px 40px;font-size:11px;color:#64748B;font-weight:700;">{pm.get("label","")}</td>
                    <td style="padding:6px 20px;text-align:right;font-size:11px;font-family:monospace;color:#374151;">{pm.get("sales",0):,.2f}</td>
                    <td style="padding:6px 20px;text-align:right;font-size:11px;font-family:monospace;color:#374151;">{pm.get("scans",0):,.2f}</td>
                    <td style="padding:6px 20px;text-align:right;font-size:11px;font-family:monospace;font-weight:700;color:{"#DC2626" if pm_var < -0.01 else "#16A34A" if pm_var > 0.01 else "#64748B"};">{fmt(pm_var)}</td>
                    <td style="padding:6px 20px;text-align:center;font-size:10px;font-weight:800;color:{logic_color};">{logic}</td>
                </tr>"""
                # Spareparts sub-breakdown rows
                sp_breakdown = branch.get("spareparts_breakdown", [])
                if sp_breakdown:
                    sub_rows += f"""
                <tr style="background:#F0FDF4;">
                    <td colspan="5" style="padding:5px 20px 5px 40px;font-size:9px;font-weight:900;color:#16A34A;letter-spacing:0.1em;border-top:1px dashed #BBF7D0;border-bottom:1px dashed #BBF7D0;">⊕ SPAREPARTS DIVISION</td>
                </tr>"""
                    for pm in sp_breakdown:
                        logic      = pm.get("audit_logic", "BALANCED")
                        logic_color= "#16A34A" if logic == "BALANCED" else ("#D97706" if logic == "EXCESS EVIDENCE" else "#DC2626")
                        pm_var     = pm.get("variance", 0)
                        sub_rows += f"""
                <tr style="background:#F7FFF7;">
                    <td style="padding:5px 20px 5px 50px;font-size:10px;color:#4B7C5E;font-weight:700;">{pm.get("label","")}</td>
                    <td style="padding:5px 20px;text-align:right;font-size:10px;font-family:monospace;color:#374151;">{pm.get("sales",0):,.2f}</td>
                    <td style="padding:5px 20px;text-align:right;font-size:10px;font-family:monospace;color:#374151;">{pm.get("scans",0):,.2f}</td>
                    <td style="padding:5px 20px;text-align:right;font-size:10px;font-family:monospace;font-weight:700;color:{"#DC2626" if pm_var < -0.01 else "#16A34A" if pm_var > 0.01 else "#64748B"};">{fmt(pm_var)}</td>
                    <td style="padding:5px 20px;text-align:center;font-size:9px;font-weight:800;color:{logic_color};">{logic}</td>
                </tr>"""
                branch_rows_html += f"""
            <tr style="background:#F8FAFC;">
                <td colspan="5" style="padding:0;border-bottom:1px solid #E2E8F0;">
                    <table style="width:100%;border-collapse:collapse;">
                        <thead>
                            <tr style="background:#F1F5F9;">
                                <th style="padding:6px 20px 6px 40px;text-align:left;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">PAYMENT CHANNEL</th>
                                <th style="padding:6px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">LEDGER</th>
                                <th style="padding:6px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">EVIDENCE</th>
                                <th style="padding:6px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">VARIANCE</th>
                                <th style="padding:6px 20px;text-align:center;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">AUDIT LOGIC</th>
                            </tr>
                        </thead>
                        <tbody>{sub_rows}</tbody>
                    </table>
                </td>
            </tr>"""


        cancel_registry_html = ""
        has_cancels_any = False
        for branch in branches:
            cancels = branch.get("cancel_invoices", [])
            sbu_name = str(branch.get("sbu", "")).upper()
            c_tot = branch.get("cancel_total", sum(c.get("amount",0) for c in cancels))
            if not cancels:
                continue

            has_cancels_any = True
            sub_c_rows = ""
            for c in cancels:
                inv_no = c.get("invoice_id", "N/A")
                c_amt  = c.get("amount", 0)
                st     = c.get("status", "MISSING")
                st_col = "#16A34A" if st == "VERIFIED" else "#DC2626"
                link_url = c.get("slips_url")
                
                if link_url:
                    ev_cell = f'<a href="{link_url}" target="_blank" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;padding:4px 10px;border-radius:4px;font-size:9px;font-weight:800;letter-spacing:0.08em;">View 2 Slips &rarr;</a>'
                else:
                    ev_cell = '<span style="font-size:10px;color:#94A3B8;font-style:italic;">No Slips Uploaded</span>'

                sub_c_rows += f"""
                <tr>
                    <td style="padding:6px 20px 6px 40px;font-size:11px;font-family:monospace;color:#1E293B;font-weight:800;">{inv_no}</td>
                    <td style="padding:6px 20px;text-align:right;font-size:11px;font-family:monospace;font-weight:800;color:#DC2626;">{fmt(c_amt)}</td>
                    <td style="padding:6px 20px;text-align:center;font-size:10px;font-weight:900;color:{st_col};">{st}</td>
                    <td style="padding:6px 20px;text-align:center;">{ev_cell}</td>
                </tr>"""

            cancel_registry_html += f"""
        <tr style="background:#FFFFFF;">
          <td style="padding:14px 20px;font-weight:800;font-size:13px;color:#1E293B;border-bottom:1px solid #F1F5F9;">{sbu_name}</td>
          <td style="padding:14px 20px;text-align:right;font-family:monospace;font-size:13px;color:#1E293B;border-bottom:1px solid #F1F5F9;">{len(cancels)} Invoice(s)</td>
          <td style="padding:14px 20px;text-align:right;font-family:monospace;font-size:13px;font-weight:800;color:#DC2626;border-bottom:1px solid #F1F5F9;">{fmt(c_tot)}</td>
        </tr>
        <tr style="background:#F8FAFC;">
          <td colspan="3" style="padding:0;border-bottom:1px solid #E2E8F0;">
            <table style="width:100%;border-collapse:collapse;">
              <thead>
                <tr style="background:#F1F5F9;">
                  <th style="padding:6px 20px 6px 40px;text-align:left;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">INVOICE NO</th>
                  <th style="padding:6px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">CANCEL AMOUNT</th>
                  <th style="padding:6px 20px;text-align:center;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">AUDIT LOGIC</th>
                  <th style="padding:6px 20px;text-align:center;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.08em;">EVIDENCES</th>
                </tr>
              </thead>
              <tbody>{sub_c_rows}</tbody>
            </table>
          </td>
        </tr>"""

        if not has_cancels_any:
            cancel_registry_section = """
    <div style="font-size:10px;font-weight:900;color:#94A3B8;letter-spacing:0.12em;margin-bottom:12px;">CANCELED INVOICES AUDIT REGISTRY</div>
    <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:16px 20px;margin-bottom:32px;color:#16A34A;font-size:11px;font-weight:800;">
      &check; No canceled invoices recorded for this fiscal date.
    </div>"""
        else:
            cancel_registry_section = f"""
    <div style="font-size:10px;font-weight:900;color:#94A3B8;letter-spacing:0.12em;margin-bottom:12px;">CANCELED INVOICES AUDIT REGISTRY</div>
    <table style="width:100%;border-collapse:collapse;border:1px solid #E2E8F0;border-radius:6px;overflow:hidden;margin-bottom:32px;">
      <thead>
        <tr style="background:#0F172A;">
          <th style="padding:12px 20px;text-align:left;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">BRANCH</th>
          <th style="padding:12px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">CANCELED INVOICES</th>
          <th style="padding:12px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">TOTAL CANCEL DEDUCTION</th>
        </tr>
      </thead>
      <tbody>
        {cancel_registry_html}
      </tbody>
    </table>"""

        int_color = "#16A34A" if integrity >= 99.9 else ("#D97706" if integrity >= 80 else "#DC2626")

        html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>KTH Financial Reconciliation Report</title></head>
<body style="margin:0;padding:30px 0;background:#F1F5F9;font-family:'Segoe UI',Arial,sans-serif;">
<div style="max-width:700px;margin:0 auto;background:#FFFFFF;border-radius:4px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">

  <!-- HEADER STRIP -->
  <div style="background:#0F172A;padding:24px 32px;display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #EE1C24;">
    <div>
      <div style="font-size:22px;font-weight:900;color:#FFFFFF;letter-spacing:-0.03em;">KTH <span style="color:#94A3B8;font-weight:700;">AUTOMATION</span></div>
      <div style="font-size:9px;font-weight:800;color:#64748B;letter-spacing:0.12em;margin-top:3px;">CORPORATE AUDIT DIVISION</div>
    </div>
    <div style="background:#EE1C24;color:#FFFFFF;font-size:8px;font-weight:900;letter-spacing:0.1em;padding:6px 14px;border-radius:4px;">
      CONFIDENTIAL &mdash; BOARD &amp; EXECUTIVE DISTRIBUTION
    </div>
  </div>

  <!-- REPORT TITLE + META -->
  <div style="padding:28px 32px 0 32px;border-bottom:1px solid #E2E8F0;background:#FAFAFA;">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:20px;">
      <div>
        <div style="font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;margin-bottom:6px;">DAILY FINANCIAL RECONCILIATION REPORT</div>
        <div style="font-size:22px;font-weight:900;color:#0F172A;">Fiscal Date: {business_day}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:9px;color:#94A3B8;font-weight:700;letter-spacing:0.08em;margin-bottom:3px;">AUDIT REFERENCE</div>
        <div style="font-size:11px;font-weight:800;color:#1E293B;font-family:monospace;">{audit_id}</div>
        <div style="font-size:9px;color:#94A3B8;font-weight:700;letter-spacing:0.08em;margin-top:8px;margin-bottom:3px;">GENERATED</div>
        <div style="font-size:11px;font-weight:700;color:#1E293B;">{generated_at}</div>
      </div>
    </div>
  </div>

  <div style="padding:28px 32px;">

    <!-- EXECUTIVE SUMMARY BOX -->
    <div style="border-left:4px solid {"#16A34A" if is_balanced else "#DC2626"};background:#F8FAFC;padding:18px 22px;margin-bottom:28px;border-radius:0 6px 6px 0;">
      <div style="font-size:10px;font-weight:900;color:#94A3B8;letter-spacing:0.12em;margin-bottom:8px;">EXECUTIVE FINANCIAL SUMMARY</div>
      <p style="margin:0;font-size:13px;color:#334155;line-height:1.7;">{exec_summary}</p>
    </div>

    <!-- STATUS BANNER -->
    <div style="background:{STATUS_BG};border:1px solid {STATUS_BORDER};border-radius:6px;padding:14px 20px;margin-bottom:28px;display:flex;align-items:center;gap:12px;">
      <div style="width:10px;height:10px;border-radius:50%;background:{STATUS_COLOR};flex-shrink:0;"></div>
      <div style="font-size:11px;font-weight:900;color:{STATUS_COLOR};letter-spacing:0.1em;">{status}</div>
    </div>

    <!-- TOP KPI SCORECARD -->
    <table style="width:100%;border-collapse:collapse;border:1px solid #E2E8F0;border-radius:6px;overflow:hidden;margin-bottom:20px;">
      <tr>
        <td style="padding:20px;border-right:1px solid #E2E8F0;width:25%;">
          <div style="font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;margin-bottom:8px;">TOTAL LEDGER SALES</div>
          <div style="font-size:24px;font-weight:900;color:#0F172A;font-family:monospace;">{fmt_big(gross_ledger)}</div>
          <div style="font-size:9px;color:#94A3B8;margin-top:4px;font-weight:600;">LKR &bull; Gross</div>
        </td>
        <td style="padding:20px;border-right:1px solid #E2E8F0;width:25%;">
          <div style="font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;margin-bottom:8px;">EVIDENCE VERIFIED</div>
          <div style="font-size:24px;font-weight:900;color:#16A34A;font-family:monospace;">{fmt_big(total_evidence)}</div>
          <div style="font-size:9px;color:#94A3B8;margin-top:4px;font-weight:600;">LKR</div>
        </td>
        <td style="padding:20px;border-right:1px solid #E2E8F0;width:25%;">
          <div style="font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;margin-bottom:8px;">NET VARIANCE</div>
          <div style="font-size:24px;font-weight:900;color:{"#DC2626" if net_var < -0.01 else "#16A34A" if net_var > 0.01 else "#64748B"};font-family:monospace;">{fmt_big(net_var)}</div>
          <div style="font-size:9px;color:#94A3B8;margin-top:4px;font-weight:600;">LKR</div>
        </td>
        <td style="padding:20px;width:25%;">
          <div style="font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;margin-bottom:8px;">SYSTEM INTEGRITY</div>
          <div style="font-size:24px;font-weight:900;color:{int_color};font-family:monospace;">{integrity:.1f}%</div>
          <div style="font-size:9px;color:#94A3B8;margin-top:4px;font-weight:600;">OVERALL</div>
        </td>
      </tr>
    </table>

    <!-- PROMINENT LARGE TEXT: NET REALIZED SALES RECONCILIATION SUMMARY BOX -->
    <div style="background:#F8FAFC;border:2px solid #E2E8F0;border-radius:6px;padding:20px 24px;margin-bottom:32px;">
      <div style="font-size:10px;font-weight:900;color:#64748B;letter-spacing:0.12em;margin-bottom:14px;border-bottom:1px solid #E2E8F0;padding-bottom:8px;">NET REALIZED SALES AUDIT CALCULATION</div>
      <table style="width:100%;border-collapse:collapse;">
        <tr>
          <td style="width:33.3%;vertical-align:top;padding-right:12px;">
            <div style="font-size:11px;font-weight:800;color:#64748B;margin-bottom:4px;">1. GROSS LEDGER SALES</div>
            <div style="font-size:20px;font-weight:900;color:#0F172A;font-family:monospace;">{fmt(gross_ledger)}</div>
            <div style="font-size:10px;color:#94A3B8;font-weight:700;margin-top:2px;">LKR</div>
          </td>
          <td style="width:33.3%;vertical-align:top;padding-right:12px;border-left:1px solid #E2E8F0;padding-left:16px;">
            <div style="font-size:11px;font-weight:800;color:#DC2626;margin-bottom:4px;">2. CANCEL DEDUCTIONS</div>
            <div style="font-size:20px;font-weight:900;color:#DC2626;font-family:monospace;">{fmt(total_cancels)}</div>
            <div style="font-size:10px;color:#DC2626;font-weight:700;margin-top:2px;">LKR &bull; Total Cancels</div>
          </td>
          <td style="width:33.3%;vertical-align:top;border-left:2px solid #16A34A;padding-left:16px;background:#F0FDF4;padding:12px 16px;border-radius:4px;">
            <div style="font-size:11px;font-weight:900;color:#15803D;margin-bottom:4px;">3. ACTUAL NET REALIZED SALES</div>
            <div style="font-size:22px;font-weight:900;color:#166534;font-family:monospace;">{fmt(total_ledger)}</div>
            <div style="font-size:10px;color:#15803D;font-weight:800;margin-top:2px;">LKR &bull; (Gross &minus; Cancels)</div>
          </td>
        </tr>
      </table>
    </div>

    <!-- MAIN BRANCH PERFORMANCE TABLE -->
    <div style="font-size:10px;font-weight:900;color:#94A3B8;letter-spacing:0.12em;margin-bottom:12px;">BRANCH PERFORMANCE BREAKDOWN</div>
    <table style="width:100%;border-collapse:collapse;border:1px solid #E2E8F0;border-radius:6px;overflow:hidden;margin-bottom:36px;">
      <thead>
        <tr style="background:#0F172A;">
          <th style="padding:12px 20px;text-align:left;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">BRANCH</th>
          <th style="padding:12px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">LEDGER SALES</th>
          <th style="padding:12px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">EVIDENCE (OCR)</th>
          <th style="padding:12px 20px;text-align:right;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">VARIANCE</th>
          <th style="padding:12px 20px;text-align:center;font-size:9px;font-weight:800;color:#94A3B8;letter-spacing:0.1em;">STATUS</th>
        </tr>
      </thead>
      <tbody>
        {branch_rows_html}
      </tbody>
    </table>

    <!-- CANCELED INVOICES AUDIT REGISTRY -->
    {cancel_registry_section}

  </div>

  <!-- FOOTER -->
  <div style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:20px 32px;text-align:center;">
    <div style="font-size:9px;font-weight:700;color:#94A3B8;letter-spacing:0.08em;line-height:1.8;">
      KTH ERP Automated Notification &nbsp;&bull;&nbsp; Classification: Confidential<br>
      For Board &amp; Executive Distribution Only &nbsp;&bull;&nbsp; Do not reply to this email.
    </div>
  </div>

</div>
</body>
</html>"""
        return html

    def _generate_consolidated_pdf_report(self, data: Dict[str, Any]) -> bytes:
        from datetime import datetime
        from reportlab.platypus import HRFlowable, KeepTogether
        from reportlab.lib.units import mm

        buffer   = io.BytesIO()
        PAGE_W   = A4[0]
        MARGIN   = 40
        COL_W    = PAGE_W - 2 * MARGIN

        doc = SimpleDocTemplate(
            buffer, pagesize=A4,
            rightMargin=MARGIN, leftMargin=MARGIN,
            topMargin=MARGIN, bottomMargin=MARGIN
        )
        elements = []
        styles   = getSampleStyleSheet()

        # ── Colour constants ─────────────────────────────────────────
        NAVY   = colors.HexColor("#0F172A")
        SLATE  = colors.HexColor("#1E293B")
        GREY   = colors.HexColor("#64748B")
        LGREY  = colors.HexColor("#94A3B8")
        RED    = colors.HexColor("#DC2626")
        GREEN  = colors.HexColor("#16A34A")
        AMBER  = colors.HexColor("#D97706")
        ALTROW = colors.HexColor("#F8FAFC")
        BORDER = colors.HexColor("#E2E8F0")

        # ── Style helpers ────────────────────────────────────────────
        def S(name, **kw):
            base = kw.pop("parent", "Normal")
            return ParagraphStyle(name, parent=styles[base], **kw)

        LABEL  = S("LBL",  fontSize=7,  textColor=LGREY, fontName="Helvetica-Bold", spaceAfter=0, leading=9)
        VALUE  = S("VAL",  fontSize=10, textColor=SLATE,  fontName="Helvetica-Bold", spaceAfter=0, leading=13)
        LOGO   = S("LOGO", fontSize=20, textColor=NAVY,   fontName="Helvetica-Bold", spaceAfter=0, leading=24)
        SUB    = S("SUB",  fontSize=8,  textColor=GREY,   fontName="Helvetica-Bold", spaceAfter=0, leading=10)
        TITLE  = S("TTL",  fontSize=14, textColor=NAVY,   fontName="Helvetica-Bold", spaceAfter=0, leading=18, parent="Heading1")
        EXEC_H = S("EXH",  fontSize=8,  textColor=LGREY,  fontName="Helvetica-Bold", spaceAfter=4, leading=10)
        EXEC_B = S("EXB",  fontSize=10, textColor=SLATE,  fontName="Helvetica",      spaceAfter=0, leading=15)
        TH     = S("TH",   fontSize=8,  textColor=colors.white, fontName="Helvetica-Bold", spaceAfter=0, leading=10)
        TD     = S("TD",   fontSize=9,  textColor=SLATE,   fontName="Helvetica",      spaceAfter=0, leading=12)
        TD_B   = S("TDB",  fontSize=9,  textColor=SLATE,   fontName="Helvetica-Bold", spaceAfter=0, leading=12)
        CERT   = S("CERT", fontSize=8,  textColor=LGREY,   fontName="Helvetica",      spaceAfter=0, leading=12, alignment=1)

        def fmt(n):
            return f"({abs(n):,.2f})" if n < 0 else f"{n:,.2f}"

        def fmt_big(n):
            return f"({abs(n):,.0f})" if n < 0 else f"{n:,.0f}"

        def hx(c):
            """Convert a ReportLab HexColor to a plain 6-char hex string for use in <font color>."""
            raw = c.hexval()          # returns '0x0f172a'
            return raw[2:].zfill(6)   # strip '0x' -> '0f172a'

        # ── Data ─────────────────────────────────────────────────────
        audit_id     = data.get("auditId",      "N/A")
        business_day = data.get("fiscalDate",    "N/A")
        generated_at = datetime.now().strftime("%d %B %Y, %I:%M %p")
        status       = data.get("status",        "RECONCILED")
        total_ledger = data.get("totalExpected", 0)
        total_evid   = data.get("totalVerified", 0)
        net_var      = data.get("netVariance",   0)
        integrity    = data.get("integrityPct",  100.0)
        branches     = data.get("branches",      [])
        is_balanced  = abs(net_var) < 0.01

        status_color = GREEN if is_balanced else RED
        int_color    = GREEN if integrity >= 99.9 else (AMBER if integrity >= 80 else RED)
        var_color    = GREY if abs(net_var) < 0.01 else (RED if net_var < 0 else GREEN)

        # ── Exec summary text ────────────────────────────────────────
        breach_branches  = [b for b in branches if b.get("variance", 0) < -0.01]
        no_data_branches = [b for b in branches if b.get("status_msg")]

        if is_balanced:
            exec_text = (
                f"All {len(branches)} branch unit(s) have fully reconciled their daily sales for fiscal date "
                f"{business_day}. Total verified evidence of LKR {fmt(total_ledger)} matches the ledger with "
                f"zero outstanding variance. No remediation action is required."
            )
        else:
            exec_text = (
                f"{len(breach_branches)} of {len(branches)} branch unit(s) recorded a combined unreconciled "
                f"variance of LKR {fmt(net_var)} against total ledger sales of LKR {fmt(total_ledger)} for "
                f"fiscal date {business_day}."
            )
            if no_data_branches:
                nd_names = ", ".join([b.get("sbu","").title() for b in no_data_branches])
                exec_text += (
                    f" The following branch(es) did not submit payment allocation data: {nd_names}. "
                    f"Immediate attention from branch managers and the finance team is required."
                )

        # ════════════════════════════════════════════════════════════
        # SECTION 1 — HEADER
        # ════════════════════════════════════════════════════════════
        left_hdr = [
            [Paragraph("KTH <font color='#64748B'>AUTOMATION</font>", LOGO)],
            [Paragraph("CORPORATE AUDIT DIVISION", SUB)],
            [Spacer(1, 6)],
            [Paragraph("Daily Financial Reconciliation Report", TITLE)],
        ]
        right_hdr = [
            [Paragraph("AUDIT REFERENCE", LABEL), Paragraph("FISCAL DATE", LABEL)],
            [Paragraph(audit_id,      VALUE),      Paragraph(business_day, VALUE)],
            [Spacer(1, 8),            Spacer(1, 8)],
            [Paragraph("GENERATED AT", LABEL),     Paragraph("AUDIT STATUS", LABEL)],
            [Paragraph(generated_at,  VALUE),      Paragraph(f"<font color='#{hx(status_color)}'>{status}</font>", VALUE)],
        ]

        tl = Table(left_hdr,  colWidths=[COL_W * 0.55])
        tl.setStyle(TableStyle([("LEFTPADDING", (0,0), (-1,-1), 0), ("BOTTOMPADDING", (0,0), (-1,-1), 2)]))

        tr = Table(right_hdr, colWidths=[COL_W * 0.22, COL_W * 0.23])
        tr.setStyle(TableStyle([("ALIGN", (0,0), (-1,-1), "RIGHT"), ("RIGHTPADDING", (0,0), (-1,-1), 0), ("BOTTOMPADDING", (0,0), (-1,-1), 2)]))

        header = Table([[tl, tr]], colWidths=[COL_W * 0.55, COL_W * 0.45])
        header.setStyle(TableStyle([("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (0,0), 0), ("RIGHTPADDING", (1,0), (1,0), 0)]))
        elements.append(header)
        elements.append(Spacer(1, 12))
        elements.append(HRFlowable(width=COL_W, thickness=2, color=NAVY, spaceAfter=20))

        # ════════════════════════════════════════════════════════════
        # SECTION 2 — EXECUTIVE SUMMARY
        # ════════════════════════════════════════════════════════════
        exec_box = Table(
            [[Paragraph("EXECUTIVE SUMMARY", EXEC_H)],
             [Paragraph(exec_text, EXEC_B)]],
            colWidths=[COL_W - 30]
        )
        exec_box.setStyle(TableStyle([
            ("LEFTPADDING",   (0,0), (-1,-1), 14),
            ("RIGHTPADDING",  (0,0), (-1,-1), 14),
            ("TOPPADDING",    (0,0), (0, 0),   12),
            ("BOTTOMPADDING", (0,0), (-1,-1),   6),
            ("TOPPADDING",    (0,1), (-1,-1),    4),
            ("BOTTOMPADDING", (0,-1),(-1,-1),  14),
            ("BACKGROUND",    (0,0), (-1,-1), ALTROW),
            ("LINEBEFORE",    (0,0), (0,-1),  3, NAVY),
        ]))
        elements.append(exec_box)
        elements.append(Spacer(1, 22))

        # ════════════════════════════════════════════════════════════
        # SECTION 3 — KPI SCORECARD
        # ════════════════════════════════════════════════════════════
        CW = COL_W / 4
        kpi_labels = [
            Paragraph("TOTAL LEDGER SALES",  LABEL),
            Paragraph("EVIDENCE VERIFIED",   LABEL),
            Paragraph("NET VARIANCE",         LABEL),
            Paragraph("SYSTEM INTEGRITY",     LABEL),
        ]
        kpi_values = [
            Paragraph(f"<font color='#0f172a'>LKR {fmt_big(total_ledger)}</font>",    VALUE),
            Paragraph(f"<font color='#16a34a'>LKR {fmt_big(total_evid)}</font>",     VALUE),
            Paragraph(f"<font color='#{hx(var_color)}'>LKR {fmt_big(net_var)}</font>", VALUE),
            Paragraph(f"<font color='#{hx(int_color)}'>{integrity:.1f}%</font>",       VALUE),
        ]
        kpi_t = Table([kpi_labels, kpi_values], colWidths=[CW, CW, CW, CW])
        kpi_t.setStyle(TableStyle([
            ("LEFTPADDING",   (0,0), (-1,-1), 14),
            ("RIGHTPADDING",  (0,0), (-1,-1), 14),
            ("TOPPADDING",    (0,0), (-1, 0), 14),
            ("BOTTOMPADDING", (0,0), (-1, 0),  6),
            ("TOPPADDING",    (0,1), (-1, 1),   4),
            ("BOTTOMPADDING", (0,1), (-1, 1),  16),
            ("BOX",           (0,0), (-1,-1), 0.5, BORDER),
            ("LINEBETWEEN",   (0,0), (-1,-1), 0.5, BORDER),
            ("FONTSIZE",      (0,1), (-1, 1),    16),
        ]))
        elements.append(kpi_t)
        elements.append(Spacer(1, 14))

        # Net Realized Sales Audit Summary Box
        total_cancels_pdf = data.get("totalCancelDeductions", sum(b.get("cancel_total", 0) for b in branches))
        gross_ledger_pdf  = data.get("totalGrossLedger", total_ledger + total_cancels_pdf)
        
        net_sales_box = Table([
            [
                Paragraph("<b>1. GROSS LEDGER SALES</b><br/><font size=12 color='#0F172A'><b>" + fmt(gross_ledger_pdf) + " LKR</b></font>", TD),
                Paragraph("<b>2. CANCEL DEDUCTIONS</b><br/><font size=12 color='#DC2626'><b>" + fmt(total_cancels_pdf) + " LKR</b></font>", TD),
                Paragraph("<b>3. ACTUAL NET REALIZED SALES</b><br/><font size=13 color='#16A34A'><b>" + fmt(total_ledger) + " LKR</b></font>", TD_B),
            ]
        ], colWidths=[COL_W * 0.33, COL_W * 0.33, COL_W * 0.34])
        net_sales_box.setStyle(TableStyle([
            ("BACKGROUND", (0,0), (-1,-1), ALTROW),
            ("BACKGROUND", (2,0), (2,0), colors.HexColor("#F0FDF4")),
            ("BOX", (0,0), (-1,-1), 0.5, BORDER),
            ("LINEAFTER", (0,0), (1,0), 0.5, BORDER),
            ("LEFTPADDING", (0,0), (-1,-1), 8),
            ("RIGHTPADDING", (0,0), (-1,-1), 8),
            ("TOPPADDING", (0,0), (-1,-1), 8),
            ("BOTTOMPADDING", (0,0), (-1,-1), 8),
        ]))
        elements.append(net_sales_box)
        elements.append(Spacer(1, 24))

        # ════════════════════════════════════════════════════════════
        # SECTION 4 — BRANCH DETAIL
        # ════════════════════════════════════════════════════════════
        for branch in branches:
            b_name = str(branch.get("sbu", "")).upper()
            b_exp  = branch.get("expected_total", 0)
            b_var  = branch.get("variance", 0)
            b_int  = branch.get("integrity_pct")
            b_msg  = branch.get("status_msg")
            b_ok   = abs(b_var) < 0.01 and not b_msg

            b_var_color = GREY if abs(b_var) < 0.01 else (RED if b_var < 0 else GREEN)
            b_int_color = GREY if b_int is None else (GREEN if b_int >= 99.9 else (AMBER if b_int >= 80 else RED))
            int_str     = f"{b_int:.1f}%" if b_int is not None else "N/A"
            stat_color  = GREEN if b_ok else RED
            stat_label  = "RECONCILED" if b_ok else "DISCREPANCY"

            # Branch heading row
            b_left = Table(
                [[Paragraph("BRANCH AUDIT", LABEL)],
                 [Paragraph(b_name, S("BN", fontSize=13, fontName="Helvetica-Bold", textColor=NAVY, leading=16))]],
                colWidths=[COL_W * 0.5]
            )
            b_left.setStyle(TableStyle([("LEFTPADDING", (0,0), (-1,-1), 0), ("BOTTOMPADDING", (0,0), (-1,-1), 2)]))

            b_right_labels = [Paragraph("LEDGER", LABEL), Paragraph("VARIANCE", LABEL), Paragraph("INTEGRITY", LABEL), Paragraph("STATUS", LABEL)]
            b_right_values = [
                Paragraph(f"LKR {fmt(b_exp)}", S("BV", fontSize=9, fontName="Helvetica-Bold", textColor=SLATE, leading=12, alignment=2)),
                Paragraph(f"<font color='#{hx(b_var_color)}'>{fmt(b_var)}</font>", S("BV2", fontSize=9, fontName="Helvetica-Bold", leading=12, alignment=2)),
                Paragraph(f"<font color='#{hx(b_int_color)}'>{int_str}</font>", S("BV3", fontSize=9, fontName="Helvetica-Bold", leading=12, alignment=2)),
                Paragraph(f"<font color='#{hx(stat_color)}'>{stat_label}</font>", S("BV4", fontSize=9, fontName="Helvetica-Bold", leading=12, alignment=2)),
            ]
            b_right = Table([b_right_labels, b_right_values], colWidths=[COL_W * 0.125] * 4)
            b_right.setStyle(TableStyle([("ALIGN", (0,0), (-1,-1), "RIGHT"), ("BOTTOMPADDING", (0,0), (-1,-1), 2)]))

            b_hdr = Table([[b_left, b_right]], colWidths=[COL_W * 0.5, COL_W * 0.5])
            b_hdr.setStyle(TableStyle([
                ("VALIGN",       (0,0), (-1,-1), "BOTTOM"),
                ("LEFTPADDING",  (0,0), (0,0),   0),
                ("RIGHTPADDING", (1,0), (1,0),   0),
                ("LINEBELOW",    (0,0), (-1,-1), 1.5, NAVY),
                ("BOTTOMPADDING",(0,0), (-1,-1), 8),
            ]))
            elements.append(b_hdr)
            elements.append(Spacer(1, 10))

            if b_msg:
                # No data submitted notice
                notice = Table(
                    [[Paragraph(f"No payment allocation data was submitted by {b_name.title()} for this fiscal date.", S("NT", fontSize=9, fontName="Helvetica-Oblique", textColor=RED, leading=13))]],
                    colWidths=[COL_W - 30]
                )
                notice.setStyle(TableStyle([
                    ("LEFTPADDING",   (0,0), (-1,-1), 14),
                    ("RIGHTPADDING",  (0,0), (-1,-1), 14),
                    ("TOPPADDING",    (0,0), (-1,-1), 10),
                    ("BOTTOMPADDING", (0,0), (-1,-1), 10),
                    ("BACKGROUND",    (0,0), (-1,-1), colors.HexColor("#FEF2F2")),
                    ("LINEBEFORE",    (0,0), (0,-1), 3, RED),
                ]))
                elements.append(notice)
            else:
                # Payment breakdown table
                breakdown = branch.get("breakdown", [])
                if breakdown:
                    tdata = [[
                        Paragraph("PAYMENT CHANNEL", TH),
                        Paragraph("LEDGER (TRUTH)", TH),
                        Paragraph("EVIDENCE (OCR)", TH),
                        Paragraph("VARIANCE", TH),
                        Paragraph("AUDIT LOGIC", TH),
                    ]]
                    for pm in breakdown:
                        logic = pm.get("audit_logic", "BALANCED")
                        lc    = GREEN if logic == "BALANCED" else (AMBER if logic == "EXCESS EVIDENCE" else RED)
                        pm_v  = pm.get("variance", 0)
                        pm_vc = GREY if abs(pm_v) < 0.01 else (RED if pm_v < 0 else GREEN)
                        tdata.append([
                            Paragraph(pm.get("label",""), TD_B),
                            Paragraph(f"{pm.get('sales',0):,.2f}", TD),
                            Paragraph(f"{pm.get('scans',0):,.2f}", TD),
                            Paragraph(f"<font color='#{hx(pm_vc)}'>{fmt(pm_v)}</font>", TD),
                            Paragraph(f"<font color='#{hx(lc)}'>{logic}</font>", TD_B),
                        ])
                        
                    sp_breakdown = branch.get("spareparts_breakdown", [])
                    if sp_breakdown:
                        # Sub-header for spareparts
                        tdata.append([
                            Paragraph("⊕ SPAREPARTS DIVISION", S("SPH", fontSize=8, fontName="Helvetica-Bold", textColor=GREEN, leading=10)),
                            "", "", "", ""
                        ])
                        for pm in sp_breakdown:
                            logic = pm.get("audit_logic", "BALANCED")
                            lc    = GREEN if logic == "BALANCED" else (AMBER if logic == "EXCESS EVIDENCE" else RED)
                            pm_v  = pm.get("variance", 0)
                            pm_vc = GREY if abs(pm_v) < 0.01 else (RED if pm_v < 0 else GREEN)
                            # Slightly indent or color differently for SP rows
                            tdata.append([
                                Paragraph(f"  {pm.get('label','')}", S("SP_TD_B", fontSize=9, fontName="Helvetica-Bold", textColor=colors.HexColor("#4B7C5E"), leading=11)),
                                Paragraph(f"{pm.get('sales',0):,.2f}", S("SP_TD", fontSize=9, fontName="Courier", textColor=colors.HexColor("#374151"), leading=11, alignment=2)),
                                Paragraph(f"{pm.get('scans',0):,.2f}", S("SP_TD", fontSize=9, fontName="Courier", textColor=colors.HexColor("#374151"), leading=11, alignment=2)),
                                Paragraph(f"<font color='#{hx(pm_vc)}'>{fmt(pm_v)}</font>", S("SP_TD", fontSize=9, fontName="Courier-Bold", leading=11, alignment=2)),
                                Paragraph(f"<font color='#{hx(lc)}'>{logic}</font>", S("SP_TD_B", fontSize=8, fontName="Helvetica-Bold", leading=11, alignment=1)),
                            ])

                    cws = [COL_W*0.22, COL_W*0.2, COL_W*0.2, COL_W*0.18, COL_W*0.2]
                    dt  = Table(tdata, colWidths=cws)
                    ts  = [
                        ("BACKGROUND",    (0,0), (-1, 0),  NAVY),
                        ("ALIGN",         (1,0), (-1,-1),  "RIGHT"),
                        ("LEFTPADDING",   (0,0), (-1,-1),  8),
                        ("RIGHTPADDING",  (0,0), (-1,-1),  8),
                        ("TOPPADDING",    (0,0), (-1,-1),  8),
                        ("BOTTOMPADDING", (0,0), (-1,-1),  8),
                        ("LINEBELOW",     (0,0), (-1,-1),  0.5, BORDER),
                    ]
                    for i in range(1, len(tdata)):
                        if i % 2 == 0:
                            ts.append(("BACKGROUND", (0,i), (-1,i), ALTROW))
                    dt.setStyle(TableStyle(ts))
                    elements.append(dt)

            elements.append(Spacer(1, 24))

        # Canceled Invoices Audit Registry Section in PDF
        elements.append(Paragraph("<b>CANCELED INVOICES AUDIT REGISTRY</b>", S("CH", fontSize=10, fontName="Helvetica-Bold", textColor=NAVY, leading=14)))
        elements.append(Spacer(1, 8))
        
        has_pdf_cancels = False
        for branch in branches:
            cancels = branch.get("cancel_invoices", [])
            b_name  = str(branch.get("sbu", "")).upper()
            c_tot   = branch.get("cancel_total", sum(c.get("amount",0) for c in cancels))
            if not cancels:
                continue
            has_pdf_cancels = True
            
            b_c_hdr = Table([[
                Paragraph(f"<b>{b_name}</b>", TD_B),
                Paragraph(f"{len(cancels)} Invoice(s)", TD),
                Paragraph(f"<b>{fmt(c_tot)}</b>", TD_B)
            ]], colWidths=[COL_W*0.4, COL_W*0.3, COL_W*0.3])
            b_c_hdr.setStyle(TableStyle([("BACKGROUND", (0,0), (-1,-1), ALTROW), ("LINEBELOW", (0,0), (-1,-1), 1, BORDER), ("PADDING", (0,0), (-1,-1), 6)]))
            elements.append(b_c_hdr)
            
            c_tdata = [[
                Paragraph("INVOICE NO", TH),
                Paragraph("CANCEL AMOUNT", TH),
                Paragraph("AUDIT LOGIC", TH),
                Paragraph("EVIDENCES", TH)
            ]]
            for c in cancels:
                st = c.get("status", "MISSING")
                st_c = GREEN if st == "VERIFIED" else RED
                c_tdata.append([
                    Paragraph(c.get("invoice_id", "N/A"), TD_B),
                    Paragraph(fmt(c.get("amount", 0)), TD),
                    Paragraph(f"<font color='#{hx(st_c)}'><b>{st}</b></font>", TD_B),
                    Paragraph("2 Slips Uploaded" if st == "VERIFIED" else "No Slips Uploaded", TD)
                ])
            
            c_tbl = Table(c_tdata, colWidths=[COL_W*0.3, COL_W*0.25, COL_W*0.2, COL_W*0.25])
            c_tbl.setStyle(TableStyle([
                ("BACKGROUND", (0,0), (-1,0), NAVY),
                ("ALIGN", (1,0), (1,-1), "RIGHT"),
                ("ALIGN", (2,0), (-1,-1), "CENTER"),
                ("PADDING", (0,0), (-1,-1), 6),
                ("LINEBELOW", (0,0), (-1,-1), 0.5, BORDER)
            ]))
            elements.append(c_tbl)
            elements.append(Spacer(1, 12))
            
        if not has_pdf_cancels:
            elements.append(Paragraph("<font color='#16A34A'><b>&check; No canceled invoices recorded for this fiscal date.</b></font>", TD))
            elements.append(Spacer(1, 14))

        # ════════════════════════════════════════════════════════════
        # SECTION 5 — CERTIFICATION FOOTER
        # ════════════════════════════════════════════════════════════
        elements.append(HRFlowable(width=COL_W, thickness=1, color=BORDER, spaceAfter=14))
        elements.append(Paragraph(
            f"This report was automatically generated by the KTH ERP Audit System on {generated_at}.<br/>"
            f"Document Reference: {audit_id} &nbsp;|&nbsp; Classification: Confidential<br/>"
            f"Redistribution outside of the Board and Executive team is strictly prohibited.",
            CERT
        ))

        doc.build(elements)
        pdf_bytes = buffer.getvalue()
        buffer.close()
        return pdf_bytes

    def send_consolidated_audit_report(self, audit_data: Dict[str, Any]):
        if _demo_mode_on():
            print("[DEMO_MODE] e-mail sending disabled: send_consolidated_audit_report skipped.")
            return
        msg = MIMEMultipart("alternative")
        msg["From"] = f"KTH ERP Notifications <{self.sender_email}>"
        msg["To"] = self.owner_email
        msg["Cc"] = self.auditor_cc
        status_s = audit_data.get("status", "RECONCILED")
        net_vs   = audit_data.get("netVariance", 0)
        fiscal_s = audit_data.get("fiscalDate", "N/A")
        if status_s == "RECONCILED":
            subj = f"[RECONCILED] Daily Reconciliation: {fiscal_s} | All Branches Verified"
        else:
            subj = f"[BREACH DETECTED] Daily Reconciliation: {fiscal_s} | LKR ({abs(net_vs):,.0f}) Unreconciled"
        msg["Subject"] = subj

        text_content = f"""
        CONSOLIDATED DAILY SALES RECONCILIATION SUMMARY
        Business Day: {audit_data.get('fiscalDate')}
        Total Expected: LKR {audit_data.get('totalExpected'):,.2f}
        Total Verified: LKR {audit_data.get('totalVerified'):,.2f}
        Net Variance: LKR {audit_data.get('netVariance'):,.2f}
        Integrity: {audit_data.get('integrityPct'):.1f}%
        
        A detailed professional PDF report is attached to this email.
        """
        
        if audit_data.get('totalExpected', 0) == 0:
            html_content = self._generate_unsubmitted_html_template(audit_data)
        else:
            html_content = self._generate_consolidated_html_template(audit_data)
        
        msg.attach(MIMEText(text_content, "plain"))
        msg.attach(MIMEText(html_content, "html"))
        
        has_unsubmitted = any(b.get("status_msg") or b.get("status") == "NOT SUBMITTED" for b in audit_data.get("branches", []))
        
        if not has_unsubmitted:
            try:
                pdf_bytes = self._generate_consolidated_pdf_report(audit_data)
                attachment = MIMEApplication(pdf_bytes)
                attachment.add_header('Content-Disposition', 'attachment', filename=f"KTH_Consolidated_Audit_{audit_data.get('fiscalDate', 'Report')}.pdf")
                msg.attach(attachment)
            except Exception as pdf_err:
                print(f"⚠️ PDF Generation Failed: {str(pdf_err)}")
        else:
            print("ℹ️ Unsubmitted alert email: Skipping PDF report attachment per Business Requirement 1.")

        recipients = [self.owner_email, self.auditor_cc]

        try:
            server = smtplib.SMTP(self.smtp_server, self.smtp_port, timeout=30)
            server.starttls()
            server.login(self.smtp_user, self.smtp_pass)
            server.sendmail(self.sender_email, recipients, msg.as_string())
            server.quit()
            print(f"✅ Consolidated executive report for {audit_data.get('fiscalDate')} sent.")
            return True
        except Exception as e:
            print(f"❌ Transmission error: {str(e)}")
            raise e

    def _generate_unsubmitted_html_template(self, data: Dict[str, Any]) -> str:
        from datetime import datetime
        business_day = data.get("fiscalDate", "N/A")
        generated_at = datetime.now().strftime("%d %B %Y, %I:%M %p")

        html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>KTH Automation - Pending Submission</title></head>
<body style="margin:0;padding:30px 0;background:#F1F5F9;font-family:'Segoe UI',Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:6px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
  
  <div style="background:#0F172A;padding:24px 32px;border-bottom:3px solid #EE1C24;">
    <div style="font-size:22px;font-weight:900;color:#FFFFFF;letter-spacing:-0.03em;">KTH <span style="color:#94A3B8;font-weight:700;">AUTOMATION</span></div>
    <div style="font-size:9px;font-weight:800;color:#64748B;letter-spacing:0.12em;margin-top:3px;">CORPORATE AUDIT DIVISION</div>
  </div>

  <div style="padding:40px 32px;">
    <div style="background:#FFF1F2;border-left:4px solid #E11D48;padding:20px;border-radius:4px;margin-bottom:30px;">
      <h2 style="margin:0 0 10px 0;font-size:16px;font-weight:900;color:#BE123C;letter-spacing:0.05em;text-transform:uppercase;">Notice: Pending Sales Submission</h2>
      <p style="margin:0;font-size:14px;color:#881337;line-height:1.6;">
        The daily sales allocation and reconciliation task for <strong>{business_day}</strong> has not been started or completed by the branch users. No sales figures or evidences have been submitted to the ledger.
      </p>
    </div>

    <div style="font-size:13px;color:#334155;line-height:1.6;">
      <p style="margin:0 0 15px 0;">Please follow up with the respective branch managers to ensure the daily sales figures are entered and submitted to the automated audit system.</p>
      <p style="margin:0;">The automated system will remain on standby until data is successfully transmitted.</p>
    </div>
  </div>

  <div style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:20px 32px;text-align:center;">
    <div style="font-size:9px;font-weight:700;color:#94A3B8;letter-spacing:0.08em;line-height:1.8;">
      Generated: {generated_at}<br>
      KTH ERP Automated Notification &nbsp;&bull;&nbsp; For Executive Distribution Only
    </div>
  </div>

</div>
</body>
</html>"""
        return html
