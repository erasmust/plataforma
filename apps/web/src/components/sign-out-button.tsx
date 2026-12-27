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
  async function signOut() {
    setPending(true);
    await authClient.signOut();
    // Full navigation: no page of the signed-in session stays in memory.
    window.location.assign("/entrar");
  }
  if (className)
    return (
      <button
        type="button"
        disabled={pending}
        onClick={signOut}
        className={className}
      >
        {children}
        {t("button")}
      </button>
    );
  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={signOut}
    >
      {t("button")}
    </Button>
  );
}
