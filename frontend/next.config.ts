import type { NextConfig } from "next";

// On Vercel the backend runs elsewhere, so MODAI_API_URL must name it (an https:// URL).
if (process.env.VERCEL && !process.env.MODAI_API_URL) {
  throw new Error("Set MODAI_API_URL in the Vercel project to your MODAI backend's https:// address.");
}

const API_URL = process.env.MODAI_API_URL || "http://localhost:8000";

const nextConfig: NextConfig = {
  // The browser talks only to this origin; /api is proxied to FastAPI so session cookies stay first-party.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  poweredByHeader: false,
};

export default nextConfig;
