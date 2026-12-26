import type { CellStatus, RuleView } from "./matrix";

/** Colour of the status word and icon. */
export const STATUS_TEXT: Record<CellStatus, string> = {
  recomendada: "text-status-recommended",
  condicional: "text-status-conditional",
  sin_evaluar: "text-status-not-evaluated",
  sin_cubrir: "text-status-not-evaluated",
  sin_analisis: "text-status-not-evaluated",
  analizando: "text-status-not-evaluated",
  fallido: "text-status-unconfirmed",
};

/** Soft background and border of a matrix cell (canvas Main). */
export const STATUS_CELL: Record<CellStatus, string> = {
  recomendada: "border-status-recommended-border bg-status-recommended-bg",
  condicional: "border-status-conditional-border bg-status-conditional-bg",
  sin_evaluar: "border-status-not-evaluated-border bg-status-not-evaluated-bg",
  sin_cubrir:
    "border-dashed border-status-not-evaluated-border bg-status-not-evaluated-bg",
  sin_analisis: "border-dashed border-border-strong bg-transparent",
  analizando: "border-status-not-evaluated-border bg-status-not-evaluated-bg",
  fallido: "border-status-unconfirmed-border bg-status-unconfirmed-bg",
};

const PATHS: Record<CellStatus | "a_revisar", React.ReactNode> = {
  recomendada: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M5.3 8.3l1.8 1.8 3.6-3.8" />
    </>
  ),
  condicional: (
    <>
      <path d="M8 2.3l6 10.6H2z" />
      <path d="M8 6.6v3" />
      <path d="M8 11.6h.01" />
    </>
  ),
  // An analysis to look at again: never the warning of «Condicional».
  a_revisar: (
    <>
      <path d="M13.7 8.6a5.8 5.8 0 1 1-1.6-4.7l1.6 1.6" />
      <path d="M13.8 2v3.6h-3.6" />
    </>
  ),
  sin_evaluar: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M5.5 8h5" />
    </>
  ),
  sin_cubrir: <circle cx="8" cy="8" r="6.4" strokeDasharray="2.4 2" />,
  sin_analisis: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M8 5.3v5.4M5.3 8h5.4" />
    </>
  ),
  analizando: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M8 4.8V8l2.2 1.4" />
    </>
  ),
  fallido: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M8 4.9v3.6M8 11.1h.01" />
    </>
  ),
};

/** Status icons of the canvas, decorative next to their word. */
export function StatusIcon({
  status,
  size = 13,
}: {
  status: keyof typeof PATHS;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {PATHS[status]}
    </svg>
  );
}

/** Small brand bookmark used for «En tu propuesta». */
export function ProposalMark() {
  return (
    <svg
      width="9"
      height="12"
      viewBox="0 0 30 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M2 3a3 3 0 0 1 3-3h15l8 8v31l-13-8.4L2 39z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Brand bookmark of the canvas tabs: action and art colours when in focus. */
export function TabBookmark({ on, size = 11 }: { on: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={Math.round((size * 40) / 30)}
      viewBox="0 0 30 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M2 3a3 3 0 0 1 3-3h15l8 8v31l-13-8.4L2 39z"
        style={{ fill: on ? "var(--action)" : "var(--border-strong)" }}
      />
      <path
        d="M20 0l8 8h-5.5A2.5 2.5 0 0 1 20 5.5z"
        style={{ fill: on ? "var(--art)" : "var(--brand-border)" }}
      />
    </svg>
  );
}

/** Status pill: soft background, border and text (canvas). */
export const STATUS_BADGE: Record<string, string> = {
  recomendada:
    "border-status-recommended-border bg-status-recommended-bg text-status-recommended",
  condicional:
    "border-status-conditional-border bg-status-conditional-bg text-status-conditional",
  sin_evaluar:
    "border-status-not-evaluated-border bg-status-not-evaluated-bg text-status-not-evaluated",
  sin_cubrir:
    "border-dashed border-status-not-evaluated-border bg-status-not-evaluated-bg text-status-not-evaluated",
};

/** Colour of a rule verdict. */
export const VERDICT_TEXT: Record<RuleView["verdict"], string> = {
  cumple: "text-status-recommended",
  no_cumple: "text-status-unconfirmed",
  no_se_puede_comprobar: "text-status-not-evaluated",
};

/** Icon of a rule verdict, beside its word. */
export function VerdictIcon({ verdict }: { verdict: RuleView["verdict"] }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {verdict === "cumple" ? (
        <path d="M3.5 8.4l3 3 6-6.4" />
      ) : verdict === "no_cumple" ? (
        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      ) : (
        <>
          <circle cx="8" cy="8" r="6.4" strokeDasharray="2.4 2" />
          <path d="M8 10.8h.01M6.6 6.3a1.5 1.5 0 1 1 1.9 1.5c-.4.2-.5.5-.5.9" />
        </>
      )}
    </svg>
  );
}
