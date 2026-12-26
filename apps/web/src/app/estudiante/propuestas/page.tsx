import { listEditionSnapshotsByIds } from "@ea/catalog";
import { getDestinationAnalysis } from "@ea/engine";
import type { Actor } from "@ea/identity";
import {
  listInstitutionsByIds,
  listPublicInstitutions,
} from "@ea/institutions";
import {
  getStudentContext,
  listProposalDrafts,
  listProposalVersions,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { HomeNotice } from "../_home/home-proposal";
import { TabBookmark } from "../_home/status-icon";
import { latestDraftId, versionsWithoutDraft } from "./_frame/frame";
import {
  ProposalCreateForm,
  type ProposalCreateSeed,
} from "./proposal-create-form";
import { buildProposalSeed } from "./proposal-seed";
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

  const [contextResult, draftsResult, versionsResult, publicInstitutions, t] =
    await Promise.all([
      getStudentContext(actor),
      listProposalDrafts(actor),
      listProposalVersions(actor),
      listPublicInstitutions(),
      getTranslations("StudentProposals"),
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

  const destinationOptions = publicInstitutions
    .filter((inst) => !context || inst.id !== context.institutionId)
    .map((inst) => ({ id: inst.id, name: inst.name }));

  const existingDraftIdByDestination: Record<string, string> = {};
  for (const draft of drafts) {
    existingDraftIdByDestination[draft.destinationInstitutionId] = draft.id;
  }

  const seedRecord =
    analysisId && context
      ? await loadSeed(actor, analysisId, context.institutionId)
      : null;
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
  const tf = await getTranslations("StudentProposalFrame");
  // «Propuestas borradas» from the frame: only their saved versions.
  const showDeleted = borradas !== undefined;

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-col gap-4">
        <p className="font-data text-xs tracking-[0.08em] text-label uppercase">
          {tf("routeRoot")}
        </p>
        <h1 className="font-display text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-balance text-foreground">
          {showDeleted
            ? t("orphanVersionsHeading")
            : drafts.length > 0
              ? t("newTitle")
              : t("emptyTitle")}
        </h1>
        {drafts.length > 0 ? (
          <nav aria-label={tf("tabsLabel")}>
            <ul className="flex flex-wrap gap-1">
              {drafts.map((draft) => (
                <li key={draft.id}>
                  <Link
                    href={`/estudiante/propuestas/${draft.id}`}
                    aria-label={t("openDraftNamed", { title: draft.title })}
                    className="flex min-h-10 items-center gap-2 rounded-[9px] px-3.5 text-[14px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <TabBookmark on={false} />
                    {institutionNameById.get(draft.destinationInstitutionId) ??
                      t("unknownInstitution")}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : (
          <p className="max-w-[60ch] text-[15px] text-pretty text-ink-2">
            {t("emptyBody")}{" "}
            <Link
              href="/estudiante/analisis"
              className="rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("emptyMotorLink")}
            </Link>
          </p>
        )}
      </header>

      {showDeleted ? null : (
        <>
          <section
            aria-labelledby="nueva-propuesta"
            className="flex flex-col gap-4 rounded-[14px] border bg-surface px-5 py-5"
          >
            <h2
              id="nueva-propuesta"
              className="font-display text-[20px] font-semibold text-foreground"
            >
              {drafts.length > 0
                ? t("createDetailsHeading")
                : t("createHeading")}
            </h2>
            {!context ? (
              <div className="flex flex-col gap-1 text-sm">
                <p className="font-medium text-foreground">
                  {t("noContextTitle")}
                </p>
                <p className="text-pretty text-ink-2">{t("noContextBody")}</p>
              </div>
            ) : (
              <>
                {analysisId && !seed ? (
                  <div role="status" className="flex flex-col gap-1 text-sm">
                    <p className="font-medium text-foreground">
                      {t("seedUnavailableTitle")}
                    </p>
                    <p className="text-pretty text-ink-2">
                      {t("seedUnavailableBody")}
                    </p>
                  </div>
                ) : null}
                {destinationOptions.length > 0 ? (
                  <ProposalCreateForm
                    destinations={destinationOptions}
                    existingDraftIdByDestination={existingDraftIdByDestination}
                    defaultAcademicYear={context.academicYear}
                    defaultPeriod={context.period}
                    seed={seed}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("noDestinations")}
                  </p>
                )}
              </>
            )}
          </section>

          <p className="text-xs text-pretty text-muted-foreground">
            <span className="font-data tracking-[0.06em] text-accent-text">
              {t("unofficialMark")}
            </span>{" "}
            · {t("unofficialNote")}
          </p>
        </>
      )}

      {orphanVersions.length > 0 ? (
        <ProposalVersionsTable
          versions={orphanVersions}
          headingId="student-versions-heading"
          heading={t("orphanVersionsHeading")}
        />
      ) : showDeleted ? (
        <p className="text-sm text-muted-foreground">
          {t("orphanVersionsEmpty")}
        </p>
      ) : null}

      <HomeNotice />
    </div>
  );
}
