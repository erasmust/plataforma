import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "../../components/ui/button";
import { PAGE } from "./comparar/_explorer/page-class";

/**
 * An analysis or a proposal that is not among the student's own. It never
 * says whether it exists: unknown and somebody else's read the same.
 */
export async function LostPage({ of }: { of: "analysis" | "proposal" }) {
  const t = await getTranslations("StudentLost");
  return (
    <div className={PAGE}>
      <div className="flex max-w-[62ch] flex-col items-start gap-2">
        <h1 className="font-display text-display font-bold text-pretty text-foreground">
          {t("title", { of })}
        </h1>
        <p className="text-pretty text-muted-foreground">{t("body", { of })}</p>
        <Link
          href={
            of === "analysis"
              ? "/estudiante/analisis"
              : "/estudiante/propuestas"
          }
          className={`mt-4 min-h-11 ${buttonVariants()}`}
        >
          {t("action", { of })}
        </Link>
      </div>
    </div>
  );
}
