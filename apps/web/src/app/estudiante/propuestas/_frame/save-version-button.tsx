"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { TEXT_ACTION } from "../proposal-ui";
import { useDraftDirty } from "./draft-dirty";

type Attempt = { revision: number; idempotencyKey: string } & (
  | { kind: "pending" | "error" }
  | { kind: "saved"; number: number }
);

/**
 * «Guardar como versión» in the frame of «Mis propuestas» (M6-11, block 1):
 * freezes the saved draft as a new immutable version (I2-10), idempotently.
 * It waits for the editor's unsaved changes, and has nothing to do when the
 * draft has not changed since the last version.
 */
export function SaveVersionButton({
  draftId,
  revision,
  unchangedSince,
}: {
  draftId: string;
  revision: number;
  /** The last version, when the draft has not changed since it. */
  unchangedSince: number | null;
}) {
  const t = useTranslations("StudentProposalFrame");
  const router = useRouter();
  const dirty = useDraftDirty();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const current = attempt?.revision === revision ? attempt : null;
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
      const response = await fetch("/api/estudiante/propuestas/versiones", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          draftId,
          idempotencyKey: request.idempotencyKey,
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        version?: {
          draftId?: string;
          versionNumber?: number;
          idempotencyKey?: string;
        };
      } | null;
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
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        onClick={save}
        disabled={pending || current?.kind === "saved" || reason !== null}
        aria-busy={pending}
        aria-describedby={reason ? "save-version-reason" : undefined}
        className="min-h-11 px-4 md:min-h-10"
      >
        {pending ? t("saving") : t("saveVersion")}
      </Button>
      <p role="status" className="text-sm text-pretty text-ink-2 empty:hidden">
        {!dirty &&
        current?.kind === "saved" &&
        unchangedSince === current.number
          ? t("saved", { number: current.number })
          : !dirty && current?.kind === "error" && unchangedSince === null
            ? t("saveError")
            : null}
      </p>
      {reason ? (
        <p
          id="save-version-reason"
          className="flex flex-col items-start text-sm text-pretty text-muted-foreground"
        >
          {reason}
          {dirty ? (
            <a href="#guardar-borrador" className={TEXT_ACTION}>
              {t("saveDirtyLink")}
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
