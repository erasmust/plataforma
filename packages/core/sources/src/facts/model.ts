import { z } from "zod";
import { hasEmail, scrubPiiText } from "../extraction/pii.ts";
import { isHostBlocked } from "../url-safety.ts";
import {
  QUESTION_KEYS,
  QUESTIONS,
  type QuestionKey,
  type ScopeKind,
} from "./questions.ts";

/**
 * The shape of a fact and what keeps a bad one out. A fact is one sentence for
 * the student plus its proof. There are two kinds of proof and neither stands
 * in for the other: words copied from a page (`quote`) or a cell of an open
 * data set (`record`). A figure we calculate says so in `estimate`.
 */
export const MAX_QUOTE_LENGTH = 450;
export const MAX_TEXT_LENGTH = 300;
/** Nobody can vouch for a page longer than this without opening it again. */
export const MAX_REVIEW_DAYS = 400;

/** Sites whose terms or owners rule them out as a source. */
export const FORBIDDEN_HOSTS = [
  "erappmus.com",
  "erasmusguru.com",
  "numbeo.com",
  "finn.no",
  "sede.urjc.es",
];

const DAY_MS = 86_400_000;

export const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * When to read again a page that sets no date: universities rewrite theirs in
 * summer. Read in August, it lasts until the next one.
 */
export function defaultReviewDay(checkedOn: string): string {
  const year = Number(addDays(checkedOn, 30).slice(0, 4));
  const summer = `${year}-08-31`;
  return summer > addDays(checkedOn, 30) ? summer : `${year + 1}-08-31`;
}

export const isoDay = z.iso.date("no es una fecha AAAA-MM-DD");
const filled = z.string().trim().min(1, "está vacío");
const httpsUrl = z
  .url({ protocol: /^https$/, error: "no es una dirección https" })
  .refine(
    (url) => !isHostBlocked(url, FORBIDDEN_HOSTS),
    "es un sitio que no usamos como fuente",
  );
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:[-._][a-z0-9]+)*$/, "no es un identificador válido");

export const scopeId = z
  .string()
  .regex(
    /^(?:eu|country:[A-Z]{2}|city:[a-z0-9-]+|(?:university|origin):[a-z0-9.-]+\.[a-z]{2,}|origin:[A-Z]{2})$/,
    "no es un ámbito válido",
  );
const course = z
  .string()
  .regex(/^\d{4}-\d{2}$/, "no es un curso AAAA-AA")
  .refine(
    (value) => (Number(value.slice(0, 4)) + 1) % 100 === Number(value.slice(5)),
    "no es un curso AAAA-AA",
  );
const countryCode = z.string().regex(/^[A-Z]{2}$/, "no es un código de país");

const language = z
  .string()
  .regex(/^[a-z]{2}$/, "no es un idioma de dos letras");

/**
 * Whatever we write ourselves, by language: `{ "es": "…" }`. Quotes are not
 * here: they stay in the language of their page.
 */
const localized = (max: number, tooLong?: string) =>
  z
    .record(language, filled.max(max, tooLong))
    .refine((texts) => Object.keys(texts).length > 0, "está vacío");

const quoteSchema = z.strictObject({
  kind: z.literal("quote"),
  /** Literal, in the language of the page. */
  quote: filled.max(
    MAX_QUOTE_LENGTH,
    `la cita pasa de ${MAX_QUOTE_LENGTH} caracteres`,
  ),
  lang: language,
  url: httpsUrl,
  title: filled.max(200),
  checkedOn: isoDay,
  /** Last day it can be shown without reading the page again. */
  reviewBy: isoDay,
});

const recordSchema = z.strictObject({
  kind: z.literal("record"),
  /** Id in datasets.json, which holds version, licence and attribution. */
  dataset: slug,
  /** Row or cell, precise enough to find it again: «station=16140;month=01». */
  locator: filled.max(200),
  /** The value as the data set gives it, before any rounding. */
  raw: filled.max(200),
});

export const factSchema = z.strictObject({
  id: slug,
  question: z.enum(QUESTION_KEYS as [QuestionKey, ...QuestionKey[]]),
  text: localized(
    MAX_TEXT_LENGTH,
    `el texto pasa de ${MAX_TEXT_LENGTH} caracteres`,
  ),
  value: z
    .strictObject({
      min: z.number().nonnegative(),
      /** Same as `min` for one figure, null when the source gives no ceiling. */
      max: z.number().nonnegative().nullable(),
      /** ISO 4217, or null when it does not count money. */
      currency: z
        .string()
        .regex(/^[A-Z]{3}$/, "no es una moneda")
        .nullable(),
      /** What it is counted by: «month», «once», «rents», «°C». */
      per: filled.max(40),
    })
    .refine((v) => v.max === null || v.max >= v.min, "el máximo es menor")
    .optional(),
  date: z
    .strictObject({ from: isoDay.optional(), to: isoDay.optional() })
    .refine((d) => d.from || d.to, "no tiene ninguna fecha")
    .refine((d) => !d.from || !d.to || d.to >= d.from, "acaba antes de empezar")
    .optional(),
  /** Without a course or a semester, it holds for any. */
  course: course.optional(),
  semester: z.enum(["S1", "S2"]).optional(),
  audience: z.enum(["any", "eu", "non_eu"]),
  /** Who it is for, in our words. Facts of an origin always say it. */
  audienceNote: localized(200).optional(),
  /** What it speaks of when a question has several: «Residencia Fantoft». */
  about: localized(100).optional(),
  /** Only for these destination countries: a grant group, part of Europe. */
  countries: z.array(countryCode).min(1).optional(),
  notes: localized(300).optional(),
  /** Present when the figure is our calculation and not one that is published. */
  estimate: z
    .strictObject({
      method: localized(400),
      year: z.number().int().min(2000).max(2100),
    })
    .optional(),
  evidence: z
    .array(z.discriminatedUnion("kind", [quoteSchema, recordSchema]))
    .min(1, "no tiene ninguna prueba")
    .max(8),
});

/** Looked for and not found: kept so that nobody looks twice in the same place. */
const uncheckedSchema = z.strictObject({
  question: z.enum(QUESTION_KEYS as [QuestionKey, ...QuestionKey[]]),
  asked: localized(300),
  lookedAt: localized(600),
});

export const factFileSchema = z.strictObject({
  scope: scopeId,
  facts: z.array(factSchema),
  unchecked: z.array(uncheckedSchema),
});

export const datasetSchema = z.strictObject({
  name: filled.max(200),
  publisher: filled.max(200),
  version: filled.max(100),
  url: httpsUrl,
  retrievedOn: isoDay,
  reviewBy: isoDay,
  license: filled.max(100),
  licenseUrl: httpsUrl,
  /** The exact words the licence asks for. They have to reach the screen. */
  attribution: filled.max(400),
});

export const placeSchema = z.strictObject({
  name: localized(100),
  /** The next wider scope. Absent only in `eu` and in the home countries. */
  parent: scopeId.optional(),
  /** Other hosts of the same university, when its own is not the only one. */
  sites: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).optional(),
});

export type Fact = z.infer<typeof factSchema>;
export type FactFile = z.infer<typeof factFileSchema>;
export type Dataset = z.infer<typeof datasetSchema>;
export type Place = z.infer<typeof placeSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type Localized = Record<string, string>;

export type FactBase = {
  places: Record<string, Place>;
  datasets: Record<string, Dataset>;
  files: FactFile[];
};

const days = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / DAY_MS;

function dateProblems(
  read: string,
  reviewBy: string,
  today: string,
  allowExpired: boolean,
): string[] {
  const found: string[] = [];
  if (read > today) found.push("la fecha de consulta es futura");
  if (reviewBy <= read) found.push("caduca antes de consultarse");
  else if (days(read, reviewBy) > MAX_REVIEW_DAYS)
    found.push(`se revisa más de ${MAX_REVIEW_DAYS} días después`);
  if (!allowExpired && reviewBy < today) found.push("está caducado");
  return found;
}

/**
 * Every figure a text may be read as giving. «1.200,50», «1 200.50» and
 * «1200,5» are the same one, and «1.200» may be a thousand or a decimal.
 */
function figuresIn(text: string): Set<number> {
  const found = new Set<number>();
  const read = (figure: string) => {
    found.add(Number(figure.replace(/\D/g, "")));
    const decimal = /^(.*\d)[.,'’](\d{1,3})$/.exec(figure);
    if (decimal?.[1])
      found.add(Number(`${decimal[1].replace(/\D/g, "")}.${decimal[2]}`));
  };
  for (const [match] of text.matchAll(/\d+(?:[.,'’]\d+)*/g)) read(match);
  for (const [match] of text.matchAll(
    /\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?!\d)/g,
  ))
    read(match);
  return found;
}

function personalDataProblem(text: string): string | null {
  if (hasEmail(text)) return "lleva un correo";
  if (scrubPiiText(text).breakdown.phones > 0) return "lleva un teléfono";
  return null;
}

/** What the shape alone cannot say. `today` is the day of the check. */
export function factProblems(
  fact: Fact,
  scope: string,
  datasets: Record<string, Dataset>,
  today: string,
  options: { allowExpired?: boolean } = {},
): string[] {
  const found: string[] = [];
  const spec = QUESTIONS[fact.question];
  for (const [field, text] of [
    ["el texto", fact.text],
    ["la nota", fact.notes],
    ["el destinatario", fact.audienceNote],
    ["el método", fact.estimate?.method],
    ...fact.evidence.map((item) => [
      "la prueba",
      item.kind === "quote" ? `${item.quote}\n${item.title}` : item.raw,
    ]),
  ] as [string, string | Localized | undefined][]) {
    const words = typeof text === "object" ? Object.values(text) : [text ?? ""];
    const problem = personalDataProblem(words.join("\n"));
    if (problem) found.push(`${field} ${problem}`);
  }

  for (const item of fact.evidence) {
    if (item.kind === "quote")
      found.push(
        ...dateProblems(
          item.checkedOn,
          item.reviewBy,
          today,
          options.allowExpired ?? false,
        ),
      );
    else if (!Object.hasOwn(datasets, item.dataset))
      found.push(`el conjunto ${item.dataset} no está en datasets.json`);
  }

  if (fact.countries && scope !== "eu" && !scope.startsWith("origin:"))
    found.push("solo la UE y los orígenes distinguen países");

  if (scope.startsWith("origin:") && !fact.audienceNote)
    found.push("un dato de origen tiene que decir para quién es");

  if (fact.estimate) {
    if (!scope.startsWith("country:"))
      found.push("una estimación solo vale para un país");
    if (spec.topic !== "cost") found.push("solo se estiman costes");
    if (!fact.value) found.push("una estimación necesita su cifra");
  } else if (fact.value) {
    // A published figure has to be in the proof. An estimate comes from it,
    // and a count such as «one month's rent» can be written in words.
    const proof = fact.evidence.flatMap((item) =>
      item.kind === "record"
        ? [item.raw]
        : fact.value?.currency
          ? [item.quote]
          : [],
    );
    const figures = figuresIn(proof.join("\n"));
    if (proof.length)
      for (const figure of new Set([fact.value.min, fact.value.max]))
        if (figure !== null && !figures.has(figure))
          found.push(`la cifra ${figure} no aparece en la prueba`);
  }
  return found;
}

const shapeProblems = (error: z.ZodError) =>
  error.issues.map(
    (issue) =>
      `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
  );

export type ParsedFact = { fact: Fact } | { problems: string[] };

/** One fact, whole or refused: nothing is repaired on the way in. */
export function parseFact(
  input: unknown,
  scope: string,
  datasets: Record<string, Dataset>,
  today: string,
): ParsedFact {
  const parsed = factSchema.safeParse(input);
  if (!parsed.success) return { problems: shapeProblems(parsed.error) };
  const problems = factProblems(parsed.data, scope, datasets, today);
  return problems.length ? { problems } : { fact: parsed.data };
}

const PARENT_KINDS: Record<string, readonly string[]> = {
  eu: [],
  home: [],
  origin: ["home"],
  country: ["eu"],
  city: ["country"],
  university: ["city"],
};

function placeProblems(base: FactBase): string[] {
  const found: string[] = [];
  for (const [id, place] of Object.entries(base.places)) {
    const parsed = placeSchema.safeParse(place);
    if (!scopeId.safeParse(id).success) found.push(`${id}: ámbito no válido`);
    if (!parsed.success) {
      found.push(...shapeProblems(parsed.error).map((p) => `${id}: ${p}`));
      continue;
    }
    const allowed = PARENT_KINDS[scopeKind(id)] ?? [];
    if (!allowed.length && place.parent)
      found.push(`${id}: no puede colgar de otro ámbito`);
    else if (
      allowed.length &&
      (!place.parent ||
        !allowed.includes(scopeKind(place.parent)) ||
        !Object.hasOwn(base.places, place.parent))
    )
      found.push(`${id}: tiene que colgar de ${allowed.join(" o ")}`);
  }
  return found;
}

export const scopeKind = (scope: string): ScopeKind =>
  /^origin:[A-Z]{2}$/.test(scope)
    ? "home"
    : (scope.split(":", 1)[0] as ScopeKind);

/**
 * Everything wrong with the stored facts; empty when they can be shown. An
 * expired fact is not a problem here: it stops being shown by itself, and a
 * repository that turns red with the calendar would block unrelated work. The
 * importer is the one that refuses it.
 */
export function factBaseProblems(base: FactBase, today: string): string[] {
  const found = placeProblems(base);
  for (const [id, dataset] of Object.entries(base.datasets)) {
    const parsed = datasetSchema.safeParse(dataset);
    const problems = parsed.success
      ? dateProblems(dataset.retrievedOn, dataset.reviewBy, today, true)
      : shapeProblems(parsed.error);
    found.push(...problems.map((p) => `${id}: ${p}`));
  }
  const ids = new Set<string>();
  for (const file of base.files) {
    const where = file.scope;
    const parsed = factFileSchema.safeParse(file);
    if (!parsed.success) {
      found.push(...shapeProblems(parsed.error).map((p) => `${where}: ${p}`));
      continue;
    }
    if (!Object.hasOwn(base.places, where))
      found.push(`${where}: no está en places.json`);
    for (const fact of parsed.data.facts) {
      if (ids.has(fact.id)) found.push(`${where} · ${fact.id}: id repetido`);
      ids.add(fact.id);
      found.push(
        ...factProblems(fact, where, base.datasets, today, {
          allowExpired: true,
        }).map((p) => `${where} · ${fact.id}: ${p}`),
      );
    }
    for (const gap of parsed.data.unchecked) {
      const problem = personalDataProblem(
        [gap.asked, gap.lookedAt].flatMap(Object.values).join("\n"),
      );
      if (problem) found.push(`${where} · ${gap.question}: ${problem}`);
    }
  }
  return found;
}
