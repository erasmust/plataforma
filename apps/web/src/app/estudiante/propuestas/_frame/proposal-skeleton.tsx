import { useTranslations } from "next-intl";

/** Same outline as the loaded proposal, with the title already in place. */
export function ProposalSkeleton({ title }: { title: string }) {
  const t = useTranslations("StudentProposals");
  const bone = "rounded-md bg-stone motion-safe:animate-pulse";
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5">
        <div aria-hidden="true" className={`h-10 w-52 ${bone}`} />
        <h1 className="max-w-[26em] font-display text-display font-semibold text-pretty wrap-anywhere text-foreground">
          {title}
        </h1>
      </div>
      <div role="status">
        <span className="sr-only">{t("loading")}</span>
        <div
          aria-hidden="true"
          className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-x-10"
        >
          <div className={`h-64 xl:order-last ${bone}`} />
          <div className="flex flex-col gap-3">
            <div className={`h-7 w-40 ${bone}`} />
            <div className={`h-48 ${bone}`} />
            <div className={`h-48 ${bone}`} />
          </div>
        </div>
      </div>
    </div>
  );
}
