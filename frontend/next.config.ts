import type { NextConfig } from "next";

// The browser only calls /api on this origin, so session cookies stay first-party.
// On Vercel the project's own routing (vercel.json at the repository root) sends /api to the
// backend service before this app sees it. Elsewhere (local dev, Docker) this app proxies /api.
const API_URL = process.env.MODAI_API_URL || "http://localhost:8000";

const nextConfig: NextConfig = {
  async rewrites() {
    if (process.env.VERCEL) return [];
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  poweredByHeader: false,
};

export default nextConfig;
