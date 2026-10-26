import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "data.gov.sg agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* <link>, not next/font: next/font fetches at build time, which the corporate proxy blocks. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="bg-white font-sans text-slate-900 antialiased">{children}</body>
    </html>
  );
}
