import { snapshotContext, stateText } from "./proposal-pdf-facts.ts";
import { COUNTRY_NAMES, LANGUAGE_NAMES } from "./proposal-pdf-names.ts";
import {
  markFor,
  type ShownText,
  shownText,
  shownUrl,
} from "./proposal-pdf-shown.ts";
import { proposalState, proposalTotal } from "./proposal-state.ts";
import type {
  MobilityPeriod,
  ProposalBlockItem,
  ProposalBlockStatus,
  ProposalSnapshot,
} from "./proposal-types.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
} from "./proposal-types.ts";

/**
 * Text of the PDF of snapshots saved since `schemaVersion` 3: dates of Madrid,
 * periods, countries and rules in words, and the identifiers together at the
 * end. Older snapshots keep the layout they were saved with (MA-05).
 *
 * Month names are written here, and not taken from `Intl`, so the bytes do not
 * depend on the punctuation of an ICU version.
 */
export type PdfParagraph = {
  text: string;
  bold?: boolean;
  size: number;
  indent?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  ruleBelow?: boolean;
  /** In the same page as the next one, when both fit in a page. */
  keepWithNext?: boolean;
};

/**
 * Work of the largest PDF that the web makes: the characters it reads and
 * writes, with a fixed amount for each line. See ARQUITECTURA (I2-10).
 */
const MAX_WORK = 600_000;
const LINE_WORK = 80;

export class ProposalPdfTooLargeError extends Error {}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

const madridParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function words(year: string, month: string, day: string): string {
  return `${Number(day)} de ${MONTHS[Number(month) - 1]} de ${year}`;
}

const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * "2 de diciembre de 2026" in Madrid, only for a day of the calendar or an
 * instant with its zone. The dates of a source are free text: "2026" or a time
 * without a zone stay as written, without adding a day that nobody gave.
 */
export function pdfDate(value: string, withTime = false): string {
  const [day = "", time] = value.split("T");
  const midnight = new Date(`${day}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== day
  )
    return value;
  if (time === undefined) {
    const [year = "", month = "", dayOfMonth = ""] = day.split("-");
    return words(year, month, dayOfMonth);
  }
  const date = new Date(value);
  if (!INSTANT.test(value) || Number.isNaN(date.getTime())) return value;
  const parts = new Map(
    madridParts.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? "";
  const text = words(get("year"), get("month"), get("day"));
  return withTime
    ? `${text} a las ${get("hour")}:${get("minute")} (hora de Madrid)`
    : text;
}

/** "consultada el 2 de julio de 2026", or "consultada: 2026" as it is. */
function dated(action: string, value: string): string {
  const text = pdfDate(value);
  return text === value ? `${action}: ${value}` : `${action} el ${text}`;
}

const PERIOD: Record<MobilityPeriod, string> = {
  S1: "Primer semestre",
  S2: "Segundo semestre",
  anual: "Curso completo",
  desconocido: "Periodo sin confirmar",
};

const STATUS: Record<ProposalBlockStatus, string> = {
  recomendada: "Recomendada",
  condicional: "Condicional",
  sin_evaluar: "Sin evaluar",
};

const RULE: Record<string, string> = {
  block_credits: "Créditos por equivalencia",
  minimum_load: "Carga mínima",
  period: "Periodo",
  language: "Idioma",
  course_category: "Tipo de asignatura",
};

const FIELD: Record<string, string> = {
  code: "Código",
  title: "Título",
  credits: "Créditos",
  period: "Periodo",
  languages: "Idiomas",
  contents: "Contenidos",
  learningOutcomes: "Resultados de aprendizaje",
};

const nameIn = (names: Readonly<Record<string, string>>, code: string) =>
  Object.hasOwn(names, code) ? names[code] : undefined;

const countryName = (value: string) => nameIn(COUNTRY_NAMES, value) ?? value;

const languageName = (value: string) =>
  nameIn(LANGUAGE_NAMES, value.toLowerCase()) ?? value.toLowerCase();

const yearText = (value: string) => value.replace(/^(\d{4})-(\d{2})$/, "$1/$2");

/** Exact decimal string with a comma, never through a float. */
const creditsText = (value: string) => value.replace(".", ",");

const joined = (parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

const CREDIT_SCALE = 10_000n;

/** "9 ECTS + 7,5 CFU": the exact total of each credit system. */
function creditTotals(
  items: readonly ProposalBlockItem[],
): Map<string, string> {
  const totals = new Map<string, bigint>();
  for (const { creditsValue, creditsSystem } of items) {
    const [whole = "0", part = ""] = creditsValue.split(".");
    totals.set(
      creditsSystem,
      (totals.get(creditsSystem) ?? 0n) +
        BigInt(whole) * CREDIT_SCALE +
        BigInt(part.padEnd(4, "0").slice(0, 4)),
    );
  }
  return new Map(
    [...totals].map(([system, total]) => {
      const part = String(total % CREDIT_SCALE).padStart(4, "0");
      return [system, `${total / CREDIT_SCALE}.${part}`.replace(/\.?0+$/, "")];
    }),
  );
}

/**
 * Every field of the snapshot goes through `plain`, `code`, `url` or
 * `writeQuote`, that say how it is shown; the rest are words of this file.
 */
export function readableProposal(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): { title: string; mark: string; paragraphs: PdfParagraph[] } {
  const mark = markFor(JSON.stringify(snapshot));
  const paragraphs: PdfParagraph[] = [];
  let work = 0;
  let anyHidden = false;
  let anyChanged = false;
  const spend = (amount: number) => {
    work += amount;
    if (work > MAX_WORK) throw new ProposalPdfTooLargeError();
  };
  const show = (source: string, shown: ShownText): string => {
    spend(source.length);
    if (shown.hidden) anyHidden = true;
    return shown.text;
  };
  const plain = (text: string) => {
    const shown = shownText(text, mark);
    if (shown.unseen || shown.replaced) anyChanged = true;
    return show(text, shown);
  };
  const code = (text: string) =>
    show(text, shownText(text, mark, { exact: true }));
  const url = (text: string) => show(text, shownUrl(text, mark));

  const write = (text: string, options: Omit<PdfParagraph, "text">) => {
    spend(text.length + LINE_WORK * text.split("\n").length);
    paragraphs.push({ text, ...options });
  };
  /**
   * A quote is never altered in silence: what changes is said beside it. Its
   * source is always the next paragraph.
   */
  const writeQuote = (
    quote: string,
    place: Omit<PdfParagraph, "text">,
    before = "",
  ) => {
    const options = { ...place, keepWithNext: true };
    const shown = shownText(quote, mark, { lines: true });
    const { hidden, unseen, replaced } = shown;
    write(`${before}«${show(quote, shown)}»`, options);
    const changes = [
      hidden
        ? `Donde pone ${mark}, la cita tiene ${hidden === 1 ? "un carácter" : `${hidden} caracteres en total`} que el PDF no puede mostrar.`
        : null,
      unseen
        ? `La cita tiene ${unseen === 1 ? "un carácter invisible que no se ha copiado" : `${unseen} caracteres invisibles que no se han copiado`}.`
        : null,
      replaced ? "Algún carácter se muestra con otro equivalente." : null,
    ].filter(Boolean);
    if (changes.length > 0)
      write(`${changes.join(" ")} Léela tal cual en su fuente.`, options);
  };
  const heading = (text: string) =>
    write(text, {
      bold: true,
      size: 12,
      spaceBefore: 10,
      spaceAfter: 4,
      keepWithNext: true,
    });

  write(
    `${PROPOSAL_UNOFFICIAL_MARK} — Propuesta académica orientativa (Versión ${versionNumber})`,
    { bold: true, size: 15, spaceAfter: 4 },
  );
  write(PROPOSAL_RECOMMENDATION_NOTICE, {
    bold: true,
    size: 11,
    spaceAfter: 8,
    ruleBelow: true,
  });

  const title = plain(snapshot.title);
  write(title, { bold: true, size: 13, spaceBefore: 8 });
  write(
    joined([
      snapshot.academicYear
        ? `Curso ${code(yearText(snapshot.academicYear))}`
        : "Curso sin indicar",
      PERIOD[snapshot.period],
      `Guardada el ${pdfDate(snapshot.savedAt, true)}`,
    ]),
    { size: 9.5, spaceAfter: 6 },
  );

  // Without spending: a version saved when the PDF did not say this has to
  // fit all the same. The degree and the courses left out do spend.
  const say = (text: string, options: Omit<PdfParagraph, "text">) =>
    paragraphs.push({ text, ...options });
  const total = (side: "originItems" | "destinationItems") =>
    amount(proposalTotal(snapshot.blocks.flatMap((b) => b[side])));
  const { degree, outside } = snapshotContext(snapshot);
  // The credit systems are the ones that section 1 writes with `code`.
  const amount = (value: { value: string; system: string } | null) =>
    value
      ? `${creditsText(value.value)} ${shownText(value.system, mark, { exact: true }).text}`
      : "una suma que no se puede comprobar";
  const MISSING = "no consta en esta versión";
  const fact = { size: 9.5, spaceAfter: 2 };
  say(`Titulación: ${degree === null ? MISSING : plain(degree)}.`, fact);
  if (snapshot.blocks.length > 0)
    say(
      `Créditos: ${total("destinationItems")} en destino por ${total("originItems")} en origen.`,
      fact,
    );
  say(`Estado al guardarla: ${stateText(proposalState(snapshot))}`, fact);
  say(
    `Asignaturas elegidas que quedan fuera: ${
      outside === null
        ? MISSING
        : outside
            .map(
              (c) =>
                `${plain(c.title)} (${code(c.code)}), ${c.credits ? `${creditsText(c.credits.value)} ${code(c.credits.system)}` : "créditos sin confirmar"}`,
            )
            .join("; ") || "ninguna"
    }.`,
    { ...fact, spaceAfter: 8 },
  );

  const institutions = [
    ["Institución de origen", snapshot.originInstitution],
    ["Institución de destino", snapshot.destinationInstitution],
  ] as const;
  institutions.forEach(([label, institution], index) => {
    write(
      `${label}: ${plain(institution.name)} (${plain(countryName(institution.country))})`,
      { bold: true, size: 10, keepWithNext: true },
    );
    writeQuote(
      institution.sourceQuote,
      { size: 9, indent: 10 },
      "Cita literal: ",
    );
    write(`Fuente: ${url(institution.sourceUrl)}`, {
      size: 8.5,
      indent: 10,
      spaceAfter: index === 0 ? 4 : 8,
      ruleBelow: index === 1,
    });
  });

  heading("1. Asignaturas propuestas");
  if (snapshot.blocks.length === 0)
    write("Esta versión no tiene asignaturas.", {
      size: 10,
      indent: 8,
      spaceAfter: 6,
    });
  snapshot.blocks.forEach((block, index) => {
    write(`Equivalencia ${index + 1} · ${STATUS[block.status]}`, {
      bold: true,
      size: 10.5,
      spaceBefore: 6,
      spaceAfter: 2,
      keepWithNext: true,
    });
    const sides = [
      ["Origen", block.originItems],
      ["Destino", block.destinationItems],
    ] as const;
    for (const [side, items] of sides) {
      const total = [...creditTotals(items)]
        .map(([system, value]) => `${creditsText(value)} ${code(system)}`)
        .join(" + ");
      write(`${side} (${total}):`, {
        bold: true,
        size: 9.5,
        indent: 8,
        spaceBefore: 2,
        keepWithNext: true,
      });
      for (const item of items) {
        const source = joined([
          item.sourceUrl ? `Fuente: ${url(item.sourceUrl)}` : null,
          item.sourceDate
            ? item.editionId
              ? dated("consultada", code(item.sourceDate))
              : `fecha de la fuente: ${pdfDate(code(item.sourceDate))}`
            : null,
        ]);
        write(
          `- ${joined([
            `${plain(item.title)} (${code(item.code)})`,
            `${creditsText(item.creditsValue)} ${code(item.creditsSystem)}`,
            PERIOD[item.period],
            item.academicYear
              ? `curso ${code(yearText(item.academicYear))}`
              : null,
          ])}`,
          { size: 9.5, indent: 16, keepWithNext: source !== "" },
        );
        if (source) write(source, { size: 8.5, indent: 24 });
      }
    }
    if (block.notes)
      write(`Notas: ${plain(block.notes)}`, {
        size: 9.5,
        indent: 8,
        spaceBefore: 2,
      });
    if (block.citations.length > 0) {
      write("Citas literales:", {
        bold: true,
        size: 9,
        indent: 8,
        spaceBefore: 2,
        keepWithNext: true,
      });
      for (const citation of block.citations) {
        writeQuote(citation.quote, { size: 9, indent: 16 });
        write(
          joined([
            url(citation.sourceUrl),
            citation.capturedAt
              ? dated("consultada", code(citation.capturedAt))
              : null,
            citation.locator ? plain(citation.locator) : null,
          ]),
          { size: 8, indent: 20 },
        );
      }
    }
  });

  const ruleName = (type: string) => RULE[type] ?? "Otra norma";
  heading("2. Normas consultadas, tal como estaban al guardar esta versión");
  if (snapshot.rules.length === 0)
    write("Esta versión no tiene normas enlazadas.", {
      size: 9.5,
      indent: 8,
      spaceAfter: 4,
    });
  for (const rule of snapshot.rules) {
    // A later rule may have replaced it, so the PDF only gives its dates.
    write(
      `- ${joined([
        ruleName(rule.type),
        rule.status === "published" ? "Publicada" : "Borrador",
        rule.validUntil
          ? `Fechas indicadas en la norma: del ${pdfDate(rule.validFrom)} al ${pdfDate(rule.validUntil)}`
          : `Fecha de inicio indicada en la norma: ${pdfDate(rule.validFrom)}`,
      ])}`,
      {
        bold: true,
        size: 9.5,
        indent: 8,
        spaceBefore: 3,
        keepWithNext: true,
      },
    );
    writeQuote(rule.sourceQuote, { size: 9, indent: 16 }, "Cita literal: ");
    write(`Fuente: ${url(rule.sourceUrl)}`, { size: 8.5, indent: 16 });
  }

  heading("3. Guías y fragmentos consultados");
  for (const edition of snapshot.editions) {
    write(
      `- ${joined([
        `${plain(edition.title)} (${code(edition.code)})`,
        `curso ${code(yearText(edition.academicYear))}`,
        `${creditsText(edition.creditsValue)} ${code(edition.creditsSystem)}`,
        PERIOD[edition.periodNormalized],
        edition.languages.length > 0
          ? `idioma: ${edition.languages.map((l) => plain(languageName(l))).join(", ")}`
          : null,
      ])}`,
      { size: 9, indent: 8, keepWithNext: true },
    );
    write(
      joined([
        `Fuente: ${edition.sourceUrl ? url(edition.sourceUrl) : "no consta"}`,
        edition.capturedAt ? dated("consultada", edition.capturedAt) : null,
        edition.publishedAt
          ? dated("publicada en Erasmust", edition.publishedAt)
          : null,
      ]),
      { size: 8, indent: 16 },
    );
  }
  snapshot.fragments.forEach((fragment, index) => {
    writeQuote(
      fragment.text,
      { size: 8.5, indent: 8 },
      `- Fragmento ${index + 1} · ${FIELD[fragment.field] ?? "Texto de la guía"}: `,
    );
    write(
      `Fuente: ${url(fragment.sourceUrl)} · ${dated("consultada", fragment.capturedAt)}`,
      { size: 8, indent: 16 },
    );
  });
  if (snapshot.editions.length === 0 && snapshot.fragments.length === 0)
    write("Esta versión no tiene guías enlazadas.", { size: 9, indent: 8 });

  heading("4. Dudas");
  snapshot.blocks.forEach((block, index) => {
    if (block.status !== "recomendada")
      say(
        `- [Abierta] Equivalencia ${index + 1}: ${block.status === "sin_evaluar" ? "está sin evaluar" : "es condicional"}.`,
        { size: 9.5, indent: 8, spaceBefore: 2 },
      );
  });
  if (snapshot.doubts.length === 0)
    write("Esta versión no tiene dudas apuntadas.", { size: 9.5, indent: 8 });
  for (const doubt of snapshot.doubts) {
    const block = snapshot.blocks.findIndex((b) => b.id === doubt.blockId);
    write(
      `- ${doubt.resolved ? "[Resuelta]" : "[Abierta]"}${block >= 0 ? ` Equivalencia ${block + 1}:` : ""} ${plain(doubt.text)}`,
      {
        size: 9.5,
        indent: 8,
        spaceBefore: 2,
        keepWithNext: Boolean(doubt.sourceUrl),
      },
    );
    if (doubt.sourceUrl)
      write(`Fuente: ${url(doubt.sourceUrl)}`, { size: 8, indent: 16 });
  }

  heading("5. Datos de comprobación");
  const detail = (text: string) => write(text, { size: 8, indent: 8 });
  detail(
    "Identificadores internos de Erasmust, por si hay que comprobar de dónde sale un dato. No hacen falta para leer la propuesta.",
  );
  if (anyHidden)
    detail(`Donde pone ${mark} hay caracteres que este PDF no puede mostrar.`);
  if (anyChanged)
    detail(
      "Algún nombre, título, nota, duda o localizador tenía caracteres invisibles, que no se han copiado, o caracteres que se muestran con otro equivalente.",
    );
  detail(`Guardada (UTC): ${snapshot.savedAt}`);
  for (const [label, institution] of institutions)
    detail(`${label}: ${code(institution.code)}`);
  snapshot.blocks.forEach((block, index) => {
    detail(
      joined([
        `Equivalencia ${index + 1}: ${code(block.id)}`,
        block.analysisId ? `análisis ${block.analysisId}` : null,
      ]),
    );
    // A plain day is already complete where the course is.
    for (const item of [...block.originItems, ...block.destinationItems])
      if (item.sourceDate && INSTANT.test(item.sourceDate))
        detail(
          `Equivalencia ${index + 1}, fuente de ${code(item.code)}: ${item.sourceDate}`,
        );
    block.citations.forEach((citation, i) => {
      if (citation.fragmentId || citation.capturedAt)
        detail(
          `Equivalencia ${index + 1}, cita ${i + 1}: ${joined([
            citation.fragmentId ? `fragmento ${citation.fragmentId}` : null,
            citation.capturedAt
              ? `consultada ${code(citation.capturedAt)}`
              : null,
          ])}`,
        );
    });
  });
  for (const edition of snapshot.editions)
    detail(
      `Guía «${plain(edition.title)}» (${code(edition.code)}): ${joined([
        edition.editionId,
        edition.capturedAt ? `consultada ${edition.capturedAt}` : null,
        edition.publishedAt
          ? `publicada en Erasmust ${edition.publishedAt}`
          : null,
      ])}`,
    );
  for (const rule of snapshot.rules)
    detail(`Norma «${ruleName(rule.type)}»: ${rule.id}`);
  snapshot.fragments.forEach((fragment, index) => {
    detail(
      joined([
        `Fragmento ${index + 1}: ${fragment.fragmentId}`,
        `leído (UTC) ${fragment.capturedAt}`,
        fragment.textFingerprint
          ? `huella del texto ${fragment.textFingerprint.slice(0, 16)}`
          : null,
      ]),
    );
  });

  return { title, mark, paragraphs };
}
