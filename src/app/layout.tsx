import type { Metadata, Viewport } from "next";
import "./globals.css";
import Pwa from "@/components/Pwa";
import InspectGuard from "@/components/InspectGuard";

export const metadata: Metadata = {
  metadataBase: new URL("https://nbox-tv.vercel.app"),
  title: "NBox TV — বাংলা + আন্তর্জাতিক লাইভ টিভি",
  description:
    "Set-top box-এর মতো web TV: বাংলা ও আন্তর্জাতিক live channel, best resolution-এ।",
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "NBox TV — Bangla + International Live TV",
    description:
      "A set-top box in your browser: Bangla + international live TV channels in the best available quality.",
    url: "https://nbox-tv.vercel.app",
    siteName: "NBox TV",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "NBox TV — Bangla + International Live TV",
      },
    ],
    locale: "bn_BD",
    alternateLocale: ["en_US"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "NBox TV — Bangla + International Live TV",
    description:
      "A set-top box in your browser: Bangla + international live TV channels in the best available quality.",
    images: ["/og.png"],
  },
  appleWebApp: {
    capable: true,
    title: "NBox TV",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#09090b",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn" className="dark">
      <body>
        {children}
        <InspectGuard />
        <Pwa />
      </body>
    </html>
  );
}
