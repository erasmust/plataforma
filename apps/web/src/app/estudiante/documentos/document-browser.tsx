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
const link = `min-h-11 rounded-sm text-base font-medium text-accent-text underline underline-offset-4 ${focus}`;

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
    const text =
      state === "working"
        ? pdf("exportPdfWorking")
        : t(state === "error" ? "retry" : "download", args);
    const label = `${text} · ${pdf("exportPdfUnofficial")}`;
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-disabled={!!busy}
          title={label}
          onClick={() => download(item, source)}
          className={`flex min-h-11 items-center justify-center gap-2 rounded-md aria-disabled:cursor-wait ${focus} ${source === "row" ? "w-11 text-accent-text hover:bg-accent-soft" : "w-full bg-action px-3 py-3 text-base font-medium text-on-action hover:bg-action-hover"}`}
        >
          <DownloadIcon />
          {source === "detail" ? <span>{text}</span> : null}
        </button>
        <p
          role="status"
          className={`col-span-full text-sm empty:hidden ${source === "row" ? "px-3 py-1" : "mt-2 text-center"} ${state === "error" ? "text-destructive" : "text-accent-text"}`}
        >
          {state === "error"
            ? t("failed", args)
            : state === "done"
              ? t("requested", args)
              : state === "working" && source === "row"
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
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        {index.destinations.length > 1 ? (
          <div className="min-w-0 max-w-full flex-auto sm:flex-1">
            <select
              aria-label={t("filter")}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              className={`min-h-11 w-full max-w-full rounded-md border border-border-control bg-surface px-3 text-base ${focus} ${compact ? "" : "sm:hidden"}`}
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
                    className={`min-h-10 rounded-full border bg-surface px-3.5 py-2 text-sm text-ink-2 hover:border-accent-text aria-pressed:border-action aria-pressed:bg-action aria-pressed:text-on-action ${focus}`}
                  >
                    {c.label}
                  </button>
                ))}
              </fieldset>
            ) : null}
          </div>
        ) : null}
        <label className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md border border-border-control bg-surface px-3 text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:w-[302px]">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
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
            className="min-w-0 flex-1 bg-transparent py-2 text-md text-foreground outline-none placeholder:text-muted-foreground sm:text-base"
          />
        </label>
      </div>
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)] xl:gap-12">
        <section aria-labelledby="document-results" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2
              id="document-results"
              className="font-display text-[25px] font-semibold leading-tight tracking-tight"
              aria-live="polite"
            >
              {t("count", { count: items.length })}
            </h2>
            {items.length > 1 ? (
              <span className="text-xs text-muted-foreground">
                {t("order")}
              </span>
            ) : null}
          </div>
          {!selected ? (
            <div className="rounded-lg border bg-surface p-5">
              <h3 className="font-display text-xl font-semibold">
                {t("none")}
              </h3>
              <p className="mt-1 text-base text-ink-2">{t("noneHelp")}</p>
              <button
                type="button"
                className={link}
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
              <ol className="space-y-2">
                {items.map((item) => {
                  const current = item.id === selected.id;
                  return (
                    <li
                      key={item.id}
                      className="grid grid-cols-[minmax(0,1fr)_44px] items-center gap-x-1.5"
                    >
                      <button
                        type="button"
                        aria-current={current ? "true" : undefined}
                        aria-controls="document-detail"
                        ref={current ? activeRow : null}
                        onClick={() => show(item)}
                        className={`group flex min-w-0 items-center gap-3 rounded-lg border border-transparent border-b-border px-3 py-3 text-left hover:border-accent-text aria-current:border-accent-text aria-current:bg-surface aria-current:shadow-[inset_4px_0_0_var(--accent-text)] ${focus}`}
                      >
                        <span
                          aria-hidden="true"
                          className="relative grid h-11 w-9 shrink-0 place-items-end justify-center rounded-sm bg-accent-soft pb-1.5 font-data text-xs font-semibold text-accent-text [clip-path:polygon(0_0,68%_0,100%_26%,100%_100%,0_100%)] after:absolute after:top-0 after:right-0 after:size-3 after:rounded-bl-sm after:bg-coral group-aria-current:bg-action group-aria-current:text-on-action"
                        >
                          {t("pdf")}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
                          <span className="text-base leading-snug font-semibold group-aria-current:text-accent-text sm:text-md">
                            {item.label}{" "}
                            <span className="inline-block rounded bg-stone px-1.5 py-0.5 align-middle font-data text-xs font-medium text-ink-2 group-aria-current:bg-accent-soft group-aria-current:text-accent-text">
                              {t("version", { number: item.number })}
                            </span>
                          </span>
                          <span className="text-sm leading-snug text-ink-2">
                            {item.title}
                          </span>
                          <span className="font-data text-xs text-muted-foreground">
                            <SavedDate item={item} />
                          </span>
                        </span>
                      </button>
                      {action(item, "row")}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-5 flex items-start gap-2 px-2 text-sm text-muted-foreground">
                <svg
                  width="17"
                  height="17"
                  className="shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <rect x="5" y="10" width="14" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
                </svg>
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
            className="min-w-0 scroll-mt-24 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-ring xl:sticky xl:top-6 xl:scroll-mt-6"
          >
            <DocumentDetail
              item={selected}
              action={action(selected, "detail")}
            />
            <button
              type="button"
              onClick={() => {
                activeRow.current?.focus();
                activeRow.current?.scrollIntoView({ block: "center" });
              }}
              className={`mt-4 ${link}`}
            >
              ↑ {t("back")}
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}
