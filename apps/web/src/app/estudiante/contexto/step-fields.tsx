"use client";

import type { MobilityPeriod } from "@ea/mobility";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { formatAcademicYear } from "../_home/hero";
import {
  ACADEMIC_YEAR_OTHER,
  ACADEMIC_YEAR_UNKNOWN,
  applyStudyPlanChange,
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ContextPlanCohortOption,
  type ContextStudyPlanOption,
  MOBILITY_PERIODS,
  PRESET_LANGUAGES,
  type PresetLanguage,
  type ProfileDraft,
  type ProfileStep,
  type StepValidationError,
} from "./profile-model";

/** The error of the step, which its group of answers names. */
export const STEP_ERROR_ID = "student-step-error";
const describedBy = (error: StepValidationError | null) =>
  error ? STEP_ERROR_ID : undefined;

const CHOICE =
  "cursor-pointer items-center rounded-md border border-input bg-surface transition-colors hover:bg-stone has-[:checked]:border-accent-text has-[:checked]:bg-accent-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring";
const CONTROL = "size-[18px] shrink-0 accent-[var(--accent-text)]";
const SELECT =
  "min-h-12 w-full rounded-md border border-input bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";

function Option({
  name,
  value,
  checked,
  onSelect,
  disabled,
  detail,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onSelect: () => void;
  disabled: boolean;
  detail?: string | null;
  children: ReactNode;
}) {
  return (
    <label className={`flex min-h-13 gap-3 px-4 py-2.5 ${CHOICE}`}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onSelect}
        disabled={disabled}
        className={CONTROL}
      />
      <span className="min-w-0 wrap-anywhere">
        <span className="block font-semibold">{children}</span>
        {detail ? (
          <span className="block font-data text-sm text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </span>
    </label>
  );
}

type StepFieldsProps = {
  step: ProfileStep;
  draft: ProfileDraft;
  /** Applies an answer and clears the error of the step. */
  onAnswer: (change: (current: ProfileDraft) => ProfileDraft) => void;
  onSelectInstitution: (id: string) => void;
  onSelectDegree: (id: string) => void;
  institutions: readonly ContextInstitutionOption[];
  degrees: readonly ContextDegreeOption[];
  studyPlans: readonly ContextStudyPlanOption[];
  planCohorts: readonly ContextPlanCohortOption[];
  yearPresets: readonly string[];
  error: StepValidationError | null;
  disabled: boolean;
};

function InstitutionFields({
  draft,
  onSelectInstitution,
  institutions,
  error,
  disabled,
}: StepFieldsProps) {
  const t = useTranslations("StudentContext");
  const [filter, setFilter] = useState("");
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return institutions;
    return institutions.filter(
      (entry) =>
        entry.name.toLowerCase().includes(query) ||
        entry.code.toLowerCase().includes(query),
    );
  }, [institutions, filter]);
  return (
    <div className="space-y-4">
      {institutions.length > 8 ? (
        <div className="space-y-1.5">
          <Label htmlFor="institution-filter">
            {t("institutionFilterLabel")}
          </Label>
          <Input
            id="institution-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("institutionFilterPlaceholder")}
            disabled={disabled}
          />
        </div>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-muted-foreground">{t("institutionFilterEmpty")}</p>
      ) : (
        <fieldset
          aria-describedby={describedBy(error)}
          className="grid gap-2.5"
        >
          <legend className="sr-only">{t("stepQuestion_institution")}</legend>
          {visible.map((entry) => (
            <Option
              key={entry.id}
              name="institutionId"
              value={entry.id}
              checked={draft.institutionId === entry.id}
              onSelect={() => onSelectInstitution(entry.id)}
              disabled={disabled}
              detail={entry.code === entry.name ? null : entry.code}
            >
              {entry.name}
            </Option>
          ))}
        </fieldset>
      )}
    </div>
  );
}

function OptionalSelect({
  id,
  name,
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { id: string; label: string }[];
  disabled: boolean;
}) {
  const t = useTranslations("StudentContext");
  if (!options.length) return null;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={SELECT}
      >
        <option value="">{t("optionalUnselected")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function DegreeFields({
  draft,
  onAnswer,
  onSelectDegree,
  degrees,
  studyPlans,
  planCohorts,
  error,
  disabled,
}: StepFieldsProps) {
  const t = useTranslations("StudentContext");
  const available = degrees.filter(
    (entry) => entry.institutionId === draft.institutionId,
  );
  const plans = studyPlans.filter((entry) => entry.degreeId === draft.degreeId);
  const cohorts = planCohorts.filter(
    (entry) =>
      entry.degreeId === draft.degreeId &&
      (!draft.studyPlanId || entry.studyPlanId === draft.studyPlanId),
  );
  if (!available.length)
    return (
      <div className="border-t pt-4">
        <h2 className="text-lg">{t("noDegreesTitle")}</h2>
        <p className="mt-1 text-muted-foreground">{t("noDegreesBody")}</p>
      </div>
    );
  return (
    <div className="space-y-6">
      <fieldset aria-describedby={describedBy(error)} className="grid gap-2.5">
        <legend className="sr-only">{t("stepQuestion_degree")}</legend>
        {available.map((entry) => (
          <Option
            key={entry.id}
            name="degreeId"
            value={entry.id}
            checked={draft.degreeId === entry.id}
            onSelect={() => onSelectDegree(entry.id)}
            disabled={disabled}
          >
            {entry.name}
          </Option>
        ))}
      </fieldset>
      {draft.degreeId && (plans.length > 0 || cohorts.length > 0) ? (
        <div className="space-y-3">
          <h2 className="text-lg">{t("degreeDetailsHeading")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <OptionalSelect
              id="context-study-plan"
              name="studyPlanId"
              label={t("studyPlanLabel")}
              value={draft.studyPlanId}
              onChange={(id) =>
                onAnswer((current) =>
                  applyStudyPlanChange(current, id, planCohorts),
                )
              }
              options={plans.map(({ id, code }) => ({ id, label: code }))}
              disabled={disabled}
            />
            <OptionalSelect
              id="context-cohort"
              name="planCohortId"
              label={t("cohortLabel")}
              value={draft.planCohortId}
              onChange={(planCohortId) =>
                onAnswer((current) => ({ ...current, planCohortId }))
              }
              options={cohorts.map(({ id, academicYear }) => ({
                id,
                label: formatAcademicYear(academicYear),
              }))}
              disabled={disabled}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AcademicYearFields({
  draft,
  onAnswer,
  yearPresets,
  error,
  disabled,
}: StepFieldsProps) {
  const t = useTranslations("StudentContext");
  const choices = [
    ...yearPresets.map((year) => ({
      value: year,
      label: formatAcademicYear(year),
    })),
    { value: ACADEMIC_YEAR_OTHER, label: t("academicYearOther") },
    { value: ACADEMIC_YEAR_UNKNOWN, label: t("academicYearUnknown") },
  ];
  return (
    <div className="space-y-4">
      <fieldset aria-describedby={describedBy(error)} className="grid gap-2.5">
        <legend className="sr-only">{t("stepQuestion_academicYear")}</legend>
        {choices.map(({ value, label }) => (
          <Option
            key={value}
            name="academicYearChoice"
            value={value}
            checked={draft.academicYearChoice === value}
            onSelect={() =>
              onAnswer((current) => ({ ...current, academicYearChoice: value }))
            }
            disabled={disabled}
          >
            {label}
          </Option>
        ))}
      </fieldset>
      {draft.academicYearChoice === ACADEMIC_YEAR_OTHER ? (
        <div className="space-y-1.5">
          <Label htmlFor="other-academic-year">
            {t("academicYearOtherLabel")}
          </Label>
          <Input
            id="other-academic-year"
            name="customAcademicYear"
            value={draft.customAcademicYear}
            onChange={({ target: { value } }) =>
              onAnswer((current) => ({ ...current, customAcademicYear: value }))
            }
            placeholder={t("academicYearPlaceholder")}
            aria-describedby="other-academic-year-help"
            aria-invalid={
              error === "enterAcademicYear" || error === "invalidAcademicYear"
                ? true
                : undefined
            }
            disabled={disabled}
          />
          <p
            id="other-academic-year-help"
            className="text-sm text-muted-foreground"
          >
            {t("academicYearHelp")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function PeriodFields({ draft, onAnswer, error, disabled }: StepFieldsProps) {
  const t = useTranslations("StudentContext");
  return (
    <fieldset aria-describedby={describedBy(error)} className="grid gap-2.5">
      <legend className="sr-only">{t("stepQuestion_period")}</legend>
      {MOBILITY_PERIODS.map((value) => (
        <Option
          key={value}
          name="period"
          value={value}
          checked={draft.period === value}
          onSelect={() =>
            onAnswer((current) => ({
              ...current,
              period: value as MobilityPeriod,
            }))
          }
          disabled={disabled}
        >
          {t("periodOption", { value })}
        </Option>
      ))}
    </fieldset>
  );
}

function LanguageFields({ draft, onAnswer, error, disabled }: StepFieldsProps) {
  const t = useTranslations("StudentContext");
  const pill = `inline-flex min-h-11 gap-2.5 px-3.5 py-2 font-semibold ${CHOICE}`;
  function toggle(language: PresetLanguage) {
    onAnswer((current) => ({
      ...current,
      selectedLanguages: current.selectedLanguages.includes(language)
        ? current.selectedLanguages.filter((item) => item !== language)
        : [...current.selectedLanguages, language],
    }));
  }
  return (
    <div className="space-y-4">
      <fieldset
        aria-describedby={describedBy(error)}
        className="flex flex-wrap gap-2.5"
      >
        <legend className="sr-only">{t("stepQuestion_languages")}</legend>
        {PRESET_LANGUAGES.map((language) => (
          <label key={language} className={pill}>
            <input
              type="checkbox"
              name="language"
              value={language}
              checked={draft.selectedLanguages.includes(language)}
              onChange={() => toggle(language)}
              disabled={disabled}
              className={CONTROL}
            />
            <span>{t("languageOption", { value: language })}</span>
          </label>
        ))}
        <label className={pill}>
          <input
            type="checkbox"
            name="languageOther"
            checked={draft.otherLanguageEnabled}
            onChange={({ target: { checked } }) =>
              onAnswer((current) => ({
                ...current,
                otherLanguageEnabled: checked,
                otherLanguageText: checked ? current.otherLanguageText : "",
              }))
            }
            disabled={disabled}
            className={CONTROL}
          />
          <span>{t("languageOther")}</span>
        </label>
      </fieldset>
      {draft.otherLanguageEnabled ? (
        <div className="space-y-1.5">
          <Label htmlFor="other-language">{t("languageOtherLabel")}</Label>
          <Input
            id="other-language"
            name="otherLanguageText"
            maxLength={400}
            value={draft.otherLanguageText}
            onChange={({ target: { value } }) =>
              onAnswer((current) => ({ ...current, otherLanguageText: value }))
            }
            placeholder={t("languageOtherPlaceholder")}
            aria-describedby="other-language-help"
            aria-invalid={
              error === "enterOtherLanguage" ||
              error === "otherLanguageTooLong" ||
              error === "tooManyLanguages"
                ? true
                : undefined
            }
            disabled={disabled}
          />
          <p id="other-language-help" className="text-sm text-muted-foreground">
            {t("languageOtherHelp")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

const FIELDS = [
  InstitutionFields,
  DegreeFields,
  AcademicYearFields,
  PeriodFields,
  LanguageFields,
] as const;

/** The answer controls of one step of the profile. */
export function StepFields(props: StepFieldsProps) {
  const Fields = FIELDS[props.step];
  return <Fields {...props} />;
}
