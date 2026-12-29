import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/config/app";
import "./globals.css";

export const metadata: Metadata = {
  title: `${APP_CONFIG.name} — Capture Spike (Phase 0)`,
  description: "Local-first recording, drift, and crash-recovery spike.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
