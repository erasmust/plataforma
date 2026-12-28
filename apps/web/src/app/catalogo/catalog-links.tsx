"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  CatalogNoResults,
  CatalogSearch,
  SEARCH_FROM,
  useSearchReset,
} from "./catalog-search";
import { filterByText } from "./filter";

/** Institutions or degrees: one row each, with a search box for long lists. */
export function CatalogLinks({
  kind,
  items,
}: {
  kind: "institutions" | "degrees";
  items: readonly {
    href: string;
    name: string;
    description?: string;
  }[];
}) {
  const t = useTranslations("PublicCatalog");
  const [query, setQuery] = useState("");
  const { inputRef, reset } = useSearchReset(setQuery);
  const visible = filterByText(items, query, ({ name }) => name);
  const titleId = `${kind}-title`;
  return (
    <section aria-labelledby={titleId} className="space-y-6">
      {items.length >= SEARCH_FROM ? (
        <CatalogSearch
          label={t(`${kind}Search`)}
          query={query}
          onChange={setQuery}
          inputRef={inputRef}
        />
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={titleId} className="text-lg">
          {t(kind)}
        </h2>
        {items.length ? (
          <p
            aria-live="polite"
            className="font-data text-sm text-muted-foreground"
          >
            {t(`${kind}Count`, { count: visible.length })}
          </p>
        ) : null}
      </div>
      {!items.length ? (
        <p className="border-t pt-4 text-muted-foreground">
          {t(kind === "institutions" ? "noInstitutions" : "noDegrees")}
        </p>
      ) : visible.length ? (
        <ul className="divide-y border-y">
          {visible.map(({ href, name, description }) => (
            <li key={href}>
              <Link
                href={href}
                className="group flex min-h-14 items-center justify-between gap-4 rounded-md px-3 py-3 font-semibold wrap-anywhere hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                {description ? (
                  <span className="min-w-0">
                    {name}
                    <span className="block text-sm font-normal text-muted-foreground">
                      {description}
                    </span>
                  </span>
                ) : (
                  name
                )}
                <span
                  aria-hidden="true"
                  className="shrink-0 text-accent-text transition-transform motion-safe:group-hover:translate-x-0.5"
                >
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <CatalogNoResults onReset={reset} />
      )}
    </section>
  );
}
