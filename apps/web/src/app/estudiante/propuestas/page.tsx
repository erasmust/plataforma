import { listEditionSnapshotsByIds } from "@ea/catalog";
import { getDestinationAnalysis } from "@ea/engine";
import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import {
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
  listProposalVersions,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { HomeNotice } from "../_home/home-proposal";
import { loadDestinationChoices } from "../load-destination-choices";
import {
  latestDraftId,
  versionsOfDraft,
  versionsWithoutDraft,
} from "./_frame/frame";
import {
  ProposalCreateForm,
  type ProposalCreateSeed,
} from "./proposal-create-form";
import { buildProposalSeed } from "./proposal-seed";
import { TEXT_ACTION } from "./proposal-ui";
import { ProposalVersionsTable } from "./proposal-versions-table";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentProposals");
  return { title: t("metaTitle") };
}

type ProposalsPageProps = {
  searchParams: Promise<{
    analysisId?: string | string[];
    nueva?: string | string[];
    borradas?: string | string[];
  }>;
};

/**
 * Loads a completed analysis of the signed-in student and maps it to the
 * blocks and doubts of a new draft. Any failure means "no seed".
 */
async function loadSeed(
  actor: Actor,
  analysisId: string,
  originInstitutionId: string,
) {
  const result = await getDestinationAnalysis(actor, analysisId);
  if (!result.ok) return null;
  const analysis = result.analysis;
  if (
    analysis.status !== "completed" ||
    analysis.originInstitutionId !== originInstitutionId
  ) {
    return null;
  }
  const editionIds = new Set<string>();
  const fragmentIds = new Set<string>();
  for (const block of analysis.blocks) {
    for (const id of block.originCourseEditionIds) editionIds.add(id);
    for (const id of block.destinationCourseEditionIds) editionIds.add(id);
    for (const claim of block.claims) fragmentIds.add(claim.fragmentId);
  }
  const [editions, fragments] = await Promise.all([
    listEditionSnapshotsByIds([...editionIds]),
    listFragmentsByIds([...fragmentIds]),
  ]);
  return buildProposalSeed(analysis, editions, fragments);
}

export default async function StudentProposalsPage({
  searchParams,
}: ProposalsPageProps) {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/propuestas",
  );
  const { analysisId: rawAnalysisId, nueva, borradas } = await searchParams;
  const analysisId =
    typeof rawAnalysisId === "string" && rawAnalysisId ? rawAnalysisId : null;

  const [
    contextResult,
    draftsResult,
    versionsResult,
    interestsResult,
    t,
    ta,
    format,
  ] = await Promise.all([
    getStudentContext(actor),
    listProposalDrafts(actor),
    listProposalVersions(actor),
    listDestinationInterests(actor),
    getTranslations("StudentProposals"),
    getTranslations("StudentAnalysis"),
    getFormatter(),
  ]);

  const context = contextResult.ok ? contextResult.context : null;
  const drafts = draftsResult.ok ? draftsResult.drafts : [];
  const versions = versionsResult.ok ? versionsResult.versions : [];

  // The canvas always starts inside a proposal: open the one edited last,
  // unless the student asks for a new one (decision 7 of the ficha).
  const latest = latestDraftId(drafts);
  if (latest && !analysisId && nueva === undefined && borradas === undefined)
    redirect(`/estudiante/propuestas/${latest}`);

  const institutionIds = new Set<string>();
  if (context) institutionIds.add(context.institutionId);
  for (const draft of drafts) {
    institutionIds.add(draft.destinationInstitutionId);
  }
  const institutions = await listInstitutionsByIds([...institutionIds]);
  const institutionNameById = new Map(
    institutions.map((entry) => [entry.id, entry.name]),
  );

  const existingDraftIdByDestination: Record<string, string> = {};
  for (const draft of drafts) {
    existingDraftIdByDestination[draft.destinationInstitutionId] = draft.id;
  }

  const seedRecord =
    analysisId && context
      ? await loadSeed(actor, analysisId, context.institutionId)
      : null;
  // An analysis they already have can always become a proposal.
  const choices = await loadDestinationChoices({
    context,
    saved: interestsResult.ok
      ? interestsResult.interests.map((i) => i.destinationInstitutionId)
      : [],
    keep: seedRecord?.destinationInstitutionId,
  });
  const destinationOptions = choices.groups.flatMap((g) => g.options);
  const seedDestinationName = seedRecord
    ? destinationOptions.find(
        (option) => option.id === seedRecord.destinationInstitutionId,
      )?.name
    : undefined;
  const seed: ProposalCreateSeed | null =
    seedRecord && seedDestinationName
      ? { ...seedRecord, destinationName: seedDestinationName }
      : null;

  const orphanVersions = versionsWithoutDraft(drafts, versions);
  // «Propuestas borradas» from the frame: only their saved versions.
  const showDeleted = borradas !== undefined;
  const link = `font-medium ${TEXT_ACTION} text-base`;

  return (
    <div className="flex flex-col gap-9">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-display font-bold text-pretty text-foreground">
          {showDeleted
            ? t("orphanVersionsHeading")
            : drafts.length > 0
              ? t("newTitle")
              : t("emptyTitle")}
        </h1>
        {showDeleted ? null : (
          <p className="max-w-[60ch] text-pretty text-muted-foreground">
            {drafts.length > 0 ? t("newLede") : t("emptyBody")}
          </p>
        )}
        {showDeleted || drafts.length > 0 ? null : (
          <Link href="/estudiante/analisis" className={`self-start ${link}`}>
            {t("emptyMotorLink")}
          </Link>
        )}
      </header>

      {showDeleted ? null : (
        <section
          aria-labelledby="nueva-propuesta"
          className="flex flex-col gap-5 rounded-lg border bg-surface p-5 sm:p-6"
        >
          <h2
            id="nueva-propuesta"
            className={
              drafts.length > 0
                ? "sr-only"
                : "font-display text-lg font-bold text-foreground"
            }
          >
            {t("createHeading")}
          </h2>
          {!context ? (
            <div className="flex flex-col gap-1">
              <p className="font-semibold text-foreground">
                {t("noContextTitle")}
              </p>
              <p className="text-pretty text-muted-foreground">
                {t("noContextBody")}
              </p>
              <Link
                href="/estudiante/contexto"
                className={`self-start ${link}`}
              >
                {ta("configureContextLink")}
              </Link>
            </div>
          ) : (
            <>
              {analysisId && !seed ? (
                <div role="status" className="flex flex-col gap-1 text-sm">
                  <p className="font-semibold text-foreground">
                    {t("seedUnavailableTitle")}
                  </p>
                  <p className="text-pretty text-ink-2">
                    {t("seedUnavailableBody")}
                  </p>
                </div>
              ) : null}
              {destinationOptions.length > 0 ? (
                <ProposalCreateForm
                  choices={choices}
                  existingDraftIdByDestination={existingDraftIdByDestination}
                  defaultAcademicYear={context.academicYear}
                  defaultPeriod={context.period}
                  seed={seed}
                />
              ) : (
                <p className="text-muted-foreground">{t("noDestinations")}</p>
              )}
            </>
          )}
          <p className="border-t pt-4 text-xs text-pretty text-muted-foreground">
            <span className="font-semibold text-foreground">
              {t("unofficialMark")}
            </span>{" "}
            · {t("unofficialNote")}
          </p>
        </section>
      )}

      {orphanVersions.length > 0 ? (
        <ProposalVersionsTable
          versions={orphanVersions}
          label={t("orphanVersionsHeading")}
          heading={!showDeleted}
        />
      ) : showDeleted ? (
        <p className="text-muted-foreground">{t("orphanVersionsEmpty")}</p>
      ) : null}

      {drafts.length > 0 ? (
        <section
          aria-labelledby="tus-propuestas"
          className="flex flex-col gap-3"
        >
          <h2
            id="tus-propuestas"
            className="font-display text-lg font-bold text-foreground"
          >
            {t("draftsHeading")}
          </h2>
          <ul className="flex flex-col divide-y overflow-hidden rounded-lg border bg-surface">
            {drafts.map((draft) => (
              <li
                key={draft.id}
                className="relative flex items-center gap-4 px-5 py-4 hover:bg-accent-soft"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Link
                    href={`/estudiante/propuestas/${draft.id}`}
                    aria-label={t("openDraftNamed", { title: draft.title })}
                    // The whole row is the target of the link.
                    className="font-display text-md leading-snug font-bold wrap-anywhere text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                  >
                    {draft.title}
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    {institutionNameById.get(draft.destinationInstitutionId) ??
                      t("unknownInstitution")}
                  </span>
                  <span className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                    <span>
                      {t("draftBlocks", { count: draft.blocks.length })}
                    </span>
                    <span>
                      {t("draftVersions", {
                        number: Math.max(
                          0,
                          ...versionsOfDraft(draft, versions).map(
                            (v) => v.versionNumber,
                          ),
                        ),
                      })}
                    </span>
                    <span>
                      {t("draftEdited", {
                        date: format.dateTime(draft.updatedAt, {
                          dateStyle: "medium",
                        }),
                      })}
                    </span>
                  </span>
                </span>
                <svg
                  aria-hidden="true"
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-muted-foreground"
                >
                  <path d="M3 8h10M9 4l4 4-4 4" />
                </svg>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <HomeNotice />
    </div>
  );
}
