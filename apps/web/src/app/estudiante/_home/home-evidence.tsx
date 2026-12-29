import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { AddToProposal } from "./add-to-proposal";
import { AnalyzedAt } from "./analyzed-at";
import { EvidenceRegion } from "./evidence-region";
import { formatCredits } from "./hero";
import { type EvidenceView, evidenceView } from "./matrix";
import {
  STATUS_BADGE,
  STATUS_TEXT,
  StatusIcon,
  VERDICT_TEXT,
  VerdictIcon,
} from "./status-icon";
import type { StudentHome } from "./types";
import { BUTTON } from "./ui";

const KNOWN_REASONS = new Set([
  "no_applicable_sourced_rule",
  "condition_unknown",
  "missing_data",
  "exception_met",
  "credits_system_mismatch",
]);

const linkClass =
  "inline-flex min-h-11 items-center rounded-sm text-xs font-medium md:min-h-6 text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function SourceLink({ href, label }: { href: string; label: string }) {
  const t = await getTranslations("StudentHomeEvidence");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={linkClass}
    >
      {label}
      <span className="sr-only"> {t("externalHint")}</span>
    </a>
  );
}

async function BlockEvidence({
  ev,
  destinationId,
}: {
  ev: Extract<EvidenceView, { kind: "bloque" }>;
  destinationId: string | null;
}) {
  const t = await getTranslations("StudentHomeEvidence");
  const credits = (side: typeof ev.originCredits) =>
    side.credits
      ? `${formatCredits(side.credits)} ${side.system}`
      : side.mixedSystems
        ? t("creditsMixed")
        : "—";
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap gap-x-3.5 gap-y-1 font-data text-xs text-ink-2 [font-variant-numeric:tabular-nums]">
        <span>{t("blockIndex", { index: ev.blockIndex })}</span>
        <span>
          {t("credits", {
            origin: credits(ev.originCredits),
            destination: credits(ev.destinationCredits),
          })}
        </span>
      </p>

      {ev.needsReview ? (
        <p className="rounded-md bg-status-needs-review-bg px-3 py-2.5 text-[13px] text-status-needs-review">
          {t("review")}
        </p>
      ) : null}
      {ev.partial ? (
        <p className="rounded-md bg-status-not-evaluated-bg px-3 py-2.5 text-[13px] text-ink-2">
          {t("partial")}
        </p>
      ) : null}

      {ev.citations.length > 0 ? (
        <ol className="flex flex-col gap-3.5" aria-label={t("citationsLabel")}>
          {ev.citations.map((c) => (
            <li key={c.n}>
              <figure className="flex flex-col gap-1.5">
                <blockquote
                  className={`border-l-2 pl-3 font-display text-[15px] leading-[1.45] text-ink-quote italic ${c.side === "destino" ? "border-coral" : "border-border"}`}
                >
                  {t("quote", { text: c.quotedText })}
                </blockquote>
                <figcaption className="flex items-baseline gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0 rounded-sm bg-accent-soft px-1.5 font-data font-semibold text-accent-text">
                    {c.n}
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <b className="font-medium text-ink-2">
                      {t("side", {
                        side: c.side ?? "other",
                        destination: ev.destination,
                      })}
                    </b>
                    {c.href ? (
                      <SourceLink href={c.href} label={t("sourceLink")} />
                    ) : null}
                  </span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("noCitations")}</p>
      )}

      <div className="flex flex-col border-t pt-4">
        <h4 className="pb-1 text-sm font-semibold text-foreground">
          {t("rulesTitle")}
        </h4>
        {ev.rules.length > 0 ? (
          <ul>
            {ev.rules.map((r, i) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: verdicts have no id and keep their order
                key={`${r.type}:${i}`}
                className="grid grid-cols-[92px_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 border-t py-2.5 text-[13px] leading-[1.45] first:border-t-0"
              >
                <span className="font-semibold">
                  {t("ruleType", { value: r.type })}
                </span>
                <span className="flex flex-col gap-0.5">
                  <span
                    className={`inline-flex items-center gap-[5px] font-medium ${VERDICT_TEXT[r.verdict]}`}
                  >
                    <VerdictIcon verdict={r.verdict} />
                    {t("ruleVerdict", { value: r.verdict })}
                  </span>
                  {r.reason && KNOWN_REASONS.has(r.reason) ? (
                    <span className="text-ink-2">
                      {t("ruleReason", { value: r.reason })}
                    </span>
                  ) : null}
                  {r.quote ? (
                    <span className="font-display text-ink-quote italic">
                      {t("quote", { text: r.quote })}
                    </span>
                  ) : null}
                  {r.href ? (
                    <span>
                      <SourceLink href={r.href} label={t("ruleSourceLink")} />
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-1 text-[13px] text-ink-2">{t("noRules")}</p>
        )}
      </div>

      {ev.doubts.length > 0 ? (
        <div className="flex flex-col gap-2 border-t pt-4">
          <h4 className="text-sm font-semibold text-foreground">
            {t("doubtsTitle")}
          </h4>
          <ul className="flex flex-col gap-1.5">
            {ev.doubts.map((d) => (
              <li
                key={d.key}
                className="text-[13.5px] leading-normal text-foreground"
              >
                {d.message}{" "}
                {d.href ? (
                  <SourceLink href={d.href} label={t("sourceLink")} />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5 pt-1">
        <AddToProposal
          add={ev.add}
          inProposal={ev.inProposal}
          draftHref={ev.draftHref}
          destination={ev.destination}
          blockIndex={ev.blockIndex}
          originTitles={ev.originTitles}
          destinationId={destinationId}
        >
          <Button asChild variant="outline" className={BUTTON}>
            <Link href={ev.engineHref}>{t("openEngine")}</Link>
          </Button>
        </AddToProposal>
        {ev.cannotAdd ? (
          <p className="text-[13px] text-pretty text-muted-foreground">
            {t("cannotAdd")}
          </p>
        ) : null}
      </div>
    </div>
  );
}

async function OtherEvidence({
  ev,
}: {
  ev: Exclude<EvidenceView, { kind: "bloque" }>;
}) {
  const t = await getTranslations("StudentHomeEvidence");
  if (ev.kind === "analizando")
    return (
      <div role="status" className="flex flex-col gap-2.5">
        <div className="h-3 w-[90%] rounded-sm bg-stone motion-safe:animate-pulse" />
        <div className="h-3 w-[70%] rounded-sm bg-stone motion-safe:animate-pulse" />
        <p className="text-[13px] text-muted-foreground">
          {t("analizando", { destination: ev.destination })}
        </p>
      </div>
    );
  const body =
    ev.kind === "sin_analisis"
      ? t("sin_analisis", {
          destination: ev.destination,
          coverage: ev.coverage,
        })
      : ev.kind === "anterior"
        ? t("anterior", { destination: ev.destination, attempt: ev.attempt })
        : ev.kind === "sin_evaluar"
          ? t("sin_evaluar", {
              destination: ev.destination,
              unread: String(ev.unread),
            })
          : t(ev.kind, { destination: ev.destination });
  const cta =
    ev.kind === "sin_analisis"
      ? t("analyzeCta", { destination: ev.destination })
      : ev.kind === "fallido"
        ? t("retryCta")
        : ev.kind === "sin_cubrir"
          ? t("searchCta")
          : t("openEngine");
  const href = "engineHref" in ev ? ev.engineHref : "/estudiante/analisis";
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-pretty text-ink-2">{body}</p>
      <div>
        <Button
          asChild
          variant="outline"
          className={`h-auto whitespace-normal ${BUTTON}`}
        >
          <Link href={href}>{cta}</Link>
        </Button>
      </div>
    </div>
  );
}

/** Evidence of the selected cell: quotes, rule verdicts and doubts. */
export async function HomeEvidence({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const ev = evidenceView(home);
  if (!ev) return null;
  const t = await getTranslations("StudentHomeEvidence");
  const analysis = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  )?.analysis;
  const status = ev.kind === "bloque" ? ev.status : null;
  return (
    <EvidenceRegion
      drawer
      selection={`${home.focus.destinationId}:${home.focus.courseId}`}
      className="home-evidence box-border min-w-0 scroll-mt-6 rounded-lg border bg-surface p-5 sm:p-6"
      innerClassName="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {t("eyebrow", { destination: ev.destination })}
        </span>
        {status ? (
          <span
            className={`inline-flex items-center gap-[5px] rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[status]}`}
          >
            <span className={STATUS_TEXT[status]}>
              <StatusIcon status={status} size={12} />
            </span>
            {t("status", { value: status })}
          </span>
        ) : null}
      </div>
      <h3
        id="evidencia"
        tabIndex={-1}
        className="scroll-mt-6 font-display text-lg font-bold text-balance text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {ev.kind === "bloque" ? (
          <>
            {ev.originTitles.join(" + ")}{" "}
            <span aria-hidden="true" className="font-normal text-accent-text">
              ↔
            </span>
            <span className="sr-only">{t("blockTitleSr")}</span>{" "}
            {ev.destinationTitles.join(" + ")}
          </>
        ) : (
          t("cellTitle", { course: ev.course, destination: ev.destination })
        )}
      </h3>
      {ev.kind === "bloque" ? (
        <BlockEvidence ev={ev} destinationId={home.focus.destinationId} />
      ) : (
        <OtherEvidence ev={ev} />
      )}
      {ev.kind === "bloque" && analysis?.completedAt ? (
        <AnalyzedAt at={analysis.completedAt} now={now} />
      ) : null}
    </EvidenceRegion>
  );
}
