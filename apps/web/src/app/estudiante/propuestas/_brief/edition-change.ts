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
  | { kind: "idioma"; from: string; to: string };

export type EditionChange = {
  older: GuideRef;
  newer: GuideRef;
  cited: "older" | "newer";
  differences: EditionDifference[];
};

const PRACTICE =
  /\b(pr[aá]cticas?|laboratorios?|practicals?|laborator(?:y|ies)|labs?)\b/iu;
const HOURS = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:horas?|hours?|hrs?|h)\b/giu;

/**
 * Hours of practical work, only when the guide gives one single figure for
 * them. Two different ones may be two different things: nothing is compared.
 */
export function practiceHours(
  texts: readonly GuideText[],
): { hours: string; text: GuideText; quote: string } | null {
  const found = new Map<string, { text: GuideText; quote: string }>();
  for (const text of texts)
    for (const line of text.text.split(/\n|;|(?<=\D)\.\s/)) {
      if (!PRACTICE.test(line)) continue;
      const hours = [...line.matchAll(HOURS)].map((m) =>
        (m[1] ?? "").replace(",", ".").replace(/\.0+$/, ""),
      );
      // «Teoría 30 h, prácticas 20 h» does not say which one is which.
      if (hours.length !== 1 || !hours[0]) {
        if (hours.length > 1) return null;
        continue;
      }
      if (!found.has(hours[0]))
        found.set(hours[0], { text, quote: line.trim() });
    }
  const [only, ...others] = [...found];
  return only && others.length === 0 ? { hours: only[0], ...only[1] } : null;
}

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
  if (before && after && before.hours !== after.hours)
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
  const languages = (e: EditionFacts) => [...e.languages].sort().join(", ");
  if (
    languages(older) &&
    languages(newer) &&
    languages(older).toLowerCase() !== languages(newer).toLowerCase()
  )
    differences.push({
      kind: "idioma",
      from: languages(older),
      to: languages(newer),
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
