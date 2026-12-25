"""
InvoiceKit PDF service.

Stateless: the frontend sends finished documents and receives a PDF or a ZIP of PDFs.
A request either renders every document or fails; none is ever left out.
"""

import asyncio
import io
import json
import logging
import os
import re
import threading
import time
import traceback
import zipfile

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import ValidationError

from invoice_generator import DeadlineExceeded, RenderError, build_pdf, document_label
from logo import LogoError, load_logo
from models import InvoiceDoc, RenderRequest

# Vercel refuses requests over 4.5 MB before they arrive here.
MAX_BODY_BYTES = 4 * 1024 * 1024
MAX_UPLOADS = 40
MAX_UPLOAD_SECONDS = 30
# Together at most 240 seconds, inside the 300 that Vercel lets a request run.
MAX_WAITING = 4
MAX_RENDER_SECONDS = 60
STREAM_BYTES = 64 * 1024

logger = logging.getLogger("invoicekit")

# ReportLab keeps global state and is not documented as thread-safe. Rendering is CPU-bound
# Python, so running one request at a time costs nothing.
_render_lock = threading.Lock()

# Requests being received, and requests being rendered or waiting for it. Counted apart, so that
# stalled uploads do not keep others from rendering. Only touched on the event loop.
_uploading = 0
_in_flight = 0

app = FastAPI(title="InvoiceKit PDF service", docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    if request.url.path.startswith("/v1/"):
        response.headers["Cache-Control"] = "no-store"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip().rstrip("/")
        for origin in os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000").split(",")
        if origin.strip()
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    expose_headers=["Content-Disposition"],
)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "InvoiceKit API"}


@app.post("/v1/render")
async def render(request: Request) -> Response:
    # The body is read here, not by FastAPI, so the limit applies to the bytes that
    # arrive and parsing happens off the event loop.
    global _uploading, _in_flight
    # Any website can post other types from a visitor's browser without a CORS check.
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Send the request as application/json.")
    busy = HTTPException(503, "The PDF service is busy. Try again in a minute.", headers={"Retry-After": "10"})
    if _uploading >= MAX_UPLOADS or _in_flight >= MAX_WAITING:
        raise busy
    _uploading += 1
    try:
        body = await asyncio.wait_for(_read_body(request), MAX_UPLOAD_SECONDS)
    except TimeoutError:
        raise HTTPException(408, "The upload took too long. Check your connection and try again.") from None
    finally:
        _uploading -= 1
    if _in_flight >= MAX_WAITING:
        raise busy
    _in_flight += 1
    try:
        return await run_in_threadpool(_render, body)
    finally:
        _in_flight -= 1


async def _read_body(request: Request) -> bytes:
    too_large = HTTPException(413, "The request is larger than 4 MB. Export fewer documents at a time.")
    declared = request.headers.get("content-length", "")
    if declared.isdecimal() and int(declared) > MAX_BODY_BYTES:
        raise too_large
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise too_large
    return bytes(body)


def _render(body: bytes) -> Response:
    try:
        job = RenderRequest.model_validate_json(body)
        logo = load_logo(job.logo) if job.logo is not None else None
    except ValidationError as error:
        raise HTTPException(422, _describe(error, body)) from None
    except LogoError as error:
        raise HTTPException(422, str(error)) from None

    try:
        with _render_lock:
            deadline = time.monotonic() + MAX_RENDER_SECONDS
            if job.format == "single":
                content = build_pdf(job.documents, job.accent_color, logo, job.balances, deadline)
                name = f"{_file_stem(job.documents[0])}.pdf" if len(job.documents) == 1 else "documents.pdf"
                return _download(content, "application/pdf", name)
            return _download(_build_zip(job, logo, deadline), "application/zip", "documents.zip")
    except DeadlineExceeded:
        raise HTTPException(413, "This export takes too long to create. Export fewer documents at a time.") from None
    except RenderError as error:
        _log_failure(error.__cause__ or error)
        raise HTTPException(500, f"{error} Nothing was exported.") from None
    except Exception as error:
        _log_failure(error)
        raise HTTPException(500, "Something went wrong while creating the PDFs. Nothing was exported.") from None


def _build_zip(job: RenderRequest, logo, deadline: float) -> bytes:
    buffer = io.BytesIO()
    used: set[str] = set()
    # Stored, because PDFs are already compressed.
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        for position, doc in enumerate(job.documents, 1):
            try:
                pdf = build_pdf([doc], job.accent_color, logo, job.balances, deadline)
            except RenderError as error:
                raise RenderError(document_label(doc, position)) from error.__cause__
            archive.writestr(_unique(_file_stem(doc), used) + ".pdf", pdf)
    return buffer.getvalue()


def _file_stem(doc: InvoiceDoc) -> str:
    def safe(text: str) -> str:
        return re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-.")

    short_id = safe(doc.id[:8]) or "document"
    return safe(doc.number) or short_id if doc.number else f"draft-{short_id}"


def _unique(stem: str, used: set[str]) -> str:
    """Compares without case, since Windows and macOS would overwrite 'a.pdf' with 'A.pdf'."""
    name, n = stem, 2
    while name.lower() in used:
        name, n = f"{stem}-{n}", n + 1
    used.add(name.lower())
    return name


def _download(content: bytes, media_type: str, filename: str) -> Response:
    headers = {"Content-Disposition": f'attachment; filename="{filename}"'}
    # The file is complete by now. It is streamed because Vercel limits other responses to 4.5 MB.
    parts = (content[i:i + STREAM_BYTES] for i in range(0, len(content), STREAM_BYTES))
    return StreamingResponse(parts, media_type=media_type, headers=headers)


def _log_failure(error: BaseException) -> None:
    """Logs where it failed but not the exception text, which can quote customer data."""
    frames = "".join(traceback.format_tb(error.__traceback__))
    logger.error("Rendering failed: %s\n%s", type(error).__name__, frames)


def _describe(error: ValidationError, body: bytes) -> str:
    """The first problem as one sentence, naming the document and field but no submitted values."""
    problems = error.errors(include_url=False, include_context=False, include_input=False)
    first = problems[0]
    if first["type"] == "json_invalid":
        return "The request is not valid JSON."

    message = first["msg"].removeprefix("Value error, ").removeprefix("Input ")
    path = list(first["loc"])
    where: list[str] = []
    if len(path) > 1 and path[0] == "documents":
        where.append(_name_document(body, path[1]))
        path = path[2:]
        if len(path) > 1 and path[0] == "lines":
            where.append(f"line {path[1] + 1}")
            path = path[2:]
    elif path and path[0] == "balances":
        path = path[:1]  # The rest is a key chosen by the caller.
    where += [str(part) for part in path if isinstance(part, str) and part.isidentifier()]

    more = f" ({len(problems) - 1} more problems)" if len(problems) > 1 else ""
    return f"{', '.join(where)}: {message}{more}" if where else f"{message}{more}"


def _name_document(body: bytes, index: int) -> str:
    number = None
    raw = json.loads(body)["documents"][index]
    if isinstance(raw, dict):
        number = raw.get("number")
    if isinstance(number, str) and re.fullmatch(r"[A-Za-z0-9/-]{1,50}", number):
        return f"Document {number}"
    return f"Document {index + 1}"
