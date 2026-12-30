"use client";

import { catchError } from "next/error";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { Button } from "../../../../components/ui/button";
import { accountFetch } from "../../../../lib/account-fetch";
import { SUMMARY } from "../../propuestas/proposal-ui";
import { OPTIONS_PARAM } from "./join";

const SayContext = createContext<(text: string) => void>(() => {});

/**
 * What can be changed, folded. Looking for it reads every guide, so the server
 * only does it once it is open: it is asked for in the address, and again when
 * a link or a change left the page without it.
 */
export function BalanceOptions({
  asked,
  label,
  searching,
  failed,
  again,
  children,
}: {
  /** The page was drawn with them. */
  asked: boolean;
  label: string;
  searching: string;
  failed: string;
  again: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(asked);
  const [arrived, setArrived] = useState("");
  const [lost, setLost] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const [, ask] = useTransition();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams().toString();
  // It opens without this code: whoever was faster is not left waiting.
  useEffect(() => {
    if (details.current?.open) setOpen(true);
  }, []);
  useEffect(() => {
    if (!open || asked || lost) return;
    let left = false;
    const next = new URLSearchParams(params);
    next.set(OPTIONS_PARAM, "1");
    void isReachable().then((ok) => {
      if (left) return;
      if (ok) ask(() => router.replace(`${path}?${next}`, { scroll: false }));
      else setLost(true);
    });
    return () => {
      left = true;
    };
  }, [open, asked, lost, params, path, router]);
  return (
    <SayContext value={setArrived}>
      <details
        ref={details}
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        className="text-sm open:basis-full"
      >
        <summary
          className={`${SUMMARY} inline-flex font-medium text-accent-text underline underline-offset-4`}
        >
          {label}
        </summary>
        <IfItFails key={String(asked)} message={failed} again={again}>
          {lost ? (
            <Failed
              message={failed}
              again={again}
              onRetry={() => setLost(false)}
            />
          ) : (
            children
          )}
        </IfItFails>
      </details>
      <span aria-live="polite" className="sr-only">
        {open ? arrived || searching : null}
      </span>
    </SayContext>
  );
}

/** Says briefly what has just been drawn inside, or that it failed. */
export function Arrived({ text }: { text: string }) {
  const say = use(SayContext);
  useEffect(() => {
    say(text);
    return () => say("");
  }, [say, text]);
  return null;
}

/** Without an answer the router would leave the page to ask again. */
const isReachable = () =>
  accountFetch("/api/health", { cache: "no-store" }).then(
    (response) => response.ok,
    () => false,
  );

function Failed({
  message,
  again,
  onRetry,
}: {
  message: string;
  again: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
      <p>{message}</p>
      <Arrived text={message} />
      <Button
        type="button"
        variant="outline"
        onClick={(event) => {
          // The button goes away with the message.
          event.currentTarget
            .closest("details")
            ?.querySelector("summary")
            ?.focus();
          onRetry();
        }}
        className="h-auto min-h-11 md:pointer-fine:min-h-9"
      >
        {again}
      </Button>
    </div>
  );
}

/** Only what was looked for is lost, not the semester. */
const IfItFails = catchError(function SearchFailed(
  texts: { message: string; again: string },
  { retry },
) {
  return (
    <Failed
      {...texts}
      onRetry={() => void isReachable().then((ok) => ok && retry())}
    />
  );
});
