import type { MetadataRoute } from "next";

/** Lets Chrome, Edge and Safari install modAI as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "modAI",
    short_name: "modAI",
    description: "Superintelligence for your company, on your premises only.",
    start_url: "/",
    display: "standalone",
    background_color: "#161616",
    theme_color: "#161616",
    icons: [
      { src: "/brand/app-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/app-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/app-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
