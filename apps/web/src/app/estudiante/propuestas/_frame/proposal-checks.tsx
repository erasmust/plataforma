import { getTranslations } from "next-intl/server";
import { formatCredits } from "../../_home/hero";
import { formatCourseList } from "../../_home/missing-guides";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import type { DraftCheck, Verdict } from "./checks";

/**
 * «Comprobaciones» beside the blocks (M6-11, block 3; canvas Propuestas):
 * each check with its verdict in icon and word, the blocks it concerns and
 * the quote of the rule behind it. Computed on the saved draft.
 */

const linkClass =
  "rounded-sm text-xs font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function Row({ check }: { check: DraftCheck }) {
  const t = await getTranslations("StudentProposalChecks");
  const te = await getTranslations("StudentHomeEvidence");
  const external = te("externalHint");
  let label: string;
  let text: string;
  switch (check.kind) {
    case "seleccion":
      label = t("selectionLabel");
      text =
        check.verdict === "no_se_puede_comprobar"
          ? t("selectionUnknown")
          : t("selection", {
              inBlocks: formatCredits(check.inBlocks),
              total: formatCredits(check.total),
              system: check.system,
              missing: formatCourseList(check.missing),
              count: check.missing.length,
            });
      break;
    case "doble_conteo":
      label = t("doubleLabel", { verdict: check.verdict });
      text =
        check.verdict === "cumple"
          ? t("doubleNone")
          : t("double", {
              courses: formatCourseList(check.repeated),
              count: check.repeated.length,
            });
      break;
    case "dudas":
      label = t("doubtsLabel");
      text = t("doubts", { count: check.open });
      break;
    case "norma": {
      label = t("ruleLabel", { type: check.type });
      const byVerdict = (v: Verdict) =>
        check.blocks.filter((b) => b.verdict === v).map((b) => b.number);
      text = check.noRule
        ? t("ruleNone")
        : check.type === "minimum_load"
          ? t("ruleVerdict", { verdict: check.verdict })
          : check.verdict === "cumple"
            ? t("ruleAll", { count: check.checked })
            : [
                byVerdict("no_cumple").length
                  ? t("ruleBlocks", {
                      verdict: "no_cumple",
                      blocks: formatCourseList(
                        byVerdict("no_cumple").map(String),
                      ),
                      count: byVerdict("no_cumple").length,
                    })
                  : null,
                byVerdict("no_se_puede_comprobar").length
                  ? t("ruleBlocks", {
                      verdict: "no_se_puede_comprobar",
                      blocks: formatCourseList(
                        byVerdict("no_se_puede_comprobar").map(String),
                      ),
                      count: byVerdict("no_se_puede_comprobar").length,
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" ");
      break;
    }
  }
  return (
    <li className="flex gap-2.5 border-t border-stone py-2.5 first:border-t-0 first:pt-0">
      <span className={`pt-[3px] ${VERDICT_TEXT[check.verdict]}`}>
        <VerdictIcon verdict={check.verdict} />
      </span>
      <span className="flex min-w-0 flex-col gap-1 text-[13px] leading-[1.45]">
        <span className="text-pretty text-foreground">
          <b className="font-semibold">{label}</b> {text}
        </span>
        <span className="sr-only">
          {t("verdictSr", { verdict: check.verdict })}
        </span>
        {check.kind === "norma"
          ? check.sources.map((s) => (
              <span key={s.url} className="flex flex-col gap-0.5">
                <span className="font-display text-ink-quote italic">
                  «{s.quote}»
                </span>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={linkClass}
                >
                  {t("ruleSource")}
                  <span className="sr-only"> {external}</span>
                </a>
              </span>
            ))
          : null}
        {check.kind === "dudas" && check.open > 0 ? (
          <a href="#draft-doubts-heading" className={linkClass}>
            {t("doubtsLink")}
          </a>
        ) : null}
      </span>
    </li>
  );
}

export async function ProposalChecks({ checks }: { checks: DraftCheck[] }) {
  const t = await getTranslations("StudentProposalChecks");
  return (
    <section
      aria-labelledby="comprobaciones"
      className="flex flex-col gap-3 rounded-[14px] border bg-surface p-5"
    >
      <h2
        id="comprobaciones"
        className="font-display text-[20px] font-semibold text-foreground"
      >
        {t("title")}
      </h2>
      <ul className="flex flex-col">
        {checks.map((check) => (
          <Row
            key={check.kind === "norma" ? check.type : check.kind}
            check={check}
          />
        ))}
      </ul>
      <p className="text-xs text-pretty text-muted-foreground">{t("note")}</p>
    </section>
  );
}
