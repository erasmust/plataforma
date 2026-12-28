"use client";

import type { EntryKind, EntryRecord } from "@ea/institutions";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Fragment, useMemo, useState } from "react";
import { FormErrorSummary } from "../../../components/form-error";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import {
  initialStudyPlanValidityMode,
  type StudyPlanValidityMode,
} from "../plan-validity";
import { readSubmission, useKeptForm } from "../use-kept-form";
import { saveInstitutionEntry } from "./actions";
import { type EntryOptions, sectionPath, visibleFormFields } from "./sections";

const controlClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function EntryForm({
  kind,
  record,
  revision,
  newId,
  options,
}: {
  kind: EntryKind;
  record?: EntryRecord;
  /** Marker of the values in `record`; saving fails if they have changed. */
  revision?: string;
  /** Reserved for the record to create: a repeated request adds no copy. */
  newId?: string;
  options: EntryOptions;
}) {
  const t = useTranslations("Institutions");
  const fieldLabel = useTranslations("InstitutionFields");
  const errorMessage = useTranslations("InstitutionErrors");
  const [values, setValues] = useState<Record<string, string | null>>(
    record ?? {},
  );
  // A refresh may bring a newer marker while the fields keep what was read.
  const [expectedRevision] = useState(revision);
  const [reservedId] = useState(newId);
  const [validityMode, setValidityMode] = useState<StudyPlanValidityMode>(() =>
    initialStudyPlanValidityMode(
      record
        ? {
            validFrom: record.validFrom,
            validUntil: record.validUntil,
            validAcademicYear: record.validAcademicYear,
          }
        : undefined,
    ),
  );
  const { result, pending, submit } = useKeptForm(
    saveInstitutionEntry.bind(null, kind, record?.id ?? null),
    { ok: false, error: "unreachable" },
  );
  const errors = useMemo(
    () =>
      result && !result.ok
        ? {
            summary: errorMessage(
              kind === "studyPlan" && result.error === "invalid"
                ? "studyPlanInvalid"
                : result.error,
            ),
          }
        : null,
    [result, kind, errorMessage],
  );
  const renderedFields = visibleFormFields(kind, validityMode);
  const quoteHelpKey =
    kind === "studyPlan"
      ? validityMode === "academicYear"
        ? "planAcademicYearQuoteHelp"
        : "planDatesQuoteHelp"
      : "quoteHelp";

  function setValue(name: string, value: string) {
    setValues((current) => ({
      ...current,
      [name]: value,
      ...(name === "institutionId" ? { centreId: "" } : {}),
    }));
  }

  return (
    <form
      action={submit}
      onSubmit={(event) => submit(readSubmission(event))}
      aria-labelledby="entry-heading"
      className="space-y-5"
    >
      {expectedRevision && (
        <input type="hidden" name="expectedRevision" value={expectedRevision} />
      )}
      {reservedId && <input type="hidden" name="newId" value={reservedId} />}
      <h2 id="entry-heading" className="text-xl font-semibold">
        {record ? t("edit") : t("create")}
      </h2>
      {kind === "studyPlan" && record && (
        <p className="text-sm text-muted-foreground">{t("planEditHelp")}</p>
      )}
      <FormErrorSummary id="institution-form-error" errors={errors} />
      <div className="grid gap-4 sm:grid-cols-2">
        {renderedFields.map(({ name, type, optional, relation, fixed }) => {
          const value = values[name] ?? "";
          const id = `entry-${name}`;
          const choices = relation
            ? (options[relation] ?? []).filter((option) => {
                if (relation === "centre")
                  return option.institutionId === values.institutionId;
                if (relation === "studyPlan" && record)
                  return option.degreeId === record.degreeId;
                return true;
              })
            : [];
          const disabled = fixed && Boolean(record);
          const showPrecisionSelector =
            kind === "studyPlan" &&
            (name === "validFrom" || name === "validAcademicYear");
          const isPlanAcademicYear =
            kind === "studyPlan" && name === "validAcademicYear";
          const isPlanSourceUrl = kind === "studyPlan" && name === "sourceUrl";
          return (
            <Fragment key={name}>
              {showPrecisionSelector && (
                <fieldset
                  className="space-y-2 rounded-md border border-input p-3 sm:col-span-2"
                  aria-describedby="plan-validity-precision-help"
                >
                  <legend className="px-1 text-sm font-medium">
                    {t("validityPrecision")}
                  </legend>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="validityPrecision"
                        value="dates"
                        checked={validityMode === "dates"}
                        onChange={() => setValidityMode("dates")}
                      />
                      <span>{t("validityPrecisionDates")}</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="validityPrecision"
                        value="academicYear"
                        checked={validityMode === "academicYear"}
                        onChange={() => setValidityMode("academicYear")}
                      />
                      <span>{t("validityPrecisionAcademicYear")}</span>
                    </label>
                  </div>
                  <p
                    id="plan-validity-precision-help"
                    className="text-sm text-muted-foreground"
                  >
                    {t("validityPrecisionHelp")}
                  </p>
                </fieldset>
              )}
              <div
                className={
                  type === "quote" ? "space-y-2 sm:col-span-2" : "space-y-2"
                }
              >
                <Label htmlFor={id}>{fieldLabel(name)}</Label>
                {relation ? (
                  <>
                    {disabled && (
                      <input type="hidden" name={name} value={value} />
                    )}
                    <select
                      id={id}
                      name={disabled ? undefined : name}
                      value={value}
                      disabled={disabled}
                      required={!optional}
                      onChange={(event) => setValue(name, event.target.value)}
                      className={controlClass}
                    >
                      <option value="">
                        {t(optional ? "noSelection" : "choose")}
                      </option>
                      {choices.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </>
                ) : type === "quote" ? (
                  <textarea
                    id={id}
                    name={name}
                    value={value}
                    required
                    rows={3}
                    maxLength={4000}
                    aria-describedby="quote-help"
                    onChange={(event) => setValue(name, event.target.value)}
                    className={controlClass}
                  />
                ) : (
                  <Input
                    id={id}
                    name={name}
                    type={type ?? "text"}
                    value={value}
                    required={!optional}
                    pattern={
                      isPlanAcademicYear ? "[1-9][0-9]{3}-[0-9]{2}" : undefined
                    }
                    maxLength={isPlanAcademicYear ? 7 : undefined}
                    aria-describedby={
                      isPlanAcademicYear
                        ? "plan-academic-year-help"
                        : isPlanSourceUrl
                          ? "plan-source-url-help"
                          : undefined
                    }
                    onChange={(event) => setValue(name, event.target.value)}
                  />
                )}
                {type === "quote" && (
                  <p id="quote-help" className="text-sm text-muted-foreground">
                    {t(quoteHelpKey)}
                    {kind === "studyPlan" &&
                      ` ${t("planPublicationQuoteHelp")}`}
                  </p>
                )}
                {isPlanAcademicYear && (
                  <p
                    id="plan-academic-year-help"
                    className="text-sm text-muted-foreground"
                  >
                    {t("planAcademicYearHelp")}
                  </p>
                )}
                {isPlanSourceUrl && (
                  <p
                    id="plan-source-url-help"
                    className="text-sm text-muted-foreground"
                  >
                    {t("planSourceUrlHelp")}
                  </p>
                )}
                {name === "academicYear" && (
                  <p className="text-sm text-muted-foreground">
                    {t("yearHelp")}
                  </p>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {t(pending ? "saving" : "save")}
        </Button>
        <Button variant="outline" asChild>
          <Link href={sectionPath(kind)}>{t("cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}
