import type { NextConfig } from "next";

// BACKEND_URL is server-side only (never sent to browser).
// In Docker it is set via build arg: http://backend:8000
// In local dev it falls back to the loopback address.
const BACKEND = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
