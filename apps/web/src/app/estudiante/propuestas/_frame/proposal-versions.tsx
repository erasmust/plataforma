import { getTranslations } from "next-intl/server";
import { ProposalExportButton } from "../proposal-export-button";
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
}: {
  versions: VersionItem[];
  changes: VersionChanges | null;
}) {
  const t = await getTranslations("StudentProposalVersions");
  return (
    <section
      aria-labelledby="versiones"
      className="flex flex-col gap-3 rounded-[14px] border bg-surface p-5"
    >
      <h2
        id="versiones"
        className="font-serif text-[20px] font-semibold text-foreground"
      >
        {t("title")}
      </h2>
      {versions.length > 0 ? (
        <ol className="flex flex-col" aria-labelledby="versiones">
          {versions.map((v, i) => (
            <li
              key={v.id}
              className="flex items-start gap-3 border-t border-stone py-2.5 first:border-t-0 first:pt-0"
            >
              <span
                aria-hidden="true"
                className={`flex size-9 shrink-0 items-center justify-center rounded-full font-mono text-xs ${i === 0 ? "bg-burgundy text-on-burgundy" : "border text-ink-2"}`}
              >
                {t("badge", { number: v.number })}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[13.5px] font-medium text-foreground">
                  {t("item", {
                    number: v.number,
                    date: date.format(new Date(v.createdAt)),
                  })}
                </span>
                <span className="text-xs text-pretty text-muted-foreground">
                  {t("meta", { blocks: v.blocks, doubts: v.openDoubts })}
                </span>
                <span className="flex">
                  <ProposalExportButton
                    versionId={v.id}
                    versionNumber={v.number}
                    filename={v.filename}
                  />
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[13px] text-pretty text-muted-foreground">
          {t("empty")}
        </p>
      )}

      {changes ? (
        <div className="flex flex-col gap-1.5 rounded-[10px] bg-background px-3.5 py-3">
          <h3 className="font-mono text-xs font-normal tracking-[0.08em] text-gold-text uppercase">
            {t("changesTitle", { number: changes.base })}
          </h3>
          {changes.added.length === 0 && changes.removed.length === 0 ? (
            <p className="text-[13px] text-ink-2">
              {t("noChanges", { number: changes.base })}
            </p>
          ) : (
            <ul className="flex flex-col gap-1 text-[13px] leading-[1.45] text-foreground">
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
