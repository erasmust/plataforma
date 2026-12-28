"use client";

import type { RuleRecord, RuleType } from "@ea/institutions";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { FormErrorSummary } from "../../../components/form-error";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { readSubmission, useKeptForm } from "../use-kept-form";
import { saveInstitutionRule } from "./actions";

type Choice = { id: string; label: string };
export type ScopeChoices = {
  institutionId: Choice[];
  centreId: (Choice & { institutionId: string | null })[];
  degreeId: (Choice & {
    institutionId: string | null;
    centreId: string | null;
  })[];
  studyPlanId: (Choice & {
    institutionId: string | null;
    centreId: string | null;
    degreeId: string | null;
  })[];
};

const controlClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function RuleForm({
  record,
  newId,
  choices,
  types,
}: {
  record?: RuleRecord;
  /** Reserved for the rule to add: a repeated request adds no copy. */
  newId: string;
  choices: ScopeChoices;
  types: readonly [RuleType, ...RuleType[]];
}) {
  const t = useTranslations("Rules");
  const typeLabel = useTranslations("RuleTypes");
  const parametersHelp = useTranslations("RuleParametersHelp");
  const shared = useTranslations("Institutions");
  const labels = useTranslations("InstitutionFields");
  const errorMessage = useTranslations("InstitutionErrors");
  const [values, setValues] = useState({
    institutionId: record?.institutionId ?? "",
    centreId: record?.centreId ?? "",
    degreeId: record?.degreeId ?? "",
    studyPlanId: record?.studyPlanId ?? "",
    type: record?.type ?? types[0],
    status: record?.status ?? "draft",
    validFrom: record?.validFrom ?? "",
    validUntil: record?.validUntil ?? "",
    sourceUrl: record?.sourceUrl ?? "",
    sourceQuote: record?.sourceQuote ?? "",
    params: record ? JSON.stringify(record.params, null, 2) : "",
  });
  const [reservedId] = useState(newId);
  const { result, pending, submit } = useKeptForm(
    saveInstitutionRule.bind(null, record?.id ?? null),
    { ok: false, error: "unreachable" },
  );
  const errors = useMemo(
    () =>
      result && !result.ok
        ? {
            summary:
              result.error === "invalid"
                ? t("invalid")
                : errorMessage(result.error),
          }
        : null,
    [result, t, errorMessage],
  );
  const set = (key: keyof typeof values, value: string) => {
    setValues((current) => ({
      ...current,
      [key]: value,
      ...(key === "institutionId"
        ? { centreId: "", degreeId: "", studyPlanId: "" }
        : {}),
      ...(key === "centreId" ? { degreeId: "", studyPlanId: "" } : {}),
      ...(key === "degreeId" ? { studyPlanId: "" } : {}),
    }));
  };

  const scopeOptions = {
    institutionId: choices.institutionId,
    centreId: choices.centreId.filter(
      (item) => item.institutionId === values.institutionId,
    ),
    degreeId: choices.degreeId.filter(
      (item) =>
        item.institutionId === values.institutionId &&
        (!values.centreId || item.centreId === values.centreId),
    ),
    studyPlanId: choices.studyPlanId.filter(
      (item) =>
        item.institutionId === values.institutionId &&
        (!values.centreId || item.centreId === values.centreId) &&
        (!values.degreeId || item.degreeId === values.degreeId),
    ),
  };

  return (
    <form
      action={submit}
      onSubmit={(event) => submit(readSubmission(event))}
      aria-labelledby="rule-heading"
      className="space-y-5"
    >
      <input type="hidden" name="newId" value={reservedId} />
      <h2 id="rule-heading" className="text-xl font-semibold">
        {t(record ? "newVersion" : "create")}
      </h2>
      {record && (
        <p className="text-sm text-muted-foreground">{t("versionHelp")}</p>
      )}
      <FormErrorSummary id="rule-form-error" errors={errors} />
      <div className="grid gap-4 sm:grid-cols-2">
        {(
          ["institutionId", "centreId", "degreeId", "studyPlanId"] as const
        ).map((field) => (
          <div className="space-y-2" key={field}>
            <Label htmlFor={field}>{labels(field)}</Label>
            <select
              id={field}
              name={field}
              className={controlClass}
              value={values[field]}
              required={field === "institutionId"}
              disabled={Boolean(record)}
              onChange={(event) => set(field, event.target.value)}
            >
              <option value="">
                {shared(field === "institutionId" ? "choose" : "noSelection")}
              </option>
              {scopeOptions[field].map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        ))}
        <div className="space-y-2">
          <Label htmlFor="rule-type">{t("type")}</Label>
          {record && <input type="hidden" name="type" value={record.type} />}
          <select
            id="rule-type"
            name={record ? undefined : "type"}
            className={controlClass}
            disabled={Boolean(record)}
            value={values.type}
            onChange={(event) => {
              setValues((current) => ({
                ...current,
                type: event.target.value as RuleType,
                params: "",
              }));
            }}
          >
            {types.map((type) => (
              <option value={type} key={type}>
                {typeLabel(type)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="rule-status">{t("status")}</Label>
          <select
            id="rule-status"
            name="status"
            className={controlClass}
            value={values.status}
            onChange={(event) => set("status", event.target.value)}
          >
            <option value="draft" disabled={record?.status === "published"}>
              {t("draft")}
            </option>
            <option value="published">{t("published")}</option>
          </select>
        </div>
        {(["validFrom", "validUntil", "sourceUrl"] as const).map((field) => (
          <div className="space-y-2" key={field}>
            <Label htmlFor={field}>{labels(field)}</Label>
            <Input
              id={field}
              name={field}
              type={field === "sourceUrl" ? "url" : "date"}
              required={field !== "validUntil"}
              value={values[field]}
              min={
                field === "validFrom"
                  ? record?.validFrom
                  : field === "validUntil"
                    ? values.validFrom
                    : undefined
              }
              onChange={(event) => set(field, event.target.value)}
            />
          </div>
        ))}
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="rule-quote">{labels("sourceQuote")}</Label>
          <textarea
            id="rule-quote"
            name="sourceQuote"
            className={controlClass}
            required
            rows={3}
            maxLength={4000}
            value={values.sourceQuote}
            aria-describedby="rule-quote-help"
            onChange={(event) => set("sourceQuote", event.target.value)}
          />
          <p id="rule-quote-help" className="text-sm text-muted-foreground">
            {shared("quoteHelp")}
          </p>
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="rule-params">{t("parameters")}</Label>
          <textarea
            id="rule-params"
            name="params"
            className={controlClass}
            required
            rows={6}
            maxLength={50000}
            value={values.params}
            aria-describedby="rule-params-help"
            onChange={(event) => set("params", event.target.value)}
          />
          <p id="rule-params-help" className="text-sm text-muted-foreground">
            {parametersHelp(values.type)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {shared(pending ? "saving" : "save")}
        </Button>
        <Button asChild variant="outline">
          <Link href="/equipo/normas">{shared("cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}
