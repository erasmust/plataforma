import type { ReactNode } from "react";

/** Title on the left and its rows on the right; stacked on small screens. */
export function SettingsSection({
  id,
  headingId,
  title,
  lead,
  children,
}: {
  id?: string;
  headingId: string;
  title: string;
  lead?: string;
  children?: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="grid scroll-mt-6 gap-x-9 gap-y-3 border-t pt-7 first:border-t-0 first:pt-0 md:grid-cols-[220px_minmax(0,1fr)]"
    >
      <div>
        <h2 id={headingId} className="text-lg font-semibold text-pretty">
          {title}
        </h2>
        {lead ? (
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            {lead}
          </p>
        ) : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** One setting: what it is, what it says today and its control. */
export function SettingsRow({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0 flex-[1_1_200px] leading-normal wrap-anywhere">
        <p className="font-medium">{title}</p>
        {detail ? (
          <p className="text-sm text-pretty text-muted-foreground">{detail}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
