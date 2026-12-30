import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/config/app";
import "./globals.css";

export const metadata: Metadata = {
  title: `${APP_CONFIG.name} — Local Video Studio`,
  description:
    "Open-source desktop studio to plan, coach, record, caption, edit, brand, and export Reels and YouTube videos locally.",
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
