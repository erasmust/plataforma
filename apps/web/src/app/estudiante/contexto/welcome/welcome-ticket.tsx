"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Isotipo } from "../../../../components/brand/isotipo";
import { formatAcademicYear } from "../../_home/hero";
import {
  formatCredits,
  type SelectionCreditsSummary,
} from "../../asignaturas/courses-model";
import {
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ProfileDraft,
  resolveAcademicYear,
  resolveLanguages,
} from "../profile-model";

/** Long codes shrink: they come from the registry, not from the design. */
function codeSize(code: string): string {
  if (code.length <= 6) return "text-[30px] sm:text-[34px]";
  return code.length <= 12 ? "text-[21px]" : "text-md";
}

function Field({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string;
  wide?: boolean;
}) {
  const t = useTranslations("StudentWelcome");
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        // A new answer is written again: the key restarts its entrance.
        key={value}
        className={`text-md leading-tight wrap-anywhere ${value ? "welcome-ink font-bold" : "text-muted-foreground"}`}
      >
        {value || t("ticketPending")}
      </dd>
    </div>
  );
}

function StubField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-data text-[22px] leading-tight font-bold tracking-[-0.03em]">
        {children}
      </dd>
    </div>
  );
}

/** The trip so far, filled in with each answer. Always printed on white. */
export function WelcomeTicket({
  draft,
  institution,
  degree,
  credits,
}: {
  draft: ProfileDraft;
  institution?: ContextInstitutionOption;
  degree?: ContextDegreeOption;
  /** Null while the chosen courses are not checked against the catalogue. */
  credits: SelectionCreditsSummary | null;
}) {
  const t = useTranslations("StudentWelcome");
  // The usual system goes without its name; any other, or several, with it.
  const named = credits?.breakdown.some((entry) => entry.system !== "ECTS");
  const unchecked = (
    <span className="block text-sm leading-tight font-normal tracking-normal">
      {t("ticketChecking")}
    </span>
  );
  const code = institution ? institution.code || institution.name : "";
  const year = resolveAcademicYear(draft);
  const when = [
    draft.period ? t("ticketPeriod", { value: draft.period }) : null,
    year ? formatAcademicYear(year) : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <aside aria-label={t("ticketLabel")}>
      <div className="welcome-ticket">
        <div className="px-[22px] pt-[18px] pb-4">
          <p className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
            <Isotipo label="erasmust" size={26} />
            {t("ticketKicker")}
          </p>
          <div className="grid grid-cols-[minmax(0,auto)_minmax(56px,1fr)_auto] items-center gap-3.5">
            <p
              key={code}
              className={`leading-none font-bold tracking-[-0.045em] wrap-anywhere ${code ? `welcome-ink ${codeSize(code)}` : "text-[34px] text-muted-foreground"}`}
            >
              {code || <span aria-hidden="true">?</span>}
            </p>
            <span aria-hidden="true" className="welcome-ticket-route">
              <svg
                viewBox="0 0 24 24"
                width={22}
                height={22}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="3" width="14" height="14" rx="3" />
                <path d="M5 11h14M9 17l-2 4M15 17l2 4M9 14h.01M15 14h.01" />
              </svg>
            </span>
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-full border-2 border-dashed border-border-strong text-xl font-bold text-sun"
            >
              ?
            </span>
          </div>
          <p className="mt-1.5 mb-3.5 grid grid-cols-[minmax(min-content,1fr)_auto] gap-4 text-xs text-muted-foreground">
            <span className="wrap-break-word">
              {institution?.name ?? t("ticketInstitution")}
            </span>
            <span className="text-right">{t("ticketDestination")}</span>
          </p>
          <dl className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-[18px] gap-y-2.5">
            <Field label={t("ticketDegree")} value={degree?.name ?? ""} wide />
            <Field label={t("ticketWhen")} value={when} />
            <Field
              label={t("ticketLanguages")}
              value={resolveLanguages(draft).join(", ")}
            />
          </dl>
        </div>
        <div className="welcome-ticket-stub">
          <dl className="flex gap-6">
            <StubField label={t("ticketCourses")}>
              {credits ? credits.count : unchecked}
            </StubField>
            <StubField label={t("ticketCredits")}>
              {!credits
                ? unchecked
                : credits.breakdown.length > 0
                  ? credits.breakdown.map((entry) => (
                      <span
                        key={entry.system}
                        className={
                          credits.breakdown.length > 1
                            ? "block text-sm tracking-normal"
                            : undefined
                        }
                      >
                        {formatCredits(entry.total)}
                        {named ? (
                          <span className="text-xs font-normal tracking-normal text-muted-foreground">
                            {" "}
                            {entry.system}
                          </span>
                        ) : null}
                      </span>
                    ))
                  : 0}
            </StubField>
          </dl>
          <span aria-hidden="true" className="welcome-ticket-bars" />
        </div>
      </div>
    </aside>
  );
}
