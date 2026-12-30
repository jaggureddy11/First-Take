import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/config/app";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/instrument-sans/500.css";
import "@fontsource/instrument-sans/600.css";
import "@fontsource/instrument-sans/700.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/poppins/700.css";
import "@fontsource/poppins/800.css";
import "@fontsource/anton/400.css";
import "@fontsource/bebas-neue/400.css";
import "@fontsource/archivo-black/400.css";
import "@fontsource/bangers/400.css";
import "@fontsource/noto-sans-devanagari/500.css";
import "@fontsource/noto-sans-kannada/500.css";
import "@fontsource/noto-sans-telugu/500.css";
import "@fontsource/noto-sans-tamil/500.css";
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
