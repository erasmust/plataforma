import type { ProposalVersionRecord } from "@ea/mobility";
import { getFormatter, getTranslations } from "next-intl/server";
import { BriefLink } from "./_brief/brief-entry";
import { proposalPdfFilename } from "./pdf-filename";
import { ProposalExportButton } from "./proposal-export-button";

/**
 * Table of immutable proposal versions. Every value comes from the version's
 * own snapshot, so it renders exactly as it was saved.
 */
export async function ProposalVersionsTable({
  versions,
  label,
  heading,
}: {
  versions: readonly ProposalVersionRecord[];
  label: string;
  /** False when the page title already says it. */
  heading: boolean;
}) {
  const [t, format] = await Promise.all([
    getTranslations("StudentProposals"),
    getFormatter(),
  ]);

  return (
    <section aria-label={label} className="flex flex-col gap-2">
      {heading ? (
        <h2 className="font-display text-lg font-bold text-foreground">
          {label}
        </h2>
      ) : null}
      <p className="max-w-[62ch] text-sm text-pretty text-muted-foreground">
        {t("versionsImmutableNote")}
      </p>
      <table aria-label={label} className="mt-1 w-full border-collapse">
        <thead className="text-sm text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 text-start font-normal">
              {t("colVersion")}
            </th>
            <th scope="col" className="py-2 pr-3 text-start font-normal">
              {t("colProposal")}
            </th>
            <th scope="col" className="py-2 text-end font-normal">
              {t("colAction")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y border-y">
          {versions.map((version) => {
            const snapshot = version.snapshot;
            return (
              <tr key={version.id} className="align-top">
                <th
                  scope="row"
                  className="py-3.5 pr-3 text-start font-data font-semibold text-accent-text"
                >
                  {t("versionLabel", { number: version.versionNumber })}
                </th>
                <td className="w-full py-3.5 pr-3">
                  <span className="block leading-snug font-semibold wrap-anywhere text-foreground">
                    {snapshot.destinationInstitution.name}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    <time dateTime={version.createdAt.toISOString()}>
                      {format.dateTime(version.createdAt, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {t("versionContents", {
                      blocks: snapshot.blocks.length,
                      doubts: snapshot.doubts.filter((d) => !d.resolved).length,
                    })}
                  </span>
                  <span className="block text-sm font-semibold text-foreground">
                    {t("unofficialMark")}
                  </span>
                  <BriefLink
                    versionId={version.id}
                    number={version.versionNumber}
                  />
                </td>
                <td className="py-3">
                  <ProposalExportButton
                    versionId={version.id}
                    versionNumber={version.versionNumber}
                    filename={proposalPdfFilename(version)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
