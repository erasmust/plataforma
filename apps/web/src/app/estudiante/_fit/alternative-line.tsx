import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { FitLine } from "./fit-line";
import type { CourseFit } from "./fit-text";

const topicList = new Intl.ListFormat("es", { type: "conjunction" });

/** Another course when the suggested one clashes, which stays in view above. */
export function AlternativeLine({
  found,
  link,
  children,
}: {
  /** Null when none is about the same and fits. */
  found: { title: string; topics: string[]; fit: CourseFit } | null;
  /** Where to join it, beside its name. */
  link?: ReactNode;
  /** Its button. */
  children?: ReactNode;
}) {
  const t = useTranslations("StudentFit");
  if (!found)
    return (
      <p className="mt-1 text-sm text-pretty text-muted-foreground">
        {t("noAlternative")}
      </p>
    );
  return (
    <section
      aria-label={found.title}
      className="mt-1 flex flex-col items-start border-t pt-2"
    >
      <p className="text-sm text-pretty wrap-break-word text-muted-foreground">
        {t("alternative")}{" "}
        <span className="font-semibold text-foreground">{found.title}</span>.{" "}
        {t("topics", { topics: topicList.format(found.topics) })} {link}
      </p>
      <FitLine fit={found.fit} course={found.title} />
      {children}
    </section>
  );
}
