"use client";

import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { FormErrorSummary } from "../../../components/form-error";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { readSubmission, useKeptForm } from "../use-kept-form";
import { publishReview, saveReviewNote } from "./actions";
import { Confirmation } from "./confirmation";
import { formatReviewPlanChoices, type ReviewPlanOption } from "./plan-choices";

const controlClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

const periods = ["S1", "S2", "anual", "desconocido"] as const;

/**
 * Keeps what the form was opened with. A refresh can bring a newer extraction
 * while the form keeps its answers, and those must not be applied to a guide
 * that was not read: the server rejects them as outdated.
 */
function useReadValue<Value>(value: Value) {
  return useState(value)[0];
}

/**
 * Holds a submission until it is confirmed. The form stays mounted, so going
 * back or a failed attempt shows it as it was written.
 */
function useConfirmation(submit: (data: FormData) => void) {
  const [draft, setDraft] = useState<FormData | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  return {
    draft,
    trigger,
    heading,
    ask: setDraft,
    confirm() {
      if (draft) submit(draft);
      setDraft(null);
      // The confirmed button is gone. An error may already have the focus.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) heading.current?.focus();
      });
    },
    cancel() {
      setDraft(null);
      // The button is focusable again once the form is no longer hidden.
      requestAnimationFrame(() => trigger.current?.focus());
    },
  };
}

type NoteFormProps = {
  captureId: string;
  extractionId: string | null;
  /** Reserved for the note: a repeated request adds no copy. */
  newId: string;
  guide: string;
};

/**
 * Starts again, empty, once its own note is stored. A review by someone else
 * leaves the note that is being written as it is.
 */
export function ReviewNoteForm({
  newId,
  reviewIds,
  ...props
}: NoteFormProps & { reviewIds: string[] }) {
  const [reservedId, setReservedId] = useState(newId);
  if (reservedId !== newId && reviewIds.includes(reservedId))
    setReservedId(newId);
  return <NoteForm key={reservedId} newId={reservedId} {...props} />;
}

function NoteForm({ captureId, extractionId, newId, guide }: NoteFormProps) {
  const t = useTranslations("ReviewQueue");
  const errors = useTranslations("ReviewErrors");
  const { result, pending, submit } = useKeptForm(
    saveReviewNote.bind(null, captureId, useReadValue(extractionId)),
    { error: "unreachable" },
  );
  const { draft, trigger, heading, ask, confirm, cancel } =
    useConfirmation(submit);
  const summary = useMemo(
    () => (result ? { summary: errors(result.error) } : null),
    [result, errors],
  );
  function send(data: FormData) {
    const rejects = data.get("decision") === "rejected";
    if (rejects && String(data.get("notes")).trim()) ask(data);
    else submit(data);
  }
  const form = (
    <form
      action={send}
      onSubmit={(event) => send(readSubmission(event))}
      hidden={draft !== null}
      aria-labelledby="review-actions"
      className="space-y-3"
    >
      <input type="hidden" name="newId" value={newId} />
      <h3
        ref={heading}
        tabIndex={-1}
        id="review-actions"
        className="text-lg font-semibold"
      >
        {t("reviewActions")}
      </h3>
      <FormErrorSummary id="review-note-error" errors={summary} />
      <div className="space-y-2">
        <Label htmlFor="review-notes">{t("note")}</Label>
        <textarea
          id="review-notes"
          name="notes"
          required
          maxLength={2000}
          rows={3}
          aria-describedby="review-notes-help"
          className={controlClass}
        />
        <p id="review-notes-help" className="text-sm text-muted-foreground">
          {t("noteHelp")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="decision"
          value="in_review"
          variant="outline"
          disabled={pending}
        >
          {t("annotate")}
        </Button>
        <Button
          ref={trigger}
          type="submit"
          name="decision"
          value="rejected"
          variant="destructive"
          disabled={pending}
        >
          {t("reject")}
        </Button>
      </div>
      {pending && <p role="status">{t("saving")}</p>}
    </form>
  );
  return (
    <div>
      {form}
      {draft && (
        <Confirmation
          id="confirm-rejection"
          title={t("confirmRejectTitle")}
          help={t("confirmRejectHelp")}
          entries={[
            { label: t("guide"), values: [guide] },
            { label: t("note"), values: [String(draft.get("notes")).trim()] },
          ]}
          confirmLabel={t("confirmReject")}
          destructive
          onConfirm={confirm}
          onCancel={cancel}
        />
      )}
    </div>
  );
}

export function PublishReviewForm({
  captureId,
  extractionId,
  plans,
  planRequired,
  guide,
  credits,
  period,
}: {
  captureId: string;
  extractionId: string;
  plans: ReviewPlanOption[];
  /** The guide's connector only accepts editions linked to their plan. */
  planRequired: boolean;
  guide: string;
  credits: string | null;
  /** Period as the guide words it. */
  period: string | null;
}) {
  const t = useTranslations("ReviewQueue");
  const errors = useTranslations("ReviewErrors");
  const { result, pending, submit } = useKeptForm(
    publishReview.bind(null, captureId, useReadValue(extractionId)),
    { error: "unreachable" },
  );
  const { draft, trigger, heading, ask, confirm, cancel } =
    useConfirmation(submit);
  const summary = useMemo(
    () => (result ? { summary: errors(result.error) } : null),
    [result, errors],
  );
  const planOptions = formatReviewPlanChoices(plans, {
    planOption: (values) => t("planOption", values),
    planCentreUnknown: t("planCentreUnknown"),
    planValidityFrom: (from) => t("planValidityFrom", { from }),
    planValidityRange: (from, until) => t("planValidityRange", { from, until }),
    planValidityAcademicYear: (academicYear) =>
      t("planValidityAcademicYear", { academicYear }),
    planValidityUnknown: t("planValidityUnknown"),
    planOptionWithId: (label, id) => t("planOptionWithId", { label, id }),
  });
  function send(data: FormData) {
    // Without its plan there is nothing to confirm: the server says why.
    if (planRequired && !data.has("studyPlanId")) submit(data);
    else ask(data);
  }
  function describe(data: FormData) {
    const selected = data.getAll("studyPlanId");
    const chosen = planOptions.filter(({ id }) => selected.includes(id));
    const value = periods.find((option) => option === data.get("period"));
    return [
      { label: t("guide"), values: [guide] },
      ...(credits ? [{ label: t("credits"), values: [credits] }] : []),
      {
        label: t("academicYear"),
        values: [String(data.get("academicYear"))],
      },
      {
        label: t("period"),
        values: [
          t("periodOption", { value: value ?? "desconocido" }),
          ...(period ? [t("periodInGuide", { period })] : []),
        ],
      },
      {
        label: t("plansRequired"),
        values: chosen.length
          ? chosen.map(({ displayLabel }) => displayLabel)
          : [t("confirmNoPlans")],
      },
    ];
  }
  const form = (
    <form
      action={send}
      onSubmit={(event) => send(readSubmission(event))}
      hidden={draft !== null}
      aria-labelledby="publish-heading"
      className="space-y-3"
    >
      <h3
        ref={heading}
        tabIndex={-1}
        id="publish-heading"
        className="text-lg font-semibold"
      >
        {t("publication")}
      </h3>
      <FormErrorSummary id="review-publication-error" errors={summary} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="academic-year">{t("academicYear")}</Label>
          <Input
            id="academic-year"
            name="academicYear"
            required
            pattern="[1-9][0-9]{3}-[0-9]{2}"
            maxLength={7}
            aria-describedby="academic-year-help"
          />
          <p id="academic-year-help" className="text-sm text-muted-foreground">
            {t("academicYearHelp")}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="review-period">{t("period")}</Label>
          <select
            id="review-period"
            name="period"
            required
            defaultValue=""
            aria-describedby={period ? undefined : "review-period-help"}
            className={controlClass}
          >
            <option value="" disabled>
              {t("choosePeriod")}
            </option>
            {periods
              // Without a cited period the catalogue only accepts «No consta».
              .filter((value) => period || value === "desconocido")
              .map((value) => (
                <option key={value} value={value}>
                  {t("periodOption", { value })}
                </option>
              ))}
          </select>
          {!period && (
            <p
              id="review-period-help"
              className="text-sm text-muted-foreground"
            >
              {t("periodUnknownHelp")}
            </p>
          )}
        </div>
        <fieldset
          className="min-w-0 space-y-2 sm:col-span-2"
          aria-describedby="review-plans-help"
        >
          <legend className="text-sm font-medium">
            {t(planRequired ? "plansRequired" : "plans")}
          </legend>
          <p id="review-plans-help" className="text-sm text-muted-foreground">
            {planRequired
              ? t(plans.length ? "plansRequiredHelp" : "noPlansRequired")
              : t(plans.length ? "plansHelp" : "noPlans")}
          </p>
          {plans.length > 0 && (
            <ul className="divide-y text-sm">
              {planOptions.map(
                ({ id, displayLabel, sourceUrl, sourceQuote }) => {
                  const labelId = `review-plan-label-${id}`;
                  const evidenceId = `review-plan-evidence-${id}`;
                  return (
                    <li key={id} className="space-y-1 py-2">
                      <label className="flex items-start gap-2">
                        <input type="checkbox" name="studyPlanId" value={id} />
                        <span id={labelId} className="min-w-0 break-words">
                          {displayLabel}
                        </span>
                      </label>
                      {sourceUrl && (
                        <a
                          id={evidenceId}
                          href={sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-labelledby={`${evidenceId} ${labelId}`}
                          className="underline"
                        >
                          {t("planEvidence")}
                        </a>
                      )}
                      {sourceQuote && (
                        <p className="break-words text-muted-foreground">
                          <q>{sourceQuote}</q>
                        </p>
                      )}
                    </li>
                  );
                },
              )}
            </ul>
          )}
        </fieldset>
      </div>
      <Button ref={trigger} type="submit" disabled={pending}>
        {t("publish")}
      </Button>
      {pending && <p role="status">{t("saving")}</p>}
    </form>
  );
  return (
    <div className="min-w-0">
      {form}
      {draft && (
        <Confirmation
          id="confirm-publication"
          title={t("confirmPublishTitle")}
          help={t("confirmPublishHelp")}
          entries={describe(draft)}
          confirmLabel={t("confirmPublish")}
          onConfirm={confirm}
          onCancel={cancel}
        />
      )}
    </div>
  );
}
