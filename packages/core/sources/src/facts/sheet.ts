import {
  type Dataset,
  type Fact,
  type FactBase,
  type FactFile,
  type Localized,
  type Quote,
  scopeKind,
} from "./model.ts";
import {
  QUESTION_KEYS,
  type QuestionKey,
  questionSpec,
  type ScopeKind,
  TOPICS,
  type Topic,
} from "./questions.ts";

export type SheetQuery = {
  destination: {
    /** Address or host of the host university, in any form. */
    website?: string | null;
    /** `city:bolonia`, to ask about a city without choosing university. */
    city?: string;
    /** ISO 3166. Used when neither of the others is known here. */
    country?: string;
  };
  /**
   * Where the student comes from: address or host of the home university, and
   * its country for when we do not know it. Without either, no grants.
   */
  origin?: { website?: string | null; country?: string } | null;
  /** «2027-28». */
  course: string;
  semester: "S1" | "S2";
  /** AAAA-MM-DD. After its review day a fact is a gap, not an answer. */
  today: string;
};

export type SheetProof =
  | Quote
  | {
      kind: "record";
      locator: string;
      raw: string;
      /** Show `attribution` next to the figure: the licence asks for it. */
      dataset: Dataset;
    };

export type SheetFact = Omit<Fact, "evidence"> & {
  evidence: SheetProof[];
  scope: string;
  /** Where it holds: «Italia», «Bolonia». */
  place: Localized;
  /** It speaks of another course: say which one (`course`). */
  otherCourse: boolean;
};

export type SheetAnswer = {
  question: QuestionKey;
  audience: Fact["audience"];
  /**
   * «published» is what a source says; «estimate», our calculation for the
   * whole country. Never add up the two without saying it.
   */
  basis: "published" | "estimate";
  /** The narrowest scope that answers. Several when they complete each other. */
  facts: SheetFact[];
  /** Two sources of that scope disagree: show every one of `facts`. */
  conflict: boolean;
  /** What wider scopes, other courses or the estimate say. */
  others: SheetFact[];
};

export type SheetGap = {
  question: QuestionKey;
  /** `pending`: nobody has looked. `not_found`: looked, see `lookedAt`. */
  reason: "pending" | "not_found" | "expired";
  /** With `not_found`: what exactly was looked for. */
  asked?: Localized;
  lookedAt?: Localized;
};

export type DestinationSheet = {
  /** From the widest to the narrowest. Empty: the destination is unknown. */
  places: { scope: string; name: Localized }[];
  topics: {
    topic: Topic;
    answers: SheetAnswer[];
    gaps: SheetGap[];
  }[];
};

const RANK: ScopeKind[] = [
  "eu",
  "country",
  "city",
  "university",
  "home",
  "origin",
];
const rank = (scope: string) => RANK.indexOf(scopeKind(scope));

/** A text of ours in the first of these languages that it has. */
export function textIn(
  text: Localized,
  ...languages: string[]
): { text: string; lang: string } {
  const lang =
    languages.find((code) => Object.hasOwn(text, code)) ??
    Object.keys(text)[0] ??
    "";
  return { text: text[lang] ?? "", lang };
}

function hostOf(website: string | null | undefined): string | null {
  const text = website?.trim().toLowerCase();
  if (!text) return null;
  const url = /^[a-z][a-z0-9+.-]*:/.test(text) ? text : `https://${text}`;
  return URL.canParse(url) ? new URL(url).hostname : null;
}

/** `university:unibo.it` for «https://www.unibo.it/en», the longest that fits. */
export function scopeOfSite(
  base: FactBase,
  kind: "university" | "origin",
  website: string | null | undefined,
): string | null {
  const host = hostOf(website);
  if (!host) return null;
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    const scope = `${kind}:${labels.slice(i).join(".")}`;
    if (Object.hasOwn(base.places, scope)) return scope;
    const known = Object.keys(base.places).find(
      (id) =>
        scopeKind(id) === kind &&
        base.places[id]?.sites?.includes(labels.slice(i).join(".")),
    );
    if (known) return known;
  }
  return null;
}

/** From the widest scope to the asked one. */
export function scopeChain(base: FactBase, scope: string | null): string[] {
  const chain: string[] = [];
  for (let next = scope; next && !chain.includes(next); ) {
    if (!Object.hasOwn(base.places, next)) break;
    chain.unshift(next);
    next = base.places[next]?.parent ?? null;
  }
  return chain;
}

export function reviewDayOf(
  fact: Fact,
  datasets: Record<string, Dataset>,
): string {
  const [first = ""] = fact.evidence
    .map((item) =>
      item.kind === "quote"
        ? item.reviewBy
        : (datasets[item.dataset]?.reviewBy ?? ""),
    )
    .sort();
  return first;
}

function disagree(a: SheetFact, b: SheetFact): boolean {
  if (JSON.stringify(a.about) !== JSON.stringify(b.about)) return false;
  const pages = (fact: SheetFact) =>
    fact.evidence.map((item) =>
      item.kind === "quote" ? item.url : item.dataset.url,
    );
  // One page with two figures speaks of two things; two pages may contradict.
  if (pages(a).some((url) => pages(b).includes(url))) return false;
  if (a.value && b.value) {
    if (a.value.currency !== b.value.currency || a.value.per !== b.value.per)
      return false;
    return (
      a.value.min > (b.value.max ?? Number.POSITIVE_INFINITY) ||
      b.value.min > (a.value.max ?? Number.POSITIVE_INFINITY)
    );
  }
  const differ = (x?: string, y?: string) => Boolean(x && y && x !== y);
  return differ(a.date?.from, b.date?.from) || differ(a.date?.to, b.date?.to);
}

function answerOf(
  question: QuestionKey,
  candidates: SheetFact[],
): SheetAnswer | null {
  // Published before estimated, then the narrowest scope, then this course,
  // then the latest one.
  const sorted = [...candidates].sort(
    (a, b) =>
      Number(Boolean(a.estimate)) - Number(Boolean(b.estimate)) ||
      rank(b.scope) - rank(a.scope) ||
      Number(a.otherCourse) - Number(b.otherCourse) ||
      (a.otherCourse ? (b.course ?? "").localeCompare(a.course ?? "") : 0),
  );
  const [best] = sorted;
  if (!best) return null;
  const wins = (fact: SheetFact) =>
    Boolean(fact.estimate) === Boolean(best.estimate) &&
    fact.scope === best.scope &&
    fact.otherCourse === best.otherCourse &&
    (!best.otherCourse || fact.course === best.course);
  const facts = sorted.filter(wins);
  return {
    question,

    audience: best.audience,
    basis: best.estimate ? "estimate" : "published",
    facts,
    conflict: facts.some((a, i) =>
      facts.slice(i + 1).some((b) => disagree(a, b)),
    ),
    others: sorted.filter((fact) => !wins(fact)),
  };
}

/** The sheet of one destination over any set of facts. */
export function buildSheet(
  base: FactBase,
  query: SheetQuery,
): DestinationSheet {
  const { destination } = query;
  const country = destination.country && `country:${destination.country}`;
  const target =
    scopeOfSite(base, "university", destination.website) ??
    [destination.city, country].find(
      (scope) => scope && Object.hasOwn(base.places, scope),
    ) ??
    null;
  const places = scopeChain(base, target);
  const home = query.origin?.country && `origin:${query.origin.country}`;
  const origin = scopeChain(
    base,
    scopeOfSite(base, "origin", query.origin?.website) ?? (home || null),
  );
  const scopes = new Set(places.length ? [...places, ...origin] : []);
  const code =
    places.find((scope) => scope.startsWith("country:"))?.slice(8) ?? "";

  const live = new Map<QuestionKey, SheetFact[]>();
  const expired: { question: QuestionKey; audience: Fact["audience"] }[] = [];
  const unchecked: (FactFile["unchecked"][number] & { scope: string })[] = [];
  for (const file of base.files) {
    if (!scopes.has(file.scope)) continue;
    unchecked.push(
      ...file.unchecked.map((gap) => ({ ...gap, scope: file.scope })),
    );
    for (const fact of file.facts) {
      if (fact.countries && !fact.countries.includes(code)) continue;
      if (fact.semester && fact.semester !== query.semester) continue;
      if (reviewDayOf(fact, base.datasets) < query.today) {
        expired.push(fact);
        continue;
      }
      const shown = live.get(fact.question) ?? [];
      live.set(fact.question, shown);
      shown.push({
        ...fact,
        evidence: fact.evidence.map((item) =>
          item.kind === "quote"
            ? item
            : {
                kind: item.kind,
                locator: item.locator,
                raw: item.raw,
                dataset: base.datasets[item.dataset] as Dataset,
              },
        ),
        scope: file.scope,
        place: base.places[file.scope]?.name ?? {},
        otherCourse: Boolean(fact.course && fact.course !== query.course),
      });
    }
  }

  /** One audience can have expired while another still has its answer. */
  const gapsOf = (question: QuestionKey, facts: SheetFact[]): SheetGap[] => {
    const covered = (audience: Fact["audience"]) =>
      facts.some((f) => f.audience === audience || f.audience === "any");
    if (expired.some((f) => f.question === question && !covered(f.audience)))
      return [{ question, reason: "expired" }];
    // Next to an answer it still names the part that nobody publishes, unless
    // a narrower scope has answered since.
    const notFound = unchecked.filter(
      (gap) =>
        gap.question === question &&
        !facts.some((f) => !f.estimate && rank(f.scope) > rank(gap.scope)),
    );
    if (notFound.length)
      return notFound.map(({ asked, lookedAt }) => ({
        question,
        reason: "not_found",
        asked,
        lookedAt,
      }));
    return facts.length ? [] : [{ question, reason: "pending" }];
  };

  return {
    places: places.map((scope) => ({
      scope,
      name: base.places[scope]?.name ?? {},
    })),
    topics: (Object.keys(TOPICS) as Topic[]).map((topic) => {
      const answers: SheetAnswer[] = [];
      const gaps: SheetGap[] = [];
      for (const question of QUESTION_KEYS) {
        const spec = questionSpec(question);
        if (spec.topic !== topic) continue;
        const facts = live.get(question) ?? [];
        for (const audience of ["any", "eu", "non_eu"] as const) {
          const answer = answerOf(
            question,
            facts.filter((fact) => fact.audience === audience),
          );
          if (answer) answers.push(answer);
        }
        gaps.push(...gapsOf(question, facts));
      }
      return { topic, answers, gaps };
    }),
  };
}
