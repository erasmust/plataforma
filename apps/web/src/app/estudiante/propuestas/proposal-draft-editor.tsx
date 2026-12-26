"use client";

import type {
  MobilityPeriod,
  ProposalBlock,
  ProposalBlockItem,
  ProposalDoubt,
} from "@ea/mobility";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import {
  FormErrorSummary,
  type FormErrors,
} from "../../../components/form-error";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { BlockCard } from "./_frame/block-card";
import { setDraftDirty } from "./_frame/draft-dirty";
import { PERIOD_OPTIONS, SELECT_CLASS, safeSourceHref } from "./proposal-ui";

export type EditableDraft = {
  id: string;
  title: string;
  academicYear: string | null;
  period: MobilityPeriod;
  revision: number;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

const TEXTAREA_CLASS =
  "flex min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

type DraftFields = {
  title: string;
  academicYear: string;
  period: MobilityPeriod;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

function toPayload(fields: DraftFields) {
  return {
    title: fields.title,
    academicYear: fields.academicYear.trim() || null,
    period: fields.period,
    blocks: fields.blocks.map((block) => ({
      ...block,
      notes: block.notes?.trim() ? block.notes : null,
    })),
    doubts: fields.doubts,
  };
}

export function ProposalDraftEditor({
  draft,
  originOptions,
  destinationOptions,
  reviewAnalysisIds = [],
  motorHref,
}: {
  draft: EditableDraft;
  originOptions: readonly ProposalBlockItem[];
  destinationOptions: readonly ProposalBlockItem[];
  /** Analyses of its blocks that changed since (needs review). */
  reviewAnalysisIds?: readonly string[];
  /** The Motor of this destination, to add blocks from it. */
  motorHref: string;
}) {
  const router = useRouter();
  const t = useTranslations("StudentProposals");

  const [title, setTitle] = useState(draft.title);
  const [academicYear, setAcademicYear] = useState(draft.academicYear ?? "");
  const [period, setPeriod] = useState<MobilityPeriod>(draft.period);
  const [blocks, setBlocks] = useState<ProposalBlock[]>(draft.blocks);
  const [doubts, setDoubts] = useState<ProposalDoubt[]>(draft.doubts);
  const [revision, setRevision] = useState(draft.revision);
  const [savedJson, setSavedJson] = useState(() =>
    JSON.stringify(
      toPayload({
        title: draft.title,
        academicYear: draft.academicYear ?? "",
        period: draft.period,
        blocks: draft.blocks,
        doubts: draft.doubts,
      }),
    ),
  );

  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");

  // Highest revision this editor knows to be stored. After a conflict the
  // student asks for a reload: once the refreshed server props carry a newer
  // revision, the form is reset to them (React "adjust state on prop change").
  const [knownRevision, setKnownRevision] = useState(draft.revision);
  const [reloadRequested, setReloadRequested] = useState(false);
  if (reloadRequested && draft.revision > knownRevision) {
    setReloadRequested(false);
    setKnownRevision(draft.revision);
    setTitle(draft.title);
    setAcademicYear(draft.academicYear ?? "");
    setPeriod(draft.period);
    setBlocks(draft.blocks);
    setDoubts(draft.doubts);
    setRevision(draft.revision);
    setSavedJson(
      JSON.stringify(
        toPayload({
          title: draft.title,
          academicYear: draft.academicYear ?? "",
          period: draft.period,
          blocks: draft.blocks,
          doubts: draft.doubts,
        }),
      ),
    );
    setConflictRevision(null);
    setErrors(null);
    setStatusMessage("");
  }

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [newOrigin, setNewOrigin] = useState("");
  const [newDestination, setNewDestination] = useState("");
  // «Datos de la propuesta» stays folded unless the student opens it or one
  // of its fields has an error (ficha, section 3).
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The last block removed, until the student undoes it or moves on.
  const [removed, setRemoved] = useState<{
    block: ProposalBlock;
    index: number;
    doubtIds: string[];
  } | null>(null);
  const [newDoubt, setNewDoubt] = useState("");

  const payload = toPayload({ title, academicYear, period, blocks, doubts });
  const dirty = JSON.stringify(payload) !== savedJson;
  const busy = saving || deleting;

  // Even a clean PUT advances the revision. Wait for the refreshed frame.
  useEffect(() => {
    setDraftDirty(dirty || busy || revision > draft.revision);
  }, [dirty, busy, revision, draft.revision]);
  useEffect(() => () => setDraftDirty(false), []);

  function updateBlock(id: string, change: Partial<ProposalBlock>) {
    setBlocks((current) =>
      current.map((block) =>
        block.id === id ? { ...block, ...change } : block,
      ),
    );
  }

  function removeBlock(id: string) {
    const index = blocks.findIndex((block) => block.id === id);
    const block = blocks[index];
    if (!block) return;
    setRemoved({
      block,
      index,
      doubtIds: doubts.filter((d) => d.blockId === id).map((d) => d.id),
    });
    setBlocks((current) => current.filter((b) => b.id !== id));
    setDoubts((current) =>
      current.map((doubt) =>
        doubt.blockId === id ? { ...doubt, blockId: null } : doubt,
      ),
    );
  }

  function undoRemove() {
    if (!removed) return;
    const { block, index, doubtIds } = removed;
    setBlocks((current) => [
      ...current.slice(0, index),
      block,
      ...current.slice(index),
    ]);
    setDoubts((current) =>
      current.map((doubt) =>
        doubtIds.includes(doubt.id) ? { ...doubt, blockId: block.id } : doubt,
      ),
    );
    setRemoved(null);
  }

  function addBlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const origin = originOptions.find((item) => item.editionId === newOrigin);
    const destination = destinationOptions.find(
      (item) => item.editionId === newDestination,
    );
    if (!origin || !destination) return;
    setBlocks((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        // Added by hand: the engine did not evaluate it (decision 4).
        status: "sin_evaluar",
        originItems: [origin],
        destinationItems: [destination],
        analysisId: null,
        ruleIds: [],
        citations: [],
        notes: null,
      },
    ]);
    setNewOrigin("");
    setNewDestination("");
  }

  function addDoubt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = newDoubt.trim();
    if (!text) return;
    setDoubts((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        text,
        resolved: false,
        blockId: null,
        sourceUrl: null,
      },
    ]);
    setNewDoubt("");
  }

  function errorFor(code: string | undefined): FormErrors {
    switch (code) {
      case "invalid":
        return { summary: t("errorInvalid") };
      case "reference":
        return { summary: t("errorReference") };
      case "forbidden":
        return { summary: t("errorForbidden") };
      case "context_required":
        return { summary: t("errorContextRequired") };
      default:
        return { summary: t("errorGeneric") };
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSaving(true);
    setErrors(null);
    setStatusMessage("");
    const body = { ...payload, expectedRevision: revision };
    try {
      const response = await fetch(
        `/api/estudiante/propuestas/borradores/${draft.id}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result = (await response.json().catch(() => null)) as {
        draft?: { revision?: number };
        error?: string;
        currentRevision?: number;
      } | null;

      if (response.status === 409 && result?.error === "conflict") {
        setConflictRevision(result.currentRevision ?? revision + 1);
        return;
      }
      if (!response.ok || typeof result?.draft?.revision !== "number") {
        setErrors(errorFor(result?.error));
        setDetailsOpen(true);
        return;
      }
      const nextRevision = result.draft.revision;
      setRevision(nextRevision);
      setKnownRevision(nextRevision);
      setSavedJson(JSON.stringify(payload));
      setConflictRevision(null);
      setStatusMessage(t("savedStatus", { revision: nextRevision }));
      // The frame's balance and the checks are computed on the saved draft.
      setRemoved(null);
      router.refresh();
    } catch {
      setErrors(errorFor(undefined));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (busy) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(
        `/api/estudiante/propuestas/borradores/${draft.id}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        setDeleteError(t("deleteError"));
        setDeleting(false);
        return;
      }
      router.push("/estudiante/propuestas");
      router.refresh();
    } catch {
      setDeleteError(t("deleteError"));
      setDeleting(false);
    }
  }

  const blockNumberById = new Map(
    blocks.map((block, index) => [block.id, index + 1]),
  );

  return (
    <div className="space-y-6">
      {conflictRevision !== null ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{t("conflictTitle")}</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{t("conflictBody", { revision: conflictRevision })}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReloadRequested(true);
                router.refresh();
              }}
            >
              {t("conflictReload")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <form onSubmit={handleSave} className="space-y-6">
        <FormErrorSummary id="proposal-draft-errors" errors={errors} />

        <details
          open={detailsOpen}
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
          className="rounded-[14px] border bg-surface"
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="text-muted-foreground">
                {detailsOpen ? "▾" : "▸"}
              </span>
              <h2 className="font-display text-[18px] font-semibold text-foreground">
                {t("detailsHeading")}
              </h2>
            </span>
            <span
              data-testid="draft-revision"
              className="rounded border px-2 py-0.5 text-xs font-medium"
            >
              {t("revisionValue", { number: revision })}
            </span>
          </summary>
          <div className="space-y-4 border-t border-stone px-5 py-4">
            <div className="space-y-2">
              <Label htmlFor="draft-title">{t("titleLabel")}</Label>
              <Input
                id="draft-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={200}
                required
                disabled={busy}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="draft-academic-year">
                  {t("academicYearLabel")}
                </Label>
                <Input
                  id="draft-academic-year"
                  value={academicYear}
                  onChange={(event) => setAcademicYear(event.target.value)}
                  pattern="[1-9][0-9]{3}-[0-9]{2}"
                  aria-describedby="draft-academic-year-hint"
                  disabled={busy}
                />
                <p
                  id="draft-academic-year-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t("academicYearHint")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="draft-period">{t("periodLabel")}</Label>
                <select
                  id="draft-period"
                  value={period}
                  onChange={(event) =>
                    setPeriod(event.target.value as MobilityPeriod)
                  }
                  disabled={busy}
                  className={SELECT_CLASS}
                >
                  {PERIOD_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {t("periodOption", { value })}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </details>

        <section aria-labelledby="draft-blocks-heading" className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2
              id="draft-blocks-heading"
              className="font-display text-[22px] font-semibold text-foreground"
            >
              {t("blocksHeading")}
            </h2>
            <Link
              href={motorHref}
              className="rounded-sm text-[13.5px] font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("addFromMotor")}
            </Link>
          </div>
          <p
            role="status"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-2 empty:hidden"
          >
            {removed ? (
              <>
                <span>
                  {t("blockRemoved", {
                    courses: removed.block.originItems
                      .map((i) => i.title)
                      .join(" + "),
                  })}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={undoRemove}
                  disabled={busy}
                >
                  {t("undoRemove")}
                </Button>
              </>
            ) : null}
          </p>
          {blocks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("blocksEmpty")}</p>
          ) : (
            <div className="flex flex-col gap-3">
              {blocks.map((block, index) => (
                <BlockCard
                  key={block.id}
                  block={block}
                  number={index + 1}
                  review={
                    block.analysisId !== null &&
                    reviewAnalysisIds.includes(block.analysisId)
                  }
                  busy={busy}
                  onNotes={(notes) => updateBlock(block.id, { notes })}
                  onRemove={() => removeBlock(block.id)}
                />
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="draft-doubts-heading" className="space-y-3">
          <h2 id="draft-doubts-heading" className="text-xl font-semibold">
            {t("doubtsHeading")}
          </h2>
          {doubts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("doubtsEmpty")}</p>
          ) : (
            <ul className="space-y-2">
              {doubts.map((doubt) => {
                const href = safeSourceHref(doubt.sourceUrl);
                const blockNumber = doubt.blockId
                  ? blockNumberById.get(doubt.blockId)
                  : undefined;
                return (
                  <li
                    key={doubt.id}
                    className="space-y-2 rounded-md border p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p>{doubt.text}</p>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium ${
                          doubt.resolved
                            ? "border-foreground/30 bg-background"
                            : "border-dashed border-foreground/40 bg-muted"
                        }`}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 16 16"
                          className="h-3.5 w-3.5 shrink-0"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                        >
                          <circle cx="8" cy="8" r="6.5" />
                          {doubt.resolved ? (
                            <path d="M5.2 8.2 7.1 10l3.7-3.8" />
                          ) : (
                            <path d="M8 4.5v4M8 10.8v.4" />
                          )}
                        </svg>
                        <span>
                          {t("doubtStatus", {
                            resolved: String(doubt.resolved),
                          })}
                        </span>
                      </span>
                    </div>
                    {blockNumber !== undefined ? (
                      <p className="text-xs text-muted-foreground">
                        {t("doubtBlockRef", { number: blockNumber })}
                      </p>
                    ) : null}
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-xs underline"
                      >
                        {t("doubtSourceLink")}
                      </a>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          setDoubts((current) =>
                            current.map((item) =>
                              item.id === doubt.id
                                ? { ...item, resolved: !item.resolved }
                                : item,
                            ),
                          )
                        }
                      >
                        {doubt.resolved
                          ? t("markDoubtOpen")
                          : t("markDoubtResolved")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          setDoubts((current) =>
                            current.filter((item) => item.id !== doubt.id),
                          )
                        }
                      >
                        {t("removeDoubt")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy}>
            {saving ? t("savingDraft") : t("saveDraft")}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {statusMessage || (dirty ? t("unsavedChanges") : "")}
          </p>
        </div>
      </form>

      <form onSubmit={addDoubt} className="space-y-2">
        <Label htmlFor="new-doubt">{t("addDoubtLabel")}</Label>
        <textarea
          id="new-doubt"
          value={newDoubt}
          onChange={(event) => setNewDoubt(event.target.value)}
          maxLength={1000}
          disabled={busy}
          className={TEXTAREA_CLASS}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={busy || !newDoubt.trim()}
        >
          {t("addDoubtSubmit")}
        </Button>
      </form>

      <Card>
        <CardHeader>
          <CardTitle>{t("addBlockHeading")}</CardTitle>
        </CardHeader>
        <CardContent>
          {originOptions.length > 0 && destinationOptions.length > 0 ? (
            <form onSubmit={addBlock} className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t("addBlockDescription")}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="new-block-origin">
                    {t("addBlockOriginLabel")}
                  </Label>
                  <select
                    id="new-block-origin"
                    value={newOrigin}
                    onChange={(event) => setNewOrigin(event.target.value)}
                    required
                    disabled={busy}
                    className={SELECT_CLASS}
                  >
                    <option value="" disabled>
                      {t("addBlockCoursePlaceholder")}
                    </option>
                    {originOptions.map((item) => (
                      <option key={item.editionId} value={item.editionId ?? ""}>
                        {t("addBlockCourseOption", {
                          code: item.code,
                          title: item.title,
                          amount: item.creditsValue,
                          system: item.creditsSystem,
                        })}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-block-destination">
                    {t("addBlockDestinationLabel")}
                  </Label>
                  <select
                    id="new-block-destination"
                    value={newDestination}
                    onChange={(event) => setNewDestination(event.target.value)}
                    required
                    disabled={busy}
                    className={SELECT_CLASS}
                  >
                    <option value="" disabled>
                      {t("addBlockCoursePlaceholder")}
                    </option>
                    {destinationOptions.map((item) => (
                      <option key={item.editionId} value={item.editionId ?? ""}>
                        {t("addBlockCourseOption", {
                          code: item.code,
                          title: item.title,
                          amount: item.creditsValue,
                          system: item.creditsSystem,
                        })}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={busy || !newOrigin || !newDestination}
              >
                {t("addBlockSubmit")}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("addBlockUnavailable")}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("deleteHeading")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t("deleteDescription")}
          </p>
          {confirmingDelete ? (
            <div className="space-y-3 rounded-md border border-destructive p-3">
              <p className="text-sm font-medium">
                {t("deleteConfirmQuestion")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleDelete}
                  disabled={busy}
                >
                  {deleting ? t("deleting") : t("deleteConfirm")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={deleting}
                >
                  {t("deleteCancel")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmingDelete(true)}
              disabled={busy}
            >
              {t("deleteDraft")}
            </Button>
          )}
          {deleteError ? (
            <p role="alert" className="text-sm text-destructive">
              {deleteError}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
