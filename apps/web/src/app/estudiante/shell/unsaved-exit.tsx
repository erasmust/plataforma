"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { useInterruption } from "../../../lib/session-ended";
import { guardExits, type Leave } from "./exit-guard";

/**
 * Asks before leaving a page with changes that are not saved. A departure
 * asked for while they are being saved waits for the answer: it goes on once
 * they are, and asks if they could not be.
 */
export function UnsavedExit({
  when,
  saving,
}: {
  /** There is something to lose. */
  when: boolean;
  saving: boolean;
}) {
  const t = useTranslations("StudentShell");
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [leave, setLeave] = useState<{ go: Leave } | null>(null);
  // Its notice covers the page: the question waits until the session is back.
  const interrupted = useInterruption() !== null;
  const [failed, setFailed] = useState(0);
  const release = useRef<(() => void) | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a departure that failed leaves the changes here, so the guard goes back up.
  useLayoutEffect(() => {
    if (!when) return;
    const stop = guardExits({
      ask: (go, from) => {
        opener.current = from ?? null;
        setLeave({ go });
      },
      push: (href) => router.push(href),
    });
    release.current = stop;
    return stop;
  }, [when, router, failed]);

  useEffect(() => {
    if (!leave || saving || interrupted) return;
    if (when) {
      if (!dialog.current?.open) dialog.current?.showModal();
      return;
    }
    // Saved meanwhile: there is nothing to ask.
    dialog.current?.close();
    setLeave(null);
    void Promise.resolve(leave.go()).catch(() => {});
  }, [leave, saving, when, interrupted]);

  function stay() {
    setLeave(null);
    dialog.current?.close();
    // The menu a link was in closes under the dialog: go back to its button.
    const menu = opener.current?.closest("[popover]:not(:popover-open)");
    if (menu)
      document
        .querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`)
        ?.focus();
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape triggers onCancel and the button closes it from the keyboard.
    <dialog
      ref={dialog}
      aria-labelledby="unsaved-exit-title"
      className="profile-confirm-dialog"
      onCancel={(event) => {
        event.preventDefault();
        stay();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) stay();
      }}
    >
      <h2
        id="unsaved-exit-title"
        className="font-display text-2xl font-medium text-foreground"
      >
        {t("unsavedTitle")}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {t("unsavedBody")}
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        {/* First, so that it is the one with the focus when it opens. */}
        <Button type="button" onClick={stay}>
          {t("unsavedStay")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const go = leave?.go;
            setLeave(null);
            dialog.current?.close();
            release.current?.();
            Promise.resolve(go?.()).catch(() => setFailed((n) => n + 1));
          }}
        >
          {t("unsavedLeave")}
        </Button>
      </div>
    </dialog>
  );
}
