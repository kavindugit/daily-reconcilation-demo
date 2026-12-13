"""
image_preprocessor.py
=====================
Pillow-based preprocessing — fast in-memory normalization without OpenCV/libxcb dependencies.
"""

import os
import io
import logging

logger = logging.getLogger(__name__)

ENABLED = os.getenv("PREPROCESS_ENABLED", "true").lower() == "true"


def _resize_pil(img, min_long_side: int = 900, max_long_side: int = 2048):
    from PIL import Image
    w, h = img.size
    longest = max(w, h)
    if longest > max_long_side:
        scale = max_long_side / longest
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    elif longest < min_long_side:
        scale = min(2.0, min_long_side / max(1, longest))
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    return img


def rotate_image_bytes(image_bytes: bytes, rotation_needed: str) -> bytes:
    """Apply explicit 90/180 orientation correction in-memory after EXIF normalization (<15ms)."""
    rot = str(rotation_needed or "").strip().upper()
    if rot in ("", "NONE"):
        return image_bytes
    try:
        from PIL import Image, ImageOps
        img = Image.open(io.BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
        if rot in ("ROTATE_90_CW", "CW_90", "90_CW", "90"):
            img = img.transpose(Image.Transpose.ROTATE_270)
        elif rot in ("ROTATE_90_CCW", "CCW_90", "90_CCW", "270"):
            img = img.transpose(Image.Transpose.ROTATE_90)
        elif rot in ("ROTATE_180", "180"):
            img = img.transpose(Image.Transpose.ROTATE_180)
        else:
            return image_bytes
        out = io.BytesIO()
        img.save(out, format="PNG", compress_level=3)
        return out.getvalue()
    except Exception as e:
        logger.error(f"Rotation failed ({rotation_needed}), using original: {e}")
        return image_bytes


def crop_header_high_contrast(image_bytes: bytes, top_fraction: float = 0.38) -> bytes:
    """Crop the top invoice header region and boost dot-matrix contrast cleanly for invoice_number recovery."""
    try:
        from PIL import Image, ImageEnhance, ImageOps
        img = Image.open(io.BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img).convert("L")
        w, h = img.size
        crop_h = max(120, int(h * top_fraction))
        header = img.crop((0, 0, w, crop_h))
        if header.width < 1600:
            scale = min(2.5, 1600.0 / max(1, header.width))
            header = header.resize((int(header.width * scale), int(header.height * scale)), Image.LANCZOS)
        header = ImageOps.autocontrast(header, cutoff=2)
        header = ImageEnhance.Brightness(header).enhance(0.92)
        header = ImageEnhance.Contrast(header).enhance(1.55)
        header = ImageEnhance.Sharpness(header).enhance(1.3)
        out = io.BytesIO()
        header.save(out, format="PNG", compress_level=3)
        return out.getvalue()
    except Exception as e:
        logger.error(f"Header crop preprocessing failed: {e}")
        return image_bytes


def preprocess_invoice_image(image_bytes: bytes) -> bytes:
    """Standard preprocessing: EXIF orientation normalization + safe bounding resize + mild contrast."""
    if not ENABLED:
        return image_bytes
    try:
        from PIL import Image, ImageEnhance, ImageOps
        img = Image.open(io.BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
        img = _resize_pil(img, min_long_side=900, max_long_side=2048)
        # Keep contrast boost mild so diagonal watermarks, creases, and pen ticks aren't amplified
        img = ImageEnhance.Contrast(img).enhance(1.12)
        out = io.BytesIO()
        # compress_level=3 gives identical lossless PNG much faster than optimize=True
        img.save(out, format="PNG", compress_level=3)
        return out.getvalue()
    except Exception as e:
        logger.error(f"Preprocessing failed, using original: {e}")
        return image_bytes


def preprocess_invoice_image_suppress_background(image_bytes: bytes) -> bytes:
    """Soft watermark suppression for noisy docs: EXIF fix + grayscale + gentle background whitening."""
    if not ENABLED:
        return image_bytes
    try:
        from PIL import Image, ImageOps
        import numpy as np

        img = Image.open(io.BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img).convert("L")
        img = _resize_pil(img, min_long_side=1200, max_long_side=2048)

        # Stretch histogram softly (preserving pale dot-matrix ink while lifting light paper/watermarks)
        arr = np.array(img, dtype=np.float32)
        p3 = float(np.percentile(arr, 3))
        p95 = float(np.percentile(arr, 95))
        if p95 > p3:
            arr = (arr - p3) / (p95 - p3) * 255.0
        # Soft-lift background (> 200 -> 255) without hard-thresholding darker ink digits
        arr = np.where(arr > 200.0, 255.0, arr * 0.92)
        arr = np.clip(arr, 0, 255).astype(np.uint8)
        img = Image.fromarray(arr)
        out = io.BytesIO()
        img.save(out, format="PNG", compress_level=3)
        return out.getvalue()
    except Exception as e:
        logger.error(f"Background suppression failed, using original: {e}")
        return image_bytes
