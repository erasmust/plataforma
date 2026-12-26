"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useRef } from "react";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Short lists are read faster than searched. */
export const SEARCH_FROM = 6;

export function CatalogSearch({
  label,
  query,
  onChange,
  inputRef,
}: {
  label: string;
  query: string;
  onChange: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-md border border-input bg-surface px-3.5 text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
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
        ref={inputRef}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1 bg-transparent py-2 text-base text-foreground outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

/** Nothing matches: say so and offer the way back to the whole list. */
export function CatalogNoResults({ onReset }: { onReset: () => void }) {
  const t = useTranslations("PublicCatalog");
  return (
    <div className="border-t pt-4">
      <p className="font-semibold">{t("noResults")}</p>
      <p className="mt-1 text-muted-foreground">{t("noResultsHelp")}</p>
      <button
        type="button"
        onClick={onReset}
        className={`mt-1 min-h-11 cursor-pointer rounded-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover ${focus}`}
      >
        {t("clearSearch")}
      </button>
    </div>
  );
}

/** Clears the query and returns the focus to the field. */
export function useSearchReset(setQuery: (query: string) => void) {
  const inputRef = useRef<HTMLInputElement>(null);
  return {
    inputRef,
    reset: () => {
      setQuery("");
      inputRef.current?.focus();
    },
  };
}
