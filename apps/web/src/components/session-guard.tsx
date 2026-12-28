"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { forgetErasmo } from "../app/estudiante/_erasmo/store";
import { setPageAccount } from "../lib/account-fetch";
import { DEFAULT_NEXT_PATH } from "../lib/safe-redirect";
import {
  isSessionEnded,
  reportOtherAccount,
  restoreSession,
  useInterruption,
} from "../lib/session-ended";
import {
  ANSWER_MS,
  recheckSession,
  useSessionWatch,
  whoIsIn,
} from "../lib/session-watch";
import { Button } from "./ui/button";

/** Emptied as soon as the session ends, also while they are being shown. */
const SECRETS = [
  'input[type="password"]',
  'input[autocomplete$="-password"]',
  'input[autocomplete="one-time-code"]',
].join();

/**
 * Ties a page to the account it was drawn for. It hides the page when the
 * session ends and shows it again only once the server has drawn it for the
 * same account, with the permissions of now. The page stays mounted meanwhile,
 * so what the student was writing is kept in memory; passwords and codes are
 * not. With another account it is thrown away, its address too.
 */
export function SessionGuard({
  accountId,
  isPublic = false,
  children,
}: {
  /** Who the page was made for; null for a visitor. */
  accountId: string | null;
  /** Whether anybody may read it, so that signing out does not hide it. */
  isPublic?: boolean;
  children: ReactNode;
}) {
  const interruption = useInterruption();
  const ended = interruption !== null;
  const content = useRef<HTMLDivElement>(null);

  // A refresh can also bring the page of somebody else, under what was being
  // done in this one. Signing in or out changes the account to or from none.
  const [drawnFor, setDrawnFor] = useState(accountId);
  const discarded =
    interruption?.reason === "otherAccount" ||
    (drawnFor !== null && accountId !== null && drawnFor !== accountId);
  if (!discarded && drawnFor !== accountId) setDrawnFor(accountId);

  useLayoutEffect(() => {
    // What is left of the page before must not go on, nor speak for the other.
    if (discarded) return reportOtherAccount();
    setPageAccount(accountId);
    return () => setPageAccount(null);
  }, [accountId, discarded]);
  // What was interrupted is this page, not the one that replaces it.
  useLayoutEffect(() => restoreSession, []);

  useSessionWatch(accountId, isPublic);

  // Wherever it was closed: here, in another tab, on expiring or on deleting
  // the account. What was asked is not for whoever comes next.
  const over =
    !accountId || (ended && interruption.reason !== "unchecked") || discarded;
  useEffect(() => {
    if (over) forgetErasmo();
  }, [over]);

  // By now the page is empty: nothing in it asks before leaving, and its
  // address, which may hold a search, is not for the other account.
  useEffect(() => {
    if (discarded) window.location.replace(DEFAULT_NEXT_PATH);
  }, [discarded]);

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

  // A page kept in the history is left hidden, so that it is not seen when it
  // comes back, before `useSessionWatch` can do anything.
  const left = useRef<number | null>(null);
  useEffect(() => {
    if (!accountId) return;
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted || !content.current || isSessionEnded()) return;
      left.current = window.scrollY;
      content.current.hidden = true;
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [accountId]);

  useLayoutEffect(() => {
    if (!ended) return;
    for (const field of content.current?.querySelectorAll<HTMLInputElement>(
      SECRETS,
    ) ?? [])
      field.value = "";
    const scroll = left.current ?? window.scrollY;
    left.current = null;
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

  return (
    <>
      <div ref={content} hidden={ended} className="session-guard">
        {discarded ? null : <Fragment key={accountId}>{children}</Fragment>}
      </div>
      {interruption?.reason === "ended" && !discarded ? (
        <SessionEndedNotice
          accountId={accountId}
          // `returnTo` has already gone through `returnPath`.
          signIn={`/entrar?siguiente=${encodeURIComponent(interruption.returnTo)}`}
        />
      ) : null}
      {interruption?.reason === "unchecked" && accountId ? (
        <SessionUncheckedNotice
          accountId={accountId}
          failed={interruption.failed}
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
}: {
  accountId: string | null;
  signIn: string;
}) {
  const t = useTranslations("SessionEnded");
  const [state, setState] = useState<
    "idle" | "checking" | "signedOut" | "failed" | "drawing" | "drawn"
  >("idle");
  const router = useRouter();
  const [refreshing, refresh] = useTransition();

  async function resume() {
    setState("checking");
    const who = await whoIsIn(accountId);
    if (who === "unknown") setState("failed");
    else if (who === "nobody") setState("signedOut");
    else if (who === "other") reportOtherAccount();
    // Same account, but perhaps not the same permissions: the server draws the
    // page again, still hidden, and what is no longer allowed goes away.
    else {
      setState("drawing");
      refresh(() => {
        router.refresh();
        setState("drawn");
      });
    }
  }
  const drawn = state === "drawn" && !refreshing;
  useEffect(() => {
    if (drawn) restoreSession();
  }, [drawn]);

  // The page is not waited for without an end.
  const drawing = state === "drawing";
  useEffect(() => {
    if (!drawing) return;
    const late = setTimeout(() => setState("failed"), ANSWER_MS);
    return () => clearTimeout(late);
  }, [drawing]);
  // If it fails, however late, Next loads it whole, and what was written would
  // go with it: the browser asks first.
  const leaving = drawing || refreshing;
  useLayoutEffect(() => {
    if (!leaving) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
      // It only runs if the page stays.
      setTimeout(() => setState("failed"));
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [leaving]);
  const waiting = state === "checking" || drawing;

  return (
    <NoticeDialog title={t("title")} body={t("body")}>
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
        aria-disabled={waiting}
        onClick={() => {
          if (!waiting) void resume();
        }}
      >
        {t(waiting ? "checking" : "resume")}
      </Button>
      <p role="status" className="text-sm text-pretty empty:hidden">
        {state === "signedOut" || state === "failed" ? t(state) : null}
      </p>
      <Button asChild variant="link" className={BUTTON}>
        <a href={signIn}>{t("here")}</a>
      </Button>
    </NoticeDialog>
  );
}

/**
 * Over a page brought back from the history. Without a connection it stays
 * hidden, since somebody else may be looking, but it says so, tries again on
 * its own when the connection is back and can always be left.
 */
function SessionUncheckedNotice({
  accountId,
  failed,
}: {
  accountId: string;
  failed: boolean;
}) {
  const t = useTranslations("SessionUnchecked");
  useEffect(() => {
    const again = () => void recheckSession(accountId);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [accountId]);
  return (
    <NoticeDialog title={t("title")} body={t("body")}>
      <p role="status" className="text-sm text-pretty">
        {t(failed ? "failed" : "checking")}
      </p>
      <Button
        type="button"
        className={BUTTON}
        // Disabling it would drop the keyboard focus.
        aria-disabled={!failed}
        onClick={() => void recheckSession(accountId)}
      >
        {t("again")}
      </Button>
      <Button asChild variant="link" className={BUTTON}>
        <a href="/">{t("leave")}</a>
      </Button>
    </NoticeDialog>
  );
}

/** In place of a page that is hidden: it cannot be closed. */
function NoticeDialog({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Modal, so that no dialog left open underneath takes the keyboard.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="session-notice-title"
      aria-describedby="session-notice-body"
      className="session-ended-dialog"
      onCancel={(event) => event.preventDefault()}
      // The browser may close it anyway when Escape is pressed again.
      onClose={() => dialog.current?.showModal()}
    >
      <h2
        id="session-notice-title"
        className="font-display text-2xl font-medium text-foreground"
      >
        {title}
      </h2>
      <p
        id="session-notice-body"
        className="mt-3 text-sm leading-relaxed text-muted-foreground"
      >
        {body}
      </p>
      <div className="mt-5 flex flex-col gap-3">{children}</div>
    </dialog>
  );
}
