import Link from "next/link";
import { Button, buttonVariants } from "./ui/button";

/** A retry that fails again draws the screen anew, without the focused button. */
function focusIfLost(heading: HTMLHeadingElement | null) {
  if (document.activeElement === document.body) heading?.focus();
}

/**
 * What happened, a way to try again and a way out. The error itself is never
 * shown: the server log keeps it.
 */
export function ErrorScreen({
  title,
  body,
  retryLabel,
  homeLabel,
  onRetry,
}: {
  title: string;
  body: string;
  retryLabel: string;
  homeLabel: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert">
      <h1
        ref={focusIfLost}
        tabIndex={-1}
        className="text-display font-bold focus:outline-none"
      >
        {title}
      </h1>
      <p className="mt-2 max-w-prose text-pretty text-muted-foreground">
        {body}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="button" onClick={onRetry}>
          {retryLabel}
        </Button>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          {homeLabel}
        </Link>
      </div>
    </div>
  );
}
