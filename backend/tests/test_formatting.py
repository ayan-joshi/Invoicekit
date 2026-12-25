import pytest

from fonts import clean, markup
from formatting import amount_in_words, format_money, format_quantity, format_rate


@pytest.mark.parametrize("paise, words", [
    (0, "Rupees Zero Only"),
    (99, "Rupees Zero and Ninety Nine Paise Only"),
    (100, "Rupees One Only"),
    (1_05, "Rupees One and Five Paise Only"),
    (19_00, "Rupees Nineteen Only"),
    (110_00, "Rupees One Hundred Ten Only"),
    (99_999_00, "Rupees Ninety Nine Thousand Nine Hundred Ninety Nine Only"),
    (1_00_000_00, "Rupees One Lakh Only"),
    (1_00_00_000_00, "Rupees One Crore Only"),
    (1_23_45_678_90, "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Ninety Paise Only"),
    (10**13, "Rupees Ten Thousand Crore Only"),
])
def test_amount_in_words(paise, words):
    assert amount_in_words(paise) == words


@pytest.mark.parametrize("paise, expected", [
    (0, "₹0.00"), (5, "₹0.05"), (999_99, "₹999.99"), (1000_00, "₹1,000.00"), (1_23_456_00, "₹1,23,456.00"),
    (1_00_00_000_00, "₹1,00,00,000.00"), (-50, "-₹0.50"), (-1_00_000_01, "-₹1,00,000.01"),
    (10**13, "₹1,00,00,00,00,000.00"),
])
def test_money(paise, expected):
    assert format_money(paise) == expected


def test_rate_and_quantity():
    assert [format_rate(b) for b in (0, 25, 150, 1800, 10_000)] == ["0%", "0.25%", "1.5%", "18%", "100%"]
    assert [format_rate(b, half=True) for b in (25, 500, 1800)] == ["0.125%", "2.5%", "9%"]
    assert [format_quantity(q) for q in (1, 2.5, 0.125, 100, 100000)] == ["1", "2.5", "0.125", "100", "1,00,000"]


def test_text_is_escaped_and_reduced_to_drawable_characters():
    assert markup("<b>&\n<br/>", multiline=True) == "&lt;b&gt;&amp;<br/>&lt;br/&gt;"
    assert clean("a\nb\tc") == "a b c"
    assert clean("a\x00\u200b\u202eb") == "ab"
    assert clean("Gift \U0001f381 ₹5 é") == "Gift ? ₹5 é"
