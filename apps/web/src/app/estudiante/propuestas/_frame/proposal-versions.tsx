import { getTranslations } from "next-intl/server";
import { BriefLink } from "../_brief/brief-entry";
import { ProposalExportButton } from "../proposal-export-button";
import { RestoreVersion } from "./restore-version";
import type { VersionChanges, VersionItem } from "./versions";

/**
 * «Versiones» beside the blocks (M6-11, block 4; canvas Propuestas): the
 * immutable versions with their date, contents and «NO OFICIAL» PDF, and the
 * changes of the saved draft against the last one.
 */

const date = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export async function ProposalVersions({
  versions,
  changes,
  draftId,
  revision,
  unsaved,
}: {
  versions: VersionItem[];
  changes: VersionChanges | null;
  draftId: string;
  revision: number;
  /** The draft changed after the last version, whatever changed in it. */
  unsaved: boolean;
}) {
  const t = await getTranslations("StudentProposalVersions");
  const tp = await getTranslations("StudentProposals");
  return (
    <section aria-labelledby="versiones" className="flex flex-col gap-3">
      <h2 id="versiones" className="scroll-mt-24 text-base font-semibold">
        {t("title")}
      </h2>
      {versions.length > 0 ? (
        <ol
          className="flex flex-col divide-y border-y"
          aria-labelledby="versiones"
        >
          {versions.map((v, i) => (
            <li key={v.id} className="flex items-start gap-3 py-3">
              <span
                aria-hidden="true"
                className={`flex size-9 shrink-0 items-center justify-center rounded-full font-data text-xs ${i === 0 ? "bg-accent-soft font-semibold text-accent-text" : "border text-muted-foreground"}`}
              >
                {t("badge", { number: v.number })}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-semibold text-foreground">
                  {t("item", {
                    number: v.number,
                    date: date.format(new Date(v.createdAt)),
                  })}
                </span>
                <span className="text-xs text-pretty text-muted-foreground">
                  {t("meta", { blocks: v.blocks, doubts: v.openDoubts })}
                </span>
                <span className="text-xs font-semibold text-foreground">
                  {tp("unofficialMark")}
                </span>
                <span className="flex pt-1">
                  <ProposalExportButton
                    versionId={v.id}
                    versionNumber={v.number}
                    filename={v.filename}
                  />
                </span>
                <span>
                  <BriefLink versionId={v.id} number={v.number} />
                </span>
                {i > 0 || unsaved ? (
                  <RestoreVersion
                    draftId={draftId}
                    revision={revision}
                    versionId={v.id}
                    number={v.number}
                  />
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-pretty text-muted-foreground">
          {t("empty")}
        </p>
      )}

      {changes ? (
        <div className="flex flex-col gap-1.5 pt-1">
          <h3 className="text-sm font-semibold text-foreground">
            {t("changesTitle", { number: changes.base })}
          </h3>
          {changes.added.length === 0 && changes.removed.length === 0 ? (
            <p className="text-sm text-ink-2">
              {t("noChanges", { number: changes.base })}
            </p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm text-foreground">
              {changes.added.map((name) => (
                <li key={`+${name}`}>
                  <span aria-hidden="true">+ </span>
                  <span className="sr-only">{t("addedSr")} </span>
                  {name}
                </li>
              ))}
              {changes.removed.map((name) => (
                <li key={`-${name}`}>
                  <span aria-hidden="true">− </span>
                  <span className="sr-only">{t("removedSr")} </span>
                  {name}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">{t("changesNote")}</p>
        </div>
      ) : null}
    </section>
  );
}
