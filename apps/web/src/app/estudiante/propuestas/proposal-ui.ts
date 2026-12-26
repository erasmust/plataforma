import type { MobilityPeriod, ProposalBlockStatus } from "@ea/mobility";

// Client components cannot import `@ea/mobility` values (it reaches the
// database), so the enum values are restated here and type-checked against it.
export const PERIOD_OPTIONS = [
  "S1",
  "S2",
  "anual",
  "desconocido",
] as const satisfies readonly MobilityPeriod[];

export const BLOCK_STATUS_OPTIONS = [
  "recomendada",
  "condicional",
  "sin_evaluar",
] as const satisfies readonly ProposalBlockStatus[];

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Same height and surface as the shared text input. */
export const SELECT_CLASS = `h-12 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-base disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

export const TEXTAREA_CLASS = `min-h-20 w-full rounded-md border border-input bg-surface px-3.5 py-2.5 text-base placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

/** A quiet action on its own line: a full touch target on phones. */
export const TEXT_ACTION = `inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-6 ${FOCUS}`;

/** Summary of a folded part, with its own chevron. */
export const SUMMARY = `flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm md:min-h-8 [&::-webkit-details-marker]:hidden ${FOCUS}`;

/** Only http(s) URLs are rendered as links to an original source. */
export function safeSourceHref(url: string | null): string | null {
  if (!url || /\s/.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? url
      : null;
  } catch {
    return null;
  }
}
