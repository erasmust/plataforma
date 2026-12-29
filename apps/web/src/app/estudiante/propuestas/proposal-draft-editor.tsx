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
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import { useConfirmation } from "../_home/use-confirmation";
import { watchDeparture } from "../shell/departure";
import { UnsavedExit } from "../shell/unsaved-exit";
import { BlockCard } from "./_frame/block-card";
import { Chevron } from "./_frame/chevron";
import { setDraftDirty, useDraftLocked } from "./_frame/draft-dirty";
import {
  PERIOD_OPTIONS,
  SELECT_CLASS,
  SUMMARY,
  safeSourceHref,
  TEXT_ACTION,
  TEXTAREA_CLASS,
} from "./proposal-ui";

export type EditableDraft = {
  id: string;
  title: string;
  academicYear: string | null;
  period: MobilityPeriod;
  revision: number;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

const FORM_ID = "proposal-draft-form";
const HEADING = "font-display text-lg font-bold text-foreground";
const OUTLINE = "min-h-11 self-start bg-surface md:pointer-fine:min-h-10";

function CourseSelect({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly ProposalBlockItem[];
  disabled: boolean;
  onChange: (editionId: string) => void;
}) {
  const t = useTranslations("StudentProposals");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required
        disabled={disabled}
        className={SELECT_CLASS}
      >
        <option value="" disabled>
          {t("addBlockCoursePlaceholder")}
        </option>
        {options.map((item) => (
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
  );
}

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
  outdatedBlockIds = [],
  motorHref,
}: {
  draft: EditableDraft;
  originOptions: readonly ProposalBlockItem[];
  destinationOptions: readonly ProposalBlockItem[];
  /** Analyses of its blocks that changed since (needs review). */
  reviewAnalysisIds?: readonly string[];
  /** Blocks whose evaluation no longer holds, as the table shows them. */
  outdatedBlockIds?: readonly string[];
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
  const [conflict, setConflict] = useState<{
    revision: number;
    deleting: boolean;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState("");

  const confirmation = useConfirmation(revision);
  // The deletion was refused because the draft had changed.
  const [deleteRefused, setDeleteRefused] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [newOrigin, setNewOrigin] = useState("");
  const [newDestination, setNewDestination] = useState("");
  // «Datos de la propuesta» stays folded unless the student opens it or one
  // of its fields has an error (ficha, section 3).
  const [detailsOpen, setDetailsOpen] = useState(false);
  // An empty draft starts with the form to add a block in view.
  const [addOpen, setAddOpen] = useState(draft.blocks.length === 0);
  // The last block removed, until the student undoes it or moves on.
  const [removed, setRemoved] = useState<{
    block: ProposalBlock;
    index: number;
    doubtIds: string[];
  } | null>(null);
  const [newDoubt, setNewDoubt] = useState("");

  const payload = toPayload({ title, academicYear, period, blocks, doubts });
  const dirty = JSON.stringify(payload) !== savedJson;

  /** Starts again from a draft as the server has it. */
  function loadDraft(stored: EditableDraft) {
    const fields = {
      title: stored.title,
      academicYear: stored.academicYear ?? "",
      period: stored.period,
      blocks: stored.blocks,
      doubts: stored.doubts,
    };
    setTitle(fields.title);
    setAcademicYear(fields.academicYear);
    setPeriod(fields.period);
    setBlocks(fields.blocks);
    setDoubts(fields.doubts);
    setSavedJson(JSON.stringify(toPayload(fields)));
    setRevision(stored.revision);
    setKnownRevision(stored.revision);
    setReloadRequested(false);
    // What was removed belongs to the blocks this replaces.
    setRemoved(null);
  }

  // Highest revision this editor knows to be stored. After a conflict the
  // student asks for a reload: once the refreshed server props carry a newer
  // revision, the form is reset to them (React "adjust state on prop change").
  // Without unsaved changes it always follows the page, which a version freezes.
  const [knownRevision, setKnownRevision] = useState(draft.revision);
  const [reloadRequested, setReloadRequested] = useState(false);
  if (
    draft.revision > knownRevision &&
    (reloadRequested || (!dirty && !saving && !deleting))
  ) {
    loadDraft(draft);
    setDeleteRefused(conflict?.deleting ?? false);
    setConflict(null);
    setErrors(null);
    setStatusMessage("");
  }

  const locked = useDraftLocked();
  const busy = saving || deleting || locked;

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
      case "too_large":
        return { summary: t("errorTooLarge") };
      case "reference":
        return { summary: t("errorReference") };
      case "forbidden":
        // Deleted, not theirs or without permission: the server does not say.
        return { summary: t("draftGone") };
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
      const response = await accountFetch(
        `/api/estudiante/propuestas/borradores/${draft.id}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result = (await response.json().catch(() => null)) as {
        draft?: EditableDraft;
        error?: string;
        currentRevision?: number;
      } | null;

      if (response.status === 409 && result?.error === "conflict") {
        setConflict({
          revision: result.currentRevision ?? revision + 1,
          deleting: false,
        });
        return;
      }
      if (reportSessionEnded(response)) return;
      if (!response.ok || typeof result?.draft?.revision !== "number") {
        setErrors(errorFor(result?.error));
        setDetailsOpen(true);
        return;
      }
      // The server may have changed a block: its status is decided there.
      loadDraft(result.draft);
      setConflict(null);
      setStatusMessage(t("savedStatus", { revision: result.draft.revision }));
      // The frame's balance and the checks are computed on the saved draft.
      router.refresh();
    } catch {
      setErrors(errorFor(undefined));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (busy || !confirmation.asking) return;
    setDeleting(true);
    setDeleteError(null);
    const departure = watchDeparture();
    try {
      const response = await accountFetch(
        `/api/estudiante/propuestas/borradores/${draft.id}?expectedRevision=${revision}`,
        { method: "DELETE" },
      );
      if (response.status === 409) {
        const result = (await response.json().catch(() => null)) as {
          currentRevision?: number;
        } | null;
        setConflict({
          revision: result?.currentRevision ?? revision + 1,
          deleting: true,
        });
        confirmation.close();
        setDeleting(false);
        return;
      }
      if (!response.ok) {
        const gone = response.status === 403;
        setDeleteError(
          reportSessionEnded(response)
            ? null
            : t(gone ? "draftGone" : "deleteError"),
        );
        // Nothing is left to confirm.
        if (gone) confirmation.close();
        setDeleting(false);
        return;
      }
      if (departure.stayed()) router.push("/estudiante/propuestas");
      router.refresh();
    } catch {
      setDeleteError(t("deleteError"));
      setDeleting(false);
    } finally {
      departure.stop();
    }
  }

  const blockNumberById = new Map(
    blocks.map((block, index) => [block.id, index + 1]),
  );

  const saveError = errors !== null || conflict !== null;

  return (
    <div className="flex flex-col gap-9">
      {/* Deleting it leaves the page on its own. */}
      <UnsavedExit
        // A doubt that was written and not added would be lost too.
        when={(dirty || newDoubt.trim() !== "") && !deleting}
        saving={saving}
      />
      {/* The save button is outside, linked by `form`: blocks and doubts have
          their own small forms, which cannot be nested in this one. */}
      <form method="post" id={FORM_ID} onSubmit={handleSave}>
        <details
          open={detailsOpen}
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
          className="group border-y"
        >
          <summary
            className={`${SUMMARY} min-h-14! flex-wrap justify-between gap-x-4 py-2`}
          >
            <span className="flex items-center gap-2">
              <Chevron />
              <h2 className="text-base font-semibold text-foreground">
                {t("detailsHeading")}
              </h2>
            </span>
            <span
              data-testid="draft-revision"
              className="font-data text-sm text-muted-foreground"
            >
              {t("revisionValue", { number: revision })}
            </span>
          </summary>
          <div className="flex flex-col gap-4 pt-2 pb-5">
            <div className="flex flex-col gap-2">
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
              <div className="flex flex-col gap-2">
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
              <div className="flex flex-col gap-2">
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
      </form>

      <section
        aria-labelledby="draft-blocks-heading"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 id="draft-blocks-heading" className={HEADING}>
            {t("blocksHeading")}
          </h2>
          <Link href={motorHref} className={TEXT_ACTION}>
            {t("addFromMotor")}
          </Link>
        </div>
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2 empty:hidden"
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
              <button
                type="button"
                onClick={undoRemove}
                disabled={busy}
                className={TEXT_ACTION}
              >
                {t("undoRemove")}
              </button>
            </>
          ) : null}
        </p>
        {blocks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong px-5 py-6 text-pretty text-muted-foreground">
            {t("blocksEmpty")}
          </p>
        ) : (
          <div className="flex flex-col divide-y rounded-lg border bg-surface">
            {blocks.map((block, index) => (
              <BlockCard
                key={block.id}
                block={block}
                number={index + 1}
                review={
                  block.analysisId !== null &&
                  reviewAnalysisIds.includes(block.analysisId)
                }
                outdated={outdatedBlockIds.includes(block.id)}
                busy={busy}
                onNotes={(notes) => updateBlock(block.id, { notes })}
                onRemove={() => removeBlock(block.id)}
              />
            ))}
          </div>
        )}
        <details
          open={addOpen}
          onToggle={(event) => setAddOpen(event.currentTarget.open)}
          className="group"
        >
          <summary className={`${SUMMARY} text-sm font-semibold`}>
            <Chevron />
            {t("addBlockHeading")}
          </summary>
          {originOptions.length > 0 && destinationOptions.length > 0 ? (
            <form
              method="post"
              onSubmit={addBlock}
              className="flex flex-col gap-4 pt-1 pb-2"
            >
              <p className="max-w-[62ch] text-sm text-pretty text-muted-foreground">
                {t("addBlockDescription")}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                <CourseSelect
                  id="new-block-origin"
                  label={t("addBlockOriginLabel")}
                  value={newOrigin}
                  options={originOptions}
                  disabled={busy}
                  onChange={setNewOrigin}
                />
                <CourseSelect
                  id="new-block-destination"
                  label={t("addBlockDestinationLabel")}
                  value={newDestination}
                  options={destinationOptions}
                  disabled={busy}
                  onChange={setNewDestination}
                />
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={busy || !newOrigin || !newDestination}
                className={OUTLINE}
              >
                {t("addBlockSubmit")}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-pretty text-muted-foreground">
              {t("addBlockUnavailable")}
            </p>
          )}
        </details>
      </section>

      <section
        aria-labelledby="draft-doubts-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="draft-doubts-heading" className={`scroll-mt-24 ${HEADING}`}>
          {t("doubtsHeading")}
        </h2>
        {doubts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("doubtsEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y border-y">
            {doubts.map((doubt) => {
              const href = safeSourceHref(doubt.sourceUrl);
              const blockNumber = doubt.blockId
                ? blockNumberById.get(doubt.blockId)
                : undefined;
              return (
                <li key={doubt.id} className="flex flex-col gap-1.5 py-3.5">
                  <p className="max-w-[68ch] text-pretty wrap-anywhere text-foreground">
                    {doubt.text}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-5 text-sm text-muted-foreground">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${doubt.resolved ? "text-foreground" : "text-status-conditional"}`}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 16 16"
                        className="size-3.5 shrink-0"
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
                        {t("doubtStatus", { resolved: String(doubt.resolved) })}
                      </span>
                    </span>
                    {blockNumber !== undefined ? (
                      <span>{t("doubtBlockRef", { number: blockNumber })}</span>
                    ) : null}
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={TEXT_ACTION}
                      >
                        {t("doubtSourceLink")}
                      </a>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      className={TEXT_ACTION}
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
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={`${TEXT_ACTION} text-muted-foreground hover:text-foreground`}
                      onClick={() =>
                        setDoubts((current) =>
                          current.filter((item) => item.id !== doubt.id),
                        )
                      }
                    >
                      {t("removeDoubt")}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <form
          method="post"
          onSubmit={addDoubt}
          className="flex flex-col gap-2 pt-1"
        >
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
            className={OUTLINE}
          >
            {t("addDoubtSubmit")}
          </Button>
        </form>
      </section>

      <div id="guardar-borrador" className="flex scroll-mt-24 flex-col gap-4">
        {/* Beside the button, so a failed save is seen where it was asked. */}
        {conflict ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>{t("conflictTitle")}</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>
                {t(conflict.deleting ? "deleteConflictBody" : "conflictBody", {
                  revision: conflict.revision,
                })}
              </p>
              <Button
                type="button"
                variant="outline"
                className={OUTLINE}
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
        <FormErrorSummary id="proposal-draft-errors" errors={errors} />
        <div
          className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${dirty && !saveError ? "rounded-lg border border-border-strong bg-accent-soft p-4" : ""}`}
        >
          <Button
            type="submit"
            form={FORM_ID}
            variant="outline"
            disabled={busy}
            className={OUTLINE}
          >
            {saving ? t("savingDraft") : t("saveDraft")}
          </Button>
          <p role="status" className="text-sm text-foreground">
            {statusMessage || (dirty ? t("unsavedChanges") : "")}
          </p>
          {statusMessage && !dirty && !saveError ? (
            <a href="#balance" className={TEXT_ACTION}>
              {t("goToSaveVersion")}
            </a>
          ) : null}
        </div>
      </div>

      <div
        ref={confirmation.areaRef}
        className="flex flex-col gap-3 border-t pt-5"
      >
        {confirmation.asking ? (
          <>
            <p className="font-medium text-pretty">
              {t("deleteConfirmQuestion")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 md:pointer-fine:min-h-10"
                onClick={handleDelete}
                disabled={busy}
              >
                {deleting ? t("deleting") : t("deleteConfirm")}
              </Button>
              <Button
                type="button"
                variant="outline"
                className={OUTLINE}
                onClick={confirmation.close}
                disabled={deleting}
              >
                {t("deleteCancel")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 text-sm text-muted-foreground">
            <button
              ref={confirmation.openerRef}
              type="button"
              onClick={() => {
                setDeleteRefused(false);
                confirmation.ask();
              }}
              disabled={busy}
              className={`${TEXT_ACTION} text-destructive hover:text-destructive`}
            >
              {t("deleteDraft")}
            </button>
            <p>{t("deleteDescription")}</p>
          </div>
        )}
        <p role="status" className="text-sm text-pretty empty:sr-only">
          {confirmation.dropped || deleteRefused ? t("askAgain") : null}
        </p>
        {deleteError ? (
          <p role="alert" className="text-sm text-destructive">
            {deleteError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
