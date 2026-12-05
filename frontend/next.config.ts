import type { NextConfig } from "next";

const API_URL = process.env.MODAI_API_URL || "http://localhost:8000";

const nextConfig: NextConfig = {
  // The browser talks only to this origin; /api is proxied to FastAPI so session cookies stay first-party.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  poweredByHeader: false,
};

export default nextConfig;
