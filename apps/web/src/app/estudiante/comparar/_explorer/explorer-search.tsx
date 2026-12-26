"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

function buildSearchHref(
  path: string,
  q: string,
  filters: readonly string[],
  sort: string,
  compare: readonly string[],
): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (filters.length) params.set("filtro", filters.join(","));
  if (sort !== "recomendados") params.set("orden", sort);
  if (compare.length) params.set("elegidos", compare.join(","));
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/**
 * Search bar of the Explorer (#223): plain GET form so it works identically
 * without JavaScript, enhanced with `/` keyboard focus, smooth client
 * navigation, URL synchronization when filters are cleared, and a clear link.
 */
export function ExplorerSearchForm({
  path,
  q,
  filters,
  sort,
  compare,
  clearHref,
  label,
  placeholder,
  submitLabel,
  clearLabel,
  shortcutHint,
}: {
  path: string;
  q: string;
  filters: readonly string[];
  sort: string;
  /** Destinations ticked to compare: a search keeps them. */
  compare: readonly string[];
  clearHref: string;
  label: string;
  placeholder: string;
  submitLabel: string;
  clearLabel: string;
  shortcutHint: string;
}) {
  const router = useRouter();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(q);

  useEffect(() => {
    setValue(q);
  }, [q]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("input, textarea, select, [contenteditable='true']") ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector("dialog[open]")) {
        return;
      }
      const input = inputRef.current;
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = buildSearchHref(
      path,
      value.trim().slice(0, 100),
      filters,
      sort,
      compare,
    );
    router.push(next, { scroll: false });
  }

  return (
    <form
      method="get"
      action={path}
      aria-label={label}
      onSubmit={handleSubmit}
      className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap"
    >
      <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-border-strong bg-surface px-3.5 focus-within:border-action focus-within:outline-2 focus-within:outline-offset-0 focus-within:outline-ring">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        >
          <circle cx="10.5" cy="10.5" r="6.8" />
          <path d="m16 16 5 5" />
        </svg>
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        <input
          id={inputId}
          ref={inputRef}
          type="search"
          name="q"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          aria-keyshortcuts="/"
          autoComplete="off"
          className="min-h-10 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
        />
        {q ? (
          <Link
            href={clearHref}
            scroll={false}
            aria-label={clearLabel}
            className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-stone hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </Link>
        ) : (
          <kbd className="hidden shrink-0 rounded border border-border-strong bg-surface px-1.5 py-0.5 font-data text-xs text-muted-foreground sm:inline-block">
            {shortcutHint}
          </kbd>
        )}
      </div>
      {filters.length ? (
        <input type="hidden" name="filtro" value={filters.join(",")} />
      ) : null}
      {sort !== "recomendados" ? (
        <input type="hidden" name="orden" value={sort} />
      ) : null}
      {compare.length ? (
        <input type="hidden" name="elegidos" value={compare.join(",")} />
      ) : null}
      <button
        type="submit"
        className="min-h-11 shrink-0 rounded-md border border-border-strong bg-surface px-4 text-sm font-medium text-foreground hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {submitLabel}
      </button>
    </form>
  );
}
