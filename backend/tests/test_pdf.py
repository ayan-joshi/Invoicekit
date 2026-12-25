import io
import re
from urllib.parse import parse_qs, urlsplit

import pytest
from pypdf import PdfReader

from factory import body, image_url, line, make_credit_note, make_doc, make_draft, model, pages, text
from invoice_generator import Theme
from upi import upi_uri


@pytest.fixture
def render(client):
    def send(*docs, **over) -> bytes:
        response = client.post("/v1/render", json=body(*docs, **over))
        assert response.status_code == 200, response.text
        return response.content
    return send


def assert_has(content, *expected):
    found = text(content)
    missing = [e for e in expected if e not in found]
    assert not missing, f"{missing} not in {found}"


def test_intra_invoice_has_the_required_fields(render):
    lines = [line(discount=5000), line(taxable=50_000, rate=500, n=2, hsn="6302")]
    pdf = render(make_doc(lines=lines, round_off=-50, orderRef="#1042", notes="Thank you", terms="Pay soon"))
    assert_has(
        pdf, "TAX INVOICE", "Original for recipient", "Marigold Home Pvt Ltd", "29ABCDE1234F1Z5", "88 Residency Road",
        "INV/26-27/001", "05 Apr 2026", "Due date", "20 Apr 2026", "#1042", "Asha Rao", "Indiranagar",
        "Place of supply Karnataka (29)", "Tax payable on reverse charge No", "SKU CUSH-001", "6304", "2 pcs",
        "Unit price (excl. tax)", "Discount", "CGST ₹102.50", "SGST ₹102.50", "Round off -₹0.50", "Total ₹1,704.50",
        "Rupees One Thousand Seven Hundred Four and Fifty Paise Only", "9%", "2.5%", "IFSC HDFC0000123",
        "Notes Thank you", "Terms and conditions Pay soon", "For Marigold Home Pvt Ltd", "Authorised signatory",
        "computer-generated invoice", "Page 1 of 1",
    )
    assert "IGST" not in text(pdf)


def test_optional_columns_and_price_label(render):
    found = text(render(make_doc(pricesIncludeTax=True)))
    assert "Discount" not in found and "Round off" not in found
    assert "(incl. tax)" in found


def test_inter_state_invoice_with_shipping_address(render):
    ship_to = {**make_doc()["buyer"], "name": "Warehouse 7", "stateCode": "33", "city": "Chennai"}
    pdf = render(make_doc("inter", shipTo=ship_to, buyer={"gstin": "27AAAAA0000A1Z5"}))
    assert_has(pdf, "IGST ₹180.00", "Maharashtra (27)", "27AAAAA0000A1Z5", "Ship to", "Warehouse 7", "Tamil Nadu (33)")
    assert "CGST" not in text(pdf)


def test_utgst_label(render):
    chandigarh = {"stateCode": "04"}
    found = text(render(make_doc(placeOfSupply="04", seller=chandigarh, buyer=chandigarh)))
    assert "UTGST" in found and "SGST" not in found


def test_bill_of_supply_only_when_every_rate_is_zero(render):
    exempt = line(rate=0)
    found = text(render(make_doc(lines=[exempt])))
    assert "BILL OF SUPPLY" in found and "TAX INVOICE" not in found and "CGST" not in found
    assert "TAX INVOICE" in text(render(make_doc(lines=[exempt, line(n=2)])))


def test_exports(render):
    under_lut = make_doc("export", lines=[line("export", rate=0)], seller={"lutNumber": "AD290326000123X"})
    assert_has(render(under_lut), "TAX INVOICE", "Outside India (96)", "United States", "LUT no.: AD290326000123X",
               "UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX")
    assert_has(render(make_doc("export")), "SUPPLY MEANT FOR EXPORT ON PAYMENT OF INTEGRATED TAX", "IGST ₹180.00")


def test_credit_note(render):
    pdf = render(make_credit_note())
    assert_has(pdf, "CREDIT NOTE", "CN/26-27/001", "Original invoice INV/26-27/001", "01 Apr 2026", "Item returned")
    found = text(pdf)
    assert "Original for recipient" not in found and "Scan to pay" not in found and "reverse charge" not in found


def test_quote(render):
    pdf = render(make_doc(type="quote", number="QT/26-27/001", status="accepted"))
    assert_has(pdf, "QUOTATION", "Valid until", "QT/26-27/001")
    assert "Scan to pay" not in text(pdf) and "Original for recipient" not in text(pdf)


def test_upi_link():
    uri = upi_uri(model(seller={"name": "Rao & Sons = 50%"}), 118_005)
    assert uri.startswith("upi://pay?pa=marigold@okhdfcbank&pn=Rao%20%26%20Sons")
    assert {k: v[0] for k, v in parse_qs(urlsplit(uri).query).items()} == {
        "pa": "marigold@okhdfcbank", "pn": "Rao & Sons = 50%", "am": "1180.05", "cu": "INR", "tn": "Invoice INV/26-27/001",
    }
    assert upi_uri(model(), 0) is None
    assert upi_uri(model(), -100) is None
    assert upi_uri(model(seller={"upiId": ""}), 100) is None
    assert upi_uri(model(status="cancelled"), 100) is None
    assert upi_uri(model(status="draft", number=None), 100) is None
    assert upi_uri(model(type="quote"), 100) is None


def test_balance_changes_the_amount_asked_for(render):
    doc = make_doc()

    def with_balance(due):
        return text(render(doc, balances={doc["id"]: due}))

    unpaid = text(render(doc))
    assert "Scan to pay by UPI ₹1,180.00" in unpaid and "Balance due" not in unpaid
    assert "Balance due" not in with_balance(118_000)
    part = with_balance(50_000)
    assert "Balance due ₹500.00" in part and "Scan to pay by UPI ₹500.00" in part
    paid = with_balance(0)
    assert "Balance due ₹0.00" in paid and "Scan to pay" not in paid
    assert "Refund due ₹1.00" in with_balance(-100)


def test_watermarks(render):
    assert "DRAFT" in text(render(make_draft()))
    assert "CANCELLED" in text(render(make_doc(status="cancelled")))
    issued = text(render(make_doc()))
    assert "DRAFT" not in issued and "CANCELLED" not in issued


def test_unfinished_draft_renders(render):
    blank = dict.fromkeys(make_doc()["buyer"], "")
    seller = dict.fromkeys(make_doc()["seller"], "")
    free = line(taxable=0, description="", sku="", hsn="", unit="")
    assert_has(render(make_draft(buyer=blank, seller=seller, placeOfSupply="", dueDate="", lines=[free])), "Not set")


def test_long_document_repeats_header_and_numbers_pages(render):
    lines = [line("inter", n=i) for i in range(1, 121)]
    found = pages(render(make_doc("inter", lines=lines), make_doc(id="other", number="INV/26-27/002")))
    count = len(found) - 1
    assert count > 3
    for i, page in enumerate(found[:-1], 1):
        assert f"Page {i} of {count}" in page and "INV/26-27/001" in page
        assert ("HSN/SAC" in page) == ("SKU CUSH" in page or "Tax amount" in page or "IGST rate" in page)
    assert "Page 1 of 1" in found[-1] and "INV/26-27/002" in found[-1]
    everything = " ".join(found)
    assert all(f"SKU CUSH-{i:03d}" in everything for i in range(1, 121))


def test_hostile_text(render):
    word = "W" * 2000
    pdf = render(make_doc(
        lines=[line(description=word), line(n=2, description="<b>bold</b> & <img src=x> </para>")],
        buyer={"name": "Tom & <Jerry", "address1": "<br/><a href='x'>"}, notes="a < b\n\n" + word, terms="&amp;",
    ))
    assert_has(pdf, "<b>bold</b> & <img src=x> </para>", "Tom & <Jerry", "a < b", "Terms and conditions &amp;")
    assert text(pdf).count("W") >= 4000


def test_every_field_at_its_limit(render):
    wide = lambda n: "W" * n
    party = {
        "name": wide(200), "gstin": wide(20), "email": wide(254), "phone": wide(40), "address1": wide(300),
        "address2": wide(300), "city": wide(100), "pincode": wide(20), "country": wide(100),
    }
    seller = {
        "name": wide(200), "gstin": wide(20), "address": "\n".join([wide(48)] * 10), "email": wide(254),
        "phone": wide(40), "website": wide(200), "shippedFrom": wide(300), "transportMode": wide(100),
        "upiId": wide(100), "bankDetails": "\n".join([wide(60)] * 15), "lutNumber": wide(50),
    }
    big = 10**13 // 2
    item = line("inter", taxable=big, rate=1000, sku=wide(100), hsn=wide(20), unit=wide(20), description=wide(2000),
                quantity=999_999.999, unitPrice=10**13, discount=10**13)
    render(make_doc(
        "inter", lines=[item], seller=seller, buyer=party, shipTo={**make_doc()["buyer"], **party}, number=wide(50),
        orderRef=wide(100), refNumber=wide(50), refDate="2026-04-01", reason=wide(500), notes="\n" * 30 + "x" + "\ny" * 29,
        terms=wide(5000),
    ), logo=image_url(size=(100, 400)))


def test_logo_is_embedded(render):
    for logo in (image_url(), image_url("JPEG"), image_url(mode="RGBA")):
        assert len(PdfReader(io.BytesIO(render(logo=logo))).pages[0].images) >= 1


def test_header_text_contrasts_with_the_accent_colour():
    luminance = lambda c: c.red + c.green + c.blue
    assert luminance(Theme.from_hex("#0f3460").on_accent) == 3
    assert luminance(Theme.from_hex("#ffe600").on_accent) < 1
    assert luminance(Theme.from_hex("#ffe600").accent_text) < 1


def test_text_uses_only_embedded_fonts(render):
    fonts = set()
    for page in PdfReader(io.BytesIO(render())).pages:
        fonts |= {re.sub(r"^/[A-Z]+\+", "", f.get_object()["/BaseFont"]) for f in page["/Resources"]["/Font"].values()}
    assert {f for f in fonts if "Noto" in f}
