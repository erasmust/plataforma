"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { authClient } from "./auth-client";
import {
  confirmSession,
  isSessionEnded,
  reportOtherAccount,
  reportSignedOut,
  reportUnchecked,
} from "./session-ended";
import { welcomeAnswers } from "./welcome-answers";

/**
 * What a tab tells the others of the same browser: the account its page was
 * drawn for, or null once the session is closed. A tab does not hear itself.
 */
type Notice = string | null;

let shared: BroadcastChannel | undefined;
/** None in some browsers: the tab still checks when it is seen again. */
function channel(): BroadcastChannel | undefined {
  if ("BroadcastChannel" in window) shared ??= new BroadcastChannel("session");
  return shared;
}

/** Once the server has closed the session, also when the account is deleted. */
export function tellSignedOut(): void {
  welcomeAnswers.forget();
  channel()?.postMessage(null satisfies Notice);
}

/** After this long without an answer, it is taken as lost. */
export const ANSWER_MS = 10_000;

/** Who is signed in, compared with the account of a page. */
export async function whoIsIn(
  accountId: string | null,
): Promise<"same" | "other" | "nobody" | "unknown"> {
  const { data, error } = await authClient.getSession({
    // Looking is not using it: the session does not last longer.
    query: { disableCookieCache: true, disableRefresh: true },
    fetchOptions: { timeout: ANSWER_MS },
  });
  if (error) return "unknown";
  if (!data) return "nobody";
  return data.user.id === accountId ? "same" : "other";
}

let rechecking = false;
/** For a page that has been away: hidden, also while there is no answer. */
export async function recheckSession(accountId: string): Promise<void> {
  if (rechecking) return;
  rechecking = true;
  reportUnchecked();
  const who = await whoIsIn(accountId);
  rechecking = false;
  if (who === "unknown") reportUnchecked(true);
  else if (who === "nobody") reportSignedOut();
  else if (who === "other") reportOtherAccount();
  else confirmSession();
}

/** A tab that is seen again asks for the session at most this often. */
const RECENT_MS = 60_000;

/**
 * Keeps the page of an account up to date with a session that can change
 * somewhere else: in another tab, or while this one was hidden. It only acts
 * on what the server says; an answer that does not arrive changes nothing.
 * Only a page brought back from the history stays hidden until it arrives.
 * A page that is already hidden waits for the student instead. A public page
 * is not hidden without a session: the server draws it again for a visitor.
 */
export function useSessionWatch(
  accountId: string | null,
  isPublic: boolean,
): void {
  const router = useRouter();
  useEffect(() => {
    if (!accountId) return;
    let current = true;
    let checkedAt = Date.now();

    const signedOut = () => {
      if (isPublic) router.refresh();
      else reportSignedOut();
    };

    async function check() {
      const before = checkedAt;
      checkedAt = Date.now();
      const who = await whoIsIn(accountId);
      if (!current) return;
      if (who === "unknown") checkedAt = before;
      else if (who === "nobody") signedOut();
      else if (who === "other") reportOtherAccount();
    }

    const onNotice = ({ data }: MessageEvent<Notice>) => {
      if (isSessionEnded()) return;
      if (data === null) {
        welcomeAnswers.forget();
        signedOut();
      }
      // That page may be the old one, so the server decides.
      else if (data !== accountId) void check();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible" || isSessionEnded()) return;
      if (Date.now() - checkedAt >= RECENT_MS) void check();
    };
    // Brought back by the browser as it was left, however long ago and perhaps
    // by somebody else. A public page has nothing written to keep.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      if (isPublic) window.location.reload();
      else void recheckSession(accountId);
    };

    const tabs = channel();
    tabs?.addEventListener("message", onNotice);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    tabs?.postMessage(accountId satisfies Notice);
    return () => {
      current = false;
      tabs?.removeEventListener("message", onNotice);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [accountId, isPublic, router]);
}
