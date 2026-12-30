import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTranslations } from "next-intl/server";
import { offlinePage, offlineWorker } from "../../lib/offline-worker";

// Written once, when the app is built: it is the same for everybody.
export const dynamic = "force-static";

export async function GET(): Promise<Response> {
  const t = await getTranslations("Offline");
  const page = offlinePage(
    {
      documentTitle: t("documentTitle"),
      title: t("title"),
      body: t("body"),
      retry: t("retry"),
    },
    readFileSync(join(process.cwd(), "src/app/icon.svg"), "utf8"),
  );
  return new Response(offlineWorker(page), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      // The browser asks every time, so a deployment reaches it at once.
      "Cache-Control": "no-cache",
    },
  });
}
