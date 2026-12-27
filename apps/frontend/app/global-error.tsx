"use client";

import "./globals.css";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { RouteError, type ErrorBoundaryProps } from "@/components/route-error";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function GlobalError({ error, retry }: ErrorBoundaryProps) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <main className="h-dvh overflow-y-auto">
            <div className="flex min-h-full items-center justify-center">
              <RouteError error={error} retry={retry} source="root" />
            </div>
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}
