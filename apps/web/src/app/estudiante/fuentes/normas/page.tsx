import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../../lib/access";
import { joinCourses, StatusDot } from "../../analisis/_motor/motor-header";
import { fullDay } from "../../plazos/wording";
import { RULES_PATH } from "../_sources/guides";
import { loadRules } from "../_sources/load";
import type { RuleItem, RuleSheet } from "../_sources/rules";
import {
  LINK,
  ListEntry,
  SHEET,
  SourcesEmpty,
  SourcesFrame,
} from "../_sources/sources-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentRules");
  return { title: t("title") };
}

export default async function RulesPage({
  searchParams,
}: {
  searchParams: Promise<{ norma?: string | string[] }>;
}) {
  const actor = await requireAccess("student.area.enter", RULES_PATH);
  const { norma } = await searchParams;
  const [found, t] = await Promise.all([
    loadRules(actor, typeof norma === "string" ? norma : null),
    getTranslations("StudentRules"),
  ]);
  if (!found)
    return (
      <SourcesEmpty
        title={t("title")}
        body={t("noProfile")}
        action={{ href: "/estudiante/contexto", label: t("noProfileAction") }}
      />
    );
  const { view, university } = found;
  if (!view.sheet)
    return (
      <SourcesEmpty
        title={t("title")}
        body={t("empty", { university })}
        action={{ href: "/estudiante/plan", label: t("emptyAction") }}
      />
    );
  const detail = (item: RuleItem) =>
    item.state === "vigente"
      ? t("reach", { value: item.reach })
      : t("state", { value: item.state });
  return (
    <SourcesFrame
      title={t("title")}
      lead={t("lead", { university })}
      asked={view.asked}
      back={{ href: RULES_PATH, label: t("back") }}
      list={
        <ul className="mt-4">
          {view.items.map((item) => (
            <li key={item.id}>
              <ListEntry
                href={item.href}
                current={item.selected}
                title={t("type", { value: item.type })}
                detail={detail(item)}
                muted={item.state === "caducada"}
              />
            </li>
          ))}
        </ul>
      }
    >
      <Sheet sheet={view.sheet} />
    </SourcesFrame>
  );
}

async function Sheet({ sheet: s }: { sheet: RuleSheet }) {
  const t = await getTranslations("StudentRules");
  const rows = s.uses.flatMap((u) => u.rows);
  const count = (verdict: string) =>
    rows.filter((r) => r.verdict === verdict).length;
  return (
    <div className="@container/sheet max-w-[930px]">
      <div className="grid gap-7 @min-[760px]/sheet:grid-cols-[minmax(0,1fr)_250px]">
        <article aria-labelledby="norma-titulo" className={SHEET}>
          <p className="text-sm text-muted-foreground">
            {s.host ?? t("source")}
          </p>
          <h2
            id="norma-titulo"
            className="mt-0.5 font-display text-2xl leading-[1.14] font-semibold tracking-[-0.035em] lg:text-[31px]"
          >
            {t("type", { value: s.type })}
          </h2>
          <blockquote className="mt-6 border-l-[3px] border-accent-text pl-5">
            <q
              className={`leading-[1.4] font-medium tracking-[-0.01em] text-pretty wrap-break-word [quotes:'«'_'»'] ${s.quote.length > 260 ? "text-base" : "text-xl lg:text-[23px]"}`}
            >
              {s.quote}
            </q>
          </blockquote>
          <dl className="mt-7 grid gap-x-6 gap-y-4 border-t pt-5 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">{t("whom")}</dt>
              <dd className="font-medium">{t("reach", { value: s.reach })}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{t("since")}</dt>
              <dd className="font-medium">
                {s.to
                  ? t("fromTo", { from: fullDay(s.from), to: fullDay(s.to) })
                  : t("from", { date: fullDay(s.from) })}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{t("usedIn")}</dt>
              <dd className="font-medium">
                {t("usedCount", { count: s.uses.length })}
              </dd>
            </div>
          </dl>
          {s.source ? (
            <p className="mt-6">
              <a
                href={s.source}
                target="_blank"
                rel="noopener noreferrer"
                className={`font-medium ${LINK}`}
              >
                {t("original")} <span aria-hidden="true">↗</span>
                <span className="sr-only"> {t("newTab")}</span>
              </a>
            </p>
          ) : null}
        </article>
        <div className="flex flex-col gap-6 @min-[760px]/sheet:pt-5">
          <section aria-labelledby="en-tu-caso">
            <h3 id="en-tu-caso" className="text-base font-semibold">
              {t("yourCase")}
            </h3>
            <p className="mt-1 text-pretty">
              {rows.length === 0
                ? t("notUsed")
                : t("summary", {
                    total: rows.length,
                    met: count("cumple"),
                    not: count("no_cumple"),
                    unknown: count("no_se_puede_comprobar"),
                  })}
            </p>
            <Link
              href="/estudiante/plan"
              className={`mt-2 inline-flex min-h-11 items-center text-sm lg:pointer-fine:min-h-8 ${LINK}`}
            >
              {t("openPlan")}
            </Link>
          </section>
          <section aria-labelledby="si-cambia">
            <h3 id="si-cambia" className="text-base font-semibold">
              {t(s.state === "vigente" ? "ifChanges" : "now")}
            </h3>
            <p className="mt-1 text-pretty text-muted-foreground">
              {s.state === "vigente"
                ? s.replacedBy
                  ? t("willBeReplaced", { date: fullDay(s.replacedBy) })
                  : t("ifChangesBody")
                : s.state === "futura"
                  ? t("notYet", { date: fullDay(s.from) })
                  : s.replacedBy
                    ? t("replaced", { date: fullDay(s.replacedBy) })
                    : t("expired")}
            </p>
          </section>
        </div>
      </div>
      {s.uses.map((use) => (
        <section
          key={use.destinationId}
          aria-labelledby={`uso-${use.destinationId}`}
          className="mt-9"
        >
          <h3
            id={`uso-${use.destinationId}`}
            className="text-base font-semibold"
          >
            {t("inAnalysis", { destination: use.destination })}
          </h3>
          <ul className="mt-3 divide-y rounded-lg bg-surface">
            {use.rows.map((r) => (
              <li key={r.key}>
                <Link
                  href={r.href}
                  className="grid min-h-[50px] items-center gap-x-5 gap-y-0.5 rounded-lg px-5 py-2.5 hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @min-[560px]/sheet:grid-cols-[1.1fr_1fr_auto]"
                >
                  <span className="font-medium wrap-break-word">
                    {joinCourses(r.destination)}
                  </span>
                  <span className="text-sm wrap-break-word text-muted-foreground">
                    {t("for", { origin: joinCourses(r.origin) })}
                  </span>
                  <span className="flex items-center gap-2.5 text-sm @min-[560px]/sheet:min-w-[190px]">
                    <StatusDot
                      status={
                        r.verdict === "cumple"
                          ? "recomendada"
                          : r.verdict === "no_cumple"
                            ? "fallido"
                            : "sin_evaluar"
                      }
                    />
                    {t("verdict", { value: r.verdict })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-5 text-sm text-pretty text-muted-foreground">
        {t("decides")}
      </p>
    </div>
  );
}
