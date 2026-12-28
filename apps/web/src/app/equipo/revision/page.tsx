import { randomUUID } from "node:crypto";
import { authorize, GLOBAL_RESOURCE } from "@ea/identity";
import { listEntries, listPublicInstitutions } from "@ea/institutions";
import {
  getReviewDetail,
  getReviewOriginalStatus,
  listClosedPrivateCatalogues,
  listReviewQueue,
  requiresOriginPlan,
} from "@ea/sources";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { publicSourceLink } from "../source-link";
import { isCaptureId } from "./capture-id";
import { CourseCards } from "./course-cards";
import { ReviewExtraction } from "./extraction";
import { confirmedOutcome } from "./outcome";
import { selectReviewPlans } from "./plan-options";
import { publicationGaps } from "./publication-gaps";
import { PublishReviewForm, ReviewNoteForm } from "./review-forms";

const path = "/equipo/revision";
type Detail = NonNullable<Awaited<ReturnType<typeof getReviewDetail>>>;
const outcomeMessages = {
  in_review: "noteSaved",
  rejected: "captureRejected",
  published: "editionPublished",
  unlisted: "editionUnlisted",
  unchanged: "editionUnchanged",
} as const;

export async function generateMetadata() {
  const t = await getTranslations("ReviewQueue");
  return { title: t("title") };
}

async function listPlansForReview(institutionId: string) {
  const [centres, degrees, plans] = await Promise.all([
    listEntries("centre"),
    listEntries("degree"),
    listEntries("studyPlan"),
  ]);
  return selectReviewPlans({ institutionId, centres, degrees, plans });
}

async function SelectedCapture({
  captureId,
  detail,
  canPublish,
  result,
  institution,
}: {
  captureId: string;
  detail: Detail;
  canPublish: boolean;
  result: unknown;
  institution: string;
}) {
  const decision = detail.reviews[0]?.decision ?? "pending";
  const catalogue = detail.extraction?.qualityReport.privateCourseCatalogue;
  const reviewable = decision === "pending" || decision === "in_review";
  const [original, outcome, plans, t, common, fieldLabel, format] =
    await Promise.all([
      getReviewOriginalStatus(captureId),
      confirmedOutcome(result, detail),
      canPublish &&
      reviewable &&
      detail.extraction &&
      !catalogue &&
      !detail.card
        ? listPlansForReview(detail.institutionId)
        : [],
      getTranslations("ReviewQueue"),
      getTranslations("ReviewCommon"),
      getTranslations("ReviewFields"),
      getFormatter(),
    ]);
  const fields = detail.extraction?.extractedFields;
  const gaps = fields ? publicationGaps(fields) : [];
  const guide = fields?.title
    ? [fields.code, fields.title].filter(Boolean).join(" · ")
    : detail.url;
  const publicUrl = publicSourceLink(detail.url);
  return (
    <section
      aria-labelledby="selected-capture"
      className="group space-y-5 border-t pt-5"
    >
      <header className="space-y-1">
        <h2 id="selected-capture" className="break-words text-xl font-semibold">
          {detail.extraction?.extractedFields.title ?? t("captureDetail")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("captureSummary", {
            institution,
            date: format.dateTime(detail.capturedAt, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
            status: t("decision", { value: decision }),
          })}
        </p>
      </header>
      {outcome && (
        // The previous outcome must not contradict a new error.
        <p
          role="status"
          className="rounded-md border bg-muted p-3 group-has-[[role=alert]]:hidden"
        >
          {t(outcomeMessages[outcome])}
        </p>
      )}
      <div className="grid gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {catalogue ? (
          <CourseCards
            captureId={captureId}
            cards={detail.cards}
            card={detail.card}
          />
        ) : (
          <ReviewExtraction
            extraction={detail.extraction}
            fragments={detail.fragments}
          />
        )}
        <section
          aria-labelledby="original-heading"
          className="self-start space-y-3 rounded-md border p-4 text-sm"
        >
          <h3 id="original-heading" className="text-lg font-semibold">
            {t("original")}
          </h3>
          {publicUrl ? (
            <p>
              <a
                href={publicUrl}
                className="underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("publicOriginal")}
              </a>
            </p>
          ) : (
            <p>{common("unknown")}</p>
          )}
          {original === "available" ? (
            <p>
              <a
                href={`/api/equipo/revision/${captureId}/original`}
                className="underline"
                download
              >
                {t("download")}
              </a>
            </p>
          ) : (
            <p>
              {t(
                original === "purged"
                  ? "originalPurged"
                  : "originalUnavailable",
              )}
            </p>
          )}
        </section>
      </div>
      {reviewable && !detail.card && (
        <div className="grid gap-5 border-y py-5">
          <ReviewNoteForm
            // A saved note leaves an empty form; an error keeps the text.
            key={detail.reviews[0]?.id}
            captureId={captureId}
            extractionId={detail.extraction?.id ?? null}
            newId={randomUUID()}
            guide={guide}
          />
          {canPublish && !catalogue && !detail.extraction && (
            <p className="text-sm text-muted-foreground">
              {t("publicationNeedsExtraction")}
            </p>
          )}
          {canPublish && !catalogue && detail.extraction && gaps.length > 0 && (
            <section aria-labelledby="publish-heading" className="space-y-2">
              <h3 id="publish-heading" className="text-lg font-semibold">
                {t("publication")}
              </h3>
              <p>
                {t("publicationMissing", {
                  count: gaps.length,
                  fields: format.list(
                    gaps.map((field) =>
                      t("quotedField", { field: fieldLabel(field) }),
                    ),
                  ),
                })}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("publicationMissingHelp")}
              </p>
            </section>
          )}
          {canPublish &&
            !catalogue &&
            detail.extraction &&
            gaps.length === 0 && (
              <PublishReviewForm
                captureId={captureId}
                extractionId={detail.extraction.id}
                plans={plans}
                planRequired={requiresOriginPlan(detail.connector)}
                guide={guide}
                credits={detail.extraction.extractedFields.credits?.raw ?? null}
                period={detail.extraction.extractedFields.period}
              />
            )}
        </div>
      )}
      <section aria-labelledby="history-heading" className="space-y-2">
        <h3 id="history-heading" className="text-lg font-semibold">
          {t("history")}
        </h3>
        {detail.reviews.length === 0 && <p>{t("noReviews")}</p>}
        <ol className="divide-y border-y text-sm">
          {detail.reviews.map(
            ({ id, decision, decidedAt, decidedBy, notes }) => (
              <li key={id} className="space-y-1 py-3">
                <p>
                  {t("historyEntry", {
                    status: t("decision", { value: decision }),
                    date: format.dateTime(decidedAt, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                    author: t(decidedBy === null ? "automatic" : "team"),
                  })}
                </p>
                {notes && (
                  <p className="break-words whitespace-pre-wrap">
                    {decidedBy === null &&
                    notes.startsWith("extraction_quality:")
                      ? t("automaticNote")
                      : notes}
                  </p>
                )}
              </li>
            ),
          )}
        </ol>
      </section>
    </section>
  );
}

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireAccess("team.catalog.review", path);
  const { captura: captureId, ficha: cardCode, resultado } = await searchParams;
  if (captureId !== undefined && !isCaptureId(captureId)) notFound();
  if (
    cardCode !== undefined &&
    (!captureId ||
      typeof cardCode !== "string" ||
      !cardCode.length ||
      cardCode.length > 64)
  )
    notFound();
  const [queue, closedCatalogues, detail, institutions, t, common, format] =
    await Promise.all([
      listReviewQueue(),
      listClosedPrivateCatalogues(),
      captureId ? getReviewDetail(captureId, cardCode) : null,
      listPublicInstitutions(),
      getTranslations("ReviewQueue"),
      getTranslations("ReviewCommon"),
      getFormatter(),
    ]);
  if (captureId && !detail) notFound();
  const names = new Map(institutions.map(({ id, name }) => [id, name]));
  const canPublish = authorize(
    actor,
    "team.catalog.publish",
    GLOBAL_RESOURCE,
  ).allowed;
  return (
    <div className="space-y-6">
      <Link href="/equipo" className="text-sm underline">
        {common("backToTeam")}
      </Link>
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <section aria-labelledby="review-queue" className="space-y-2">
        <h2 id="review-queue" className="text-xl font-semibold">
          {t("queue")}
        </h2>
        {queue.length === 0 && <p>{t("empty")}</p>}
        <ul className="divide-y border-y text-sm">
          {queue.map(
            ({ id, title, url, capturedAt, decision, institutionId }) => (
              <li key={id} className="py-2">
                <Link
                  href={`${path}?captura=${id}#selected-capture`}
                  className="block rounded-sm p-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  aria-current={id === captureId ? "true" : undefined}
                  prefetch={false}
                >
                  <span className="block break-all font-medium underline">
                    {title ?? url}
                  </span>
                  <span className="text-muted-foreground">
                    {t("captureSummary", {
                      institution:
                        names.get(institutionId) ??
                        common("unknownInstitution"),
                      date: format.dateTime(capturedAt, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                      status: t("decision", { value: decision ?? "pending" }),
                    })}
                  </span>
                </Link>
              </li>
            ),
          )}
        </ul>
      </section>
      {closedCatalogues.length > 0 && (
        <section aria-labelledby="closed-catalogues">
          <h2 id="closed-catalogues" className="text-xl font-semibold">
            {t("closedCatalogues")}
          </h2>
          <ul>
            {closedCatalogues.map((catalogue) => (
              <li key={catalogue.id}>
                <Link
                  prefetch={false}
                  className="break-all underline"
                  href={`${path}?captura=${catalogue.id}#course-cards`}
                >
                  {catalogue.url} ·{" "}
                  {format.dateTime(catalogue.capturedAt, {
                    dateStyle: "medium",
                  })}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {captureId && detail && (
        <SelectedCapture
          key={captureId}
          captureId={captureId}
          detail={detail}
          result={resultado}
          canPublish={canPublish}
          institution={
            names.get(detail.institutionId) ?? common("unknownInstitution")
          }
        />
      )}
    </div>
  );
}
