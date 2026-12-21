import type { Metadata } from "next";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { CartProvider } from "@/lib/cart";

export const metadata: Metadata = {
  title: {
    default: "WCOFS — World Class Online Free Shop",
    template: "%s | WCOFS",
  },
  description:
    "WCOFS is a marketplace connecting buyers and sellers worldwide.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/*
          This <link> lives in the single root app/layout.tsx, which wraps
          every route in the App Router — it is not "a single page", which
          is what @next/next/no-page-custom-font warns about (that rule
          predates the App Router's one-root-layout model). Switching to
          next/font/google was considered but not done: it resolves the
          font over the network at build time, and this build has already
          shown a failed fetch to fonts.googleapis.com in this environment
          (see the build log) — swapping to next/font risks turning a
          cosmetic lint warning into a build failure. Suppressed, not
          fixed, for that reason.
        */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;700&display=swap"
        />
      </head>
      <body className="font-sans antialiased">
        <CartProvider>
          <Header />
          <main className="min-h-[60vh]">{children}</main>
          <Footer />
        </CartProvider>
      </body>
    </html>
  );
}
