import { fileKeyOf } from "@ea/files";
import { extractText } from "unpdf";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COUNTRY_NAMES, LANGUAGE_NAMES } from "./proposal-pdf-names.ts";
import {
  fitsInPdf,
  renderReadableProposalPdf,
} from "./proposal-pdf-readable.ts";
import {
  type DrawnPage,
  readPdf,
  readText,
} from "./proposal-pdf-reader-fixture.ts";
import { ProposalPdfTooLargeError } from "./proposal-pdf-text.ts";
import { makeSnapshot } from "./proposal-snapshot-fixture.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  type ProposalSnapshot,
} from "./proposal-types.ts";
import { containsForbiddenAcademicStatusTerm } from "./validation.ts";

const render = (snapshot: ProposalSnapshot) =>
  renderReadableProposalPdf(snapshot, 1);
const pdfText = async (snapshot: ProposalSnapshot) =>
  readText(await render(snapshot));

const snapshot = makeSnapshot({ schemaVersion: 3 });
const base = snapshot.originInstitution;
const [block] = snapshot.blocks;
const [item] = block?.originItems ?? [];
const [citation] = block?.citations ?? [];
const [rule] = snapshot.rules;
const [fragment] = snapshot.fragments;
const [edition] = snapshot.editions;
if (!block || !item || !citation || !rule || !fragment || !edition)
  throw new Error("Expected sample data");

const readable = makeSnapshot({
  schemaVersion: 3,
  period: "S2",
  originInstitution: { ...base, country: "ES" },
  editions: snapshot.editions.map((e) => ({ ...e, languages: ["en"] })),
});
const text = await pdfText(readable);
const [body = "", check = ""] = text.split("5. Datos de comprobación");

describe("the PDF of new versions reads without internal formats", () => {
  it("writes dates, periods, countries, languages and rules in words", async () => {
    expect(body).toContain(
      "Curso 2026/27 · Segundo semestre · Guardada el 2 de diciembre de 2026 a las 10:30 (hora de Madrid)",
    );
    expect(body).toContain("Universidad de Ingeniería de España (España)");
    expect(body).toContain(
      "Algoritmos y Optimización (10234) · 4,35 ECTS · Primer semestre · curso 2026/27",
    );
    expect(body).toContain("Origen (5,45 ECTS):"); // exact 4.35 + 1.1
    expect(body).toContain("idioma: inglés");
    expect(body).toContain(
      "Créditos por equivalencia · Publicada · Fechas indicadas en la norma: del 1 de septiembre de 2026 al 31 de julio de 2027",
    );
    expect(body).toContain("[Abierta] Equivalencia 1: ¿Existe examen oral");
    expect(body).not.toMatch(
      /\d{4}-\d{2}-\d{2}|UTC|N:M|\bS[12]\b|block_credits|Bloque [0-9]/,
    );
  });

  it("writes the total of each credit system with a comma", async () => {
    const originItems = block.originItems.map((item, i) =>
      i === 1 ? { ...item, creditsSystem: "hp" } : item,
    );
    expect(
      await pdfText(
        makeSnapshot({ schemaVersion: 3, blocks: [{ ...block, originItems }] }),
      ),
    ).toContain("Origen (4,35 ECTS + 1,1 hp):");
  });

  it("never says a rule is in force: it may be a draft or superseded", async () => {
    const superseded = { ...rule, validUntil: null };
    const shown = await pdfText(
      makeSnapshot({
        schemaVersion: 3,
        rules: [
          superseded,
          { ...rule, id: "newer", previousId: rule.id },
          { ...superseded, id: "draft", status: "draft" },
        ],
      }),
    );
    expect(shown).toContain(
      "Publicada · Fecha de inicio indicada en la norma: 1 de septiembre de 2026",
    );
    expect(shown).toContain(
      "Borrador · Fecha de inicio indicada en la norma: 1 de septiembre de 2026",
    );
    expect(shown).not.toMatch(/vigen/i);
  });

  describe("dates written as free text", () => {
    afterEach(() => vi.unstubAllEnvs());
    const dated = (date: string) =>
      makeSnapshot({
        schemaVersion: 3,
        blocks: [
          {
            ...block,
            originItems: [{ ...item, editionId: null, sourceDate: date }],
            citations: [{ ...citation, capturedAt: date }],
          },
        ],
      });

    it.each([
      "2026",
      "2026-07",
      "2026-02-30",
      "2026-02-30T10:00:00Z",
      "2026-07-01T23:30:00",
      "julio de 2026",
    ])("keeps %s", async (date) => {
      const shown = await pdfText(dated(date));
      expect(shown).toContain(`fecha de la fuente: ${date}`);
      expect(shown).toContain(`consultada: ${date}`);
    });

    it("reads a day and an instant with its zone", async () => {
      expect(await pdfText(dated("2028-02-29"))).toContain(
        "consultada el 29 de febrero de 2028",
      );
      expect(await pdfText(dated("2026-07-01T23:30:00-02:00"))).toContain(
        "consultada el 2 de julio de 2026",
      );
    });

    it("gives the same bytes whatever the zone of the server", async () => {
      const keys = new Set<string>();
      for (const zone of ["UTC", "Europe/Madrid", "America/Los_Angeles"]) {
        vi.stubEnv("TZ", zone);
        for (const date of [
          "2026-07-01T23:30:00",
          "July 1, 2026",
          "2026-07-01T23:30:00Z",
        ])
          keys.add(fileKeyOf(await render(dated(date)), "exports"));
      }
      expect(keys.size).toBe(3);
    });
  });

  it("uses the day of Madrid, also across midnight", async () => {
    expect(
      await pdfText(
        makeSnapshot({ schemaVersion: 3, savedAt: "2026-12-31T23:30:00.000Z" }),
      ),
    ).toContain("Guardada el 1 de enero de 2027 a las 00:30");
  });

  it("keeps every quote, source and mandatory notice", async () => {
    expect(body).toContain("NO OFICIAL");
    expect(body).toContain(PROPOSAL_RECOMMENDATION_NOTICE);
    for (const quote of [
      readable.originInstitution.sourceQuote,
      readable.destinationInstitution.sourceQuote,
      ...readable.blocks.flatMap((b) => b.citations.map((c) => c.quote)),
      ...readable.rules.map((r) => r.sourceQuote),
      ...readable.fragments.map((f) => f.text),
    ])
      expect(body).toContain(`«${quote}»`);
    for (const url of JSON.stringify(readable).match(
      /(?<="sourceUrl":")[^"]+/g,
    ) ?? [])
      expect(body).toContain(url);
    expect(containsForbiddenAcademicStatusTerm(text)).toBe(false);
  });

  it("leaves the identifiers and the exact times for the last section", async () => {
    const ids = [
      ...readable.rules.map((r) => r.id),
      ...readable.fragments.map((f) => f.fragmentId),
      ...readable.blocks.flatMap((b) => [b.id, b.analysisId ?? ""]),
      readable.savedAt,
      "b".repeat(16),
      "ORIG-MADRID",
    ];
    for (const id of ids) {
      expect(body).not.toContain(id);
      expect(check).toContain(id);
    }
  });

  it("gives apart the exact time of each guide, source and quote", async () => {
    const all = await pdfText(
      makeSnapshot({
        schemaVersion: 3,
        editions: [edition],
        blocks: [
          {
            ...block,
            originItems: [
              {
                ...item,
                editionId: null,
                sourceDate: "2026-09-03T07:01:02.000Z",
              },
            ],
            citations: [
              {
                ...citation,
                fragmentId: null,
                capturedAt: "2026-09-04T07:01:02.000Z",
              },
            ],
          },
        ],
      }),
    );
    const shown = all.split("5. Datos de comprobación")[1];
    expect(shown).toContain(
      `Guía «Algoritmos y Optimización» (10234): ${edition.editionId} · consultada 2026-09-01T10:00:00.000Z · publicada en Erasmust 2026-09-02T10:00:00.000Z`,
    );
    expect(shown).toContain(
      "Equivalencia 1, fuente de 10234: 2026-09-03T07:01:02.000Z",
    );
    expect(shown).toContain(
      "Equivalencia 1, cita 1: consultada 2026-09-04T07:01:02.000Z",
    );
  });

  it("does not depend on the names of the ICU of the server", async () => {
    const names = vi
      .spyOn(Intl.DisplayNames.prototype, "of")
      .mockReturnValue("otro nombre");
    try {
      const shown = await pdfText(readable);
      expect(shown).toContain("(España)");
      expect(shown).toContain("idioma: inglés");
      expect(shown).not.toContain("otro nombre");
    } finally {
      names.mockRestore();
    }
  });

  it("names every country and language of the ISO lists", () => {
    // ISO 3166-1 alpha-2 and ISO 639-1, as of 2026.
    const countries =
      "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";
    const languages =
      "aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu";
    expect(countries.split(" ").filter((c) => !COUNTRY_NAMES[c])).toEqual([]);
    expect(languages.split(" ").filter((l) => !LANGUAGE_NAMES[l])).toEqual([]);
  });
});

/** The same text in every quote, and in the title. */
const quoting = (quote: string, title = "Propuesta") =>
  makeSnapshot({
    schemaVersion: 3,
    title,
    originInstitution: { ...base, sourceQuote: quote },
    blocks: [{ ...block, citations: [{ ...citation, quote }] }],
    rules: [{ ...rule, sourceQuote: quote }],
    fragments: [{ ...fragment, text: quote }],
  });
const times = (shown: string, part: string) => shown.split(part).length - 1;

/** Everything is drawn, inside the margins of the page. */
function expectInside(pages: DrawnPage[]) {
  for (const { lines, rules } of pages) {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toMatchObject({ missing: 0 });
      expect(line.left).toBeGreaterThanOrEqual(48);
      expect(line.right).toBeLessThanOrEqual(547);
      expect(line.top).toBeGreaterThanOrEqual(40);
      expect(line.bottom).toBeLessThanOrEqual(820);
    }
    for (const [from, to] of rules) expect([from, to]).toEqual([48, 547]);
    // The text ends before the footer.
    const [footer, ...above] = lines.toReversed();
    for (const line of above)
      expect(line.bottom).toBeLessThan(footer?.top ?? 0);
  }
}

describe("quotes in the PDF of new versions", () => {
  it.each([
    "Łódź ≥ 4",
    "Příliš žluťoučký kůň: x ≤ 2, y ≠ 3",
    "Őrült (ő, ű) – ąęśćżń İğış",
    "\\(∑ √ ∞ ∂ ∫ π Ω\\)",
    "ﬁn de 2⁄3 -> a != b",
  ])("keeps every letter of «%s»", async (quote) => {
    const shown = await pdfText(quoting(quote, `Propuesta (${quote})`));
    expect(times(shown, `«${quote}»`)).toBe(4);
    expect(shown).toContain(`Propuesta (${quote})`);
    expect(shown).not.toContain("Léela tal cual");
  });

  it("writes an accent stored apart as the same letter", async () => {
    expect(await pdfText(quoting("Poznan\u0301"))).toContain("«Poznań»");
  });

  it("counts what it cannot show as a reader does", async () => {
    for (const [quote, shown, count] of [
      ["α β", "[?] [?]", "2 caracteres en total"],
      ["👩‍🎓", "[?]", "un carácter"],
      ["\u0301hola", "[?]hola", "un carácter"],
      [`a ${"U\u20dd".repeat(65)} b`, "a [?] b", "65 caracteres en total"],
      ["a \u20ddb", "a [?]b", "un carácter"],
      ["2\u20643", "2[?]3", "un carácter"],
      ["ω = 2", "[?] = 2", "un carácter"],
      ["a \u06dd b \u202ec", "a [?] b [?]c", "2 caracteres en total"],
    ] as const)
      expect(
        times(
          await pdfText(quoting(quote)),
          `«${shown}» Donde pone [?], la cita tiene ${count} que el PDF no puede mostrar. Léela tal cual en su fuente.`,
        ),
      ).toBe(4);
  });

  it("does not mistake a mark for the text of the source", async () => {
    const shown = await pdfText(quoting("[?] es α"));
    expect(shown).toContain("«[?] es [??]» Donde pone [??], la cita tiene un");
  });

  it("says that it leaves out what nobody sees", async () => {
    // Soft hyphen, zero-width space and byte order mark.
    const shown = await pdfText(quoting("evalua\u00adción\u200b final\ufeff"));
    expect(shown).toContain(
      "«evaluación final» La cita tiene 3 caracteres invisibles que no se han copiado. Léela tal cual en su fuente.",
    );
  });

  it("says that it writes a ligature or a hyphen with common letters", async () => {
    const shown = await pdfText(quoting("eﬃciency, oﬀer, waﬄe, semi‑annual"));
    expect(shown).toContain(
      "«efficiency, offer, waffle, semi-annual» Algún carácter se muestra con otro equivalente. Léela tal cual en su fuente.",
    );
  });

  it("says that it writes another kind of space with a common one", async () => {
    expect(await pdfText(quoting("6\u00a0ECTS"))).toContain(
      "«6 ECTS» Algún carácter se muestra con otro equivalente.",
    );
  });

  it("writes the Greek letter of «micro» as its sign, and no other", async () => {
    const shown = await pdfText(quoting("5 \u03bcm y \u03b2"));
    expect(shown).toContain(
      "«5 \u00b5m y [?]» Donde pone [?], la cita tiene un carácter que el PDF no puede mostrar. Algún carácter se muestra con otro equivalente.",
    );
  });

  it("keeps the lines and the columns of a table", async () => {
    const pages = readPdf(
      await render(quoting("Tema  Horas\r\n1\t20\n\n2 30")),
    );
    const lines = pages.flatMap((page) => page.lines.map((line) => line.text));
    const at = lines.indexOf("Cita literal: «Tema  Horas");
    expect(lines.slice(at + 1, at + 3)).toEqual(["1    20", "2 30»"]);
    expect(lines[at + 3]).toContain("otro equivalente");
  });
});

describe("addresses and codes in the PDF of new versions", () => {
  const withItem = (over: Partial<typeof item>) =>
    makeSnapshot({
      schemaVersion: 3,
      blocks: [{ ...block, originItems: [{ ...item, ...over }] }],
    });

  it.each([
    [
      "https://uni.example/asig‑1/oﬃce",
      "https://uni.example/asig%E2%80%911/o%EF%AC%83ce",
    ],
    [
      "https://uni.example/e\u0301?q=\u200bα",
      "https://uni.example/e%CC%81?q=%E2%80%8B%CE%B1",
    ],
    ["https://uni.example/Łódź?a=[?]", "https://uni.example/Łódź?a=[?]"],
  ])("writes an address that opens the same page: %s", async (from, shown) => {
    expect(new URL(shown).href).toBe(new URL(from).href);
    expect(await pdfText(withItem({ sourceUrl: from }))).toContain(
      `Fuente: ${shown} ·`,
    );
  });

  it("marks in a code what it cannot write as it is", async () => {
    const shown = await pdfText(withItem({ code: "oﬃce‑1  B" }));
    expect(shown).toContain("(o[?]ce[?]1  B)");
    expect(shown).toContain(
      "Donde pone [?] hay caracteres que este PDF no puede mostrar.",
    );
  });

  it.each([
    ["AB\u200bC", "AB[?]C"],
    ["A\u00adB", "A[?]B"],
    ["A\u00a0B", "A[?]B"],
    ["A\nB", "A[?]B"],
    ["5\u03bc", "5[?]"],
  ])("marks in the code %j what nobody sees", async (code, written) => {
    const shown = await pdfText(withItem({ code }));
    expect(shown).toContain(`(${written})`);
    expect(shown).toContain("Donde pone [?] hay caracteres");
  });

  const changed = "caracteres invisibles, que no se han copiado";
  it.each(["Redes\u200b locales", "Redes\u00a0locales"])(
    "says that a title, a note or a place is not written as it is: %j",
    async (text) => {
      const written = [
        makeSnapshot({ schemaVersion: 3, title: text }),
        withItem({ title: text }),
        ...[
          { notes: text },
          { citations: [{ ...citation, locator: text }] },
        ].map((over) =>
          makeSnapshot({ schemaVersion: 3, blocks: [{ ...block, ...over }] }),
        ),
      ];
      for (const one of written) {
        const shown = await pdfText(one);
        expect(shown).toContain("Redes locales");
        expect(shown).toContain(changed);
      }
    },
  );

  it("does not give that notice when nothing changes", () => {
    expect(check).not.toContain(changed);
  });
});

describe("the page of new versions", () => {
  /** The cases of the reviews, by the width of the regular and bold letters. */
  const wide = ["W", "Щ", "Î", "⁄", "i"];
  it.each([
    ...wide.flatMap((letter) => [
      letter.repeat(600),
      `i ${letter.repeat(120)}`,
      `${letter.repeat(9)} `.repeat(60),
    ]),
    "ZAŻÓŁĆ GĘŚLĄ JAŹŃ, WSTĘP DO PROGRAMOWANIA MASZYN ŁĄCZĄCYCH WIELKOŚCI",
    `https://uni.example/${"MMMM-ŁŁŁŁ/".repeat(30)}`,
    `${"a".repeat(75)}α`.repeat(8),
  ])("draws «%.20s…» inside its margins", async (long) => {
    const pages = readPdf(await render(quoting(long, long.slice(0, 200))));
    expectInside(pages);
    const shown = pages.flatMap((p) => p.lines.map((l) => l.text));
    // Whole marks, and every letter of the quote.
    expect(
      shown
        .join("")
        .split(/\[\?\]/)
        .join(""),
    ).not.toMatch(/\[\?|\?\]/);
    expect(shown.join("").replaceAll(" ", "")).toContain(
      `«${long.replaceAll(" ", "").replaceAll("α", "[?]")}»`,
    );
  });

  it("cuts at every width without leaving the margins", async () => {
    // Every length around the end of a line, after a first short word.
    const originItems = Array.from({ length: 40 }, (_, i) => ({
      ...item,
      title: `i ${"W".repeat(30 + i)}`,
      code: "Щ".repeat(20 + i),
    }));
    expectInside(
      readPdf(
        await render(
          makeSnapshot({
            schemaVersion: 3,
            blocks: [{ ...block, originItems }],
          }),
        ),
      ),
    );
  });

  it("draws any text inside the margins, or says what is missing", async () => {
    // A fixed sequence, so that a failure can be repeated.
    let seed = 20261228;
    const next = (below: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % below;
    };
    const pieces = [
      ..."aWiMł ŁЩю⁄αω学🎓[?]()«»\\<>",
      ..."\u0301\u20dd\u200b\u200d\u00ad\u202e\u2064\ufeff\u00a0\u2003\t\n\ud800",
      " ",
      " ",
      "ﬃ",
      "‑",
      "👩‍🎓",
      "الفصل",
      "https://a.b/",
      "W".repeat(60),
      "Щ".repeat(60),
      "[?]",
      "[??]",
    ];
    const random = (length: number) =>
      Array.from({ length }, () => pieces[next(pieces.length)]).join("");
    for (let round = 0; round < 40; round += 1) {
      const quote = `x${random(1 + next(80))}`;
      const title = `x${random(1 + next(20))}`;
      const mixed = quoting(quote, title);
      const pages = readPdf(
        await render({
          ...mixed,
          blocks: mixed.blocks.map((b) => ({
            ...b,
            notes: random(30),
            originItems: [{ ...item, title, code: random(12) }],
          })),
        }),
      );
      expectInside(pages);
      const shown = pages
        .flatMap((p) => p.lines.map((l) => l.text))
        .join("")
        .replace(/\s/g, "");
      // What is left of a quote is in its order, and a change has its notice.
      const plain = quote
        // A letter goes with the marks over it.
        .replace(/[\s\S]\u200d*\p{M}[\p{M}\u200d]*/gu, "")
        .replace(/[^\x21-\x7eŁłЩю⁄«»]/g, "");
      const start = shown.indexOf("Citaliteral:«") + 13;
      let at = start;
      for (const letter of plain) {
        at = shown.indexOf(letter, at) + 1;
        expect(at, JSON.stringify(quote)).toBeGreaterThan(0);
      }
      expect(at - start, JSON.stringify(quote)).toBeLessThan(
        quote.length * 4 + 10,
      );
      expect(shown.slice(at).includes("Léelatalcual")).toBe(
        /[^\x20-\x7eŁłЩю⁄«»\n]/.test(quote),
      );
    }
  }, 60_000);
});

describe("the cuts between pages of new versions", () => {
  it("says in the foot of every page that it is not official", async () => {
    const pages = readPdf(
      await render(quoting("Una frase de la guía. ".repeat(400))),
    );
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.map(({ lines }) => lines.at(-1)?.text)).toEqual(
      pages.map(
        (_, i) =>
          `NO OFICIAL · ${PROPOSAL_RECOMMENDATION_NOTICE} · v1 · Página ${i + 1} de ${pages.length}`,
      ),
    );
  });

  const LABELS =
    /^(\d\. |Equivalencia \d+ · |(Origen|Destino) \(.*\):$|Citas literales:$|- (Créditos por|Carga mínima))/;
  const words = (pages: DrawnPage[]) =>
    pages.map(({ lines }) => lines.slice(0, -1).map((line) => line.text));

  it("does not separate a label, its quote and its source", async () => {
    const quote = "Una frase de la guía que ocupa varias líneas. ".repeat(8);
    // One more line each time, so the cut falls in every place.
    for (let extra = 0; extra < 30; extra += 1) {
      const pages = readPdf(
        await render(
          makeSnapshot({
            schemaVersion: 3,
            blocks: Array.from({ length: 4 }, (_, i) => ({
              ...block,
              id: String(i),
              notes: i === 0 ? `${"palabra ".repeat(13 * extra)}.` : null,
              citations: [1, 2].map(() => ({ ...citation, quote })),
            })),
            rules: [1, 2, 3].map(() => ({ ...rule, sourceQuote: quote })),
          }),
        ),
      );
      expectInside(pages);
      const shown = words(pages);
      expect(shown.length).toBeGreaterThan(1);
      for (const page of shown) {
        expect(page.at(-1)).not.toMatch(LABELS);
        expect(page[0]).not.toMatch(/^(Fuente: |https:)/);
        const text = page.join(" ");
        // Every quote that starts in a page ends there, with its source.
        expect(text.match(/«Una frase/g)?.length).toBe(
          text.match(/líneas\. ?» (Fuente: )?https:/g)?.length,
        );
      }
    }
  }, 60_000);

  it("cuts a quote longer than a page with its label and its source", async () => {
    for (let extra = 0; extra < 14; extra += 1) {
      const pages = readPdf(
        await render(
          makeSnapshot({
            schemaVersion: 3,
            blocks: [
              {
                ...block,
                notes: null,
                citations: [
                  { ...citation, quote: "línea\n".repeat(120 + extra) },
                ],
              },
            ],
          }),
        ),
      );
      expectInside(pages);
      for (const page of words(pages)) {
        expect(page.at(-1)).not.toMatch(LABELS);
        expect(page[0]).not.toMatch(/^(Fuente: |https:)/);
      }
      expect(times(words(pages).flat().join(" "), "línea")).toBe(120 + extra);
    }
  });
});

describe("the file of new versions", () => {
  it("gives the same bytes for the same version, whatever was made before", async () => {
    const first = await render(readable);
    await render(quoting("Щука — inna wersja"));
    const [again, other] = await Promise.all([
      render(readable),
      renderReadableProposalPdf(readable, 2),
    ]);
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
    const latin1 = Buffer.from(first).toString("latin1");
    expect(latin1.includes("\n(Erasmust)\n")).toBe(true);
    expect(latin1.includes("PDFKit")).toBe(false);
    expect(latin1.includes("(D:20261202093000Z)")).toBe(true);
  });

  it("reads the same in another program", async () => {
    const quote = "Łódź ≥ 4: Щука, 2⁄3 y ﬁn";
    const pdf = await extractText(await render(quoting(quote)), {
      mergePages: true,
    });
    // This reader writes a ligature with its letters.
    expect(pdf.text.normalize("NFKC").replace(/\s+/g, " ")).toContain(
      `«${quote.normalize("NFKC")}»`,
    );
  });

  it("carries only the letters it uses, and compressed", async () => {
    expect((await render(snapshot)).length).toBeLessThan(60_000);
  });

  const large = (blocks: number, quotes: number, quote: string) =>
    makeSnapshot({
      schemaVersion: 3,
      blocks: Array.from({ length: blocks }, (_, i) => ({
        ...block,
        id: String(i),
        citations: Array.from({ length: quotes }, () => ({
          ...citation,
          quote,
        })),
      })),
    });

  it("exports what can be saved, and refuses the rest in time", async () => {
    const fits = large(10, 10, "Щ ".repeat(500));
    expect(await fitsInPdf(fits, 1)).toBe(true);
    expect((await render(fits)).length).toBeLessThan(5_000_000);

    // The most that `proposalBlockInput` takes.
    for (const quote of [
      "Ł".repeat(2000),
      "م".repeat(2000),
      "\n".repeat(2000),
    ]) {
      const tooLarge = large(50, 50, quote);
      const start = performance.now();
      expect(await fitsInPdf(tooLarge, 1)).toBe(false);
      expect(performance.now() - start).toBeLessThan(10_000);
      await expect(render(tooLarge)).rejects.toBeInstanceOf(
        ProposalPdfTooLargeError,
      );
    }
    // A refusal does not stop the next one.
    expect((await render(snapshot)).length).toBeGreaterThan(0);
  }, 60_000);
});
