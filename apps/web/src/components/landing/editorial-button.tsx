import Link from "next/link";
import type { MouseEventHandler } from "react";
import { cn } from "../../lib/utils";

interface EditorialButtonBaseProps {
  label: string;
  className?: string;
}

interface EditorialLinkButtonProps extends EditorialButtonBaseProps {
  href: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  type?: never;
}

interface EditorialActionButtonProps extends EditorialButtonBaseProps {
  href?: undefined;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  type?: "button" | "submit" | "reset";
}

export type EditorialButtonProps =
  EditorialLinkButtonProps | EditorialActionButtonProps;

function EditorialButtonInner({ label }: { label: string }) {
  return (
    <>
      <span className="landing-editorial-btn__circle" aria-hidden="true">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
          className="landing-editorial-btn__arrow text-background"
        >
          <path
            d="M2.5 7H11.5M11.5 7L7.5 3M11.5 7L7.5 11"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="landing-editorial-btn__label text-sm font-medium tracking-[0.01em]">
        {label}
        <span className="landing-editorial-btn__underline" aria-hidden="true" />
      </span>
    </>
  );
}

/**
 * Signature editorial link/button inspired by pda.archi/en:
 * at rest a 26px circle scaled to 0.26 with underlined text shifted -19px;
 * on hover/focus the circle expands to 1, reveals an inline arrow and retracts
 * the underline to the right.
 */
export function EditorialButton(props: EditorialButtonProps) {
  const sharedClassName = cn(
    "landing-editorial-btn rounded-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
    props.className,
  );

  if (typeof props.href === "string") {
    return (
      <Link
        href={props.href}
        onClick={props.onClick}
        className={sharedClassName}
      >
        <EditorialButtonInner label={props.label} />
      </Link>
    );
  }

  return (
    <button
      type={props.type ?? "button"}
      onClick={props.onClick}
      className={sharedClassName}
    >
      <EditorialButtonInner label={props.label} />
    </button>
  );
}
