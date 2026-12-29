import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon } from "../../_home/icons";
import { TEXT_ACTION } from "../proposal-ui";

const briefHref = (versionId: string) =>
  `/estudiante/propuestas/versiones/${versionId}`;

/** Under the proposal: the brief of its last version, or what it needs. */
export async function BriefEntry({
  last,
}: {
  last: { id: string; number: number } | null;
}) {
  const t = await getTranslations("StudentBrief");
  if (!last)
    return (
      <div className="rounded-lg border bg-surface px-5 py-4 sm:px-7">
        <p className="font-semibold">{t("entryTitle")}</p>
        <p className="text-sm text-pretty text-muted-foreground">
          {t("entryNeedsVersion")}
        </p>
      </div>
    );
  return (
    <Link
      href={briefHref(last.id)}
      className="flex min-h-16 items-center justify-between gap-4 rounded-lg border bg-surface px-5 py-3 hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-7"
    >
      <span className="flex flex-col">
        <span className="font-semibold">
          {t("versionLinkNamed", { number: last.number })}
        </span>
        <span className="text-sm text-pretty text-muted-foreground">
          {t("entryNote")}
        </span>
      </span>
      <Icon name="arrow" size={18} className="shrink-0 text-muted-foreground" />
    </Link>
  );
}

/** Beside the PDF of each saved version. */
export async function BriefLink({
  versionId,
  number,
}: {
  versionId: string;
  number: number;
}) {
  const t = await getTranslations("StudentBrief");
  return (
    <Link
      href={briefHref(versionId)}
      aria-label={t("versionLinkNamed", { number })}
      className={TEXT_ACTION}
    >
      {t("versionLink")}
    </Link>
  );
}
