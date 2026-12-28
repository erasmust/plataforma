"use client";

import type { ProposalSnapshot } from "@ea/mobility";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { accountFetch } from "../../../../lib/account-fetch";
import { reportSessionEnded } from "../../../../lib/session-ended";
import { useConfirmation } from "../../_home/use-confirmation";
import { TEXT_ACTION } from "../proposal-ui";
import { setDraftLocked, useDraftDirty, useDraftLocked } from "./draft-dirty";

const FAILED = {
  error: "restoreError",
  refused: "restoreRefused",
  tooLarge: "restoreTooLarge",
} as const;

/**
 * «Recuperar esta versión»: copies a saved version into the draft. The
 * version stays as it was, and the server evaluates every block again.
 */
export function RestoreVersion({
  draftId,
  revision,
  versionId,
  number,
}: {
  draftId: string;
  revision: number;
  versionId: string;
  number: number;
}) {
  const t = useTranslations("StudentProposalVersions");
  const tp = useTranslations("StudentProposals");
  const router = useRouter();
  const confirmation = useConfirmation(revision);
  const dirty = useDraftDirty();
  // Only one version at a time.
  const locked = useDraftLocked();
  const [state, setState] = useState<
    "idle" | "working" | "changed" | keyof typeof FAILED
  >("idle");

  async function restore() {
    if (dirty || locked || !confirmation.asking) return;
    setState("working");
    setDraftLocked(true);
    const stop = (next: typeof state) => {
      confirmation.close();
      setDraftLocked(false);
      setState(next);
    };
    const refused = (response: Response) => {
      if (response.ok) return false;
      stop(
        // The notice of the session already says it.
        reportSessionEnded(response)
          ? "idle"
          : response.status === 403
            ? "refused"
            : response.status === 413
              ? "tooLarge"
              : "error",
      );
      return true;
    };
    try {
      const read = await accountFetch(
        `/api/estudiante/propuestas/versiones/${versionId}`,
      );
      if (refused(read)) return;
      const { version } = (await read.json()) as {
        version: { snapshot: ProposalSnapshot };
      };
      const { title, academicYear, period, blocks, doubts } = version.snapshot;
      const saved = await accountFetch(
        `/api/estudiante/propuestas/borradores/${draftId}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title,
            academicYear,
            period,
            blocks,
            doubts,
            expectedRevision: revision,
          }),
        },
      );
      if (saved.status === 409) {
        stop("changed");
        // Nothing is unsaved here: bring the draft as it is now.
        router.refresh();
        return;
      }
      if (refused(saved)) return;
      // The editor keeps its own copy of the draft: start again from the new.
      window.location.assign(window.location.pathname);
    } catch {
      stop("error");
    }
  }

  if (confirmation.asking || state === "working")
    return (
      <span ref={confirmation.areaRef} className="flex flex-col text-sm">
        <span className="text-pretty">{t("restoreAsk", { number })}</span>
        <span className="flex flex-wrap gap-x-4">
          <button
            type="button"
            onClick={restore}
            disabled={dirty || locked || state === "working"}
            className={TEXT_ACTION}
          >
            {t(state === "working" ? "restoring" : "restoreConfirm")}
          </button>
          <button
            type="button"
            onClick={confirmation.close}
            disabled={state === "working"}
            className={TEXT_ACTION}
          >
            {t("restoreCancel")}
          </button>
        </span>
      </span>
    );
  return (
    <span ref={confirmation.areaRef} className="flex flex-col text-sm">
      <button
        ref={confirmation.openerRef}
        type="button"
        onClick={() => {
          setState("idle");
          confirmation.ask();
        }}
        disabled={dirty || locked}
        aria-label={t("restoreNamed", { number })}
        className={TEXT_ACTION}
      >
        {t("restore")}
      </button>
      <span role="status" className="text-destructive">
        {state === "changed" || (state === "idle" && confirmation.dropped)
          ? tp("askAgain")
          : state === "idle"
            ? null
            : t(FAILED[state])}
      </span>
    </span>
  );
}
