"use client";

import { unstable_rethrow } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";

/**
 * Submits a team form without ever clearing it. React resets a form after its
 * `action` runs, which empties uncontrolled fields and leaves controlled
 * selects showing another option, so the submission goes through `onSubmit`.
 * A lost connection or an unexpected server error becomes the `unreachable`
 * result next to the form instead of replacing the page.
 */
export function useKeptForm<
  Saved extends object,
  const Unreachable extends object,
>(
  save: (previous: Saved | null, data: FormData) => Promise<Saved>,
  unreachable: Unreachable,
) {
  const [result, setResult] = useState<Saved | Unreachable | null>(null);
  const [pending, startSaving] = useTransition();
  function submit(data: FormData) {
    if (pending) return;
    startSaving(async () => {
      try {
        setResult(await save(null, data));
      } catch (error) {
        // Redirects and denied access keep their own navigation.
        unstable_rethrow(error);
        setResult({ ...unreachable });
      }
    });
  }
  return { result, pending, submit };
}

/** Reads the form, with the button that was pressed, and keeps it as it is. */
export function readSubmission(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const { submitter } = event.nativeEvent as SubmitEvent;
  return new FormData(event.currentTarget, submitter);
}
