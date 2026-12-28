"use client";

import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { authClient } from "../lib/auth-client";
import { restoreSession, useSessionEnded } from "../lib/session-ended";
import { Button } from "./ui/button";

/** Emptied as soon as the session ends, also while they are being shown. */
const SECRETS = [
  'input[type="password"]',
  'input[autocomplete$="-password"]',
  'input[autocomplete="one-time-code"]',
].join();

/**
 * Hides a signed-in page when its session ends and shows it again only once
 * the server confirms that the same account is back. The page stays mounted
 * meanwhile, so what the student was writing is kept in memory; passwords and
 * codes are not. With another account it is thrown away and loaded again.
 */
export function SessionGuard({
  accountId,
  children,
}: {
  /** Who the page was made for; null for a visitor. */
  accountId: string | null;
  children: ReactNode;
}) {
  const returnTo = useSessionEnded();
  const ended = returnTo !== null;
  const content = useRef<HTMLDivElement>(null);
  const [discarded, setDiscarded] = useState(false);

  // The button that asked for something is often disabled while it waits, and
  // by the time of the answer the browser has already taken its focus away.
  const focused = useRef<EventTarget | null>(null);
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (content.current?.contains(event.target as Node))
        focused.current = event.target;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);

  useLayoutEffect(() => {
    if (!ended) return;
    for (const field of content.current?.querySelectorAll<HTMLInputElement>(
      SECRETS,
    ) ?? [])
      field.value = "";
    const scroll = window.scrollY;
    // The shortcuts of the page belong to what is hidden. What the browser
    // does with a key (Tab, Enter) is not affected.
    const mute = (event: KeyboardEvent) => event.stopImmediatePropagation();
    window.addEventListener("keydown", mute, true);
    return () => {
      window.removeEventListener("keydown", mute, true);
      requestAnimationFrame(() => {
        window.scrollTo({ top: scroll, behavior: "instant" });
        if (focused.current instanceof HTMLElement)
          focused.current.focus({ preventScroll: true });
        if (document.activeElement === document.body)
          content.current
            ?.querySelector<HTMLElement>("main")
            ?.focus({ preventScroll: true });
      });
    };
  }, [ended]);

  function discard() {
    // Out of the page first: the browser would fill the fields in again.
    flushSync(() => setDiscarded(true));
    window.location.reload();
  }

  return (
    <>
      <div ref={content} hidden={ended} className="contents">
        {discarded ? null : children}
      </div>
      {returnTo !== null ? (
        <SessionEndedNotice
          accountId={accountId}
          // `returnTo` has already gone through `returnPath`.
          signIn={`/entrar?siguiente=${encodeURIComponent(returnTo)}`}
          onOtherAccount={discard}
        />
      ) : null}
    </>
  );
}

/** Its text takes two lines on a narrow phone. */
const BUTTON = "h-auto min-h-11 whitespace-normal text-center lg:h-auto";

function SessionEndedNotice({
  accountId,
  signIn,
  onOtherAccount,
}: {
  accountId: string | null;
  signIn: string;
  onOtherAccount: () => void;
}) {
  const t = useTranslations("SessionEnded");
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<
    "idle" | "checking" | "signedOut" | "failed"
  >("idle");

  // Modal, so that no dialog left open underneath takes the keyboard.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function resume() {
    setState("checking");
    const { data, error } = await authClient.getSession({
      query: { disableCookieCache: true },
    });
    if (error) setState("failed");
    else if (!data) setState("signedOut");
    else if (data.user.id === accountId) restoreSession();
    else onOtherAccount();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="session-ended-title"
      aria-describedby="session-ended-body"
      className="session-ended-dialog"
      onCancel={(event) => event.preventDefault()}
      // The browser may close it anyway when Escape is pressed again.
      onClose={() => dialog.current?.showModal()}
    >
      <h2
        id="session-ended-title"
        className="font-display text-2xl font-medium text-foreground"
      >
        {t("title")}
      </h2>
      <p
        id="session-ended-body"
        className="mt-3 text-sm leading-relaxed text-muted-foreground"
      >
        {t("body")}
      </p>
      <div className="mt-5 flex flex-col gap-3">
        <Button asChild className={BUTTON}>
          <a href={signIn} target="_blank" rel="noopener">
            {t("otherTab")}
          </a>
        </Button>
        <Button
          type="button"
          variant="outline"
          className={BUTTON}
          // Disabling it would drop the keyboard focus.
          aria-disabled={state === "checking"}
          onClick={() => {
            if (state !== "checking") void resume();
          }}
        >
          {t(state === "checking" ? "checking" : "resume")}
        </Button>
        <p role="status" className="text-sm text-pretty empty:hidden">
          {state === "signedOut" || state === "failed" ? t(state) : null}
        </p>
        <Button asChild variant="link" className={BUTTON}>
          <a href={signIn}>{t("here")}</a>
        </Button>
      </div>
    </dialog>
  );
}
