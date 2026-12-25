"""
Request models for /v1/render, matching InvoiceDoc in frontend/lib/domain/types.ts.

The frontend computes every amount. These models check that the amounts agree with each
other, so a document that does not add up is never printed. Quantity x price is not
checked, because credit notes carry prorated shares of the original amounts.
"""

import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator
from pydantic.alias_generators import to_camel

from states import OUTSIDE_INDIA, STATES

MAX_PAISE = 10**13
MAX_ROUND_OFF = 100
MAX_DOCUMENTS = 50
MAX_LINES = 500
# Across one request. Together with the text limits this bounds how long a request can take.
MAX_REQUEST_LINES = 1000


def _parse_date(value: object) -> object:
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value, re.ASCII):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    raise ValueError("must be a real date written as YYYY-MM-DD")


def _parse_state(value: object) -> object:
    if value == "" or (isinstance(value, str) and value in STATES):
        return value
    raise ValueError("must be a GST state code")


def _max_text_lines(limit: int):
    def check(value: object) -> object:
        if isinstance(value, str) and len(value.splitlines()) > limit:
            raise ValueError(f"must have at most {limit} lines")
        return value

    return BeforeValidator(check)


# These limits are repeated in frontend/lib/domain/limits.ts, so that a document that
# cannot be printed is never issued.
def _text(limit: int, lines: int = 5):
    return Annotated[str, StringConstraints(max_length=limit), _max_text_lines(lines)]


Money = Annotated[int, Field(ge=0, le=MAX_PAISE)]
SignedMoney = Annotated[int, Field(ge=-MAX_PAISE, le=MAX_PAISE)]
Date = Annotated[date, BeforeValidator(_parse_date)]
# A cleared date input is an empty string.
OptionalDate = Annotated[Date | None, BeforeValidator(lambda v: None if v == "" else v)]
StateCode = Annotated[str, BeforeValidator(_parse_state)]
Number = Annotated[str, StringConstraints(max_length=50, pattern=r"\S")]


class Model(BaseModel):
    model_config = ConfigDict(
        strict=True, extra="ignore", frozen=True, alias_generator=to_camel, allow_inf_nan=False
    )


class Party(Model):
    name: _text(200)
    gstin: _text(20)
    email: _text(254)
    phone: _text(40)
    address1: _text(300)
    address2: _text(300)
    city: _text(100)
    pincode: _text(20)
    state_code: StateCode
    country: _text(100)


class Seller(Model):
    name: _text(200)
    gstin: _text(20)
    address: _text(500, lines=10)
    state_code: StateCode
    email: _text(254)
    phone: _text(40)
    website: _text(200)
    shipped_from: _text(300)
    transport_mode: _text(100)
    upi_id: _text(100)
    bank_details: _text(1000, lines=15)
    lut_number: _text(50)


class Line(Model):
    description: _text(2000, lines=20)
    sku: _text(100)
    hsn: _text(20)
    quantity: Annotated[float, Field(gt=0, le=1_000_000)]
    unit: _text(20)
    unit_price: Money
    discount: Money
    rate_bp: Annotated[int, Field(ge=0, le=10_000)]
    taxable: Money
    cgst: Money
    sgst: Money
    igst: Money
    total: Money

    @property
    def tax(self) -> int:
        return self.cgst + self.sgst + self.igst


class Totals(Model):
    taxable: Money
    cgst: Money
    sgst: Money
    igst: Money
    tax: Money
    round_off: Annotated[int, Field(ge=-MAX_ROUND_OFF, le=MAX_ROUND_OFF)]
    total: Money


class InvoiceDoc(Model):
    id: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    type: Literal["invoice", "credit_note", "quote"]
    status: Literal["draft", "issued", "accepted", "declined", "cancelled"]
    number: Number | None
    date: Date
    due_date: OptionalDate
    seller: Seller
    buyer: Party
    ship_to: Party | None
    place_of_supply: StateCode
    supply_type: Literal["intra", "inter", "export"]
    prices_include_tax: bool
    lines: Annotated[list[Line], Field(min_length=1, max_length=MAX_LINES, fail_fast=True)]
    totals: Totals
    notes: _text(5000, lines=60)
    terms: _text(5000, lines=60)
    order_ref: _text(100) | None
    ref_number: _text(50) | None
    ref_date: OptionalDate
    reason: _text(500)

    @model_validator(mode="after")
    def _check(self) -> "InvoiceDoc":
        self._check_state()
        for i, line in enumerate(self.lines, 1):
            self._check_line(line, f"line {i}")
        self._check_totals()
        return self

    def _check_state(self) -> None:
        if self.status in ("accepted", "declined") and self.type != "quote":
            raise ValueError("only quotes can be accepted or declined")
        if (self.supply_type == "export") != (self.place_of_supply == OUTSIDE_INDIA):
            raise ValueError("the supply type does not match the place of supply")
        if self.status == "draft":
            if self.number is not None:
                raise ValueError("a draft cannot have a number")
            return
        if self.number is None:
            raise ValueError("only drafts can be without a number")
        if not self.place_of_supply:
            raise ValueError("the place of supply is missing")
        if not self.seller.name.strip() or not self.buyer.name.strip():
            raise ValueError("the seller or customer name is missing")
        if self.type == "credit_note" and not (self.ref_number and self.ref_date):
            raise ValueError("a credit note needs the original invoice number and date")

    def _check_line(self, line: Line, where: str) -> None:
        if line.cgst != line.sgst:
            raise ValueError(f"{where}: CGST and SGST must be equal")
        if self.supply_type == "intra" and line.igst:
            raise ValueError(f"{where}: a supply within the state cannot have IGST")
        if self.supply_type != "intra" and line.cgst:
            raise ValueError(f"{where}: this supply can only have IGST")
        if line.rate_bp == 0 and line.tax:
            raise ValueError(f"{where}: tax is charged at a zero rate")
        if line.total != line.taxable + line.tax:
            raise ValueError(f"{where}: the total is not taxable value plus tax")

    def _check_totals(self) -> None:
        t = self.totals
        for field, label in (("taxable", "taxable value"), ("cgst", "CGST"), ("sgst", "SGST"), ("igst", "IGST")):
            if getattr(t, field) != sum(getattr(line, field) for line in self.lines):
                raise ValueError(f"the total {label} is not the sum of the lines")
        if t.tax != t.cgst + t.sgst + t.igst:
            raise ValueError("the total tax is not CGST plus SGST plus IGST")
        if t.total != t.taxable + t.tax + t.round_off:
            raise ValueError("the document total is not taxable value plus tax plus round-off")

    @property
    def is_payable(self) -> bool:
        """Only an issued invoice asks for money."""
        return self.type == "invoice" and self.status == "issued"


class RenderRequest(Model):
    documents: Annotated[list[InvoiceDoc], Field(min_length=1, max_length=MAX_DOCUMENTS, fail_fast=True)]
    format: Literal["zip", "single"]
    logo: Annotated[str, StringConstraints(max_length=1_500_000)] | None = None
    accent_color: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
    # Paise due by document id. Documents without an entry are taken as unpaid.
    balances: Annotated[dict[str, SignedMoney], Field(max_length=10_000)] = {}

    @model_validator(mode="after")
    def _check_size(self) -> "RenderRequest":
        if sum(len(doc.lines) for doc in self.documents) > MAX_REQUEST_LINES:
            raise ValueError(f"a request can have at most {MAX_REQUEST_LINES} items. Export fewer documents at a time")
        return self
