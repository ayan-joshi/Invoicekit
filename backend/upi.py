"""UPI payment link and its QR code."""

from urllib.parse import quote

from reportlab.graphics.barcode.qrencoder import QRCode, QRErrorCorrectLevel
from reportlab.lib.colors import black
from reportlab.platypus import Flowable

from models import InvoiceDoc


def upi_uri(doc: InvoiceDoc, due: int) -> str | None:
    """The link to pay `due` paise, or None when the document should not ask for payment."""
    if not (doc.is_payable and doc.seller.upi_id and due > 0):
        return None
    params = {
        "pa": doc.seller.upi_id,
        "pn": doc.seller.name[:50],
        "am": f"{due // 100}.{due % 100:02d}",
        "cu": "INR",
        "tn": f"Invoice {doc.number}",
    }
    # "@" is legal in a query, and some UPI apps do not decode it in the payee address.
    return "upi://pay?" + "&".join(f"{k}={quote(v, safe='@')}" for k, v in params.items())


class QrCode(Flowable):
    """Draws runs of dark modules as rectangles in one path, which is smaller and faster than a widget."""

    def __init__(self, value: str, size: float):
        super().__init__()
        self.width = self.height = size
        code = QRCode(None, QRErrorCorrectLevel.M)
        code.addData(value)
        # make() would try all eight masks and keep the prettiest, which took longer than the rest
        # of the invoice. Every mask is valid: the one used is recorded in the code itself.
        code.version = code.calculate_version()
        code.makeImpl(False, 0)
        self._modules = code.modules

    def wrap(self, *_):
        return self.width, self.height

    def draw(self):
        count = len(self._modules)
        self.canv.setFillColor(black)
        self.canv.scale(self.width / count, self.height / count)
        # Written as PDF operators in whole module units: a path object formats some 500
        # rectangles as decimals, which is measurably slow.
        operators = []
        for y, row in enumerate(self._modules):
            x = 0
            while x < count:
                start = x
                while x < count and row[x]:
                    x += 1
                if x > start:
                    operators.append(f"{start} {count - y - 1} {x - start} 1 re")
                x += 1
        self.canv._code.append(" ".join(operators) + " f")
