"""Text formatting for money, rates, quantities and dates. Money is integer paise throughout."""

from datetime import date
from decimal import Decimal


def group_indian(n: int) -> str:
    """1234567 -> '12,34,567'."""
    digits = str(n)
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join([*groups, tail])


def format_amount(paise: int) -> str:
    """12345600 -> '1,23,456.00'."""
    rupees, rest = divmod(abs(paise), 100)
    return f"{'-' if paise < 0 else ''}{group_indian(rupees)}.{rest:02d}"


def format_money(paise: int) -> str:
    """12345600 -> '₹1,23,456.00'."""
    sign = "-" if paise < 0 else ""
    return f"{sign}₹{format_amount(abs(paise))}"


def _plain(value: Decimal) -> str:
    text = f"{value:f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def format_rate(basis_points: int, *, half: bool = False) -> str:
    """1800 -> '18%'. `half` gives the CGST or SGST share of the rate."""
    return _plain(Decimal(basis_points) / (200 if half else 100)) + "%"


def format_quantity(quantity: float) -> str:
    whole, _, fraction = f"{quantity:.3f}".partition(".")
    fraction = fraction.rstrip("0")
    return group_indian(int(whole)) + (f".{fraction}" if fraction else "")


def format_date(value: date) -> str:
    return value.strftime("%d %b %Y")


_ONES = (
    "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen "
    "Fifteen Sixteen Seventeen Eighteen Nineteen"
).split()
_TENS = "_ _ Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split()


def number_in_words(n: int) -> str:
    """Indian system: 12345678 -> 'One Crore Twenty Three Lakh Forty Five Thousand ...'."""
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + (f" {_ONES[n % 10]}" if n % 10 else "")
    for size, name in ((10_000_000, "Crore"), (100_000, "Lakh"), (1000, "Thousand"), (100, "Hundred")):
        if n >= size:
            head, rest = divmod(n, size)
            words = f"{number_in_words(head)} {name}"
            return f"{words} {number_in_words(rest)}" if rest else words
    raise AssertionError("unreachable")


def amount_in_words(paise: int) -> str:
    rupees, rest = divmod(paise, 100)
    words = f"Rupees {number_in_words(rupees)}"
    if rest:
        words += f" and {number_in_words(rest)} Paise"
    return f"{words} Only"
