import { languageCodes } from "../../languages";
import { safeSourceHref } from "../proposal-ui";

/**
 * What changes between two guides of the same course (M6-34). A course can keep
 * its code and its name and still go from 6 to 4 ECTS, so the title proves
 * nothing. Pure: only facts both guides state are compared.
 */

export type Amount = { value: string; system: string };

export type GuidePlace = {
  page: number | null;
  section: string | null;
};

export type GuideText = {
  field: string;
  text: string;
  place: GuidePlace;
};

export type EditionFacts = {
  editionId: string;
  academicYear: string;
  publishedAt: string | null;
  creditsValue: string;
  creditsSystem: string;
  period: string;
  languages: readonly string[];
  sourceUrl: string | null;
  readOn: string | null;
  texts: readonly GuideText[];
};

/** A place of one guide: its link opens the part that says it. */
export type GuideRef = {
  year: string;
  readOn: string | null;
  href: string | null;
  section: string | null;
};

export type EditionDifference =
  | { kind: "creditos"; from: Amount; to: Amount }
  | { kind: "practicas"; from: string; to: string }
  | { kind: "semestre"; from: string; to: string }
  | {
      kind: "idioma";
      /** As the guides write them. */
      from: string;
      to: string;
      english: { from: string; to: string };
    };

export type EditionChange = {
  older: GuideRef;
  newer: GuideRef;
  cited: "older" | "newer";
  differences: EditionDifference[];
};

const PRACTICE =
  /\b(pr[aá]cticas?|laboratorios?|practicals?|laborator(?:y|ies)|labs?)\b/iu;
/** «Practical work: 20 hours» and nothing else in the line. */
const ONLY_HOURS =
  /^(?:[-•*·–]\s*)?((?:(?:clases|sesiones)\s+(?:de\s+)?)?(?:pr[aá]cticas?|laboratorios?|practicals?|laborator(?:y|ies)|labs?)(?:\s+(?:de\s+)?(?:laboratorio|ordenador|aula|work|classes|sessions?))?)\s*[:,]?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:horas?|hours?|hrs?|h)\.?$/iu;
const WEEKLY =
  /seman(?:al|ales)\b|(?:por|a la|cada|\/)\s*sem|\bweekly\b|(?:per|a|each|\/)\s*week/iu;

/**
 * Hours of practical work, only when the guide gives one single figure for
 * them in a line of its own. A total with other work, a range, a week or
 * another figure near may be something else: then nothing is said.
 */
export function practiceHours(
  texts: readonly GuideText[],
): { hours: string; label: string; text: GuideText; quote: string } | null {
  const found = new Map<
    string,
    { hours: string; label: string; text: GuideText; quote: string }
  >();
  for (const text of texts) {
    const lines = text.text
      .split(/\n|;|(?<=\D)\.\s/)
      .map((line) => line.trim())
      .filter((line) => PRACTICE.test(line) && /\d\s*h/iu.test(line));
    if (lines.length > 0 && WEEKLY.test(`${text.place.section} ${text.text}`))
      return null;
    for (const line of lines) {
      const [, name, figure] = ONLY_HOURS.exec(line) ?? [];
      if (!name || !figure) return null;
      const label = name.toLowerCase().replace(/\s+/g, " ");
      const hours = figure.replace(",", ".").replace(/\.0+$/, "");
      const key = `${label}|${hours}`;
      if (!found.has(key)) found.set(key, { hours, label, text, quote: line });
    }
  }
  return only([...found.values()]);
}

const only = <T>(items: readonly T[]): T | null =>
  items.length === 1 ? (items[0] ?? null) : null;

/**
 * The guide opened at the page or, on a web page, at the words quoted. A
 * browser that cannot find them opens the guide from the top.
 */
export function guideHref(
  url: string | null,
  place?: GuidePlace | null,
  quote?: string | null,
): string | null {
  const href = safeSourceHref(url);
  if (!href || href.includes("#")) return href;
  if (place?.page) return `${href}#page=${place.page}`;
  const words = quote?.trim().split(/\s+/).slice(0, 8).join(" ");
  // A dash is part of the syntax of this kind of link.
  return words && place
    ? `${href}#:~:text=${encodeURIComponent(words).replaceAll("-", "%2D")}`
    : href;
}

const inEnglish = (codes: readonly string[]) => {
  const names = new Intl.DisplayNames("en", { type: "language" });
  return codes.map((code) => names.of(code) ?? code).join(", ");
};

const amount = (e: EditionFacts): Amount => ({
  value: e.creditsValue,
  system: e.creditsSystem,
});
const exact = (value: string) =>
  value.includes(".") ? value.replace(/\.?0+$/, "") : value;

const time = (e: EditionFacts) =>
  `${e.academicYear}|${e.publishedAt ?? ""}|${e.editionId}`;

function refOf(e: EditionFacts, text: GuideText | null, quote: string | null) {
  return {
    year: e.academicYear,
    readOn: e.readOn,
    href: guideHref(e.sourceUrl, text?.place, quote),
    section: text?.place.section ?? null,
  };
}

/**
 * The cited guide against the one that counts for the stay: the last one of
 * its year or, until that is published, the newest. When the cited one is
 * already that, against the one before. A guide of a later year says nothing
 * about the stay. Null without another guide or without differences.
 */
export function editionChange(
  cited: EditionFacts,
  others: readonly EditionFacts[],
  stayYear: string | null,
): EditionChange | null {
  const sorted = others
    .filter(
      (e) =>
        e.editionId !== cited.editionId &&
        !(stayYear && e.academicYear > stayYear),
    )
    .sort((a, b) => time(a).localeCompare(time(b)));
  const last = sorted.at(-1);
  if (!last) return null;
  const isNewest = time(last) < time(cited);
  const [older, newer] = isNewest ? [last, cited] : [cited, last];

  const differences: EditionDifference[] = [];
  if (
    exact(older.creditsValue) !== exact(newer.creditsValue) ||
    older.creditsSystem !== newer.creditsSystem
  )
    differences.push({
      kind: "creditos",
      from: amount(older),
      to: amount(newer),
    });
  const before = practiceHours(older.texts);
  const after = practiceHours(newer.texts);
  if (
    before &&
    after &&
    before.label === after.label &&
    before.hours !== after.hours
  )
    differences.push({
      kind: "practicas",
      from: before.hours,
      to: after.hours,
    });
  if (
    older.period !== newer.period &&
    ![older.period, newer.period].includes("desconocido")
  )
    differences.push({
      kind: "semestre",
      from: older.period,
      to: newer.period,
    });
  // «Castellano» and «español» are the same; what is not understood may be.
  const [from, to] = [older, newer].map((e) => languageCodes(e.languages));
  if (from && to && from.join() !== to.join())
    differences.push({
      kind: "idioma",
      from: older.languages.join(", "),
      to: newer.languages.join(", "),
      english: { from: inEnglish(from), to: inEnglish(to) },
    });
  const [first] = differences;
  if (!first) return null;

  // The link goes to the part that changed: the first difference has it.
  const place = (e: EditionFacts, hours: typeof before) => {
    if (first.kind === "practicas" && hours)
      return refOf(e, hours.text, hours.quote);
    const field = {
      creditos: "credits",
      practicas: "",
      semestre: "period",
      idioma: "languages",
    }[first.kind];
    const text = e.texts.find((x) => x.field === field) ?? null;
    return refOf(e, text, text?.text ?? null);
  };
  return {
    older: place(older, before),
    newer: place(newer, after),
    cited: isNewest ? "newer" : "older",
    differences,
  };
}
