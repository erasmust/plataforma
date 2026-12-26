import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/** Route through the catalogue, title and one line of context. */
export function CatalogHeader({
  title,
  parents = [],
  children,
}: {
  title: string;
  parents?: readonly { href: string; name: string }[];
  children: ReactNode;
}) {
  const t = useTranslations("PublicCatalog");
  return (
    <header>
      {parents.length ? (
        <nav aria-label={t("breadcrumb")} className="mb-3">
          <ol className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            {parents.map(({ href, name }, index) => (
              <li key={href} className="flex min-w-0 items-center gap-x-2">
                <Link
                  href={href}
                  className="inline-block min-w-0 rounded-sm py-3 font-semibold text-accent-text underline underline-offset-4 wrap-anywhere hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:py-1"
                >
                  {name}
                </Link>
                {index < parents.length - 1 ? (
                  <span aria-hidden="true">/</span>
                ) : null}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <h1 className="text-display wrap-anywhere">{title}</h1>
      {children ? (
        <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
          {children}
        </p>
      ) : null}
    </header>
  );
}
