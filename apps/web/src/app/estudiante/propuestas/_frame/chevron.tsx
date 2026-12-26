/** Turns when the `group` details around it opens. */
export function Chevron() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-muted-foreground group-open:rotate-90 motion-safe:transition-transform"
    >
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}
