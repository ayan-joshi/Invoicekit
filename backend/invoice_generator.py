"""
Draws GST documents as A4 PDFs (CGST Rules 46, 49 and 53).

Every amount is printed as given; nothing is computed here except sums per HSN code.
"""

import io
import math
import time
from contextvars import ContextVar
from collections import Counter
from dataclasses import dataclass

from PIL import Image
from reportlab import rl_config
from reportlab.lib.colors import Color, HexColor, white
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    BaseDocTemplate, Flowable, Frame, KeepTogether, NextPageTemplate, PageBreak, PageTemplate,
    Paragraph as _Paragraph, Spacer, Table,
)

from fonts import BOLD, REGULAR, clean, markup
from formatting import (
    amount_in_words, format_amount, format_date, format_money, format_quantity, format_rate,
)
from models import InvoiceDoc, Line, Party
from states import OUTSIDE_INDIA, UTGST_CODES, state_label
from upi import QrCode, upi_uri

# Binary streams: ASCII encoding is slow and makes files a quarter larger.
rl_config.useA85 = 0

PAGE_W, PAGE_H = A4
MARGIN = 40
CONTENT_W = PAGE_W - 2 * MARGIN
FOOTER_Y = 26
FRAME_BOTTOM = FOOTER_Y + 20
FRAME_H = PAGE_H - FRAME_BOTTOM - 34

INK = HexColor("#16181d")
MUTED = HexColor("#666c78")
RULE = HexColor("#dfe2e7")
PANEL = HexColor("#f6f7f9")


class DeadlineExceeded(Exception):
    """Rendering took longer than the request is allowed."""


_deadline: ContextVar[float] = ContextVar("deadline", default=math.inf)


def _check_time() -> None:
    if time.monotonic() > _deadline.get():
        raise DeadlineExceeded


class Paragraph(_Paragraph):
    """Checks the time whenever text is parsed or laid out, which is where rendering spends it."""

    def __init__(self, *args, **kwargs):
        _check_time()
        super().__init__(*args, **kwargs)

    def wrap(self, *args):
        _check_time()
        return super().wrap(*args)


class RenderError(Exception):
    """Drawing failed. `label` names the document without giving customer details."""

    def __init__(self, label: str):
        super().__init__(f"Could not create the PDF for {label}.")


def document_label(doc: InvoiceDoc, position: int) -> str:
    return clean(doc.number) if doc.number else f"the draft at position {position}"


# --- colours and text ------------------------------------------------------


def _contrast_with_white(color: Color) -> float:
    def channel(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    luminance = 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue)
    return 1.05 / (luminance + 0.05)


@dataclass(frozen=True)
class Theme:
    accent: Color
    on_accent: Color
    """Text on an accent background."""
    accent_text: Color
    """Accent-coloured text on white, or ink when the accent is too light to read."""

    @classmethod
    def from_hex(cls, value: str) -> "Theme":
        accent = HexColor(value)
        contrast = _contrast_with_white(accent)
        # Contrast with white times contrast with black is always 21.
        return cls(accent, white if contrast * contrast >= 21 else INK, accent if contrast >= 4.5 else INK)


def _style(size: float, color: Color = INK, *, bold: bool = False, right: bool = False) -> ParagraphStyle:
    return ParagraphStyle(
        f"{size}-{color}-{bold}-{right}", fontName=BOLD if bold else REGULAR, fontSize=size,
        leading=round(size * 1.42, 1), textColor=color, alignment=TA_RIGHT if right else 0,
    )


BODY = _style(8)
BODY_RIGHT = _style(8, right=True)
STRONG = _style(8, bold=True)
STRONG_RIGHT = _style(8, bold=True, right=True)
NAME = _style(9.5, bold=True)
SELLER_NAME = _style(12.5, bold=True)
LABEL = _style(7, MUTED)
LABEL_RIGHT = _style(7, MUTED, right=True)
SMALL = _style(7.2, MUTED)


def _p(text: str, style: ParagraphStyle = BODY, *, multiline: bool = False) -> Paragraph:
    return Paragraph(markup(text, multiline=multiline), style)


def _labelled(label: str, value: str, style: ParagraphStyle = BODY) -> Paragraph:
    """'Label value' with a muted label. `value` is user text."""
    return Paragraph(f'<font name="{REGULAR}" color="{_hex(MUTED)}">{label}</font> {markup(value)}', style)


def _section(title: str, text: str) -> Paragraph:
    """A titled block of free text that may run over several pages."""
    head = f'<font size="7" color="{_hex(MUTED)}">{title}</font>'
    return Paragraph(f"{head}<br/>{markup(text, multiline=True)}", BODY)


def _hex(color: Color) -> str:
    return "#" + color.hexval()[2:]


class _Table(Table):
    """Breaks between rows, and inside a row only when that row is taller than a page."""

    def split(self, availWidth, availHeight):
        self.splitInRow = 0
        parts = super().split(availWidth, availHeight)
        if not parts and sum(self._rowHeights[: self.repeatRows + 1]) > FRAME_H:
            self.splitInRow = 1
            parts = super().split(availWidth, availHeight)
        return parts


def _table(rows: list, widths: list[float], commands: list = (), **kwargs) -> Table:
    base = [
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]
    return _Table(rows, colWidths=widths, style=[*base, *commands], hAlign="LEFT", **kwargs)


# --- legal wording ---------------------------------------------------------


def _is_bill_of_supply(doc: InvoiceDoc) -> bool:
    return doc.type == "invoice" and doc.supply_type != "export" and all(l.rate_bp == 0 for l in doc.lines)


def _title(doc: InvoiceDoc) -> str:
    if _is_bill_of_supply(doc):
        return "BILL OF SUPPLY"
    return {"invoice": "TAX INVOICE", "credit_note": "CREDIT NOTE", "quote": "QUOTATION"}[doc.type]


def _state_tax_name(doc: InvoiceDoc) -> str:
    return "UTGST" if doc.place_of_supply in UTGST_CODES else "SGST"


def _export_declaration(doc: InvoiceDoc) -> str | None:
    if doc.type != "invoice" or doc.supply_type != "export":
        return None
    if doc.seller.lut_number and not doc.totals.igst:
        return (
            "SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF "
            f"INTEGRATED TAX. LUT no.: {doc.seller.lut_number}"
        )
    return "SUPPLY MEANT FOR EXPORT ON PAYMENT OF INTEGRATED TAX"


# --- blocks ----------------------------------------------------------------


class _Logo(Flowable):
    MAX_W, MAX_H = 140, 50

    def __init__(self, image: ImageReader):
        super().__init__()
        w, h = image.getSize()
        scale = min(self.MAX_W / w, self.MAX_H / h)
        self.width, self.height = w * scale, h * scale
        self._image = image

    def wrap(self, *_):
        return self.width, self.height

    def draw(self):
        self.canv.drawImage(self._image, 0, 0, self.width, self.height, mask="auto")


def _header(doc: InvoiceDoc, theme: Theme, logo: ImageReader | None) -> Table:
    s = doc.seller
    left: list = [_Logo(logo), Spacer(1, 8)] if logo else []
    left.append(_p(s.name, SELLER_NAME))
    left.append(_p(s.address, multiline=True))
    if s.state_code:
        left.append(_labelled("State", state_label(s.state_code)))
    if s.gstin:
        left.append(_labelled("GSTIN", s.gstin, STRONG))
    contact = "  ·  ".join(v for v in (s.phone, s.email, s.website) if v)
    if contact:
        left.append(_p(contact))

    kind = {"invoice": "Invoice no.", "credit_note": "Credit note no.", "quote": "Quotation no."}[doc.type]
    meta = [(kind, doc.number or "Not issued"), ("Date", format_date(doc.date))]
    if doc.due_date:
        meta.append(("Valid until" if doc.type == "quote" else "Due date", format_date(doc.due_date)))
    if doc.order_ref:
        meta.append(("Order ref.", doc.order_ref))
    if doc.ref_number:
        meta.append(("Original invoice" if doc.type == "credit_note" else "Quotation ref.", doc.ref_number))
        if doc.ref_date:
            meta.append(("Original invoice date" if doc.type == "credit_note" else "Quotation date", format_date(doc.ref_date)))

    right_w = 215
    right: list = [Paragraph(_title(doc), _style(18, theme.accent_text, bold=True, right=True))]
    if doc.type == "invoice":
        right.append(_p("Original for recipient", LABEL_RIGHT))
    right += [
        Spacer(1, 9),
        _table(
            [[_p(k, LABEL), _p(v, STRONG_RIGHT)] for k, v in meta], [85, right_w - 85],
            [("BOTTOMPADDING", (0, 0), (-1, -1), 2.5), ("TOPPADDING", (0, 0), (0, -1), 1)],
        ),
    ]
    return _table([[left, "", right]], [CONTENT_W - right_w - 20, 20, right_w])


def _party(title: str, party: Party, *, export: bool) -> list:
    out: list = [_p(title, LABEL), _p(party.name or "-", NAME)]
    out += [_p(v) for v in (party.address1, party.address2, f"{party.city} {party.pincode}".strip()) if v]
    if party.state_code and party.state_code != OUTSIDE_INDIA:
        out.append(_p(state_label(party.state_code)))
    if party.country and (export or party.country.strip().lower() != "india"):
        out.append(_p(party.country))
    if party.gstin:
        out.append(_labelled("GSTIN", party.gstin, STRONG))
    out += [_p(v) for v in (party.phone, party.email) if v]
    return out


def _parties(doc: InvoiceDoc) -> Table:
    export = doc.supply_type == "export"
    cells = [_party("Bill to", doc.buyer, export=export)]
    if doc.ship_to:
        cells.append(_party("Ship to", doc.ship_to, export=export))

    details = [("Place of supply", state_label(doc.place_of_supply) if doc.place_of_supply else "Not set")]
    if doc.type == "invoice":
        details.append(("Tax payable on reverse charge", "No"))
    if doc.reason and doc.type == "credit_note":
        details.append(("Reason", doc.reason))
    if doc.type != "credit_note":
        details += [
            (k, v) for k, v in (("Shipped from", doc.seller.shipped_from), ("Transport", doc.seller.transport_mode)) if v
        ]
    supply: list = []
    for label, value in details:
        supply += [_p(label, LABEL), _p(value), Spacer(1, 3)]
    cells.append(supply)

    gap = 18
    width = (CONTENT_W - gap * (len(cells) - 1)) / len(cells)
    row: list = []
    widths: list[float] = []
    for i, cell in enumerate(cells):
        if i:
            row.append("")
            widths.append(gap)
        row.append(cell)
        widths.append(width)
    return _table([row], widths, [
        ("LINEABOVE", (0, 0), (-1, 0), 0.6, RULE), ("TOPPADDING", (0, 0), (-1, -1), 9),
    ])


def _grid_commands(size: float, first_number_column: int, fill: Color, text: Color) -> list:
    return [
        ("FONT", (0, 0), (-1, 0), BOLD, min(size, 7), min(size, 7) * 1.3),
        ("BACKGROUND", (0, 0), (-1, 0), fill),
        ("TEXTCOLOR", (0, 0), (-1, 0), text),
        ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
        ("FONT", (0, 1), (-1, -1), REGULAR, size, size * 1.42),
        ("TEXTCOLOR", (0, 1), (-1, -1), INK),
        ("ALIGN", (first_number_column, 0), (-1, -1), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LINEBELOW", (0, 0), (-1, -1), 0.5, RULE),
    ]


def _natural_width(column: list[str], size: float) -> float:
    """Width that fits a column of plain strings, header first."""
    head = max(stringWidth(part, BOLD, min(size, 7)) for part in column[0].split("\n"))
    longest = sorted(column[1:], key=len)[-20:]  # Digits are equally wide, so length decides.
    return max([head, *(stringWidth(v, REGULAR, size) for v in longest)]) + 11


def _shows_tax(doc: InvoiceDoc) -> bool:
    return doc.supply_type == "export" or any(l.rate_bp for l in doc.lines)


def _items(doc: InvoiceDoc, theme: Theme) -> Table:
    columns: list[list[str]] = [
        [f"Unit price\n({'incl.' if doc.prices_include_tax else 'excl.'} tax)", *(format_amount(l.unit_price) for l in doc.lines)]
    ]
    if any(l.discount for l in doc.lines):
        columns.append(["Discount", *(format_amount(l.discount) for l in doc.lines)])
    if _shows_tax(doc):
        columns.append(["Taxable\nvalue", *(format_amount(l.taxable) for l in doc.lines)])
        rate_head = "IGST\nrate" if doc.supply_type != "intra" else "GST\nrate"
        columns.append([rate_head, *(format_rate(l.rate_bp) for l in doc.lines)])
        columns.append(["Tax\namount", *(format_amount(l.tax) for l in doc.lines)])
        columns.append(["Total (₹)", *(format_amount(l.total) for l in doc.lines)])
    else:
        columns.append(["Value (₹)", *(format_amount(l.total) for l in doc.lines)])

    # Very large amounts get smaller type so the description keeps a readable width.
    fixed = [24, 0, 50, 48]
    for size in (7.6, 7, 6.4, 5.8, 5.2):
        widths = [_natural_width(c, size) for c in columns]
        item_w = CONTENT_W - sum(fixed) - sum(widths)
        if item_w >= 125:
            break
    fixed[1] = item_w

    item_style, cell_style, right_style = _style(size), _style(size), _style(size, right=True)
    rows: list = [["#", "Item", "HSN/SAC", "Qty", *(c[0] for c in columns)]]
    for i, line in enumerate(doc.lines):
        item = markup(line.description) or "-"
        if line.sku:
            item += f'<br/><font size="{size - 0.8}" color="{_hex(MUTED)}">SKU {markup(line.sku)}</font>'
        rows.append([
            str(i + 1), Paragraph(item, item_style), _p(line.hsn, cell_style),
            _p(f"{format_quantity(line.quantity)} {line.unit}", right_style), *(c[i + 1] for c in columns),
        ])
    commands = _grid_commands(size, 3, theme.accent, theme.on_accent)
    commands.append(("FONTNAME", (-1, 1), (-1, -1), BOLD))
    return _table(rows, fixed + widths, commands, repeatRows=1)


def _totals(doc: InvoiceDoc, theme: Theme, due: int | None, width: float) -> Table:
    t = doc.totals
    rows = [("Taxable value" if _shows_tax(doc) else "Value of supply", format_money(t.taxable))]
    if _shows_tax(doc):
        if doc.supply_type == "intra":
            rows += [("CGST", format_money(t.cgst)), (_state_tax_name(doc), format_money(t.sgst))]
        else:
            rows.append(("IGST", format_money(t.igst)))
    if t.round_off:
        rows.append(("Round off", format_money(t.round_off)))
    total_row = len(rows)
    rows.append(("Total", format_money(t.total)))
    if doc.is_payable and due is not None and due < t.total:
        rows.append(("Refund due" if due < 0 else "Balance due", format_money(abs(due))))

    # Shrink only for totals too long for the box.
    size = min(11.5, 11.5 * (width - 70) / stringWidth(rows[total_row][1], BOLD, 11.5))
    return _table(rows, [70, width - 70], [
        ("FONT", (0, 0), (-1, -1), REGULAR, 8, 11), ("TEXTCOLOR", (0, 0), (-1, -1), INK),
        ("TEXTCOLOR", (0, 0), (0, total_row - 1), MUTED),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (0, -1), 8), ("RIGHTPADDING", (1, 0), (1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("FONT", (0, total_row), (-1, -1), BOLD, 9, 13),
        ("FONT", (0, total_row), (-1, total_row), BOLD, size, 14),
        ("TEXTCOLOR", (1, total_row), (1, total_row), theme.accent_text),
        ("BACKGROUND", (0, total_row), (-1, total_row), PANEL),
        ("LINEABOVE", (0, total_row), (-1, total_row), 1, theme.accent),
        ("TOPPADDING", (0, total_row), (-1, total_row), 7), ("BOTTOMPADDING", (0, total_row), (-1, total_row), 8),
        ("TOPPADDING", (0, total_row + 1), (-1, -1), 6),
    ])


def _summary(doc: InvoiceDoc, theme: Theme, due: int | None) -> Table:
    """Words, payment details and totals side by side, kept together as a single row."""
    right_w = 205
    left_w = CONTENT_W - right_w - 22
    left: list = [_p("Amount in words", LABEL), _p(amount_in_words(doc.totals.total), STRONG)]

    payment: list = []
    if doc.seller.bank_details and doc.type != "credit_note":
        payment.append(_section("Bank details", doc.seller.bank_details))
    uri = upi_uri(doc, doc.totals.total if due is None else due)
    if uri:
        amount = doc.totals.total if due is None else due
        side = 74
        caption = [
            _p("Scan to pay by UPI", LABEL), _p(format_money(amount), STRONG), _p(doc.seller.upi_id, SMALL),
        ]
        qr = QrCode(uri, side)
        if payment:
            payment = [_table([[payment, "", [qr, Spacer(1, 3), *caption]]], [left_w - 126, 16, 110])]
        else:
            payment = [_table([[qr, "", caption]], [side, 12, left_w - side - 12], [("VALIGN", (2, 0), (2, 0), "MIDDLE")])]
    if payment:
        left += [Spacer(1, 10), *payment]
    return _table([[left, "", _totals(doc, theme, due, right_w)]], [left_w, 22, right_w])


def _tax_summary(doc: InvoiceDoc) -> Table:
    groups: dict[tuple[str, int], list[Line]] = {}
    for line in doc.lines:
        groups.setdefault((line.hsn, line.rate_bp), []).append(line)

    def total(lines: list[Line], field: str) -> str:
        return format_amount(sum(getattr(l, field) for l in lines))

    if doc.supply_type == "intra":
        head = ["HSN/SAC", "Taxable value", "CGST rate", "CGST", f"{_state_tax_name(doc)} rate", _state_tax_name(doc), "Total tax"]
        rows = [
            [clean(hsn) or "-", total(ls, "taxable"), format_rate(bp, half=True), total(ls, "cgst"),
             format_rate(bp, half=True), total(ls, "sgst"), total(ls, "tax")]
            for (hsn, bp), ls in groups.items()
        ]
        shares = (0.16, 0.18, 0.11, 0.15, 0.11, 0.15, 0.14)
    else:
        head = ["HSN/SAC", "Taxable value", "IGST rate", "IGST"]
        rows = [
            [clean(hsn) or "-", total(ls, "taxable"), format_rate(bp), total(ls, "igst")]
            for (hsn, bp), ls in groups.items()
        ]
        shares = (0.25, 0.3, 0.2, 0.25)
    commands = [
        *_grid_commands(7, 1, PANEL, MUTED),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]
    return _table([head, *rows], [CONTENT_W * s for s in shares], commands, repeatRows=1)


def _signature(doc: InvoiceDoc) -> KeepTogether:
    noun = {"invoice": "invoice", "credit_note": "credit note", "quote": "quotation"}[doc.type]
    if _is_bill_of_supply(doc):
        noun = "bill of supply"
    right_w = 205
    right = [
        _p(f"For {doc.seller.name}", STRONG_RIGHT), Spacer(1, 24), _p("Authorised signatory", LABEL_RIGHT),
    ]
    return KeepTogether([
        Spacer(1, 10),
        _table(
            [[_p(f"This is a computer-generated {noun}.", SMALL), right]], [CONTENT_W - right_w, right_w],
            [("VALIGN", (0, 0), (0, 0), "BOTTOM")],
        ),
    ])


def _story(doc: InvoiceDoc, theme: Theme, logo: ImageReader | None, due: int | None) -> list:
    story: list = [
        _header(doc, theme, logo), Spacer(1, 11), _parties(doc), Spacer(1, 11),
        _items(doc, theme), Spacer(1, 12), _summary(doc, theme, due),
    ]
    if _shows_tax(doc):
        story += [Spacer(1, 11), _tax_summary(doc)]
    declaration = _export_declaration(doc)
    if declaration:
        story += [Spacer(1, 10), _p(declaration, STRONG)]
    for title, text in (("Notes", doc.notes), ("Terms and conditions", doc.terms)):
        if text.strip():
            story += [Spacer(1, 10), _section(title, text)]
    story.append(_signature(doc))
    return story


# --- pages -----------------------------------------------------------------


def _fit(text: str, font: str, size: float, width: float) -> str:
    if stringWidth(text, font, size) <= width:
        return text
    while text and stringWidth(text + "…", font, size) > width:
        text = text[:-1]
    return text + "…"


class _Canvas(Canvas):
    """Holds pages back until the end, when each document's page count is known."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._held: list[dict] = []
        self.current: tuple[int, InvoiceDoc] | None = None

    def showPage(self):
        self._held.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        counts = Counter(page["current"][0] for page in self._held)
        seen: Counter = Counter()
        for page in self._held:
            self.__dict__.update(page)
            index, doc = self.current
            seen[index] += 1
            self._finish(doc, seen[index], counts[index])
            super().showPage()
        super().save()

    def _finish(self, doc: InvoiceDoc, page: int, pages: int) -> None:
        if doc.status in ("draft", "cancelled"):
            self.saveState()
            self.setFillColor(INK, alpha=0.07)
            self.setFont(BOLD, 104)
            self.translate(PAGE_W / 2, PAGE_H / 2)
            self.rotate(50)
            self.drawCentredString(0, -36, doc.status.upper())
            self.restoreState()
        self.setStrokeColor(RULE)
        self.setLineWidth(0.6)
        self.line(MARGIN, FOOTER_Y + 13, PAGE_W - MARGIN, FOOTER_Y + 13)
        self.setFillColor(MUTED)
        self.setFont(REGULAR, 7)
        name = f"{clean(doc.number or 'Draft')}  ·  {clean(doc.seller.name)}"
        self.drawString(MARGIN, FOOTER_Y, _fit(name, REGULAR, 7, CONTENT_W - 80))
        self.drawRightString(PAGE_W - MARGIN, FOOTER_Y, f"Page {page} of {pages}")


def build_pdf(
    documents: list[InvoiceDoc], accent_color: str, logo: Image.Image | None, balances: dict[str, int],
    deadline: float = math.inf,
) -> bytes:
    """
    One PDF with every document starting on a new page. Raises RenderError if any of them fails,
    and DeadlineExceeded when time.monotonic() passes `deadline`.
    """
    _deadline.set(deadline)
    theme = Theme.from_hex(accent_color)
    reader = ImageReader(logo) if logo else None
    current = 0

    def page_template(index: int, doc: InvoiceDoc) -> PageTemplate:
        def on_page(canvas: _Canvas, _template) -> None:
            nonlocal current
            _check_time()
            current = index
            canvas.current = (index, doc)
            canvas.setFillColor(theme.accent)
            canvas.rect(0, PAGE_H - 5, PAGE_W, 5, stroke=0, fill=1)

        frame = Frame(
            MARGIN, FRAME_BOTTOM, CONTENT_W, FRAME_H,
            leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
        )
        return PageTemplate(id=str(index), frames=[frame], onPage=on_page)

    try:
        story: list = []
        for current, doc in enumerate(documents):
            if current:
                story += [NextPageTemplate(str(current)), PageBreak()]
            story += _story(doc, theme, reader, balances.get(doc.id))

        only = documents[0] if len(documents) == 1 else None
        buffer = io.BytesIO()
        template = BaseDocTemplate(
            buffer, pagesize=A4, pageCompression=1,
            title=clean(only.number or "Draft") if only else "Documents",
            author=clean(only.seller.name) if only else "",
            pageTemplates=[page_template(i, d) for i, d in enumerate(documents)],
        )
        template.build(story, canvasmaker=_Canvas)
        return buffer.getvalue()
    except DeadlineExceeded:
        raise
    except Exception as error:
        raise RenderError(document_label(documents[current], current + 1)) from error
