import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet, noimageindex" }],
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
