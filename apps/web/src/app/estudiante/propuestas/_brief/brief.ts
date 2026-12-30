import {
  type ProposalBlock,
  type ProposalBlockItem,
  type ProposalSnapshot,
  proposalState,
  proposalTotal,
  repeatedOrigins,
} from "@ea/mobility";
import type { DraftCheck, FailedRule, RuleCheckType } from "../_frame/checks";
import { knownDate } from "../_frame/paper";
import { safeSourceHref } from "../proposal-ui";
import { type EditionChange, guideHref } from "./edition-change";
import {
  type Amount,
  type Brief,
  type BriefCourse,
  type BriefPoint,
  type BriefQuote,
  type BriefRow,
  forHome,
  isOpen,
  isQuestion,
} from "./model";

/**
 * «Resumen para coordinación» (M6-34): one saved version in the order in which
 * a coordinator needs it. First what waits for a decision of the home
 * university, then what waits for the destination, and last what has a quote
 * and no open question. Pure: the version says what is proposed; the checks
 * and the changes of the guides are those of the day it is read.
 *
 * The title and the notes of the student stay out: they are free text.
 */

export type BriefInput = {
  snapshot: ProposalSnapshot;
  versionNumber: number;
  /** `draftChecks` on the blocks of the version. */
  checks: readonly DraftCheck[];
  /** Blocks whose comparison no longer holds today. */
  outdated: readonly string[];
  /** By the id of the cited edition. */
  changes: ReadonlyMap<string, EditionChange>;
};

const only = <T>(items: readonly T[]): T | null =>
  items.length === 1 ? (items[0] ?? null) : null;

/** Each rule once, and those that are not met before those not known. */
function rulesOnce(failed: readonly FailedRule[]) {
  const rules = new Map<string, Pick<FailedRule, "verdict" | "source">>();
  for (const verdict of ["no_cumple", "no_se_puede_comprobar"] as const)
    for (const { source, ...f } of failed) {
      const key = JSON.stringify(source);
      if (f.verdict === verdict && !rules.has(key))
        rules.set(key, { verdict, source });
    }
  return [...rules.values()];
}

/**
 * The analysis notes the minimum load as a doubt of the proposal. The brief
 * already says it with the check of today, so it is not asked twice.
 */
export const REPEATS_MINIMUM_LOAD = [
  "La carga total planificada de los bloques no alcanza el mínimo exigido por la norma vigente citada.",
  "No consta una norma vigente con fuente para comprobar la carga mínima de créditos.",
  "No se puede comprobar la carga mínima con los datos o conversiones disponibles.",
];

const same = (a: Amount | null, b: Amount | null) =>
  a !== null && b !== null && a.system === b.system && a.value === b.value;

export function proposalBrief(input: BriefInput): Brief {
  const { snapshot, checks } = input;
  const editions = new Map(snapshot.editions.map((e) => [e.editionId, e]));
  const fragments = new Map(snapshot.fragments.map((f) => [f.fragmentId, f]));
  const rule = (type: RuleCheckType) =>
    checks.find((c) => c.kind === "norma" && c.type === type) as
      | Extract<DraftCheck, { kind: "norma" }>
      | undefined;

  const course = (item: ProposalBlockItem, i: number): BriefCourse => ({
    key: `${item.editionId ?? item.code}:${i}`,
    code: item.code,
    title: item.title,
    credits: { value: item.creditsValue, system: item.creditsSystem },
    period: item.period,
    year: item.academicYear,
    href: safeSourceHref(item.sourceUrl),
    readOn: knownDate(item.sourceDate),
  });

  const otherYears: Brief["otherYears"] = [];

  /** The first quote of each course: every one has to have its own. */
  const quotesOf = (
    block: ProposalBlock,
    courses: Record<BriefQuote["side"], BriefCourse[]>,
  ) => {
    const sides = [
      ["destino", block.destinationItems],
      ["origen", block.originItems],
    ] as const;
    const chosen = new Map<string, BriefQuote>();
    for (const c of block.citations) {
      const fragment = c.fragmentId ? fragments.get(c.fragmentId) : undefined;
      const from = sides.flatMap(([side, items]) =>
        items.flatMap((item, i) => {
          const course = courses[side][i];
          const own =
            fragment && item.extractionId
              ? item.extractionId === fragment.extractionId
              : item.sourceUrl === c.sourceUrl;
          return own && course ? [{ side, item, course }] : [];
        }),
      );
      // A page with several courses does not say of which one it speaks.
      const [found] = from;
      if (!found || from.length > 1) continue;
      const { side, item, course } = found;
      if (chosen.has(`${side}:${course.key}`)) continue;
      const locator = fragment?.locator as
        | { page?: number | null; section?: string | null }
        | undefined;
      const place = {
        page: typeof locator?.page === "number" ? locator.page : null,
        section: null,
      };
      chosen.set(`${side}:${course.key}`, {
        side,
        course,
        text: c.quote,
        href: guideHref(c.sourceUrl, place, c.quote),
        plainHref: guideHref(c.sourceUrl, place),
        year: item.academicYear,
        readOn: knownDate(c.capturedAt) ?? knownDate(item.sourceDate),
      });
    }
    return sides.flatMap(([side]) =>
      courses[side].flatMap((c) => chosen.get(`${side}:${c.key}`) ?? []),
    );
  };

  const rows = snapshot.blocks.map((block, index): BriefRow => {
    const number = index + 1;
    const origin = block.originItems.map(course);
    const destination = block.destinationItems.map(course);
    const originCredits = proposalTotal(block.originItems);
    const destinationCredits = proposalTotal(block.destinationItems);
    const quotes = quotesOf(block, {
      destino: destination,
      origen: origin,
    });
    const points: BriefPoint[] = [];

    if (input.outdated.includes(block.id))
      points.push({ kind: "estado", status: "desactualizada" });
    else if (block.status !== "recomendada")
      points.push({ kind: "estado", status: block.status });
    else {
      const missing = [...destination, ...origin].filter(
        (c) => !quotes.some((q) => q.course === c),
      );
      if (missing.length > 0)
        points.push({ kind: "sin_cita", courses: missing.map((c) => c.title) });
    }

    const noLanguage = (item: ProposalBlockItem | undefined) =>
      (item?.editionId ? editions.get(item.editionId) : undefined)?.languages
        .length === 0;
    /** The guide leaves the fact out, and that is already asked. */
    const explained = (type: RuleCheckType, course: number | null) => {
      const item = course === null ? undefined : block.destinationItems[course];
      return type === "period"
        ? snapshot.period !== "desconocido" && item?.period === "desconocido"
        : type === "language" && noLanguage(item);
    };
    /** False when no rule with a source applies. */
    const byRule = (type: "block_credits" | "period" | "language") => {
      const check = rule(type);
      if (!check || check.noRule) return false;
      const failed = rulesOnce(
        (check.blocks.find((b) => b.number === number)?.failed ?? []).filter(
          (f) => f.verdict === "no_cumple" || !explained(type, f.course),
        ),
      );
      for (const f of failed) points.push({ kind: "norma", type, ...f });
      return true;
    };
    const unknownRule = (type: "block_credits" | "period") =>
      points.push({
        kind: "norma",
        type,
        verdict: "no_se_puede_comprobar",
        source: null,
      });

    // Without a rule, only a real difference is worth a question.
    if (!byRule("block_credits") && !same(originCredits, destinationCredits))
      unknownRule("block_credits");

    block.destinationItems.forEach((item, i) => {
      const c = destination[i];
      if (!c) return;
      if (item.period === "desconocido")
        points.push({
          kind: "sin_semestre",
          course: c,
          says:
            (item.editionId
              ? editions.get(item.editionId)?.periodRaw?.trim()
              : null) || null,
        });
      if (noLanguage(item)) points.push({ kind: "sin_idioma", course: c });
    });
    const stay = snapshot.period;
    if (
      !byRule("period") &&
      stay !== "desconocido" &&
      stay !== "anual" &&
      destination.some(
        ({ period }) => ![stay, "anual", "desconocido"].includes(period),
      )
    )
      unknownRule("period");
    byRule("language");

    for (const [side, items, courses] of [
      ["destino", block.destinationItems, destination],
      ["origen", block.originItems, origin],
    ] as const)
      items.forEach((item, i) => {
        const c = courses[i];
        if (!c) return;
        if (!c.href) points.push({ kind: "sin_guia", side, course: c });
        const another =
          c.year !== null &&
          snapshot.academicYear !== null &&
          c.year !== snapshot.academicYear;
        if (another) otherYears.push({ side, course: c });
        if (another && side === "destino")
          points.push({ kind: "otro_curso", course: c });
        const change = item.editionId
          ? input.changes.get(item.editionId)
          : undefined;
        if (change)
          points.push({
            kind: "edicion",
            side,
            course: c,
            change,
            ask:
              change.cited === "older" ||
              change.newer.year !== snapshot.academicYear,
          });
      });

    for (const doubt of snapshot.doubts) {
      if (doubt.resolved || doubt.blockId !== block.id) continue;
      const href = safeSourceHref(doubt.sourceUrl);
      if (isQuestion(doubt.text))
        points.push({
          kind: "duda",
          id: doubt.id,
          text: doubt.text,
          href,
          course: only(destination.filter((c) => href && c.href === href)),
        });
      else points.push({ kind: "nota", id: doubt.id, text: doubt.text, href });
    }

    return {
      id: block.id,
      number,
      origin,
      destination,
      originCredits,
      destinationCredits,
      quotes,
      moreQuotes: Math.max(0, block.citations.length - quotes.length),
      points,
    };
  });

  const minimum = rule("minimum_load");
  // Without a line about it, a doubt that repeats it is the only one to say it.
  const load = minimum?.verdict === "cumple" ? undefined : minimum;
  const known = new Set(snapshot.blocks.map((b) => b.id));
  const institution = (i: ProposalSnapshot["originInstitution"]) => ({
    name: i.name,
    erasmusCode: i.erasmusCode,
    website: safeSourceHref(i.website),
  });
  const open = (row: BriefRow) => row.points.filter(isOpen);
  return {
    versionNumber: input.versionNumber,
    savedAt: snapshot.savedAt,
    academicYear: snapshot.academicYear,
    period: snapshot.period,
    state: proposalState({
      doubts: snapshot.doubts,
      blocks: snapshot.blocks.map((b) =>
        input.outdated.includes(b.id) ? { ...b, status: "sin_evaluar" } : b,
      ),
    }),
    origin: institution(snapshot.originInstitution),
    destination: institution(snapshot.destinationInstitution),
    totals: {
      destination: proposalTotal(
        snapshot.blocks.flatMap((b) => b.destinationItems),
      ),
      origin: proposalTotal(snapshot.blocks.flatMap((b) => b.originItems)),
    },
    decide: rows.filter((r) => open(r).some(forHome)),
    ask: rows.filter((r) => open(r).length > 0 && !open(r).some(forHome)),
    ready: rows.filter((r) => open(r).length === 0),
    load: load
      ? {
          verdict: load.verdict,
          sources: rulesOnce(load.blocks.flatMap((b) => b.failed)).flatMap(
            (f) => (f.source && f.verdict === load.verdict ? [f.source] : []),
          ),
        }
      : null,
    doubts: snapshot.doubts
      .filter(
        (d) =>
          !d.resolved &&
          !(d.blockId && known.has(d.blockId)) &&
          !(load && REPEATS_MINIMUM_LOAD.includes(d.text)),
      )
      .map((d) => ({
        id: d.id,
        text: d.text,
        href: safeSourceHref(d.sourceUrl),
      })),
    otherYears,
    repeated: repeatedOrigins(snapshot.blocks),
  };
}
