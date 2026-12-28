"use client";

import { useEffect } from "react";
import { Logotipo } from "../components/brand/logotipo";
import { ErrorScreen } from "../components/error-screen";
import { geist } from "../lib/fonts";
import {
  parseThemePreference,
  THEME_STORAGE_KEY,
  themeAttributeFor,
} from "../lib/theme";
import "./globals.css";

// Texts of messages/es.json that next.config.ts writes here.
const texts: Record<"title" | "body" | "retry" | "home" | "appName", string> =
  JSON.parse(process.env.GLOBAL_ERROR_TEXTS ?? "{}");

/**
 * The last resort: the root layout itself failed, so there are no
 * translations, frame nor theme to rely on, and this page brings its own.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  useEffect(() => {
    try {
      const theme = themeAttributeFor(
        parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)),
      );
      if (theme) document.documentElement.dataset.theme = theme;
    } catch {
      // Without storage the page follows the operating system.
    }
  }, []);
  return (
    <html lang="es" className={geist.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <title>{`${texts.title} · ${texts.appName}`}</title>
        <header className="border-b">
          <div className="mx-auto max-w-3xl px-6 py-4">
            <Logotipo label={texts.appName} width={136} height={34} />
          </div>
        </header>
        <main id="contenido" className="mx-auto max-w-3xl px-6 py-12">
          <ErrorScreen
            title={texts.title}
            body={texts.body}
            retryLabel={texts.retry}
            homeLabel={texts.home}
            onRetry={() => retry()}
          />
        </main>
      </body>
    </html>
  );
}
