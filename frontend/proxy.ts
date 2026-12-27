import { NextResponse, type NextRequest } from "next/server";

const origin = (url?: string) => (url ? new URL(url).origin : "");
const dev = process.env.NODE_ENV === "development";
const connect = ["'self'", origin(process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"), origin(process.env.NEXT_PUBLIC_SUPABASE_URL), dev ? "ws:" : ""].filter(Boolean).join(" ");

/** Gives every page its own nonce, so that a script injected into a page never runs. */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // React sets inline style attributes, which a nonce cannot cover.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp); // Next.js reads the nonce from here.
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: ["/((?!api/health$|auth/callback$|_next/static/|_next/image|icon\\.svg$|opengraph-image|robots\\.txt$|sitemap\\.xml$).*)"],
};
