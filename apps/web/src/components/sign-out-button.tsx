"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { authClient } from "../lib/auth-client";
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
  async function signOut() {
    setPending(true);
    setFailed(false);
    const { error } = await authClient.signOut();
    if (error) {
      // Leaving now would look signed out with the session still open.
      setPending(false);
      setFailed(true);
      return;
    }
    // Full navigation: no page of the signed-in session stays in memory.
    window.location.assign("/entrar");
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
          onClick={signOut}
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
        onClick={signOut}
      >
        {t("button")}
      </Button>
      {error}
    </div>
  );
}
