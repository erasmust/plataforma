import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { ProposalExportButton } from "../propuestas/proposal-export-button";
import { formatShortDate } from "./dates";
import { type ProposalView, proposalView } from "./proposal";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, BUTTON } from "./ui";

async function Versions({
  view,
}: {
  view: Extract<ProposalView, { kind: "propuesta" }>;
}) {
  const t = await getTranslations("StudentHomeProposal");
  const status = !view.latest
    ? t("noVersions")
    : view.unsaved
      ? t("unsaved", { number: view.latest.number })
      : t("saved", {
          number: view.latest.number,
          date: formatShortDate(view.latest.createdAt),
        });
  return (
    <div className="flex items-center gap-x-3">
      {view.versions.length > 0 ? (
        <ol
          aria-label={t("versionsLabel")}
          className="flex shrink-0 items-center"
        >
          {view.earlier > 0 ? (
            <li className="flex items-center">
              <span className="font-data text-xs text-muted-foreground">
                {t("earlier", { count: view.earlier })}
              </span>
              <span aria-hidden="true" className="h-px w-4 bg-border" />
            </li>
          ) : null}
          {view.versions.map((v, i) => {
            const current = i === view.versions.length - 1;
            return (
              <li key={v.id} className="flex items-center">
                {i > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`h-px w-6 ${current ? "bg-coral" : "bg-border"}`}
                  />
                ) : null}
                <span
                  aria-current={current ? "true" : undefined}
                  className={`flex size-[30px] items-center justify-center rounded-full font-data text-xs ${current ? "bg-accent-soft font-semibold text-accent-text" : "border text-muted-foreground"}`}
                >
                  {t("version", { number: v.number })}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <span
        className={`text-[13px] ${view.unsaved ? "text-status-conditional" : "text-muted-foreground"}`}
      >
        {status}
      </span>
    </div>
  );
}

async function ProposalCard({ view }: { view: ProposalView }) {
  const t = await getTranslations("StudentHomeProposal");
  return (
    <section aria-labelledby="propuesta" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="propuesta" className={BLOCK_TITLE}>
          {t("title")}
        </h2>
        {view.kind === "propuesta" ? (
          <span className="font-data text-xs text-muted-foreground">
            {t("draftOf", { destination: view.destination })}
          </span>
        ) : null}
      </div>
      {view.kind === "sin_propuesta" ? (
        <>
          <p className="text-sm text-pretty text-muted-foreground">
            {t("none", { destination: view.destination })}
          </p>
          {view.others > 0 ? (
            <p className="text-sm text-pretty text-muted-foreground">
              {t.rich("others", {
                count: view.others,
                link: (chunks) => (
                  <Link
                    href="/estudiante/propuestas"
                    className="underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          ) : null}
          <div className="mt-auto pt-1">
            <Button asChild variant="outline" className={BUTTON}>
              <Link href={view.createHref}>{t("create")}</Link>
            </Button>
          </div>
        </>
      ) : (
        <>
          <Versions view={view} />
          <p
            className={`text-sm text-pretty text-muted-foreground ${view.empty ? "" : "@max-[600px]/home:hidden"}`}
          >
            {view.empty ? t("empty") : t("immutable")}
          </p>
          <div className="mt-auto flex flex-wrap items-start gap-2 pt-1 max-md:[&_button]:min-h-11">
            <Button asChild variant="outline" className={BUTTON}>
              <Link href={view.href}>{t("open")}</Link>
            </Button>
            {view.latest ? (
              <ProposalExportButton
                versionId={view.latest.id}
                versionNumber={view.latest.number}
                appearance="home"
              />
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** Ficha 5.8: always last and never dismissable. */
export async function HomeNotice() {
  const t = await getTranslations("StudentHomeNotice");
  return (
    <div role="note" className="border-t pt-4 text-sm">
      <p className="flex flex-col gap-0.5">
        <span className="font-semibold text-foreground">{t("title")}</span>
        <span className="text-pretty text-muted-foreground">{t("body")}</span>
      </p>
    </div>
  );
}

/** The proposal of the destination in focus (ficha 5.7). */
export async function HomeProposal({ home }: { home: StudentHome }) {
  const proposal = proposalView(home);
  return proposal ? <ProposalCard view={proposal} /> : null;
}
