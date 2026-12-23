import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet, noimageindex" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Presigned URLs must not leak to other sites through the Referer header
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // Pages can't be framed (clickjacking on Delete); API responses are JSON or redirects, so they don't need it,
        // and direct links (/d/) are plain files that people may embed
        source: "/((?!api/|d/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  // The app shows originals via plain <img>; this turns off the /_next/image optimiser endpoint
  images: { unoptimized: true },
  experimental: {
    proxyClientMaxBodySize: "500mb",
  },
};

export default nextConfig;
