import Link from "next/link";
import { Button, buttonVariants } from "./ui/button";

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
      <h1 className="text-display font-bold">{title}</h1>
      <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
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
