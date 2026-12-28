"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { SESSION_ENDED } from "../lib/session-ended";
import { Button } from "./ui/button";

/** Its text takes two lines on a narrow phone. */
const BUTTON = "h-auto min-h-11 whitespace-normal text-center lg:h-auto";

/**
 * Says that the session has ended and offers to sign in and come back to this
 * page. It opens over the page, which stays as it was: signing in in another
 * tab keeps what is not saved, and leaving is a choice of the student.
 */
export function SessionEndedNotice() {
  const t = useTranslations("SessionEnded");
  const dialog = useRef<HTMLDialogElement>(null);
  /** Sign-in address while the notice is open. `/entrar` checks the way back. */
  const [signIn, setSignIn] = useState<string | null>(null);

  useEffect(() => {
    const open = () => {
      const { pathname, search } = window.location;
      setSignIn(`/entrar?siguiente=${encodeURIComponent(pathname + search)}`);
    };
    window.addEventListener(SESSION_ENDED, open);
    return () => window.removeEventListener(SESSION_ENDED, open);
  }, []);

  useEffect(() => {
    if (signIn && !dialog.current?.open) dialog.current?.showModal();
  }, [signIn]);

  if (!signIn) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="session-ended-title"
      aria-describedby="session-ended-body"
      className="profile-confirm-dialog"
      onClose={() => setSignIn(null)}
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
        {/* A full navigation: the browser can still warn of unsaved changes. */}
        <Button asChild variant="outline" className={BUTTON}>
          <a href={signIn}>{t("here")}</a>
        </Button>
        <Button
          type="button"
          variant="link"
          onClick={() => dialog.current?.close()}
        >
          {t("close")}
        </Button>
      </div>
    </dialog>
  );
}
