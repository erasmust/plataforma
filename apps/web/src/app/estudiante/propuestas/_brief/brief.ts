import { ExactCreditError, sumExactCredits } from "@ea/engine";
import type {
  ProposalBlock,
  ProposalBlockItem,
  ProposalSnapshot,
} from "@ea/mobility";
import type { DraftCheck, RuleCheckType } from "../_frame/checks";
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

function total(items: readonly ProposalBlockItem[]): Amount | null {
  const systems = new Set(items.map((i) => i.creditsSystem));
  const [system] = [...systems];
  if (!system || systems.size !== 1) return null;
  try {
    return { value: sumExactCredits(items.map((i) => i.creditsValue)), system };
  } catch (error) {
    if (error instanceof ExactCreditError) return null;
    throw error;
  }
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

  const quotesOf = (block: ProposalBlock) => {
    const chosen = new Map<string, BriefQuote>();
    for (const c of block.citations) {
      const fragment = c.fragmentId ? fragments.get(c.fragmentId) : undefined;
      const comesFrom = (i: ProposalBlockItem) =>
        fragment && i.extractionId
          ? i.extractionId === fragment.extractionId
          : i.sourceUrl === c.sourceUrl;
      const own = block.originItems.find(comesFrom);
      const other = block.destinationItems.find(comesFrom);
      const item = other ?? own;
      if (!item) continue;
      const side = other ? "destino" : "origen";
      if (chosen.has(side)) continue;
      const locator = fragment?.locator as
        | { page?: number | null; section?: string | null }
        | undefined;
      const place = {
        page: typeof locator?.page === "number" ? locator.page : null,
        section: null,
      };
      chosen.set(side, {
        side,
        text: c.quote,
        href: guideHref(c.sourceUrl, place, c.quote),
        plainHref: guideHref(c.sourceUrl, place),
        year: item.academicYear,
        readOn: knownDate(c.capturedAt) ?? knownDate(item.sourceDate),
      });
    }
    return ["destino", "origen"].flatMap((side) => chosen.get(side) ?? []);
  };

  const rows = snapshot.blocks.map((block, index): BriefRow => {
    const number = index + 1;
    const origin = block.originItems.map(course);
    const destination = block.destinationItems.map(course);
    const originCredits = total(block.originItems);
    const destinationCredits = total(block.destinationItems);
    const quotes = quotesOf(block);
    const points: BriefPoint[] = [];

    if (input.outdated.includes(block.id))
      points.push({ kind: "estado", status: "desactualizada" });
    else if (block.status !== "recomendada")
      points.push({ kind: "estado", status: block.status });
    else if (quotes.length === 0)
      points.push({ kind: "estado", status: "sin_cita" });

    const verdictOf = (type: RuleCheckType) => {
      const check = rule(type);
      if (!check || check.noRule) return null;
      const verdict = check.blocks.find((b) => b.number === number)?.verdict;
      return {
        verdict: verdict ?? ("cumple" as const),
        source: check.sources[0] ?? null,
      };
    };
    const byRule = (type: "block_credits" | "period" | "language") => {
      const found = verdictOf(type);
      if (found && found.verdict !== "cumple")
        points.push({
          kind: "norma",
          type,
          verdict: found.verdict,
          source: found.source,
        });
      return found !== null;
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
      const edition = item.editionId ? editions.get(item.editionId) : undefined;
      if (item.period === "desconocido")
        points.push({
          kind: "sin_semestre",
          course: c,
          says: edition?.periodRaw?.trim() || null,
        });
      if (edition && edition.languages.length === 0)
        points.push({ kind: "sin_idioma", course: c });
    });
    const semesters = destination.map((c) => c.period);
    if (
      snapshot.period !== "desconocido" &&
      !semesters.includes("desconocido") &&
      !byRule("period") &&
      semesters.some((p) => p !== snapshot.period && p !== "anual") &&
      snapshot.period !== "anual"
    )
      unknownRule("period");
    if (!points.some((p) => p.kind === "sin_idioma")) byRule("language");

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
          course: destination.find((c) => href && c.href === href) ?? null,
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

  const load = rule("minimum_load");
  const known = new Set(snapshot.blocks.map((b) => b.id));
  const institution = (i: ProposalSnapshot["originInstitution"]) => ({
    name: i.name,
    erasmusCode: i.erasmusCode,
    website: safeSourceHref(i.website),
  });
  const repeated = checks.find((c) => c.kind === "doble_conteo");
  const open = (row: BriefRow) => row.points.filter(isOpen);
  return {
    versionNumber: input.versionNumber,
    savedAt: snapshot.savedAt,
    academicYear: snapshot.academicYear,
    period: snapshot.period,
    origin: institution(snapshot.originInstitution),
    destination: institution(snapshot.destinationInstitution),
    totals: {
      destination: total(snapshot.blocks.flatMap((b) => b.destinationItems)),
      origin: total(snapshot.blocks.flatMap((b) => b.originItems)),
    },
    decide: rows.filter((r) => open(r).some(forHome)),
    ask: rows.filter((r) => open(r).length > 0 && !open(r).some(forHome)),
    ready: rows.filter((r) => open(r).length === 0),
    load:
      load && load.verdict !== "cumple"
        ? { verdict: load.verdict, source: load.sources[0] ?? null }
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
    repeated: repeated?.kind === "doble_conteo" ? repeated.repeated : [],
  };
}
