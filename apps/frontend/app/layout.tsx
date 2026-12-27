import { SkipLink } from "@/components/skip-link";
import { withBasePath } from "@/lib/routes";
import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { getEnv } from "@/lib/env";
import { readSessionSeed } from "@/lib/server-read";
import { APP_NAME } from "@/lib/page-title";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/components/auth-provider";
import { MotionProvider } from "@/components/motion-provider";
import { UnsavedChangesProvider } from "@/components/unsaved-changes-guard";
import { ClipboardFallback } from "@/components/clipboard-fallback";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: "A rich web interface for interacting with AI agents",
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: APP_NAME,
  },
  icons: {
    apple: withBasePath("/icon-192x192.png"),
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0d9488" },
    { media: "(prefers-color-scheme: dark)", color: "#0d9488" },
  ],
};

async function RuntimeAuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  return (
    <AuthProvider
      backendUrl={getEnv().BACKEND_URL}
      sessionSeed={await readSessionSeed()}
    >
      {children}
    </AuthProvider>
  );
}

// why: React times a 300 ms wait before each streamed part by this global; unset, a part shows in the next frame, and if React renames it only the wait returns
const SHOW_STREAMED_HTML_AT_ONCE = `Object.defineProperty(window, "$RT", { set() {} });`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: SHOW_STREAMED_HTML_AT_ONCE,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `console.log(${JSON.stringify(
              [
                "",
                "╔══════════════════════════════════════════════════════════╗",
                "║                                                          ║",
                "║   🦆 Well, well, well... a fellow source code explorer!  ║",
                "║                                                          ║",
                "║   You found the secret platypus den.                     ║",
                "║   Since you're clearly a person of refined taste,        ║",
                "║   come say hello on GitHub:                              ║",
                "║                                                          ║",
                "║   https://github.com/willdady/platypus                   ║",
                "║                                                          ║",
                "║   Stars, forks, and pull requests welcome! ⭐            ║",
                "║                                                          ║",
                "╚══════════════════════════════════════════════════════════╝",
                "",
              ].join("\n"),
            )});`,
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased h-dvh overflow-hidden`}
      >
        <SkipLink />
        <RuntimeAuthProvider>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            <MotionProvider>
              <UnsavedChangesProvider>
                {children}
                <Toaster position="top-right" />
                <ClipboardFallback />
              </UnsavedChangesProvider>
            </MotionProvider>
          </ThemeProvider>
        </RuntimeAuthProvider>
      </body>
    </html>
  );
}
