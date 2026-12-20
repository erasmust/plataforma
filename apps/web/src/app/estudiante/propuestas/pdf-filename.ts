import { normalizeText } from "../shell/commands";

export type PdfVersion = {
  destinationInstitutionId: string;
  versionNumber: number;
  snapshot: { destinationInstitution: { name: string; code: string } };
};

function slug(value: string, maxLength: number) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}

export function proposalPdfFilename(version: PdfVersion) {
  const { destinationInstitutionId: destinationId, versionNumber } = version;
  const { name, code } = version.snapshot.destinationInstitution;
  // Institution IDs are public. Derive local filenames only from this
  // snapshot and the stable institution ID so adding other versions never
  // renames an existing download. Never include account IDs, titles or notes.
  const parts = [
    "propuesta",
    slug(name, 55),
    slug(code, 40),
    slug(destinationId, 64),
    `no-oficial-v${versionNumber}`,
  ].filter(Boolean);
  return `${parts.join("-")}.pdf`;
}
