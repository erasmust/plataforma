import type { ReactNode } from "react";

type AuthNoticeIcon = "mail" | "check";

function NoticeEmblem({ icon }: { icon: AuthNoticeIcon }) {
  return (
    <div
      aria-hidden="true"
      className="inline-flex size-11 items-center justify-center rounded-md border border-border bg-accent-soft text-accent-text"
    >
      {icon === "mail" ? (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.75"
            y="4.75"
            width="18.5"
            height="14.5"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M3.5 6.5L12 12.75L20.5 6.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="18.5" cy="5.5" r="2.25" fill="var(--coral)" />
        </svg>
      ) : (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="12"
            cy="12"
            r="9.25"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M8.25 12.25L10.75 14.75L15.75 9.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}

/** Framed surface card for post-submission confirmation steps in AuthFrame. */
export function AuthNotice({
  icon,
  body,
  action,
}: {
  icon: AuthNoticeIcon;
  body: string;
  action: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-6 pb-4">
      <NoticeEmblem icon={icon} />
      <p className="text-base leading-relaxed text-foreground">{body}</p>
      <div className="border-t border-border pt-2 text-sm">{action}</div>
    </div>
  );
}
