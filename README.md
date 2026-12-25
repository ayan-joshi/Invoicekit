# InvoiceKit

GST invoicing for Indian online sellers. Import a Shopify order export (or write invoices by hand), get
consecutively numbered PDFs, track payments, issue credit notes and quotes, and export GSTR-1 tables.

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
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

## Deploy

Deploy both parts together: version 2 replaced the API endpoints.

Both run on Vercel, as two projects connected to this repository:

| Project | Root directory | Environment variable |
|---|---|---|
| App | `frontend` | `NEXT_PUBLIC_API_URL`: address of the PDF service. Read at build time, so redeploy after changing it. |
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

The endpoint has no login. It limits work per request and turns requests away when busy, but it has no
per-visitor limit: put one in front of it (for example a Vercel Firewall rule) before heavy public use.

## Not included

E-invoice (IRN) and e-way bill generation, filing returns, online payment collection, automatic reminders,
recurring invoices, foreign-currency invoices, and composition-scheme or unregistered sellers.
