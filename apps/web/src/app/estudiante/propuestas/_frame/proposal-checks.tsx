import { getTranslations } from "next-intl/server";
import { formatCredits } from "../../_home/hero";
import { formatCourseList } from "../../_home/missing-guides";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import { TEXT_ACTION } from "../proposal-ui";
import type { DraftCheck, Verdict } from "./checks";

/**
 * «Comprobaciones» beside the blocks (M6-11, block 3; canvas Propuestas):
 * each check with its verdict in icon and word, the blocks it concerns and
 * the quote of the rule behind it. Computed on the saved draft.
 */

const linkClass = `self-start ${TEXT_ACTION}`;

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
    <li className="flex gap-3 py-2.5">
      <span
        aria-hidden="true"
        className={`mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full ${
          check.verdict === "cumple"
            ? "bg-status-recommended-bar text-surface"
            : check.verdict === "no_cumple"
              ? `border-[1.5px] border-current ${VERDICT_TEXT.no_cumple}`
              : VERDICT_TEXT.no_se_puede_comprobar
        }`}
      >
        <VerdictIcon verdict={check.verdict} />
      </span>
      <span className="flex min-w-0 flex-col gap-1 text-sm">
        <span className="text-pretty text-muted-foreground">
          <b className="font-semibold text-foreground">{label}</b> {text}
        </span>
        <span className="sr-only">
          {t("verdictSr", { verdict: check.verdict })}
        </span>
        {check.kind === "norma" && check.sources.length > 0 ? (
          <details>
            <summary className={`${linkClass} cursor-pointer`}>
              {t("ruleQuote", { count: check.sources.length })}
            </summary>
            {check.sources.map((s) => (
              <span key={s.url} className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">«{s.quote}»</span>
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
            ))}
          </details>
        ) : null}
        {check.kind === "dudas" && check.open > 0 ? (
          <a href="#draft-doubts-heading" className={linkClass}>
            {t("doubtsLink")}
          </a>
        ) : null}
      </span>
    </li>
  );
}

export async function ProposalChecks({
  checks,
  empty,
}: {
  checks: DraftCheck[];
  empty: boolean;
}) {
  const t = await getTranslations("StudentProposalChecks");
  // What cannot be checked is not a pending task, but it is said.
  const summary = empty
    ? "vacia"
    : checks.some((c) => c.verdict === "no_cumple")
      ? "pendiente"
      : checks.some((c) => c.verdict === "no_se_puede_comprobar")
        ? "sin_comprobar"
        : "lista";
  return (
    <section aria-labelledby="comprobaciones" className="flex flex-col">
      <h2
        id="comprobaciones"
        className="scroll-mt-24 font-display text-[21px] leading-[1.25] font-semibold tracking-[-0.02em] text-foreground"
      >
        <span className="sr-only">{t("title")}: </span>
        {t("summary", { value: summary })}
      </h2>
      <ul className="mt-3 flex flex-col divide-y">
        {checks.map((check) => (
          <Row
            key={check.kind === "norma" ? check.type : check.kind}
            check={check}
          />
        ))}
      </ul>
      <p className="mt-2 text-xs text-pretty text-muted-foreground">
        {t("note")}
      </p>
    </section>
  );
}
