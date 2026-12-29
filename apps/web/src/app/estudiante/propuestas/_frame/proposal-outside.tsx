import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import { joinCourses } from "../../analisis/_motor/motor-header";
import type { PlanOrigin } from "../../plan/_plan/plan";

/** «Todavía fuera de la propuesta»: the chosen courses without a block. */
export async function ProposalOutside({ courses }: { courses: PlanOrigin[] }) {
  if (courses.length === 0) return null;
  const t = await getTranslations("StudentProposalPaper");
  return (
    <section aria-labelledby="fuera">
      <h2 id="fuera" className="scroll-mt-24 text-base font-semibold">
        {t("outside")}
      </h2>
      <ul className="mt-1 flex flex-col divide-y">
        {courses.map((c) => (
          <li
            key={c.key}
            className="flex items-center justify-between gap-3 py-3"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-medium wrap-break-word">{c.title}</span>
              <span className="text-sm text-pretty text-muted-foreground">
                {c.credits === null
                  ? t(`outside_${c.noGuide ?? "sin_guia"}`)
                  : c.suggestion
                    ? t("outsideOffer", {
                        destination: joinCourses(c.suggestion.destination),
                      })
                    : c.reason === "sin_resultado"
                      ? t("outsideNothing")
                      : c.reason === "ocupada"
                        ? t("outsideTaken")
                        : t("outsideUnknown")}
              </span>
            </span>
            <Button asChild variant="outline" className="shrink-0">
              <Link
                href={c.href}
                aria-label={t("outsideAction", {
                  offer: String(c.suggestion !== null),
                  course: c.title,
                })}
              >
                {t("outsideShort", { offer: String(c.suggestion !== null) })}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
