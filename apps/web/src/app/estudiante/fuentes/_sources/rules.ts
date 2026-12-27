import type { AnalysisDetailRecord } from "@ea/engine";
import type { RuleRecord } from "@ea/institutions";
import { httpUrl } from "../../_home/alerts";
import { RULES_PATH } from "./guides";

/**
 * «Normas» (M6-25): the sourced rules of the student's own university, with
 * their literal quote, whom they reach and since when. What the student's
 * analyses found for each one comes from the analyses, never from here.
 */

type Rule = Pick<
  RuleRecord,
  | "id"
  | "type"
  | "previousId"
  | "centreId"
  | "degreeId"
  | "studyPlanId"
  | "validFrom"
  | "validUntil"
  | "sourceUrl"
  | "sourceQuote"
>;

export type RuleState = "vigente" | "futura" | "caducada";
export type RuleReach = "universidad" | "centro" | "grado" | "plan";

export type RulesInput = {
  rules: readonly Rule[];
  scope: {
    centreId: string | null;
    degreeId: string;
    studyPlanId: string | null;
  };
  /** Madrid date. */
  today: string;
  analyses: readonly Pick<
    AnalysisDetailRecord,
    "id" | "destinationInstitutionId" | "blocks"
  >[];
  names: ReadonlyMap<string, string>;
  titles: ReadonlyMap<string, string>;
  /** Raw `?norma=` value. */
  selected: string | null;
};

export type RuleItem = {
  id: string;
  type: Rule["type"];
  reach: RuleReach;
  state: RuleState;
  selected: boolean;
  href: string;
};

export type RuleSheet = RuleItem & {
  quote: string;
  source: string | null;
  host: string | null;
  from: string;
  to: string | null;
  /** The version that takes over, when there is one. */
  replacedBy: string | null;
  uses: {
    destinationId: string;
    destination: string;
    rows: {
      key: string;
      destination: string[];
      origin: string[];
      verdict: "cumple" | "no_cumple" | "no_se_puede_comprobar";
      href: string;
    }[];
  }[];
};

const ORDER: RuleState[] = ["vigente", "futura", "caducada"];

export function rulesView(input: RulesInput): {
  items: RuleItem[];
  sheet: RuleSheet | null;
  asked: boolean;
} {
  const { scope, today } = input;
  const mine = input.rules.filter(
    (r) =>
      (r.centreId === null || r.centreId === scope.centreId) &&
      (r.degreeId === null || r.degreeId === scope.degreeId) &&
      (r.studyPlanId === null || r.studyPlanId === scope.studyPlanId),
  );
  const next = new Map(
    mine.flatMap((r) => (r.previousId ? [[r.previousId, r] as const] : [])),
  );
  const stateOf = (r: Rule): RuleState => {
    const follower = next.get(r.id);
    if (
      (r.validUntil !== null && r.validUntil < today) ||
      (follower && follower.validFrom <= today)
    )
      return "caducada";
    return r.validFrom > today ? "futura" : "vigente";
  };
  const sorted = mine
    .map((rule) => ({ rule, state: stateOf(rule) }))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const asked = sorted.find(({ rule }) => rule.id === input.selected);
  const open = asked ?? sorted[0];
  const item = ({ rule, state }: (typeof sorted)[number]): RuleItem => ({
    id: rule.id,
    type: rule.type,
    reach: rule.studyPlanId
      ? "plan"
      : rule.degreeId
        ? "grado"
        : rule.centreId
          ? "centro"
          : "universidad",
    state,
    selected: rule.id === open?.rule.id,
    href: `${RULES_PATH}?${new URLSearchParams({ norma: rule.id })}`,
  });
  if (!open) return { items: [], sheet: null, asked: false };
  const source = httpUrl(open.rule.sourceUrl);
  const names = (ids: readonly string[]) =>
    ids.flatMap((id) => input.titles.get(id) ?? []);
  return {
    items: sorted.map(item),
    asked: asked !== undefined,
    sheet: {
      ...item(open),
      quote: open.rule.sourceQuote,
      source,
      host: source ? new URL(source).hostname.replace(/^www\./, "") : null,
      from: open.rule.validFrom,
      to: open.rule.validUntil,
      replacedBy: next.get(open.rule.id)?.validFrom ?? null,
      uses: input.analyses.flatMap((a) => {
        const rows = a.blocks.flatMap((b) => {
          const verdict = b.ruleVerdicts.find(
            (v) => v.ruleId === open.rule.id,
          )?.verdict;
          return verdict
            ? [
                {
                  key: b.id,
                  destination: names(b.destinationCourseEditionIds),
                  origin: names(b.originCourseEditionIds),
                  verdict,
                  href: `/estudiante/analisis/${a.id}?${new URLSearchParams({ bloque: b.id })}`,
                },
              ]
            : [];
        });
        return rows.length
          ? [
              {
                destinationId: a.destinationInstitutionId,
                destination: input.names.get(a.destinationInstitutionId) ?? "",
                rows,
              },
            ]
          : [];
      }),
    },
  };
}
