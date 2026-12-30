"use client";

import type {
  MobilityPeriod,
  ProposalBlock,
  ProposalDoubt,
} from "@ea/mobility";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import {
  FormErrorSummary,
  type FormErrors,
} from "../../../components/form-error";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import type { DestinationChoices } from "../destination-choices";
import {
  DestinationNote,
  DestinationOptions,
  destinationNoteId,
} from "../destination-options";
import { watchDeparture } from "../shell/departure";
import { PERIOD_OPTIONS, SELECT_CLASS, TEXT_ACTION } from "./proposal-ui";

export type ProposalCreateSeed = {
  analysisId: string;
  destinationInstitutionId: string;
  destinationName: string;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

type CreateErrorKind =
  | "context_required"
  | "conflict"
  | "reference"
  | "invalid"
  | "too_large"
  | "forbidden"
  | "generic";

export function ProposalCreateForm({
  choices,
  existingDraftIdByDestination,
  defaultAcademicYear,
  defaultPeriod,
  seed,
}: {
  choices: DestinationChoices;
  existingDraftIdByDestination: Readonly<Record<string, string>>;
  defaultAcademicYear: string | null;
  defaultPeriod: MobilityPeriod;
  seed: ProposalCreateSeed | null;
}) {
  const router = useRouter();
  const t = useTranslations("StudentProposals");
  const nameById = new Map(
    choices.groups.flatMap((g) => g.options).map((d) => [d.id, d.name]),
  );

  const initialDestination =
    seed && nameById.has(seed.destinationInstitutionId)
      ? seed.destinationInstitutionId
      : "";
  const [destinationId, setDestinationId] = useState(initialDestination);
  const initialName = nameById.get(initialDestination);
  const [title, setTitle] = useState(
    initialName ? t("defaultTitle", { destination: initialName }) : "",
  );
  const [titleEdited, setTitleEdited] = useState(false);
  const [academicYear, setAcademicYear] = useState(defaultAcademicYear ?? "");
  const [period, setPeriod] = useState<MobilityPeriod>(defaultPeriod);
  const [useSeed, setUseSeed] = useState(seed !== null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [errorKind, setErrorKind] = useState<CreateErrorKind | null>(null);

  const existingDraftId = destinationId
    ? existingDraftIdByDestination[destinationId]
    : undefined;
  const seedApplies =
    seed !== null && seed.destinationInstitutionId === destinationId;

  function handleDestinationChange(next: string) {
    setDestinationId(next);
    if (!titleEdited) {
      const name = nameById.get(next);
      setTitle(name ? t("defaultTitle", { destination: name }) : "");
    }
  }

  function fail(kind: CreateErrorKind) {
    const summary = {
      context_required: t("errorContextRequired"),
      conflict: t("errorDraftExists"),
      reference: t("errorReference"),
      invalid: t("errorInvalid"),
      too_large: t("errorSeedTooLarge"),
      forbidden: t("errorForbidden"),
      generic: t("errorGeneric"),
    }[kind];
    setErrorKind(kind);
    setErrors({ summary });
    setSubmitting(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!destinationId || submitting) return;
    setSubmitting(true);
    setErrors(null);
    setErrorKind(null);

    const includeSeed = seedApplies && useSeed && seed !== null;
    const departure = watchDeparture();
    try {
      const response = await accountFetch(
        "/api/estudiante/propuestas/borradores",
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            destinationInstitutionId: destinationId,
            title,
            academicYear: academicYear.trim() || null,
            period,
            blocks: includeSeed ? seed.blocks : [],
            doubts: includeSeed ? seed.doubts : [],
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        draft?: { id?: string };
        error?: string;
      } | null;

      if (reportSessionEnded(response)) {
        setSubmitting(false);
        return;
      }
      if (!response.ok || !payload?.draft?.id) {
        switch (payload?.error) {
          case "context_required":
          case "conflict":
          case "reference":
          case "invalid":
          case "too_large":
          case "forbidden":
            fail(payload.error);
            return;
          default:
            fail("generic");
            return;
        }
      }

      if (departure.stayed())
        router.push(`/estudiante/propuestas/${payload.draft.id}`);
      else setSubmitting(false);
      router.refresh();
    } catch {
      fail("generic");
    } finally {
      departure.stop();
    }
  }

  return (
    <form method="post" onSubmit={handleSubmit} className="flex flex-col gap-5">
      <FormErrorSummary id="proposal-create-errors" errors={errors} />
      {errorKind === "conflict" && existingDraftId ? (
        <p className="text-sm">
          <Link
            href={`/estudiante/propuestas/${existingDraftId}`}
            className={TEXT_ACTION}
          >
            {t("openExistingDraft")}
          </Link>
        </p>
      ) : null}

      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="proposal-destination">{t("destinationLabel")}</Label>
        <select
          id="proposal-destination"
          name="destinationInstitutionId"
          value={destinationId}
          onChange={(event) => handleDestinationChange(event.target.value)}
          disabled={submitting}
          required
          aria-describedby={
            [
              destinationNoteId(choices),
              existingDraftId ? "proposal-existing-draft" : null,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className={SELECT_CLASS}
        >
          <option value="" disabled>
            {t("destinationPlaceholder")}
          </option>
          <DestinationOptions groups={choices.groups} />
        </select>
        <DestinationNote choices={choices} />
        {existingDraftId ? (
          <p id="proposal-existing-draft" className="text-sm">
            {t("existingDraftHint")}{" "}
            <Link
              href={`/estudiante/propuestas/${existingDraftId}`}
              className={TEXT_ACTION}
            >
              {t("openExistingDraft")}
            </Link>
          </p>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="proposal-title">{t("titleLabel")}</Label>
        <Input
          id="proposal-title"
          name="title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setTitleEdited(true);
          }}
          maxLength={200}
          required
          disabled={submitting}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor="proposal-academic-year">
            {t("academicYearLabel")}
          </Label>
          <Input
            id="proposal-academic-year"
            name="academicYear"
            value={academicYear}
            onChange={(event) => setAcademicYear(event.target.value)}
            pattern="[1-9][0-9]{3}-[0-9]{2}"
            aria-describedby="proposal-academic-year-hint"
            disabled={submitting}
          />
          <p
            id="proposal-academic-year-hint"
            className="text-xs text-muted-foreground"
          >
            {t("academicYearHint")}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor="proposal-period">{t("periodLabel")}</Label>
          <select
            id="proposal-period"
            name="period"
            value={period}
            onChange={(event) =>
              setPeriod(event.target.value as MobilityPeriod)
            }
            disabled={submitting}
            required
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

      {seed && seedApplies ? (
        <fieldset className="flex flex-col gap-1 rounded-md bg-accent-soft p-4">
          <legend className="float-left mb-1 text-sm font-semibold">
            {t("seedHeading")}
          </legend>
          <p className="text-sm text-muted-foreground">
            {t("seedSummary", {
              destination: seed.destinationName,
              blocks: seed.blocks.length,
              doubts: seed.doubts.length,
            })}
          </p>
          <div className="flex min-h-11 items-center gap-2.5">
            <input
              id="proposal-use-seed"
              type="checkbox"
              checked={useSeed}
              onChange={(event) => setUseSeed(event.target.checked)}
              disabled={submitting}
              className="size-5 shrink-0 accent-action"
            />
            <Label htmlFor="proposal-use-seed" className="leading-snug">
              {t("seedCheckbox")}
            </Label>
          </div>
        </fieldset>
      ) : null}

      <Button
        type="submit"
        disabled={submitting || !destinationId}
        className="min-h-11 self-start md:pointer-fine:min-h-10"
      >
        {submitting ? t("createSubmitting") : t("createSubmit")}
      </Button>
    </form>
  );
}
