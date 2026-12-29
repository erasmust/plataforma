"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { forgetErasmo } from "../app/estudiante/_erasmo/store";
import { requestExit } from "../app/estudiante/shell/exit-guard";
import { authClient } from "../lib/auth-client";
import { isSignedOut } from "../lib/session-ended";
import { tellSignedOut, whoIsIn } from "../lib/session-watch";
import { Button } from "./ui/button";

/** With `className` it is a plain row, for the menu of the student area. */
export function SignOutButton({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const t = useTranslations("SignOut");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Rejects when the session is still open, so the page stays guarded. */
  async function signOut() {
    setPending(true);
    setFailed(false);
    const { error } = await authClient.signOut();
    // Another answer can say first that the session is closed. That drops every
    // request of the page, also this one, which may have done its work or not:
    // the server says.
    const closed =
      !error || (isSignedOut() && (await whoIsIn(null)) === "nobody");
    if (!closed) {
      // Leaving now would look signed out with the session still open.
      setPending(false);
      setFailed(true);
      throw error;
    }
    tellSignedOut();
    forgetErasmo();
    // Full navigation: no page of the signed-in session stays in memory.
    window.location.assign("/entrar");
  }
  function onClick() {
    // The button already says that it failed.
    if (requestExit(signOut)) signOut().catch(() => {});
  }
  const error = failed ? (
    <p
      role="alert"
      className={`text-sm text-pretty text-destructive ${className ? "px-2 py-1" : "max-w-72"}`}
    >
      {t("error")}
    </p>
  ) : null;
  if (className)
    return (
      <>
        <button
          type="button"
          disabled={pending}
          onClick={onClick}
          className={className}
        >
          {children}
          {t("button")}
        </button>
        {error}
      </>
    );
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={onClick}
      >
        {t("button")}
      </Button>
      {error}
    </div>
  );
}
