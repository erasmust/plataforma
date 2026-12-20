import type { Metadata } from "next";
import { JetBrains_Mono, Lexend, Vollkorn } from "next/font/google";
import { headers } from "next/headers";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { SiteChrome } from "../components/site-chrome";
import { X_NONCE_HEADER } from "../lib/security-headers";
import { THEME_INIT_SCRIPT } from "../lib/theme";
import "./globals.css";

// Brand typefaces (MA-03), self-hosted by next/font at build time.
const lexend = Lexend({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-lexend",
  display: "swap",
});
const vollkorn = Vollkorn({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-vollkorn",
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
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
      className={`${lexend.variable} ${vollkorn.variable} ${jetbrainsMono.variable}`}
      // The theme script below may set data-theme before React hydrates.
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: constant script from lib/theme.ts with no user input; it must run before the first paint.
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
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
          <SiteChrome
            header={
              <header className="border-b">
                <div className="mx-auto flex max-w-3xl items-center px-6 py-4">
                  <Link
                    href="/"
                    className="rounded-md font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("Common.appName")}
                  </Link>
                </div>
              </header>
            }
          >
            {children}
          </SiteChrome>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
