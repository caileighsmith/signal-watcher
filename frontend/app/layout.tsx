import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { ContourBg } from "@/components/ContourBg";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "Signal Watcher",
  description: "Local news and social signal monitor",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Signal" />
        <link rel="apple-touch-icon" href="/signal-watcher-192.png" />
        <meta name="theme-color" content="#283d43" />
      </head>
      <body style={{ background: "var(--contour-bg)", margin: 0 }}>
        <Providers>
          {/* Full-bleed topographic background */}
          <ContourBg />

          {/* Page content sits above the SVG */}
          <div
            className="relative flex min-h-screen flex-col"
            style={{ padding: 20, zIndex: 1 }}
          >
            <Nav />
            {/* Each page controls its own max-width and inner layout */}
            <main className="pb-24 md:pb-0">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
