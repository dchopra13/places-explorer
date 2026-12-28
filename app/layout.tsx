import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = { title: "Places Explorer", description: "Find where to go by vibe, travel time and time available." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
