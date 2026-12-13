import os
from datetime import datetime, timezone
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from app.config import BASE_UPLOADS_DIR
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from typing import List, Dict

def generate_transfer_receipt(transaction_id: str, sender_date: str, receiver_date: str, transfers: List[Dict[str, float]], is_sender: bool):
    """
    Generates a professional tabular PDF receipt for a surplus transfer and returns the relative URL.
    transfers: [{'method': 'cash', 'amount': 5000}, ...]
    """
    uploads_dir = BASE_UPLOADS_DIR / "reconciliation_slips"
    os.makedirs(uploads_dir, exist_ok=True)
    
    direction = "OUT" if is_sender else "IN"
    filename = f"transfer_{direction}_{transaction_id}.pdf"
    file_path = os.path.join(uploads_dir, filename)
    
    doc = SimpleDocTemplate(file_path, pagesize=letter, rightMargin=50, leftMargin=50, topMargin=50, bottomMargin=50)
    elements = []
    styles = getSampleStyleSheet()
    
    # Custom styles
    title_style = ParagraphStyle('TitleStyle', parent=styles['Heading1'], fontSize=18, spaceAfter=10, textColor=colors.darkblue)
    subtitle_style = ParagraphStyle('SubTitleStyle', parent=styles['Normal'], fontSize=10, spaceAfter=20, textColor=colors.gray)
    
    # Header
    elements.append(Paragraph("<b>KTH ERP - Internal Transfer Voucher</b>", title_style))
    
    if is_sender:
        type_str = "<font color='red'><b>TRANSFER OUT (SURPLUS DEDUCTION)</b></font>"
    else:
        type_str = "<font color='green'><b>TRANSFER IN (SHORTAGE RESOLUTION)</b></font>"
        
    elements.append(Paragraph(type_str, styles['Heading2']))
    elements.append(Spacer(1, 10))
    
    # Transaction Metadata Table
    meta_data = [
        ["Transaction ID:", transaction_id],
        ["Generated At:", datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')],
        ["From Date:", sender_date],
        ["To Date:", receiver_date]
    ]
    meta_table = Table(meta_data, colWidths=[150, 300])
    meta_table.setStyle(TableStyle([
        ('FONTNAME', (0, 0), (0, -1), 'Helvetica-Bold'),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))
    elements.append(meta_table)
    elements.append(Spacer(1, 20))
    
    # Items Table
    table_data = [["Payment Method", "Amount (LKR)"]]
    total_amount = 0.0
    for t in transfers:
        table_data.append([t['method'].upper(), f"{t['amount']:,.2f}"])
        total_amount += t['amount']
        
    table_data.append(["TOTAL", f"{total_amount:,.2f}"])
    
    item_table = Table(table_data, colWidths=[300, 150])
    item_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#2C3E50")),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.whitesmoke),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 12),
        ('BOTTOMPADDING', (0, 0), (-1, 0), 12),
        ('BACKGROUND', (0, 1), (-1, -1), colors.whitesmoke),
        ('GRID', (0, 0), (-1, -1), 1, colors.black),
        ('ALIGN', (1, 1), (1, -1), 'RIGHT'),
        ('FONTNAME', (0, -1), (-1, -1), 'Helvetica-Bold'), # Bold total row
        ('BACKGROUND', (0, -1), (-1, -1), colors.lightgrey), # Grey total row
    ]))
    elements.append(item_table)
    elements.append(Spacer(1, 40))
    
    # Signature Block
    sig_data = [
        ["_________________________", "_________________________"],
        ["Prepared By", "Authorized By"]
    ]
    sig_table = Table(sig_data, colWidths=[225, 225])
    sig_table.setStyle(TableStyle([
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('FONTNAME', (0, 1), (-1, 1), 'Helvetica-Oblique'),
        ('TEXTCOLOR', (0, 1), (-1, 1), colors.gray),
    ]))
    elements.append(sig_table)
    
    elements.append(Spacer(1, 20))
    elements.append(Paragraph("<i>This is an automatically generated system receipt for reconciliation audit purposes.</i>", subtitle_style))
    
    doc.build(elements)
    
    return f"/uploads/reconciliation_slips/{filename}", filename
