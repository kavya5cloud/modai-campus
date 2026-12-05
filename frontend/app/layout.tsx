import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "MODAI", template: "%s · MODAI" },
  description: "Your knowledge. Connected. Your work. Intelligent.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
