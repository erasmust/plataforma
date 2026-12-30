import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { OfflineReady } from "../components/offline-ready";
import { SiteChrome } from "../components/site-chrome";
import { ZoneProvider } from "../i18n/zone-provider";
import { APP_COLORS } from "../lib/app-colors";
import { geist } from "../lib/fonts";
import { X_NONCE_HEADER } from "../lib/security-headers";
import { THEME_INIT_SCRIPT } from "../lib/theme";
import { EARLY_CLICK_SCRIPT } from "./estudiante/_home/early-click";
import "./globals.css";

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

/** The bar of the phone continues the top of the page. */
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: APP_COLORS.surface[0] },
    { media: "(prefers-color-scheme: dark)", color: APP_COLORS.surface[1] },
  ],
};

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
        <ZoneProvider zone="acceso">
          <a
            href="#contenido"
            className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:outline-2 focus:outline-ring"
          >
            {t("Layout.skipToContent")}
          </a>
          <OfflineReady />
          <SiteChrome>{children}</SiteChrome>
        </ZoneProvider>
      </body>
    </html>
  );
}
