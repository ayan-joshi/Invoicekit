import asyncio
import io
import json
import logging
import zipfile

import pytest
from fastapi.testclient import TestClient

import invoice_generator
import main
from factory import body, data_url, image_url, line, make_credit_note, make_doc, make_draft, pages, totals


JSON = {"Content-Type": "application/json"}


def post(client, payload):
    return client.post("/v1/render", json=payload)


def rejected(client, payload) -> str:
    response = post(client, payload)
    assert response.status_code == 422, response.status_code
    detail = response.json()["detail"]
    assert isinstance(detail, str)
    return detail


def test_health(client):
    response = client.get("/health")
    assert response.json()["status"] == "ok"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_old_endpoints_are_gone(client):
    assert {client.post(p).status_code for p in ("/count", "/preview", "/generate")} == {404}


def test_single_pdf(client):
    response = post(client, body(make_doc(), make_doc(id="b", number="INV/26-27/002")))
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    first, second = pages(response.content)
    assert "INV/26-27/001" in first and "INV/26-27/002" in second


def test_zip_names_are_safe_unique_and_complete(client):
    docs = [
        make_doc(), make_doc(id="b"), make_doc(id="c", number="inv/26-27/001"), make_doc(id="d", number="INV/26-27/001-2"),
        make_doc(id="e", number="../../etc/passwd"), make_doc(id="../\u0939", number="\u0939"), make_draft(), make_draft(),
    ]
    response = post(client, body(*docs, format="zip"))
    assert response.headers["content-type"] == "application/zip"
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert names[0] == "INV-26-27-001.pdf" and "draft-a1b2c3d4.pdf" in names and "etc-passwd.pdf" in names
    assert len(names) == len(docs) == len({n.lower() for n in names})
    assert not any("/" in n or "\\" in n or n.startswith(".") for n in names)


# --- validation ------------------------------------------------------------


def change(path, value, **doc):
    """A valid document with one value replaced."""
    result = make_doc(**doc)
    target = result
    *parents, last = path
    for key in parents:
        target = target[key]
    target[last] = value
    return result


@pytest.mark.parametrize("doc, message", [
    (change(["lines", 0, "total"], 1), "line 1: the total is not taxable value plus tax"),
    (change(["lines", 0, "cgst"], 1), "CGST and SGST must be equal"),
    (change(["totals", "taxable"], 1), "total taxable value is not the sum"),
    (change(["totals", "cgst"], 1), "total CGST is not the sum"),
    (change(["totals", "igst"], 1), "total IGST is not the sum"),
    (change(["totals", "tax"], 1), "total tax is not"),
    (change(["totals", "total"], 1), "document total is not"),
    (change(["totals", "roundOff"], 101), "roundOff"),
    (make_doc(lines=[line("inter")]), "cannot have IGST"),
    (make_doc("inter", lines=[line("intra")]), "can only have IGST"),
    (make_doc("export", lines=[line("intra")]), "can only have IGST"),
    (make_doc(lines=[line(rateBp=0)]), "tax is charged at a zero rate"),
    (change(["placeOfSupply"], "96"), "does not match the place of supply"),
])
def test_amounts_that_do_not_add_up(client, doc, message):
    detail = rejected(client, body(make_doc(id="ok", number="OK-1"), doc))
    assert detail.startswith("Document INV/26-27/001") and message in detail


@pytest.mark.parametrize("path, value", [
    (["lines", 0, "quantity"], 0), (["lines", 0, "quantity"], -1), (["lines", 0, "quantity"], "2"),
    (["lines", 0, "unitPrice"], 10.5), (["lines", 0, "unitPrice"], "100"), (["lines", 0, "unitPrice"], 10**13 + 1),
    (["lines", 0, "taxable"], -1), (["lines", 0, "rateBp"], 10_001), (["lines", 0, "description"], "x" * 2001),
    (["lines"], []), (["lines"], [line()] * 501), (["type"], "receipt"), (["status"], "paid"), (["status"], "accepted"),
    (["supplyType"], "other"), (["date"], "2026-02-30"), (["date"], "05/04/2026"), (["date"], None), (["date"], ""),
    (["dueDate"], "2026-13-01"), (["placeOfSupply"], "99"), (["placeOfSupply"], ""), (["number"], None), (["number"], " "),
    (["number"], "x" * 51), (["seller", "name"], ""), (["seller", "address"], "\n" * 11), (["buyer", "name"], None),
    (["buyer", "stateCode"], "KA"), (["notes"], "x" * 5001), (["pricesIncludeTax"], 1),
])
def test_invalid_values(client, path, value):
    rejected(client, body(change(path, value)))


def test_numbers_and_references(client):
    assert "draft cannot have a number" in rejected(client, body(make_doc(status="draft")))
    assert "original invoice" in rejected(client, body(make_credit_note(refNumber=None)))


def test_request_limits(client):
    assert rejected(client, body(documents=[]))
    assert rejected(client, body(documents=[make_doc()] * 51))
    many = [line() for _ in range(400)]
    assert "at most 1000 items" in rejected(client, body(documents=[make_doc(lines=many)] * 3))
    assert "at most 60 lines" in rejected(client, body(make_doc(notes="a\n" * 61)))
    for bad in ({"format": "docx"}, {"accentColor": "red"}, {"accentColor": "#12345"}, {"balances": {"secret-id": 1.5}}):
        assert "secret-id" not in rejected(client, body(**bad))


def test_unknown_fields_are_ignored(client):
    assert post(client, body(change(["somethingNew"], {"a": 1}))).status_code == 200


def test_malformed_json(client):
    for content in (b"", b"{", b"[]", b"null", b"\xff\xfe", b'{"documents": [1]}', b"[" * 100_000):
        response = client.post("/v1/render", content=content, headers=JSON)
        assert response.status_code == 422 and isinstance(response.json()["detail"], str)


def test_errors_do_not_echo_customer_data(client):
    doc = change(["buyer", "phone"], "9845012345" * 10)
    doc["lines"][0]["quantity"] = "SECRET"
    detail = rejected(client, body(doc))
    assert "98450" not in detail and "SECRET" not in detail
    assert detail == "Document INV/26-27/001, buyer, phone: String should have at most 40 characters (1 more problems)"


@pytest.mark.parametrize("logo", [
    "", "https://example.com/logo.png", "data:image/svg+xml;base64,PHN2Zz4=", data_url(b"not an image"), "data:image/png;base64,A",
    image_url("PNG", mime="jpeg"), image_url(size=(4001, 10)), image_url(size=(3900, 3900)),
    data_url(b"x" * (1024 * 1024 + 1)), data_url(b"x" * 1_100_000), image_url()[:200] + "AAAA",
])
def test_bad_logos(client, logo):
    detail = rejected(client, body(logo=logo))
    assert "logo" in detail.lower()


# --- failures, limits and headers ------------------------------------------


@pytest.mark.parametrize("fmt", ["zip", "single"])
def test_one_failure_fails_the_request(client, monkeypatch, caplog, fmt):
    real = invoice_generator._items

    def broken(doc, theme):
        if doc.number == "BAD-2":
            raise RuntimeError(f"cannot draw {doc.buyer.name}")
        return real(doc, theme)

    monkeypatch.setattr(invoice_generator, "_items", broken)
    with caplog.at_level(logging.ERROR):
        response = post(client, body(make_doc(), make_doc(id="b", number="BAD-2"), make_doc(id="c", number="C"), format=fmt))
    assert response.status_code == 500
    assert "BAD-2" in response.json()["detail"] and "Asha" not in response.text
    assert "RuntimeError" in caplog.text and "in broken" in caplog.text and "Asha" not in caplog.text


def test_failure_while_laying_out_names_the_document(client, monkeypatch):
    real = invoice_generator._items

    def too_tall(doc, theme):
        return invoice_generator.Spacer(1, 5000) if doc.number == "BAD-2" else real(doc, theme)

    monkeypatch.setattr(invoice_generator, "_items", too_tall)
    # A Spacer is dropped at a page break, so use a flowable that is not.
    monkeypatch.setattr(invoice_generator.Spacer, "isGlue", False, raising=False)
    monkeypatch.setattr(invoice_generator.Spacer, "_SPACETRANSFER", False, raising=False)
    response = post(client, body(make_doc(), make_doc(id="b", number="BAD-2"), make_doc(id="c", number="C")))
    assert response.status_code == 500 and "BAD-2" in response.json()["detail"]


def test_unexpected_error_is_generic_json(client, monkeypatch):
    monkeypatch.setattr(main, "_download", lambda *_: 1 / 0)
    response = post(client, body())
    assert response.status_code == 500 and "Something went wrong" in response.json()["detail"]


def test_body_limit_counts_streamed_bytes(client):
    sent = 0

    def stream():
        nonlocal sent
        for _ in range(40):
            sent += 1
            yield b" " * 1024 * 1024

    assert client.post("/v1/render", content=stream(), headers=JSON).status_code == 413  # No Content-Length.
    assert client.post("/v1/render", content=b"{}", headers=JSON | {"Content-Length": str(16 * 1024 * 1024)}).status_code == 413


def test_other_content_types_are_refused(client):
    assert client.post("/v1/render", content=b"{}", headers={"Content-Type": "text/plain"}).status_code == 415
    assert client.post("/v1/render", content=b"{}").status_code == 415


def test_busy_service_turns_requests_away(client, monkeypatch):
    monkeypatch.setattr(main, "_in_flight", main.MAX_WAITING)
    response = post(client, body())
    assert response.status_code == 503 and response.headers["retry-after"]
    monkeypatch.setattr(main, "_in_flight", 0)
    rejected(client, body(documents=[]))
    assert post(client, body()).status_code == 200 and main._in_flight == 0


@pytest.mark.parametrize("fmt", ["zip", "single"])
def test_slow_render_stops_at_the_deadline(client, monkeypatch, fmt):
    monkeypatch.setattr(main, "MAX_RENDER_SECONDS", -1)
    response = post(client, body(format=fmt))
    assert response.status_code == 413 and "takes too long" in response.json()["detail"]


def test_stalled_uploads_are_dropped_and_do_not_block_rendering(monkeypatch):
    monkeypatch.setattr(main, "MAX_UPLOAD_SECONDS", 0.3)
    sent = []

    async def call(content: bytes, stall: bool):
        started = False

        async def receive():
            nonlocal started
            if started:
                await asyncio.sleep(3600)
            started = True
            return {"type": "http.request", "body": content, "more_body": stall}

        status = []

        async def send(message):
            if message["type"] == "http.response.start":
                status.append(message["status"])

        await main.app({
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http",
            "path": "/v1/render", "raw_path": b"/v1/render", "query_string": b"", "root_path": "",
            "headers": [(b"content-type", b"application/json")], "client": ("127.0.0.1", 1), "server": ("test", 80),
        }, receive, send)
        sent.append((stall, status[0]))

    async def scenario():
        stalled = [asyncio.create_task(call(b"{", True)) for _ in range(main.MAX_WAITING + 4)]
        await asyncio.sleep(0.05)
        assert main._uploading == len(stalled)
        await call(json.dumps(body()).encode(), False)
        await asyncio.gather(*stalled)

    asyncio.run(scenario())
    assert sent[0] == (False, 200)
    assert {status for stall, status in sent if stall} == {408}
    assert main._uploading == main._in_flight == 0


def test_cors(client):
    def preflight(origin, method="POST", header="content-type"):
        return client.options("/v1/render", headers={
            "Origin": origin, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": header,
        })

    allowed = preflight("http://localhost:3000")
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-credentials" not in allowed.headers
    assert "access-control-allow-origin" not in preflight("https://evil.example").headers
    assert preflight("http://localhost:3000", method="DELETE").status_code == 400
    assert preflight("http://localhost:3000", header="authorization").status_code == 400
    failed = client.post("/v1/render", content=b"{", headers=JSON | {"Origin": "http://localhost:3000"})
    assert failed.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_allowed_origins_come_from_the_environment(monkeypatch):
    import importlib
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://a.example/, https://b.example")
    try:
        with TestClient(importlib.reload(main).app) as client:
            for origin in ("https://a.example", "https://b.example"):
                assert client.get("/health", headers={"Origin": origin}).headers["access-control-allow-origin"] == origin
            assert "access-control-allow-origin" not in client.get("/health", headers={"Origin": "http://localhost:3000"}).headers
    finally:
        monkeypatch.undo()
        importlib.reload(main)
