import { parse } from "node-html-parser";
import { extractText, getDocumentProxy } from "unpdf";
import { decodeHtmlBytes } from "../extraction/html-parser.ts";
import { type PoliteHttpOptions, politeHttpRequest } from "../http-polite.ts";
import { defaultReviewDay, type FactFile, FORBIDDEN_HOSTS } from "./model.ts";

export type QuoteCheck = {
  scope: string;
  id: string;
  url: string;
  quote: string;
  /**
   * `unreadable` says nothing about the quote: robots.txt, a reservation, an
   * error or a page that only exists with JavaScript.
   */
  status: "found" | "changed" | "unreadable";
  reason?: string;
};

/** Below this a page gave us a shell and not its content. */
const MIN_PAGE_TEXT = 200;

/**
 * Same words in the same order. Spaces go away on both sides: whether two
 * cells or a line break carry one depends on the reader, not on the page.
 */
const bare = (text: string) =>
  text.normalize("NFC").replace(/[\s\u00ad\u200b-\u200d\ufeff]+/g, "");

/** «[…]» in a quote marks what was left out: its pieces have to follow. */
export function quoteAppears(quote: string, page: string): boolean {
  const text = bare(page);
  let from = 0;
  for (const piece of quote.split(/\[(?:…|\.{3})\]/).map(bare)) {
    const at = text.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return true;
}

async function pageText(
  bytes: Uint8Array,
  contentType: string | null,
): Promise<string> {
  const isPdf =
    contentType?.toLowerCase().includes("pdf") ||
    new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
  if (isPdf) {
    const proxy = await getDocumentProxy(new Uint8Array(bytes));
    try {
      return (await extractText(proxy, { mergePages: true })).text;
    } finally {
      await proxy.loadingTask.destroy();
    }
  }
  const page = parse(decodeHtmlBytes(bytes, contentType, "utf-8"), {
    comment: false,
  });
  for (const node of page.querySelectorAll("script, style, template"))
    node.remove();
  return page.text;
}

/**
 * Opens every quoted page once, through the same door as the guides
 * (robots.txt, pace per host, reservations), and says which quotes are still
 * there. It changes nothing: a person decides what to do with each change.
 */
export async function checkQuotes(
  files: readonly FactFile[],
  options: PoliteHttpOptions & {
    onPage?: (url: string, done: number, total: number) => void;
  } = {},
): Promise<QuoteCheck[]> {
  const { onPage, ...http } = options;
  const checks: QuoteCheck[] = [];
  const byUrl = new Map<string, Omit<QuoteCheck, "status">[]>();
  for (const { scope, facts } of files)
    for (const fact of facts)
      for (const item of fact.evidence) {
        if (item.kind === "record") continue;
        const { quote, url } = item;
        const page = new URL(url);
        page.hash = "";
        const quotes = byUrl.get(page.href) ?? [];
        byUrl.set(page.href, quotes);
        quotes.push({ scope, id: fact.id, url, quote });
      }

  let done = 0;
  for (const [url, quotes] of byUrl) {
    onPage?.(url, ++done, byUrl.size);
    const result = await politeHttpRequest({
      ...http,
      url,
      blockedHosts: [...FORBIDDEN_HOSTS, ...(http.blockedHosts ?? [])],
    });
    let text = "";
    let reason = result.outcome === "ok" ? "" : result.errorCode;
    if (result.outcome === "ok") {
      try {
        text = await pageText(result.bytes, result.contentType);
      } catch {
        reason = "UNREADABLE_DOCUMENT";
      }
    }
    const short = bare(text).length < MIN_PAGE_TEXT;
    for (const quote of quotes) {
      if (!reason && quoteAppears(quote.quote, text))
        checks.push({ ...quote, status: "found" });
      else if (reason || short)
        checks.push({
          ...quote,
          status: "unreadable",
          reason: reason || "NO_TEXT",
        });
      else checks.push({ ...quote, status: "changed" });
    }
  }
  return checks;
}

/**
 * New dates for the quotes that were just read again word for word. What names
 * a course or a day is left alone: its page may say the same and be of the
 * past, so that one needs somebody to look for the new one.
 */
export function renewQuotes(
  files: readonly FactFile[],
  checks: readonly QuoteCheck[],
  today: string,
): FactFile[] {
  const found = new Set(
    checks
      .filter(({ status }) => status === "found")
      .map(({ id, url, quote }) => JSON.stringify([id, url, quote])),
  );
  return files.map((file) => {
    let renewed = false;
    const facts = file.facts.map((fact) => {
      if (fact.course || fact.date || fact.estimate) return fact;
      const evidence = fact.evidence.map((item) => {
        if (
          item.kind !== "quote" ||
          item.checkedOn === today ||
          !found.has(JSON.stringify([fact.id, item.url, item.quote]))
        )
          return item;
        renewed = true;
        return {
          ...item,
          checkedOn: today,
          reviewBy: defaultReviewDay(today),
        };
      });
      return { ...fact, evidence };
    });
    return renewed ? { ...file, facts } : file;
  });
}
