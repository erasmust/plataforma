"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useEffect, useRef } from "react";
import { Button } from "../../../components/ui/button";

export type PendingChange = { kind: "university" | "degree"; nextId: string };

/**
 * Asks before a change that clears other answers. On closing, the focus goes
 * to the chosen radio of `formRef`, or to its search box when it is filtered
 * out.
 */
export function ConfirmChangeDialog({
  pending,
  courseCount,
  degreeBody,
  formRef,
  filterSelector,
  onCancel,
  onAccept,
}: {
  pending: PendingChange | null;
  /** Chosen courses that a change of university clears. */
  courseCount: number;
  /** What a change of degree does here: it differs between the two forms. */
  degreeBody: string;
  formRef: RefObject<HTMLFormElement | null>;
  filterSelector: string;
  onCancel: () => void;
  onAccept: () => void;
}) {
  const t = useTranslations("StudentContext");
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Restore the focus only after dialog.close() clears modal inertness.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (pending && !dialog.open) {
      dialog.showModal();
    } else if (!pending && dialog.open) {
      dialog.close();
      const form = formRef.current;
      (
        form?.querySelector<HTMLElement>('input[type="radio"]:checked') ??
        form?.querySelector<HTMLElement>(filterSelector)
      )?.focus();
    }
  }, [pending, formRef, filterSelector]);

  const degree = pending?.kind === "degree";
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape triggers onCancel and Cancel button handles keyboard close.
    <dialog
      ref={dialogRef}
      aria-labelledby="confirm-change-title"
      className="profile-confirm-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <h2
        id="confirm-change-title"
        className="font-display text-2xl font-medium text-foreground"
      >
        {t(degree ? "confirmDegreeTitle" : "confirmUniTitle")}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {degree
          ? degreeBody
          : courseCount > 0
            ? t("confirmUniBodyWithCourses", { count: courseCount })
            : t("confirmUniBody")}
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("confirmCancel")}
        </Button>
        <Button type="button" onClick={onAccept}>
          {t(degree ? "confirmDegreeAccept" : "confirmUniAccept")}
        </Button>
      </div>
    </dialog>
  );
}
