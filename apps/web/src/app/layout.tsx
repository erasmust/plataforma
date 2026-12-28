import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { SiteChrome } from "../components/site-chrome";
import { X_NONCE_HEADER } from "../lib/security-headers";
import { THEME_INIT_SCRIPT } from "../lib/theme";
import { EARLY_CLICK_SCRIPT } from "./estudiante/_home/early-click";
import "./globals.css";

// Brand typeface (MA-06), variable and self-hosted by next/font at build time.
const geist = Geist({
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  variable: "--font-geist",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return {
    title: {
      default: t("Common.appName"),
      template: t("Layout.titleTemplate"),
    },
    description: t("Layout.description"),
  };
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [t, requestHeaders] = await Promise.all([getTranslations(), headers()]);
  const nonce = requestHeaders.get(X_NONCE_HEADER) ?? undefined;
  return (
    <html
      lang="es"
      className={geist.variable}
      // The theme script below may set data-theme before React hydrates.
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: constant script from lib/theme.ts with no user input; it must run before the first paint.
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <script
          nonce={nonce}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: constant script with no user input; it must run before the first click.
          dangerouslySetInnerHTML={{ __html: EARLY_CLICK_SCRIPT }}
        />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <NextIntlClientProvider>
          <a
            href="#contenido"
            className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:outline-2 focus:outline-ring"
          >
            {t("Layout.skipToContent")}
          </a>
          <SiteChrome>{children}</SiteChrome>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
