"""Builds request payloads that add up, in the JSON shape the frontend sends."""

import base64
import io
import json

from PIL import Image
from pypdf import PdfReader

from models import InvoiceDoc

PARTY = {
    "name": "Asha Rao", "gstin": "", "email": "asha@example.com", "phone": "+91 98450 12345",
    "address1": "14, 3rd Cross, Indiranagar", "address2": "Near Metro Station", "city": "Bengaluru",
    "pincode": "560038", "stateCode": "29", "country": "India",
}
SELLER = {
    "name": "Marigold Home Pvt Ltd", "gstin": "29ABCDE1234F1Z5",
    "address": "2nd Floor, 88 Residency Road\nBengaluru 560025", "stateCode": "29",
    "email": "billing@marigold.example", "phone": "+91 80 4000 1234", "website": "marigold.example",
    "shippedFrom": "", "transportMode": "", "upiId": "marigold@okhdfcbank",
    "bankDetails": "HDFC Bank, Residency Road\nA/c 50200012345678\nIFSC HDFC0000123", "lutNumber": "",
}


def line(supply="intra", *, taxable=100_000, rate=1800, n=1, **over):
    if supply == "intra":
        half = taxable * rate // 20_000
        tax = {"cgst": half, "sgst": half, "igst": 0}
    else:
        tax = {"cgst": 0, "sgst": 0, "igst": taxable * rate // 10_000}
    return {
        "id": f"line-{n}", "description": f"Block-printed cotton cushion cover {n}", "sku": f"CUSH-{n:03d}",
        "hsn": "6304", "quantity": 2, "unit": "pcs", "unitPrice": taxable // 2, "discount": 0, "rateBp": rate,
        "taxable": taxable, **tax, "total": taxable + sum(tax.values()), **over,
    }


def totals(lines, round_off=0):
    t = {k: sum(l[k] for l in lines) for k in ("taxable", "cgst", "sgst", "igst")}
    t["tax"] = t["cgst"] + t["sgst"] + t["igst"]
    return {**t, "roundOff": round_off, "total": t["taxable"] + t["tax"] + round_off}


def make_doc(supply="intra", *, lines=None, round_off=0, seller=None, buyer=None, **over):
    place = {"intra": "29", "inter": "27", "export": "96"}[supply]
    lines = lines if lines is not None else [line(supply)]
    country = {"stateCode": place, "country": "United States" if supply == "export" else "India"}
    return {
        "id": "a1b2c3d4-0000-4000-8000-000000000001", "type": "invoice", "status": "issued",
        "number": "INV/26-27/001", "date": "2026-04-05", "dueDate": "2026-04-20",
        "seller": {**SELLER, **(seller or {})}, "buyer": {**PARTY, **country, **(buyer or {})}, "shipTo": None,
        "placeOfSupply": place, "supplyType": supply, "pricesIncludeTax": False, "lines": lines,
        "totals": totals(lines, round_off), "notes": "", "terms": "", "customerId": None, "sourceKey": None,
        "orderRef": None, "refId": None, "refNumber": None, "refDate": None, "reason": "",
        "createdAt": "2026-04-05T10:00:00.000Z", "updatedAt": "2026-04-05T10:00:00.000Z", **over,
    }


def make_credit_note(**over):
    return make_doc(**{
        "type": "credit_note", "number": "CN/26-27/001", "dueDate": None, "refId": "x",
        "refNumber": "INV/26-27/001", "refDate": "2026-04-01", "reason": "Item returned", **over,
    })


def make_draft(**over):
    return make_doc(**{"status": "draft", "number": None, **over})


def model(**over) -> InvoiceDoc:
    return InvoiceDoc.model_validate_json(json.dumps(make_doc(**over)))


def body(*docs, **over):
    return {"documents": list(docs) or [make_doc()], "format": "single", "logo": None,
            "accentColor": "#0f3460", "balances": {}, **over}


def image_url(fmt="PNG", size=(300, 100), mode="RGB", mime=None):
    buffer = io.BytesIO()
    Image.new(mode, size, "teal").save(buffer, fmt)
    return data_url(buffer.getvalue(), mime or fmt.lower())


def data_url(raw: bytes, kind="png"):
    return f"data:image/{kind};base64,{base64.b64encode(raw).decode()}"


def pages(content: bytes) -> list[str]:
    """Text of each page, with whitespace collapsed so line wrapping does not matter."""
    return [" ".join(p.extract_text().split()) for p in PdfReader(io.BytesIO(content)).pages]


def text(content: bytes) -> str:
    return " ".join(pages(content))
