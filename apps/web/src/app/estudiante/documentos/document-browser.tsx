"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { downloadProposalPdf } from "../propuestas/download-pdf";
import { DocumentDetail, SavedDate } from "./document-detail";
import {
  type DocumentIndex,
  filterDocuments,
  type SavedDocument,
} from "./documents";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const link = `min-h-11 cursor-pointer rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 ${focus}`;

function DownloadIcon() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
    </svg>
  );
}

type Feedback = {
  id: string;
  source: "row" | "detail";
  state: "working" | "done" | "error";
};

export function DocumentBrowser({
  index,
  initialId,
}: {
  index: DocumentIndex;
  initialId: string | undefined;
}) {
  const t = useTranslations("StudentDocuments");
  const pdf = useTranslations("StudentProposals");
  const [query, setQuery] = useState("");
  const [destination, setDestination] = useState("");
  const [active, setActive] = useState(initialId);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const detail = useRef<HTMLElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  const { items, selected } = filterDocuments(
    index,
    query,
    destination,
    active,
  );
  const busy = feedback?.state === "working";

  function show(item: SavedDocument) {
    setActive(item.id);
    // After React updates the detail, let keyboard and mobile users start at
    // its heading even when the previous version was taller than the screen.
    requestAnimationFrame(() => {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({
        block: window.matchMedia("(max-width: 1279px)").matches
          ? "start"
          : "nearest",
      });
    });
  }
  async function download(item: SavedDocument, source: Feedback["source"]) {
    if (busy) return;
    const target = { id: item.id, source };
    setFeedback({ ...target, state: "working" });
    try {
      await downloadProposalPdf(item.id, item.filename);
      setFeedback({ ...target, state: "done" });
    } catch {
      setFeedback({ ...target, state: "error" });
    }
  }
  function action(item: SavedDocument, source: Feedback["source"]) {
    const state =
      feedback?.id === item.id && feedback.source === source
        ? feedback.state
        : null;
    const args = { destination: item.label, number: item.number };
    const failed = state === "error";
    const working = state === "working";
    const text = working
      ? pdf("exportPdfWorking")
      : t(failed ? "retry" : "download", args);
    const label = `${text} · ${pdf("exportPdfUnofficial")}`;
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-disabled={!!busy}
          title={label}
          onClick={() => download(item, source)}
          className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md aria-disabled:cursor-wait ${focus} ${source === "row" ? "w-11 text-accent-text hover:bg-stone" : "w-full bg-action px-6 font-semibold text-on-action hover:bg-action-hover sm:w-auto"}`}
        >
          <DownloadIcon />
          {source === "detail" ? (
            <span>
              {working ? text : t(failed ? "retryShort" : "downloadShort")}
            </span>
          ) : null}
        </button>
        <p
          role="status"
          className={`text-sm empty:hidden ${source === "row" ? "col-span-full px-3 pb-2" : "min-w-0 flex-1"} ${failed ? "text-destructive" : "text-accent-text"}`}
        >
          {failed
            ? t("failed", args)
            : state === "done"
              ? t("requested", args)
              : working && source === "row"
                ? text
                : null}
        </p>
      </>
    );
  }
  const compact =
    index.destinations.length > 4 ||
    index.destinations.some((d) => d.label.length > 30);
  const choices = [{ id: "", label: t("all") }, ...index.destinations];
  return (
    <div className="@container min-w-0 [overflow-wrap:anywhere]">
      <div className="mb-7 flex flex-wrap items-center gap-3">
        <label className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md border border-border-control bg-surface px-3 text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:w-[300px]">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
            className="shrink-0"
          >
            <circle cx="10" cy="10" r="7" />
            <path d="m16 16 5 5" />
          </svg>
          <input
            ref={input}
            type="search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("search")}
            placeholder={t("placeholder")}
            className="min-w-0 flex-1 bg-transparent py-2 text-base text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
        {index.destinations.length > 1 ? (
          <div className="min-w-0 max-w-full flex-auto sm:flex-1">
            <select
              aria-label={t("filter")}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              className={`min-h-11 w-full max-w-full rounded-md border border-border-control bg-surface px-3 text-base sm:w-auto ${focus} ${compact ? "" : "sm:hidden"}`}
            >
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            {!compact ? (
              <fieldset
                aria-label={t("filter")}
                className="hidden flex-wrap gap-2 sm:flex"
              >
                {choices.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    aria-pressed={destination === c.id}
                    onClick={() => setDestination(c.id)}
                    className={`min-h-9 cursor-pointer rounded-full border px-4 py-1 text-sm hover:bg-stone aria-pressed:border-accent-text aria-pressed:bg-accent-soft aria-pressed:font-semibold aria-pressed:text-accent-text ${focus}`}
                  >
                    {c.label}
                  </button>
                ))}
              </fieldset>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="grid items-start gap-x-10 gap-y-9 @4xl:grid-cols-[320px_minmax(0,1fr)]">
        <section aria-labelledby="document-results" className="min-w-0">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="document-results"
              className="text-lg font-semibold"
              aria-live="polite"
            >
              {t("count", { count: items.length })}
            </h2>
            {items.length > 1 ? (
              <span className="text-sm text-muted-foreground">
                {t("order")}
              </span>
            ) : null}
          </div>
          {!selected ? (
            <div className="border-t pt-4">
              <h3 className="text-base font-semibold">{t("none")}</h3>
              <p className="mt-1 text-muted-foreground">{t("noneHelp")}</p>
              <button
                type="button"
                className={`mt-1 ${link}`}
                onClick={() => {
                  setDestination("");
                  setQuery("");
                  input.current?.focus();
                }}
              >
                {t("reset")}
              </button>
            </div>
          ) : (
            <>
              <ol className="divide-y border-y">
                {items.map((item) => {
                  const current = item.id === selected.id;
                  return (
                    <li
                      key={item.id}
                      className={`my-1 grid grid-cols-[minmax(0,1fr)_44px] items-center rounded-md pr-1 ${current ? "bg-accent-soft" : "hover:bg-stone"}`}
                    >
                      <button
                        type="button"
                        aria-current={current ? "true" : undefined}
                        aria-controls="document-detail"
                        ref={current ? activeRow : null}
                        onClick={() => show(item)}
                        className={`flex min-w-0 cursor-pointer flex-col items-start rounded-md px-3 py-2.5 text-left ${focus}`}
                      >
                        <span className="leading-snug font-semibold">
                          {item.label}{" "}
                          <span className="font-data text-sm text-accent-text">
                            {t("version", { number: item.number })}
                          </span>
                        </span>
                        <span className="mt-0.5 text-sm">{item.title}</span>
                        <span className="font-data text-sm text-muted-foreground">
                          <SavedDate item={item} />
                        </span>
                      </button>
                      {action(item, "row")}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-3 text-sm text-muted-foreground">
                {t("retained")}
              </p>
            </>
          )}
        </section>
        {selected ? (
          <section
            id="document-detail"
            ref={detail}
            aria-labelledby="document-heading"
            tabIndex={-1}
            className="min-w-0 scroll-my-24 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-ring"
          >
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              {action(selected, "detail")}
            </div>
            <DocumentDetail item={selected} />
            <button
              type="button"
              onClick={() => {
                activeRow.current?.focus();
                activeRow.current?.scrollIntoView({ block: "center" });
              }}
              className={`mt-3 cursor-pointer @4xl:hidden ${link}`}
            >
              <span aria-hidden="true">↑ </span>
              {t("back")}
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}
