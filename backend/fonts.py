"""Registers the bundled fonts and prepares user text for them. Importing fails if a font is unusable."""

import unicodedata
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

REGULAR = "NotoSans"
BOLD = "NotoSans-Bold"

_DIR = Path(__file__).parent / "fonts"


def _register() -> frozenset[int]:
    coverage = []
    for name, file in ((REGULAR, "NotoSans-Regular.ttf"), (BOLD, "NotoSans-Bold.ttf")):
        font = TTFont(name, str(_DIR / file))
        if ord("₹") not in font.face.charToGlyph:
            raise RuntimeError(f"{file} has no rupee sign")
        pdfmetrics.registerFont(font)
        coverage.append(frozenset(font.face.charToGlyph))
    pdfmetrics.registerFontFamily(REGULAR, normal=REGULAR, bold=BOLD, italic=REGULAR, boldItalic=BOLD)
    return coverage[0] & coverage[1]


_GLYPHS = _register()


def clean(text: str, *, multiline: bool = False) -> str:
    """Drops invisible characters and replaces those the fonts cannot draw with '?'."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\u2028", "\n").replace("\u2029", "\n")
    text = text.replace("\t", " ").strip()
    if not multiline:
        text = " ".join(text.split("\n"))
    if text.isascii() and text.replace("\n", "").isprintable():
        return text

    out = []
    for ch in unicodedata.normalize("NFC", text):
        if ch == "\n":
            out.append(ch)
        elif unicodedata.category(ch) in ("Cc", "Cf") or "\ufe00" <= ch <= "\ufe0f":
            continue
        else:
            out.append(ch if ord(ch) in _GLYPHS else "?")
    return "".join(out)


def markup(text: str, *, multiline: bool = False) -> str:
    """User text made safe for a ReportLab Paragraph."""
    return escape(clean(text, multiline=multiline)).replace("\n", "<br/>")
