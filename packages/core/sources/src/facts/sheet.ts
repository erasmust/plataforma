import {
  allFiles,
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

export type SheetFact = Omit<Fact, "evidence" | "freshness"> & {
  evidence: SheetProof[];
  scope: string;
  /** Where it holds: «Italia», «Bolonia». */
  place: Localized;
  /** `other_course`: say which one it is from (`course`). */
  freshness: Freshness;
};

export type Freshness = Fact["freshness"] | "other_course";

/** What has to be said next to a figure before anybody counts with it. */
export type SheetWarning =
  | Exclude<Freshness, "current">
  /** A grant that is announced or indicative: nobody has been given it yet. */
  | "not_granted"
  /** Sources disagree: the student chooses one. Never the average. */
  | "conflict"
  /**
   * Its figures are in another currency or by another period: one a week and
   * one a month. They are shown each on its own, never compared nor added.
   */
  | "mixed_units"
  | "estimate"
  /** It is of the whole country. */
  | "not_local"
  /** It is of another place: see `place`. */
  | "reference";

export type SheetAnswer = {
  question: QuestionKey;
  audience: Fact["audience"];
  /**
   * «published» is what a source says; «estimate», our calculation for the
   * whole country. «reference», only what another place says: it is no answer,
   * and its gap is still in `gaps`.
   */
  basis: "published" | "estimate" | "reference";
  /**
   * The narrowest scope that answers, with what the origin of the student adds
   * and whoever disagrees with it. Several
   * when they complete each other: `about` says what each one speaks of.
   */
  facts: SheetFact[];
  /** Two sources disagree: show every one of `facts`. */
  conflict: boolean;
  /** Empty: its figures can go into a sum as they are. */
  warnings: SheetWarning[];
  /** What wider scopes, other courses or the estimate say. */
  others: SheetFact[];
};

export type SheetGap = {
  question: QuestionKey;
  /**
   * `pending`: nobody has looked. `not_found`: looked, see `lookedAt`.
   * `blocked`: `url` has it, but only a person can read it.
   */
  reason: "pending" | "not_found" | "blocked" | "expired";
  /** With `not_found` and `blocked`: what exactly was looked for. */
  asked?: Localized;
  lookedAt?: Localized;
  url?: string;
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
  "region",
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
      item.kind === "record"
        ? (datasets[item.dataset]?.reviewBy ?? "")
        : item.reviewBy,
    )
    .sort();
  return first;
}

const sameThing = (a: SheetFact, b: SheetFact) =>
  JSON.stringify(a.about) === JSON.stringify(b.about);
const linked = (a: SheetFact, b: SheetFact) =>
  Boolean(a.disagreesWith?.includes(b.id) || b.disagreesWith?.includes(a.id));

/** Whether one figure can be put against the other, or added to it. */
const sameUnits = (a: SheetFact, b: SheetFact) =>
  !a.value ||
  !b.value ||
  (a.value.currency === b.value.currency && a.value.per === b.value.per);

function disagree(a: SheetFact, b: SheetFact): boolean {
  if (linked(a, b)) return true;
  if (!sameThing(a, b)) return false;
  const pages = (fact: SheetFact) =>
    fact.evidence.map((item) =>
      item.kind === "quote" ? item.url : item.dataset.url,
    );
  // One page with two figures speaks of two things; two pages may contradict.
  if (pages(a).some((url) => pages(b).includes(url))) return false;
  if (a.value && b.value) {
    if (!sameUnits(a, b)) return false;
    return (
      a.value.min > (b.value.max ?? Number.POSITIVE_INFINITY) ||
      b.value.min > (a.value.max ?? Number.POSITIVE_INFINITY)
    );
  }
  const differ = (x?: string, y?: string) => Boolean(x && y && x !== y);
  return differ(a.date?.from, b.date?.from) || differ(a.date?.to, b.date?.to);
}

/** Current first, then the latest other course, then what has no date. */
const AGE: Freshness[] = ["current", "other_course", "undated", "outdated"];
const staleness = (fact: SheetFact) =>
  Math.min(AGE.indexOf(fact.freshness), AGE.indexOf("undated"));

function outdone(fact: SheetFact, by: SheetFact): boolean {
  if (!sameThing(fact, by)) return false;
  if (staleness(by) !== staleness(fact)) return staleness(by) < staleness(fact);
  return (
    fact.freshness === "other_course" && (by.course ?? "") > (fact.course ?? "")
  );
}

/** Whether it speaks of this place and at a level that can answer. */
function answers(fact: SheetFact): boolean {
  const { levels, countryEstimate } = questionSpec(fact.question);
  return (
    !fact.standsInFor &&
    (!levels || levels.includes(scopeKind(fact.scope))) &&
    (!fact.estimate || countryEstimate === "answer")
  );
}

function warningsOf(
  facts: SheetFact[],
  basis: SheetAnswer["basis"],
  conflict: boolean,
): SheetWarning[] {
  const found = new Set<SheetWarning>();
  if (basis !== "published") found.add(basis);
  if (conflict) found.add("conflict");
  const priced = facts.filter(({ value }) => value);
  if (priced.some((fact) => !sameUnits(fact, priced[0] as SheetFact)))
    found.add("mixed_units");
  for (const { certainty, freshness, question, scope } of facts) {
    if (freshness !== "current") found.add(freshness);
    if (certainty && certainty !== "granted") found.add("not_granted");
    if (
      questionSpec(question).topic === "cost" &&
      ["eu", "country"].includes(scopeKind(scope))
    )
      found.add("not_local");
  }
  return [...found];
}

function answerOf(
  question: QuestionKey,
  candidates: SheetFact[],
): SheetAnswer | null {
  // What answers before what only gives an idea, published before estimated,
  // and then the narrowest scope.
  const sorted = [...candidates].sort(
    (a, b) =>
      Number(answers(b)) - Number(answers(a)) ||
      Number(Boolean(a.estimate)) - Number(Boolean(b.estimate)) ||
      rank(b.scope) - rank(a.scope) ||
      staleness(a) - staleness(b),
  );
  const [best] = sorted;
  if (!best) return null;
  const peers = sorted.filter(
    (fact) =>
      answers(fact) === answers(best) &&
      Boolean(fact.estimate) === Boolean(best.estimate),
  );
  // What the home country says does not replace what the destination says of
  // itself: they complete each other. It only replaces the rule for all the EU.
  const local = peers.find(
    ({ scope }) => !["eu", "home", "origin"].includes(scopeKind(scope)),
  );
  const level = peers.filter(({ scope }) =>
    [best.scope, local?.scope].includes(scope),
  );
  const winners = level.filter(
    (fact) => !level.some((other) => outdone(fact, other)),
  );
  // A narrower or newer source does not silence the one that contradicts it.
  const facts = sorted.filter(
    (fact) =>
      winners.includes(fact) || winners.some((other) => linked(fact, other)),
  );
  const conflict = facts.some((a, i) =>
    facts.slice(i + 1).some((b) => disagree(a, b)),
  );
  const basis = !answers(best)
    ? "reference"
    : best.estimate
      ? "estimate"
      : "published";
  return {
    question,
    audience: best.audience,
    basis,
    facts,
    conflict,
    warnings: warningsOf(facts, basis, conflict),
    others: sorted.filter((fact) => !facts.includes(fact)),
  };
}

function freshnessOf(fact: Fact, query: SheetQuery): Freshness {
  if (fact.freshness === "outdated") return "outdated";
  if (fact.course && fact.course !== query.course) return "other_course";
  // A price with a last day is of the past once it has gone by.
  return fact.value && fact.date?.to && fact.date.to < query.today
    ? "outdated"
    : fact.freshness;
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
  for (const file of allFiles(base)) {
    const here = scopes.has(file.scope);
    if (here)
      unchecked.push(
        ...file.unchecked.map((gap) => ({ ...gap, scope: file.scope })),
      );
    for (const { standsInFor, ...own } of file.facts) {
      const lent = !here && standsInFor?.some((city) => scopes.has(city));
      if (!here && !lent) continue;
      // Kept only where it is lent: at home it answers like any other.
      const fact: Fact = lent ? { ...own, standsInFor } : own;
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
          item.kind !== "record"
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
        freshness: freshnessOf(fact, query),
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
      return notFound.map(({ asked, lookedAt, blockedUrl }) => ({
        question,
        reason: blockedUrl ? "blocked" : "not_found",
        asked,
        lookedAt,
        ...(blockedUrl && { url: blockedUrl }),
      }));
    return facts.length ? [] : [{ question, reason: "pending" }];
  };

  return {
    places: places.map((scope) => ({
      scope,
      name: base.places[scope]?.name ?? {},
    })),
    topics: (Object.keys(TOPICS) as Topic[]).map((topic) => {
      const given: SheetAnswer[] = [];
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
          if (answer) given.push(answer);
        }
        gaps.push(...gapsOf(question, facts.filter(answers)));
      }
      return { topic, answers: given, gaps };
    }),
  };
}
