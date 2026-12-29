import { useTranslations } from "next-intl";

/** State of an equivalence: always an icon and a word. */
export function StatusLabel({
  status,
}: {
  status: "recommended" | "conditional";
}) {
  const t = useTranslations("Home");
  const recommended = status === "recommended";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-sm font-semibold ${recommended ? "bg-status-recommended-bg text-status-recommended" : "bg-status-conditional-bg text-status-conditional"}`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {recommended ? (
          <path d="m2.5 7.5 3 3 6-7" />
        ) : (
          <path d="M4.7 5a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1.1.8-1.1 1.5M7 11.4v.1" />
        )}
      </svg>
      {t(recommended ? "statusRecommended" : "statusConditional")}
    </span>
  );
}
