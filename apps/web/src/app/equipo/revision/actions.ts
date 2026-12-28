"use server";

import {
  CatalogError,
  type Period,
  type PublicationIssue,
  publishReviewedCapture,
} from "@ea/catalog";
import { markCourseEditionSuperseded } from "@ea/memory";
import {
  CaptureNotFoundError,
  CaptureNotReviewableError,
  CaptureReviewConflictError,
  InvalidSourceUrlError,
  recordCaptureReview,
} from "@ea/sources";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "../../../lib/access";
import { isCaptureId } from "./capture-id";

const path = "/equipo/revision";
const issueErrors = {
  guide_year: "guideYear",
  plan_missing: "planMissing",
  plan_unavailable: "planUnavailable",
  plan_institution: "planInstitution",
  plan_source: "planSource",
  plan_source_scope: "planSourceScope",
  plan_centre: "planCentre",
  plan_repeated: "planRepeated",
  plan_validity: "planValidity",
  plan_quote: "planQuote",
  plan_code: "planCode",
} as const satisfies Record<PublicationIssue, string>;

export type ReviewFormError = {
  error:
    | "invalid"
    | "note"
    | "stale"
    | "evidence"
    | "provenance"
    | "plan"
    | "older"
    | (typeof issueErrors)[PublicationIssue];
};

export async function saveReviewNote(
  captureId: string,
  extractionId: string | null,
  _previous: ReviewFormError | null,
  data: FormData,
): Promise<ReviewFormError> {
  const actor = await requireAccess("team.catalog.review", path);
  const action = data.get("decision");
  const notes = data.get("notes");
  const newId = data.get("newId");
  if (
    !isCaptureId(captureId) ||
    (extractionId !== null && !isCaptureId(extractionId)) ||
    (action !== "in_review" && action !== "rejected") ||
    typeof notes !== "string"
  )
    return { error: "invalid" };
  // Only a form from an earlier version of the page lacks its identifier.
  if (!isCaptureId(newId)) return { error: "stale" };
  if (!notes.trim() || notes.length > 2000) return { error: "note" };

  try {
    await recordCaptureReview({
      captureId,
      decision: action,
      notes: notes.trim(),
      decidedBy: actor.userId,
      expectedExtractionId: extractionId,
      newId,
    });
  } catch (error) {
    if (
      error instanceof CaptureReviewConflictError ||
      error instanceof CaptureNotFoundError ||
      error instanceof CaptureNotReviewableError
    ) {
      return { error: "stale" };
    }
    throw error;
  }
  // Going back must not offer the identifier that this note has used.
  revalidatePath(path);
  redirect(`${path}?captura=${captureId}&resultado=${action}`);
}

export async function publishReview(
  captureId: string,
  extractionId: string,
  _previous: ReviewFormError | null,
  data: FormData,
): Promise<ReviewFormError> {
  const actor = await requireAccess("team.catalog.publish", path);
  if (!(data instanceof FormData)) return { error: "invalid" };
  const academicYears = data.getAll("academicYear");
  const periods = data.getAll("period");
  const studyPlanIds = data.getAll("studyPlanId");
  const [academicYear] = academicYears;
  const [period] = periods;

  if (
    !isCaptureId(captureId) ||
    !isCaptureId(extractionId) ||
    academicYears.length !== 1 ||
    periods.length !== 1 ||
    typeof academicYear !== "string" ||
    typeof period !== "string" ||
    !studyPlanIds.every(isCaptureId) ||
    [...data.keys()].some(
      (key) =>
        !["academicYear", "period", "studyPlanId"].includes(key) &&
        !key.startsWith("$ACTION_"),
    )
  ) {
    return { error: "invalid" };
  }

  try {
    const { changed } = await publishReviewedCapture(
      {
        captureId,
        extractionId,
        academicYear,
        periodNormalized: period as Period,
        studyPlanIds,
      },
      actor.userId,
      {
        async onEditionSuperseded(event, tx) {
          await markCourseEditionSuperseded(event, tx);
        },
      },
    );
    // Going back must not offer a capture that is already closed.
    revalidatePath(path);
    const published = studyPlanIds.length ? "published" : "unlisted";
    redirect(
      `${path}?captura=${captureId}&resultado=${changed ? published : "unchanged"}`,
    );
  } catch (error) {
    if (
      error instanceof CaptureReviewConflictError ||
      error instanceof CaptureNotFoundError ||
      error instanceof CaptureNotReviewableError
    ) {
      return { error: "stale" };
    }
    if (error instanceof CatalogError) {
      if (error.detail) return { error: issueErrors[error.detail] };
      if (error.reason === "edition_provenance_conflict")
        return { error: "provenance" };
      if (
        error.reason === "plan_issuer_mismatch" ||
        error.reason === "plan_course_conflict"
      )
        return { error: "plan" };
      if (error.reason === "capture_not_newer") return { error: "older" };
      return { error: "evidence" };
    }
    if (error instanceof InvalidSourceUrlError) return { error: "evidence" };
    if (error instanceof Error && error.name === "ZodError")
      return { error: "invalid" };
    throw error;
  }
}
