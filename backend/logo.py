"""Decodes and checks the seller's logo."""

import base64
import binascii
import io
import re

from PIL import Image, ImageOps

MAX_BYTES = 1024 * 1024
MAX_SIDE = 4000
MAX_PIXELS = 12_000_000
# Plenty for the printed size; a larger image only makes every PDF heavier.
PRINT_SIZE = (540, 240)

_DATA_URL = re.compile(r"data:image/(png|jpeg);base64,([A-Za-z0-9+/=]+)")


class LogoError(ValueError):
    """The message is safe to show to the user."""


def load_logo(data_url: str) -> Image.Image:
    match = _DATA_URL.fullmatch(data_url)
    if not match:
        raise LogoError("The logo must be a PNG or JPEG image.")
    kind, payload = match.groups()
    if len(payload) > MAX_BYTES * 4 // 3 + 4:
        raise LogoError("The logo must be 1 MB or smaller.")
    try:
        raw = base64.b64decode(payload, validate=True)
    except binascii.Error:
        raise LogoError("The logo could not be read.") from None
    if len(raw) > MAX_BYTES:
        raise LogoError("The logo must be 1 MB or smaller.")

    try:
        # Opening reads only the header, so size limits apply before any pixels are decoded.
        with Image.open(io.BytesIO(raw), formats=[kind.upper()]) as image:
            width, height = image.size
            if max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
                raise LogoError(f"The logo must be at most {MAX_SIDE} pixels wide or tall and 12 megapixels.")
            image.verify()
        with Image.open(io.BytesIO(raw), formats=[kind.upper()]) as image:
            logo = ImageOps.exif_transpose(image)
            has_alpha = "A" in logo.getbands() or "transparency" in logo.info
            logo = logo.convert("RGBA" if has_alpha else "RGB")
            logo.thumbnail(PRINT_SIZE, Image.Resampling.LANCZOS)
            return logo
    except LogoError:
        raise
    except Exception:  # Pillow raises many types for damaged files; all mean the same to the user.
        raise LogoError("The logo could not be read. Save it again as PNG or JPEG.") from None
