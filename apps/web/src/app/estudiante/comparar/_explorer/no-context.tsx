import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { HomeNotice } from "../../_home/home-proposal";
import { buttonClass, primaryButton } from "./explorer-parts";
import { PAGE } from "./page-class";

/** Any page of Destinos before the student has an academic context. */
export async function NoContext({ title }: { title: string }) {
  const t = await getTranslations("StudentExplorer");
  return (
    <div className={PAGE}>
      <h1 className="font-display text-display font-bold text-foreground">
        {title}
      </h1>
      <div className="flex max-w-[60ch] flex-col items-start gap-3">
        <p className="font-display text-md font-bold text-foreground">
          {t("noContextTitle")}
        </p>
        <p className="text-pretty text-ink-2">{t("noContextBody")}</p>
        <Link
          href="/estudiante/contexto"
          className={`${buttonClass} ${primaryButton} md:pointer-fine:min-h-11`}
        >
          {t("configureContextLink")}
        </Link>
      </div>
      <HomeNotice />
    </div>
  );
}
