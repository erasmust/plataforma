import {
  addDays,
  allFiles,
  type Dataset,
  datasetSchema,
  defaultReviewDay,
  type Fact,
  type FactBase,
  type FactFile,
  gapProblems,
  MAX_REVIEW_DAYS,
  parseFact,
} from "./model.ts";
import {
  QUESTION_KEYS,
  type QuestionKey,
  questionSpec,
  TOPICS,
  type Topic,
} from "./questions.ts";

/**
 * Turns the research format (in Spanish, one file per scope, see
 * CONTRIBUTING.md) into stored facts. What does not comply is refused with its
 * reason and never repaired: a guess here would reach a student as a fact.
 */
export type ImportResult = {
  base: FactBase;
  added: string[];
  replaced: string[];
  unchanged: string[];
  refused: { scope: string; id: string; problems: string[] }[];
};

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Research files write «nothing» as null or as an empty text. */
const given = (value: unknown) =>
  value === null || value === "" ? undefined : value;
const textOf = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/**
 * Research is written in Spanish. A text in other languages comes by language:
 * `{ "es": "…", "en": "…" }`.
 */
const localizedOf = (value: unknown) =>
  typeof value === "string" && value.trim()
    ? { es: value.trim() }
    : given(value);

const plain = (value: unknown) =>
  textOf(value)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const TOPIC_NAMES = new Map<string, Topic>([
  ...(Object.entries(TOPICS) as [Topic, string][]).flatMap(
    ([topic, label]): [string, Topic][] => [
      [plain(topic), topic],
      [plain(label), topic],
    ],
  ),
]);

function scopeOf(value: unknown): string {
  const [kind = "", ...rest] = textOf(value).split(":");
  const name = rest.join(":");
  const kinds: Record<string, string> = {
    ue: "eu",
    pais: "country",
    region: "region",
    ciudad: "city",
    universidad: "university",
    origen: "origin",
  };
  const known = kinds[kind] ?? kind;
  return name ? `${known}:${name}` : known;
}

function questionOf(tema: unknown, pregunta: unknown): QuestionKey | string {
  const topic = TOPIC_NAMES.get(plain(tema));
  if (!topic) return `tema desconocido «${textOf(tema)}»`;
  const asked = plain(pregunta);
  const options = QUESTION_KEYS.filter(
    (key) => questionSpec(key).topic === topic,
  );
  return (
    options.find(
      (key) => plain(key) === asked || plain(questionSpec(key).label) === asked,
    ) ??
    `pregunta desconocida «${textOf(pregunta)}»; en ese tema valen: ${options.join(", ")}`
  );
}
const isQuestion = (value: string): value is QuestionKey =>
  (QUESTION_KEYS as string[]).includes(value);

/** «2026/27», «2026-2027» and «2026-27» are the same course. */
function courseOf(value: unknown): unknown {
  const match = /^(\d{4})\s*[-/–]\s*(?:\d{2})?(\d{2})$/.exec(textOf(value));
  return match ? `${match[1]}-${match[2]}` : given(value);
}

/** The course that some words name: «1991-2020» is not one. */
const courseIn = (words: string) =>
  [...words.matchAll(/\b(\d{4})\s*[-/–]\s*(\d{4}|\d{2})\b(?![-/])/g)].find(
    ([, start, end = ""]) =>
      (Number(start) + 1) % 100 === Number(end.slice(-2)),
  )?.[0];

/** The date it was given, or the summer in which its course ends. */
function reviewDay(
  vigencia: unknown,
  course: unknown,
  checkedOn: unknown,
): unknown {
  if (/^\d{4}-\d{2}-\d{2}$/.test(textOf(vigencia))) return textOf(vigencia);
  const checked = textOf(checkedOn);
  if (Number.isNaN(Date.parse(checked))) return undefined;
  const start = /^(\d{4})-\d{2}$/.exec(textOf(course))?.[1];
  const summer = start && `${Number(start) + 1}-08-31`;
  // The page of a past course is still the last one published: it is shown as
  // of another course and read again when any other page would be.
  if (!summer || summer <= checked) return defaultReviewDay(checked);
  const limit = addDays(checked, MAX_REVIEW_DAYS);
  return [summer, limit].sort()[0];
}

const PERIODS: Record<string, string> = {
  dia: "day",
  mes: "month",
  semestre: "term",
  curso: "year",
  ano: "year",
  semana: "week",
  viaje: "trip",
  comida: "meal",
  "una vez": "once",
  "pago unico": "once",
  mensualidades: "rents",
};

const FRESHNESS: Record<string, Fact["freshness"]> = {
  vigente: "current",
  "sin fecha": "undated",
  desfasada: "outdated",
};
const CERTAINTY: Record<string, Fact["certainty"]> = {
  concedida: "granted",
  anunciada: "announced",
  orientativa: "indicative",
};
/** Prices and rules of more than a year before are not taken as today's. */
const CURRENT_DAYS = 365;

/**
 * «actualidad» when the research says it. Otherwise it is read from what it
 * says of its dates, and what says nothing has no date: never the reverse.
 */
function freshnessOf(raw: Raw, course: unknown, checkedOn: string): unknown {
  if (given(raw.actualidad) !== undefined)
    return FRESHNESS[plain(raw.actualidad)] ?? raw.actualidad;
  const vigencia = plain(raw.vigencia);
  if (/\bdesfasad[oa]\b/.test(vigencia)) return "outdated";
  if (course) return "current";
  const fecha = isRaw(raw.fecha) ? raw.fecha : {};
  // An ISO day in «vigencia» is when to read it again, not when it was written.
  const words = /^\d{4}-\d{2}-\d{2}$/.test(textOf(raw.vigencia))
    ? ""
    : textOf(raw.vigencia);
  const latest = [
    textOf(fecha.hasta) || textOf(fecha.desde),
    ...[...words.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)].map(
      ([, day, month, year]) => `${year}-${month}-${day}`,
    ),
    ...[...words.matchAll(/(?<![/\d])20\d{2}\b/g)].map(
      ([year]) => `${year}-12-31`,
    ),
  ]
    .filter((day) => !Number.isNaN(Date.parse(day)))
    .sort()
    .at(-1);
  if (!latest || Number.isNaN(Date.parse(checkedOn))) return "undated";
  return latest < addDays(checkedOn, -CURRENT_DAYS) ? "outdated" : "current";
}

const BILLS: Record<string, Fact["bills"]> = {
  incluidos: "included",
  aparte: "apart",
};

function audienceOf(value: unknown): Fact["audience"] {
  const text = ` ${plain(value)} `;
  const outside =
    / (?:no (?:ue|comunitari[oa]s?|europe[oa]s?|eee)|non eu|non_eu|extracomunitari[oa]s?|fuera de la ue) /;
  const nonEu = outside.test(text);
  const eu = / (?:ue|eu|eee|comunitari[oa]s?) /.test(
    text.replace(new RegExp(outside, "g"), " "),
  );
  return nonEu === eu ? "any" : nonEu ? "non_eu" : "eu";
}

function without(value: Raw): Raw {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  );
}

const DATASET_FIELDS = {
  name: "conjunto",
  publisher: "editor",
  version: "version",
  url: "url",
  retrievedOn: "descargado",
  reviewBy: "vigencia",
  license: "licencia",
  licenseUrl: "licencia_url",
  attribution: "atribucion",
  changes: "cambios",
} as const;

function datasetOf(record: Raw): { id: string; dataset: unknown } {
  return {
    id: plain(`${textOf(record.conjunto)} ${textOf(record.version)}`).replace(
      / /g,
      "-",
    ),
    dataset: without(
      Object.fromEntries(
        Object.entries(DATASET_FIELDS).map(([field, name]) => [
          field,
          field === "changes" ? localizedOf(record[name]) : given(record[name]),
        ]),
      ),
    ),
  };
}

/** A proof can be on the fact itself or, when there are several, in «pruebas». */
function proofsOf(raw: Raw): Raw[] {
  if (Array.isArray(raw.pruebas)) return raw.pruebas.filter(isRaw);
  if (isRaw(raw.registro)) return [{ registro: raw.registro }];
  const quotes = Array.isArray(raw.cita) ? raw.cita : [raw.cita];
  return quotes.map((cita) => ({ ...raw, cita }));
}

function convertFact(
  raw: Raw,
  datasets: Record<string, Dataset>,
): { input: Raw; problems: string[]; datasets: Record<string, Dataset> } {
  const problems: string[] = [];
  const found: Record<string, Dataset> = {};
  // Asked in free words, «clave» files it and the words say what it is about.
  const question = questionOf(raw.tema, raw.clave ?? raw.pregunta);
  if (!isQuestion(question)) problems.push(question);

  const fecha = isRaw(raw.fecha) ? raw.fecha : {};
  const course = courseOf(
    given(fecha.curso) ?? given(raw.curso) ?? courseIn(textOf(raw.vigencia)),
  );
  const proofs = proofsOf(raw);
  const evidence = proofs.map((proof) => {
    if (isRaw(proof.registro)) {
      const { id, dataset } = datasetOf(proof.registro);
      const parsed = datasetSchema.safeParse(dataset);
      if (parsed.success) {
        const known = datasets[id];
        if (known && JSON.stringify(known) !== JSON.stringify(parsed.data))
          problems.push(
            `el conjunto ${id} ya consta con otros datos: cambia su versión o corrige datasets.json`,
          );
        found[id] = parsed.data;
      } else
        problems.push(
          ...parsed.error.issues.map((issue) => {
            const field = String(issue.path[0]) as keyof typeof DATASET_FIELDS;
            return `registro.${DATASET_FIELDS[field] ?? field}: ${issue.message}`;
          }),
        );
      return {
        kind: "record",
        dataset: id,
        locator: given(proof.registro.fila),
        raw:
          typeof proof.registro.dato === "number"
            ? String(proof.registro.dato)
            : given(proof.registro.dato),
      };
    }
    return {
      kind: "quote",
      quote: textOf(proof.cita),
      lang: given(proof.idioma),
      title: given(proof.titulo),
      checkedOn: given(proof.consultado),
      reviewBy: reviewDay(
        proof.vigencia ?? raw.vigencia,
        course,
        proof.consultado,
      ),
      url: given(proof.url),
    };
  });

  const value = isRaw(raw.valor)
    ? {
        min: raw.valor.min,
        max: raw.valor.max ?? null,
        currency: given(raw.valor.moneda) ?? null,
        per: PERIODS[plain(raw.valor.periodo)] ?? given(raw.valor.periodo),
      }
    : given(raw.valor);
  const date = without({ from: given(fecha.desde), to: given(fecha.hasta) });
  const estimate = isRaw(raw.estimacion)
    ? { method: localizedOf(raw.estimacion.metodo), year: raw.estimacion.ano }
    : given(raw.estimacion);

  const conversion = isRaw(raw.reparto)
    ? {
        min: raw.reparto.min,
        max: raw.reparto.max ?? null,
        per: PERIODS[plain(raw.reparto.periodo)] ?? given(raw.reparto.periodo),
        divisor: raw.reparto.entre,
        assumption: localizedOf(raw.reparto.supuesto),
      }
    : given(raw.reparto);
  const checkedOn =
    proofs
      .map((proof) => textOf(proof.consultado))
      .sort()
      .at(-1) ?? "";
  const certainty = given(raw.certeza);
  const bills = given(raw.gastos);

  return {
    problems,
    datasets: found,
    input: without({
      id: raw.id,
      question,
      text: localizedOf(raw.texto),
      value,
      date: Object.keys(date).length ? date : undefined,
      freshness: freshnessOf(raw, course, checkedOn),
      certainty: certainty && (CERTAINTY[plain(certainty)] ?? certainty),
      course,
      semester: given(raw.semestre),
      audience: audienceOf(
        isRaw(raw.para_quien) ? raw.para_quien.es : raw.para_quien,
      ),
      audienceNote: localizedOf(raw.para_quien),
      about: localizedOf(
        given(raw.sobre) ?? (raw.clave ? raw.pregunta : undefined),
      ),
      countries: given(raw.paises),
      notes: localizedOf(raw.notas),
      bills: bills && (BILLS[plain(bills)] ?? bills),
      conversion,
      standsInFor: given(raw.sirve_a),
      disagreesWith: given(raw.contradice),
      estimate,
      evidence,
    }),
  };
}

const KNOWN_FIELDS = new Set([
  ..."id tema pregunta texto valor fecha curso semestre cita idioma url".split(
    " ",
  ),
  ..."titulo consultado vigencia para_quien notas sobre paises".split(" "),
  ..."estimacion registro pruebas clave actualidad gastos".split(" "),
  ..."reparto sirve_a contradice certeza".split(" "),
]);

export function importResearch(
  input: unknown,
  base: FactBase,
  today: string,
): ImportResult {
  const result: ImportResult = {
    base,
    added: [],
    replaced: [],
    unchanged: [],
    refused: [],
  };
  const raw = isRaw(input) ? input : {};
  const scope = scopeOf(raw.ambito);
  const refuse = (id: string, problems: string[]) =>
    result.refused.push({ scope, id, problems });
  if (!Array.isArray(raw.datos)) {
    refuse("archivo", ["no tiene la lista «datos»"]);
    return result;
  }
  if (!Object.hasOwn(base.places, scope)) {
    refuse("archivo", [
      `el ámbito «${textOf(raw.ambito)}» no está en places.json: añádelo antes`,
    ]);
    return result;
  }

  const datasets = { ...base.datasets };
  const previous = base.files.find((file) => file.scope === scope);
  const elsewhere = new Set(
    allFiles(base)
      .filter((file) => file !== previous)
      .flatMap((file) => file.facts.map((fact) => fact.id)),
  );
  const facts = new Map(previous?.facts.map((fact) => [fact.id, fact]));
  const seen = new Set<string>();
  for (const [index, item] of raw.datos.entries()) {
    const id = (isRaw(item) && textOf(item.id)) || `n.º ${index + 1}`;
    if (!isRaw(item)) {
      refuse(id, ["no es un dato"]);
      continue;
    }
    const converted = convertFact(item, datasets);
    const known = { ...datasets, ...converted.datasets };
    const parsed = parseFact(converted.input, scope, known, today);
    const problems = [
      ...Object.keys(item)
        .filter((field) => !KNOWN_FIELDS.has(field))
        .map((field) => `campo desconocido «${field}»`),
      ...converted.problems,
      ...("problems" in parsed
        ? parsed.problems.filter(
            (problem) =>
              !converted.problems.length || !problem.startsWith("question"),
          )
        : []),
    ];
    if (seen.has(id)) problems.push("id repetido en el archivo");
    if (elsewhere.has(id)) problems.push("ese id ya existe en otro ámbito");
    seen.add(id);
    if (problems.length || "problems" in parsed) {
      refuse(id, problems);
      continue;
    }
    const { fact } = parsed;
    const before = facts.get(fact.id);
    if (!before) result.added.push(fact.id);
    else if (JSON.stringify(before) === JSON.stringify(fact))
      result.unchanged.push(fact.id);
    else result.replaced.push(fact.id);
    facts.set(fact.id, fact);
    Object.assign(datasets, converted.datasets);
  }

  const unchecked = new Map(
    previous?.unchecked.map((gap) => [
      `${gap.question} ${JSON.stringify(gap.asked)}`,
      gap,
    ]),
  );
  const gaps = Array.isArray(raw.sin_comprobar) ? raw.sin_comprobar : [];
  for (const [index, gap] of gaps.entries()) {
    const id = `sin comprobar n.º ${index + 1}`;
    if (!isRaw(gap)) {
      refuse(id, ["no es un hueco"]);
      continue;
    }
    const asked = textOf(gap.pregunta);
    const topic = TOPIC_NAMES.get(plain(gap.tema));
    // A gap is asked in free words: «clave» files it under its question.
    const question = questionOf(gap.tema, gap.clave ?? gap.pregunta);
    const lookedAt = Array.isArray(gap.donde_se_miro)
      ? gap.donde_se_miro.join("; ")
      : textOf(gap.donde_se_miro);
    if (!topic || !isQuestion(question)) refuse(id, [question]);
    else if (!lookedAt) refuse(id, ["no dice dónde se miró"]);
    else {
      const stored = {
        question,
        asked: { es: asked },
        lookedAt: { es: lookedAt },
        ...(given(gap.bloqueada) !== undefined && {
          blockedUrl: textOf(gap.bloqueada),
        }),
      };
      const problems = gapProblems(stored);
      if (problems.length) {
        refuse(id, problems);
        continue;
      }
      unchecked.set(`${question} ${JSON.stringify(stored.asked)}`, stored);
    }
  }

  const file: FactFile = {
    scope,
    facts: [...facts.values()],
    unchecked: [...unchecked.values()],
  };
  result.base = {
    ...base,
    datasets,
    files: [...base.files.filter((other) => other !== previous), file],
  };
  return result;
}

/** `ciudad-bolonia` for `city:bolonia`: colons are not welcome in file names. */
export const fileNameOf = (scope: string) => `${scope.replace(":", "-")}.json`;

/** Apart from the rest: it carries the licence of the survey it comes from. */
export const COUNTRY_COSTS_FILE = "country-costs.json";

/** The list of files that the bundler can follow. Written by the importer. */
export function indexSource(files: readonly string[]): string {
  const costs = files.includes(COUNTRY_COSTS_FILE);
  const sorted = files.filter((file) => file !== COUNTRY_COSTS_FILE).sort();
  return [
    "// Written by `pnpm facts:import`. Do not edit by hand.",
    "// biome-ignore-all assist/source/organizeImports: written by a command",
    "// biome-ignore-all format: written by a command",
    'import type { FactBase } from "../model.ts";',
    'import datasets from "./datasets.json" with { type: "json" };',
    ...(costs
      ? [
          `import countryCosts from "./${COUNTRY_COSTS_FILE}" with { type: "json" };`,
        ]
      : []),
    'import places from "./places.json" with { type: "json" };',
    ...sorted.map(
      (file, i) => `import f${i} from "./${file}" with { type: "json" };`,
    ),
    "",
    "/** Checked against its schema by `facts.test.ts`, not on every read. */",
    "export const FACT_BASE = {",
    "  places,",
    "  datasets,",
    `  files: [${sorted.map((_, i) => `f${i}`).join(", ")}],`,
    `  adapted: [${costs ? "countryCosts" : ""}],`,
    "} as unknown as FactBase;",
    "",
  ].join("\n");
}
