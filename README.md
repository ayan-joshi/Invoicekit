# InvoiceKit

[![CI](https://github.com/ayan-joshi/Invoicekit/actions/workflows/ci.yml/badge.svg)](https://github.com/ayan-joshi/Invoicekit/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ayan-joshi/Invoicekit/actions/workflows/codeql.yml/badge.svg)](https://github.com/ayan-joshi/Invoicekit/actions/workflows/codeql.yml)

GST invoicing for Indian online sellers. Upload a Shopify order export and get a numbered GST invoice for every
order, with payments, credit notes, quotes and GSTR-1 tables.

**[Open the app](https://invoicekit-sigma.vercel.app)** · **[Try the demo shop](https://invoicekit-sigma.vercel.app/demo)** (no sign-up) · [Security](SECURITY.md)

![Dashboard of the demo shop](docs/images/dashboard.png)

## The problem

Making GST invoices from Shopify orders by hand is slow and easy to get wrong. The tax depends on the delivery
state, rates change on a date, numbers must be consecutive, and a mistake cannot simply be edited away.

InvoiceKit shows the tax on every order before anything is created, blocks orders it cannot tax correctly and says
why, never invoices an order twice, and never changes an issued invoice.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js app] --> D[Tax and invoice rules<br/>pure TypeScript]
    UI --> L[(IndexedDB<br/>no account)]
  end
  UI -- signed in --> S[(Supabase Postgres<br/>row level security,<br/>rules in SQL functions)]
  UI -- finished documents --> P[FastAPI PDF service<br/>keeps nothing]
```

Decisions worth a look:

| Decision | Why |
|---|---|
| Money is an integer number of paise; no floats anywhere | Tax and totals add up exactly, and the PDF service refuses a document that does not |
| Two stores behind one interface, one shared test suite | The app works without an account, and both stores are held to the same rules |
| Numbers are given out inside a database transaction | Two devices issuing at once cannot get the same number or leave a gap |
| Account rules live in SQL functions, tables are read-only to the client | A modified browser cannot edit an invoice or credit more than was sold |
| Activity log and storage quota are triggers | No new screen can forget them |
| PDFs are made by a stateless service | It has nothing to leak and can restart at any time |

## Quality

- Unit tests, including the real SQL migrations on an embedded Postgres; PDF service tests; and Playwright tests of whole
  workflows on desktop and phone sizes. All run in CI on every change.
- A nonce-based Content-Security-Policy, checked by a test that injects a script. CodeQL, Dependabot and secret scanning.
- `/api/health` checks the PDF service and the database. A scheduled workflow calls it and reports failures.

## Run locally

```bash
# PDF service (Python 3.12)
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn main:app --reload --port 8000

# App (Node 22.13 or later)
cd frontend
cp .env.local.example .env.local
npm install
npm run dev                                          # http://localhost:3000
```

## How it fits together

| Part | Role |
|---|---|
| `frontend/lib/domain` | All business rules as pure functions: money, tax, numbering, credit notes, Shopify import, GSTR-1. No React, no I/O. |
| `frontend/lib/store` | Where records live. `LocalStore` (IndexedDB) or `CloudStore` (Supabase), behind one interface and one shared test suite. |
| `frontend/supabase/migrations` | Tables, row level security, and the functions that number and protect documents. |
| `frontend/app`, `components` | Screens. `components/workspace.tsx` holds the loaded data and every action. |
| `backend` | Stateless PDF renderer. Checks that a document adds up, renders it, keeps nothing. |

Rules worth knowing before changing anything:

- Money is an integer number of paise, rates are basis points. No floats.
- `buildDocument` is the only place tax figures are computed. Credit notes prorate the figures already issued.
- Numbers are allocated by the store inside a transaction, never by the UI.
- Issued documents do not change. They can be cancelled (number kept) or credited. The one exception is
  deliberate: owners can erase their whole workspace and restore a backup.
- Paid, overdue and similar states are derived from payments and credit notes, never stored.
- An order that cannot be invoiced correctly is blocked with a reason. Nothing is guessed or dropped.

### Tax choices

- Place of supply for Shopify orders is the delivery state. Billing is used only when an order has no delivery address.
- Shipping takes the rate and HSN of the highest-value item (composite supply).
- Shopify's per-item "charge tax" flag is ignored; your GST rules decide.
- GST rates come from the product (by SKU) or else the date rules. A date no rule covers blocks the order.
- If a store taxes items but not shipping, the shipping charge is treated as including GST.
- Exports carry IGST unless an LUT number is set.

## Accounts (optional)

Without Supabase the app works fully, with records in the visitor's browser. To offer accounts:

1. Create a Supabase project and run the files in `frontend/supabase/migrations` in order (or `supabase db push`).
2. Enable the Google provider. Add `https://<your-domain>/auth/callback` to the redirect URLs.
3. Under Authentication, turn off the Email provider and anonymous sign-ins. Supabase enables Email by default, and it would
   let anyone create accounts without Google.
4. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key), then redeploy.

Free Supabase projects pause after a week without use. The daily cron job in `frontend/vercel.json` prevents that.

## Deploy

Deploy both parts together: version 2 replaced the API endpoints.

Both run on Vercel, as two projects connected to this repository:

| Project | Root directory | Environment variable |
|---|---|---|
| App | `frontend` | `NEXT_PUBLIC_API_URL`: address of the PDF service. Read at build time, so redeploy after changing it.<br/>`NEXT_PUBLIC_SITE_URL`: public address of the app, for the sitemap and share image. |
| PDF service | `backend` | `ALLOWED_ORIGINS`: address of the app, comma-separated if several. |

The PDF service is a normal FastAPI app and also runs anywhere `uvicorn main:app` does.

## Checks

```bash
cd frontend && npm run lint && npm run typecheck && npm test
cd backend && python -m pytest
cd frontend && npm run build && npm run test:e2e     # needs the Python packages; PYTHON=path, PW_CHANNEL=chrome to use installed Chrome
```

The store tests run the real migrations on an embedded Postgres, including row level security.

## API

`GET /health`, and `POST /v1/render` with `{documents, format: "zip" | "single", logo, accentColor, balances}`.
Documents have the shape of `InvoiceDoc` in `frontend/lib/domain/types.ts`. At most 50 documents
and 1000 items per request, 4 MB, 60 seconds. Text limits are in `backend/models.py` and repeated in
`frontend/lib/domain/limits.ts`, so a document that cannot be printed is never issued: change both together.

The endpoint has no login. It limits work per request and turns requests away when busy. The Vercel Firewall limits each IP
address to 60 requests a minute; set up the same rule if you host it yourself.

## Not included

E-invoice (IRN) and e-way bill generation, filing returns, online payment collection, automatic reminders,
recurring invoices, foreign-currency invoices, and composition-scheme or unregistered sellers.
