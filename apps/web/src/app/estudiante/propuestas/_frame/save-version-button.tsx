"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { accountFetch } from "../../../../lib/account-fetch";
import { reportSessionEnded } from "../../../../lib/session-ended";
import { STUDENT_DOCUMENTS_PATH } from "../../shell/navigation";
import { ProposalExportButton } from "../proposal-export-button";
import { TEXT_ACTION } from "../proposal-ui";
import { useDraftDirty } from "./draft-dirty";
import { quotedWords } from "./versions";

type Attempt = { revision: number; idempotencyKey: string } & (
  | {
      kind:
        | "pending"
        | "error"
        | "conflict"
        | "gone"
        | "signedOut"
        | "too_large";
    }
  /** `words`: the ones of the draft that have to change. */
  | { kind: "forbidden_wording"; words: string[]; moreWords: boolean }
  | { kind: "saved"; number: number }
);

/**
 * «Guardar como versión» in the frame of «Mis propuestas» (M6-11, block 1):
 * freezes the saved draft as a new immutable version (I2-10), idempotently.
 * It waits for the editor's unsaved changes, and has nothing to do when the
 * draft has not changed since the last version. It only freezes the revision
 * on this page: when another tab has saved since, it asks to reload. Once saved, the confirmation
 * gathers what the student can do with that version: download and open it.
 */
export function SaveVersionButton({
  draftId,
  revision,
  unchangedSince,
  lastVersion,
}: {
  draftId: string;
  revision: number;
  /** The last version, when the draft has not changed since it. */
  unchangedSince: number | null;
  /** The newest version, the one the PDF comes from; null without versions. */
  lastVersion: { id: string; number: number; filename: string } | null;
}) {
  const t = useTranslations("StudentProposalFrame");
  const tp = useTranslations("StudentProposals");
  const router = useRouter();
  const dirty = useDraftDirty();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  // A version of this same revision that no longer says what the draft does is
  // an attempt of the past: the next one is another version, with its own key.
  const past =
    attempt?.kind === "saved" &&
    unchangedSince === null &&
    lastVersion !== null &&
    lastVersion.number >= attempt.number;
  const current = attempt?.revision === revision && !past ? attempt : null;
  const pending = attempt?.kind === "pending";

  // Refresh only from the mounted draft. A late response after navigation
  // must not refresh another page or announce a save for a different revision.
  useEffect(() => {
    if (attempt?.kind === "saved") router.refresh();
  }, [attempt, router]);

  async function save() {
    const request = {
      revision,
      idempotencyKey: current?.idempotencyKey ?? crypto.randomUUID(),
    };
    setAttempt({ ...request, kind: "pending" });
    try {
      const response = await accountFetch(
        "/api/estudiante/propuestas/versiones",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            draftId,
            idempotencyKey: request.idempotencyKey,
            expectedRevision: revision,
          }),
        },
      );
      const result = (await response.json().catch(() => null)) as {
        version?: {
          draftId?: string;
          versionNumber?: number;
          idempotencyKey?: string;
        };
        currentRevision?: number;
        error?: string;
        words?: string[];
        moreWords?: boolean;
      } | null;
      if (reportSessionEnded(response)) {
        // Keep the key: an earlier attempt may have saved it without an answer.
        setAttempt({ ...request, kind: "signedOut" });
        return;
      }
      if (response.status === 409 && result?.currentRevision !== undefined) {
        setAttempt({ ...request, kind: "conflict" });
        return;
      }
      if (response.status === 403) {
        setAttempt({ ...request, kind: "gone" });
        return;
      }
      if (result?.error === "too_large") {
        setAttempt({ ...request, kind: "too_large" });
        return;
      }
      if (result?.error === "forbidden_wording") {
        const { words = [], moreWords = false } = result;
        setAttempt({ ...request, kind: "forbidden_wording", words, moreWords });
        return;
      }
      const number = result?.version?.versionNumber;
      if (
        !response.ok ||
        typeof number !== "number" ||
        result?.version?.draftId !== draftId ||
        result.version.idempotencyKey !== request.idempotencyKey
      ) {
        setAttempt({ ...request, kind: "error" });
        return;
      }
      setAttempt({ ...request, kind: "saved", number });
    } catch {
      setAttempt({ ...request, kind: "error" });
    }
  }

  const reason = dirty
    ? t("saveDirty")
    : unchangedSince !== null
      ? t("saveNothing", { number: unchangedSince })
      : null;
  const conflict = !dirty && current?.kind === "conflict";
  // Only once the page has read the version back, and until the draft changes.
  const saved =
    !dirty &&
    current?.kind === "saved" &&
    unchangedSince === current.number &&
    lastVersion?.number === current.number
      ? lastVersion
      : null;
  const failed =
    !dirty &&
    unchangedSince === null &&
    current !== null &&
    ["error", "conflict", "gone", "too_large", "forbidden_wording"].includes(
      current.kind,
    );
  // Not `disabled`: who presses it with the keyboard would lose their place.
  const unavailable =
    pending || conflict || current?.kind === "saved" || reason !== null;
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        data-erasmo="version"
        onClick={unavailable ? undefined : save}
        aria-disabled={unavailable}
        aria-busy={pending}
        aria-describedby={reason ? "save-version-reason" : undefined}
        className="min-h-11 w-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-50 md:pointer-fine:min-h-10"
      >
        {pending ? t("saving") : t("saveVersion")}
      </Button>
      {reason ? (
        <p
          id="save-version-reason"
          // The confirmation below already says it to who can see it.
          className={
            saved
              ? "sr-only"
              : "flex flex-col items-start text-sm text-pretty text-muted-foreground"
          }
        >
          {reason}
          {dirty ? (
            <a href="#guardar-borrador" className={TEXT_ACTION}>
              {t("saveDirtyLink")}
            </a>
          ) : null}
        </p>
      ) : null}
      {/* The same elements in both states: the live region has to exist
          before its text, and the PDF button must not lose its message. */}
      <div
        className={
          saved
            ? "mt-1 flex flex-col gap-3 rounded-md border border-border-strong bg-accent-soft p-4"
            : "contents"
        }
      >
        <div className={saved ? "flex items-center gap-3" : "contents"}>
          {saved ? (
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-full border border-border-strong bg-surface font-data text-sm font-semibold text-accent-text motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:starting:scale-75"
            >
              {t("savedSeal", { number: saved.number })}
            </span>
          ) : null}
          <p
            role="status"
            className={`min-w-0 text-sm text-pretty empty:sr-only ${saved ? "font-semibold text-foreground" : failed ? "font-medium text-destructive" : "text-ink-2"}`}
          >
            {saved
              ? t("saved", { number: saved.number })
              : conflict
                ? t("saveConflict")
                : current?.kind === "gone"
                  ? tp("draftGone")
                  : dirty || unchangedSince !== null
                    ? null
                    : current?.kind === "error"
                      ? t("saveError")
                      : current?.kind === "too_large"
                        ? t("saveTooLarge")
                        : current?.kind === "forbidden_wording"
                          ? t("saveForbiddenWording", {
                              count: current.words.length,
                              words: quotedWords(
                                current.words,
                                current.moreWords
                                  ? t("saveForbiddenMore")
                                  : null,
                              ),
                            })
                          : null}
          </p>
        </div>
        {conflict ? (
          <button
            type="button"
            onClick={() => router.refresh()}
            className={`${TEXT_ACTION} self-start`}
          >
            {t("saveConflictReload")}
          </button>
        ) : null}
        {lastVersion ? (
          <ProposalExportButton
            key={lastVersion.id}
            versionId={lastVersion.id}
            versionNumber={lastVersion.number}
            filename={lastVersion.filename}
            appearance="card"
          />
        ) : (
          <p className="text-sm text-pretty text-muted-foreground">
            {t("pdfNeedsVersion")}
          </p>
        )}
        {saved ? (
          <Link
            href={`${STUDENT_DOCUMENTS_PATH}?version=${saved.id}`}
            className={`${TEXT_ACTION} self-start`}
          >
            {t("openInDocuments")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
