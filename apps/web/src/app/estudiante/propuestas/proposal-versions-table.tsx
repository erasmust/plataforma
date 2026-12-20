import type { ProposalVersionRecord } from "@ea/mobility";
import { getFormatter, getTranslations } from "next-intl/server";
import { proposalPdfFilename } from "./pdf-filename";
import { ProposalExportButton } from "./proposal-export-button";

/**
 * Table of immutable proposal versions. Every value comes from the version's
 * own snapshot, so it renders exactly as it was saved.
 */
export async function ProposalVersionsTable({
  versions,
  headingId,
  heading,
}: {
  versions: readonly ProposalVersionRecord[];
  headingId: string;
  heading: string;
}) {
  const [t, format] = await Promise.all([
    getTranslations("StudentProposals"),
    getFormatter(),
  ]);

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-xl font-semibold">
        {heading}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("versionsImmutableNote")}
      </p>
      {versions.length > 0 ? (
        <div
          className="overflow-x-auto rounded-md border"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users can scroll wide tables.
          tabIndex={0}
        >
          <table
            className="w-full border-collapse text-sm"
            aria-labelledby={headingId}
          >
            <thead className="border-b bg-muted">
              <tr>
                <th scope="col" className="p-3 text-start">
                  {t("colVersion")}
                </th>
                <th scope="col" className="p-3 text-start">
                  {t("colDestination")}
                </th>
                <th scope="col" className="p-3 text-start">
                  {t("colDate")}
                </th>
                <th scope="col" className="p-3 text-end">
                  {t("colBlocks")}
                </th>
                <th scope="col" className="p-3 text-end">
                  {t("colOpenDoubts")}
                </th>
                <th scope="col" className="p-3 text-start">
                  {t("colMark")}
                </th>
                <th scope="col" className="p-3 text-end">
                  {t("colAction")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {versions.map((version) => {
                const snapshot = version.snapshot;
                const openDoubts = snapshot.doubts.filter(
                  (doubt) => !doubt.resolved,
                ).length;
                return (
                  <tr key={version.id}>
                    <th scope="row" className="p-3 text-start font-medium">
                      {t("versionLabel", { number: version.versionNumber })}
                    </th>
                    <td className="p-3">
                      {snapshot.destinationInstitution.name}
                    </td>
                    <td className="p-3">
                      <time dateTime={version.createdAt.toISOString()}>
                        {format.dateTime(version.createdAt, {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </time>
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(snapshot.blocks.length)}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(openDoubts)}
                    </td>
                    <td className="p-3">
                      <span className="rounded border border-foreground/40 px-2 py-0.5 text-xs font-semibold">
                        {t("unofficialMark")}
                      </span>
                    </td>
                    <td className="p-3 text-end">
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
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("versionsEmpty")}</p>
      )}
    </section>
  );
}
