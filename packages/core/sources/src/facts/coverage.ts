import { allFiles, type FactBase, scopeKind } from "./model.ts";
import {
  type QuestionKey,
  questionSpec,
  TOPICS,
  type Topic,
} from "./questions.ts";
import { buildSheet, reviewDayOf, scopeChain, textIn } from "./sheet.ts";

export const EXPIRY_NOTICE_DAYS = 60;

export type TopicCoverage = {
  topic: Topic;
  label: string;
  asked: number;
  published: number;
  /** Only our calculation for the country answers. */
  estimated: number;
  /** Looked for and not published anywhere we may read. */
  notFound: number;
};

export type Coverage = {
  destinations: {
    scope: string;
    name: string;
    origin: string | null;
    topics: TopicCoverage[];
  }[];
  /** What to look for next: first what serves the most destinations. */
  next: {
    scope: string;
    name: string;
    question: QuestionKey;
    label: string;
    reason: "pending" | "expired";
    serves: number;
  }[];
  /** What only a person can open, by address or by reference. */
  byHand: { scope: string; id: string; where: string }[];
  expiring: { scope: string; id: string; on: string; expired: boolean }[];
};

/** `unibo.it` for `university:unibo.it`. */
const nameless = (scope: string) => scope.slice(scope.indexOf(":") + 1);

export function coverageOf(
  base: FactBase,
  options: { course: string; today: string },
): Coverage {
  const { course, today } = options;
  const scopes = Object.keys(base.places);
  const parents = new Set(
    Object.values(base.places).map((place) => place.parent),
  );
  // The country estimates bring countries where nobody goes yet.
  const own = new Set(base.files.map(({ scope }) => scope));
  const targets = scopes.filter(
    (scope) =>
      (scopeKind(scope) !== "country" || own.has(scope)) &&
      scopeKind(scope) !== "region" &&
      !["eu", "home", "origin"].includes(scopeKind(scope)) &&
      !parents.has(scope),
  );
  const origins = scopes.filter(
    (scope) =>
      scopeKind(scope) === "origin" ||
      (scopeKind(scope) === "home" && !parents.has(scope)),
  );
  // Reports are for the team: in Spanish when there is.
  const nameOf = (scope: string) =>
    textIn(base.places[scope]?.name ?? { es: scope }, "es").text;
  const next = new Map<
    string,
    Coverage["next"][number] & { by: Set<string> }
  >();

  const destinations = targets.flatMap((scope) => {
    const chain = scopeChain(base, scope);
    const kind = scopeKind(scope);
    const destination =
      kind === "city"
        ? { city: scope }
        : kind === "university"
          ? { website: nameless(scope) }
          : { country: nameless(scope) };
    return (origins.length ? origins : [null]).map((origin) => {
      const sheets = (["S1", "S2"] as const).map((semester) =>
        buildSheet(base, {
          destination,
          origin:
            origin === null
              ? null
              : scopeKind(origin) === "home"
                ? { country: nameless(origin) }
                : { website: nameless(origin) },
          course,
          semester,
          today,
        }),
      );
      const homeChain = scopeChain(base, origin);
      const topics = (sheets[0]?.topics ?? []).map(({ topic }) => {
        const count = { asked: 0, published: 0, estimated: 0, notFound: 0 };
        const both = sheets.map((sheet) =>
          sheet.topics.find((item) => item.topic === topic),
        );
        const questions = new Set(
          both.flatMap((item) => [
            ...(item?.answers ?? []).map((answer) => answer.question),
            ...(item?.gaps ?? []).map((gap) => gap.question),
          ]),
        );
        for (const question of questions) {
          count.asked++;
          // The worse semester counts: half a calendar is not a calendar.
          const states = both.map((item) => {
            const answers = item?.answers.filter(
              (answer) => answer.question === question,
            );
            const has = (basis: string) =>
              answers?.some((answer) => answer.basis === basis);
            if (has("published")) return "published";
            if (has("estimate")) return "estimated";
            return item?.gaps.find((gap) => gap.question === question)
              ?.reason === "not_found"
              ? "notFound"
              : "missing";
          });
          const worst = (
            ["missing", "notFound", "estimated", "published"] as const
          ).find((state) => states.includes(state));
          if (worst && worst !== "missing") count[worst]++;
          for (const gap of both.flatMap((item) => item?.gaps ?? [])) {
            if (
              gap.question !== question ||
              gap.reason === "not_found" ||
              gap.reason === "blocked"
            )
              continue;
            const { ask, label } = questionSpec(question);
            const where =
              ask === "origin" || ask === "home"
                ? (homeChain.find((id) => scopeKind(id) === ask) ?? origin)
                : (chain.find((id) => scopeKind(id) === ask) ?? chain.at(-1));
            if (!where) continue;
            const id = `${where} ${question}`;
            const entry = next.get(id) ?? {
              scope: where,
              name: nameOf(where),
              question,
              label,
              reason: gap.reason,
              serves: 0,
              by: new Set<string>(),
            };
            entry.by.add(scope);
            entry.serves = entry.by.size;
            next.set(id, entry);
          }
        }
        return { topic, label: TOPICS[topic], ...count };
      });
      return {
        scope,
        name: nameOf(scope),
        origin,
        topics,
      };
    });
  });

  const limit = new Date(Date.parse(today) + EXPIRY_NOTICE_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return {
    destinations,
    next: [...next.values()]
      .map(({ by, ...entry }) => entry)
      .sort((a, b) => b.serves - a.serves || a.scope.localeCompare(b.scope)),
    byHand: allFiles(base).flatMap(({ scope, unchecked }) =>
      unchecked.flatMap(({ question, blockedUrl }) =>
        blockedUrl ? [{ scope, id: question, where: blockedUrl }] : [],
      ),
    ),
    expiring: allFiles(base)
      .flatMap(({ scope, facts }) =>
        facts.map((fact) => ({
          scope,
          id: fact.id,
          on: reviewDayOf(fact, base.datasets),
        })),
      )
      .filter(({ on }) => on <= limit)
      .map((item) => ({ ...item, expired: item.on < today }))
      .sort((a, b) => a.on.localeCompare(b.on)),
  };
}
