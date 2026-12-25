/** The public address: Vercel provides it; elsewhere set MODAI_PUBLIC_URL when building. */
const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const SITE_URL = process.env.MODAI_PUBLIC_URL || (vercel ? `https://${vercel}` : "http://localhost:3000");
