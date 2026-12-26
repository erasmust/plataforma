import type { listPublicEditions } from "@ea/catalog";

type Edition = Awaited<ReturnType<typeof listPublicEditions>>[number];

/**
 * The period as the source wrote it, only when it could not be normalised;
 * null means the app has its own name for it (or the guide does not say).
 */
export function unmatchedPeriod(
  edition: Pick<Edition, "periodRaw" | "periodNormalized">,
): string | null {
  return edition.periodNormalized === "desconocido"
    ? edition.periodRaw?.trim() || null
    : null;
}
