import { APP_COLORS } from "./app-colors";

/**
 * The page «No hemos podido abrir la página» and the service worker that shows
 * it (M6-40). The worker cannot tell a lost connection from a server that does
 * not answer, so the page names both.
 *
 * Privacy: the worker carries the page inside and never opens the Cache API,
 * so nothing of a student can stay in the device. It only answers when a page
 * could not be fetched; the rest of the requests do not go through it.
 *
 * Updates: every page comes from the network, so there is no old copy to get
 * rid of. A change in this page changes the text of the worker, which is how
 * browsers know that there is a new one.
 */

export type OfflineTexts = {
  documentTitle: string;
  title: string;
  body: string;
  retry: string;
};

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[
        character
      ] as string,
  );

const css = (name: keyof typeof APP_COLORS) =>
  `light-dark(${APP_COLORS[name].join(", ")})`;

/**
 * One file with everything it needs: without connection there is nowhere to
 * ask for more. `symbol` is the SVG of the brand, in its light colour. The
 * empty address of the link is the page that could not be opened.
 */
export function offlinePage(texts: OfflineTexts, symbol: string): string {
  const drawing = symbol
    .replace("<svg ", '<svg aria-hidden="true" ')
    .replace(' role="img"', "")
    .replace(/<title>.*?<\/title>/, "")
    .replaceAll(APP_COLORS.logo[0], "var(--logo)");
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(texts.documentTitle)}</title>
<style>
:root{color-scheme:light dark;--logo:${css("logo")}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:${css("background")};color:${css("foreground")};font:400 15px/1.5 Geist,system-ui,sans-serif}
main{max-width:360px;text-align:center}
svg{width:72px;height:72px}
h1{margin:16px 0 0;font-size:24px;line-height:1.2;font-weight:600}
p{margin:8px 0 24px;color:${css("ink-muted")};text-wrap:pretty}
a{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border-radius:7px;background:${css("action")};color:${css("on-action")};font-weight:550;text-decoration:none}
a:hover{background:${css("action-hover")}}
a:focus-visible{outline:2px solid ${css("accent-text")};outline-offset:2px}
</style>
</head>
<body>
<main>
${drawing}
<h1>${escapeHtml(texts.title)}</h1>
<p>${escapeHtml(texts.body)}</p>
<a href="">${escapeHtml(texts.retry)}</a>
</main>
</body>
</html>`;
}

/** Stricter than the pages of the app: it runs nothing and asks for nothing. */
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

/** The text of `/sw.js`. */
export function offlineWorker(page: string): string {
  return `const PAGE = ${JSON.stringify(page)};
const HEADERS = ${JSON.stringify(HEADERS)};

// It keeps nothing, so a new version can take over at once.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { method, mode } = event.request;
  if (mode !== "navigate" || method !== "GET") return;
  event.respondWith(
    fetch(event.request).catch(
      () => new Response(PAGE, { status: 503, headers: HEADERS }),
    ),
  );
});
`;
}
