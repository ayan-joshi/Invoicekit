# Security

## Reporting a problem

Please use **Security → Report a vulnerability** on GitHub, not a public issue. Include the steps to repeat it.
This is a one-person project; expect a first answer within a few days.

## What is protected, and how

| Threat | Protection | Where |
|---|---|---|
| One user reads another's invoices | Row level security on every table. The tests act as different signed-in users against real Postgres. | `supabase/migrations`, `tests/store.test.ts` |
| A user edits an issued invoice, reuses a number or credits too much | No direct write access to documents and payments, only database functions that check the rules under a lock | `20261225000000_workspace.sql` |
| Changes nobody can trace | Activity log written in the database, including gaps made in the numbering; readable by its owner, writable by nobody | `20261228000000_accounts.sql` |
| Injected scripts (XSS) | React escaping, plus a Content-Security-Policy with a new nonce per page view and no inline scripts | `frontend/proxy.ts` |
| Clickjacking, MIME sniffing, downgrade to HTTP | `frame-ancestors 'none'`, `nosniff`, HSTS | `frontend/next.config.mjs` |
| Other websites using the PDF service from a visitor's browser | Origin allow list, JSON content type required | `backend/main.py` |
| Flooding the PDF service | 60 requests a minute per IP address at the Vercel firewall; caps on size, time, items and concurrent work | Vercel project, `backend/main.py` |
| One account filling the shared database | A 50 MB quota per account, counted by triggers, and size limits per record | `20261228000000_accounts.sql` |
| Formula injection through exported CSV files | Cells that a spreadsheet would run are escaped | `frontend/lib/domain/csv.ts` |
| Customer data in logs | The PDF service logs where a failure happened, never the request or error text | `backend/main.py` |
| Vulnerable dependencies and code | Dependabot, CodeQL, secret scanning with push protection | `.github` |

## Known limits

- Without an account, records are readable by anyone who can use that browser profile.
- The sign-in token is readable by the page's own scripts, as in any app that talks to Supabase from the browser. The
  Content-Security-Policy is what stands between it and an injected script.
- Styles may be inline (`style-src 'unsafe-inline'`), because React sets style attributes.
- The PDF service has no login. It keeps nothing, so there is nothing to read from it.
- The quota counts live records. Rewriting large records quickly leaves dead space until Postgres cleans it up.
- The quota is per account. Many accounts together could still fill the free database, so watch its size in Supabase.
- Owners can erase and restore their whole workspace. The log records that it happened, but a restored backup is the owner's word.
