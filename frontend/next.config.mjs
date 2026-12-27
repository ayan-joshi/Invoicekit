/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Addresses used by InvoiceKit 1.x.
  redirects: async () => [
    { source: "/generate", destination: "/import", permanent: false },
    { source: "/history", destination: "/invoices", permanent: false },
  ],
  // The Content-Security-Policy differs per request: see proxy.ts.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=63072000" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
  ],
};

export default nextConfig;
