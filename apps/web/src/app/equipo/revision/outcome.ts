import { getPublicationOutcome } from "@ea/catalog";
import type { getReviewDetail } from "@ea/sources";

type Detail = Pick<
  NonNullable<Awaited<ReturnType<typeof getReviewDetail>>>,
  "extraction" | "reviews"
>;

/**
 * The address only says which result to announce, and anyone can write it.
 * It is shown when the stored decision proves it.
 */
export async function confirmedOutcome(
  requested: unknown,
  { extraction, reviews }: Detail,
) {
  const [review] = reviews;
  if (!review) return null;
  if (review.decision === "in_review" || review.decision === "rejected") {
    // The extraction can also leave a review; nobody has written that note.
    return review.decision === requested && review.decidedBy !== null
      ? review.decision
      : null;
  }
  if (
    typeof requested !== "string" ||
    // A later extraction is not the one that was published.
    !extraction ||
    extraction.extractedAt > review.decidedAt
  )
    return null;
  const outcome = await getPublicationOutcome(extraction.id);
  return outcome === requested ? outcome : null;
}
