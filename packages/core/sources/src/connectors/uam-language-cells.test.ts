import { parse } from "node-html-parser";
import { parse as parseHtml5, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { parseHtmlDocument } from "../extraction/html-parser.ts";
import { uamExtractionProfile, uamHtmlNormalizer } from "./uam.ts";

const languageHeading = "1.7. Idioma";

async function extractLanguageCells(markup: string, code = "FICT9") {
  const html = `<!doctype html><html><body>
    <div id="pillen"><h3>${languageHeading}</h3><p>Albarés</p></div>
    <div id="pilles">
      <h2>${code} - Taller sintético</h2>
      <dl><dt>Código</dt><dd>${code}</dd><dt>Créditos</dt><dd>6</dd><dt>Semestre</dt><dd>Primero</dd></dl>
      <div><h3>${languageHeading}</h3>${markup}</div>
      <h3>1.8. Requisitos previos</h3>
      <table><tr><th>Ámbito:</th><td>Opcional</td></tr></table>
      <h3>1.13. Contenidos</h3><p>Prototipos ficticios</p>
    </div>
  </body></html>`;
  const input = {
    url: "https://example.test/guide",
    bytes: Buffer.from(html),
    contentType: "text/html; charset=UTF-8",
  };
  const output = await extractDocument(input, uamExtractionProfile);
  const section = output.document.sections.find(
    ({ heading }) => heading === languageHeading,
  );
  expect(section).toBeDefined();
  expect(
    output.qualityReport.reasons.filter((r) => r.startsWith("missing:")),
  ).toEqual([]);
  expect(
    output.document.sections.find(({ heading }) => heading?.startsWith("1.8."))
      ?.text,
  ).toBe("Ámbito: Opcional");

  const original = parse(serialize(parseHtml5(html)));
  const citations = output.fragments
    .filter(({ field }) => field === "languages")
    .map(({ text, locator }) => {
      expect(locator.section).toBe(languageHeading);
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
      const nodes = original.querySelectorAll(locator.selector ?? "missing");
      expect(nodes).toHaveLength(1);
      expect(nodes[0]?.text.replace(/\s/gu, "")).toContain(
        text.replace(/\s/gu, ""),
      );
      return [nodes[0]?.getAttribute("data-cite"), text];
    });
  return { input, output, citations, section };
}

function expectConditionalLanguage(
  output: Awaited<ReturnType<typeof extractLanguageCells>>["output"],
) {
  expect(output.fields.languages).toEqual([]);
  expect(output.qualityReport.needsReview).toBe(true);
  expect(output.qualityReport.reasons).toContain(
    "doubtful:languages:conditional_language",
  );
}

describe("FU-02 language citations in tables and definition lists", () => {
  it.each([
    ["td", "td"],
    ["th", "th"],
    ["th", "td"],
  ])(
    "retains the condition beside the language in a four-cell row (%s, %s)",
    async (languageTag, conditionTag) => {
      const { output, citations } = await extractLanguageCells(`
        <table><tr>
          <${languageTag}>Idioma</${languageTag}><td data-cite="language">Neotano</td>
          <${conditionTag} data-cite="label">Turno auxiliar</${conditionTag}>
          <td data-cite="condition">Brumés.</td>
        </tr></table>`);

      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Brumés."],
      ]);
    },
  );

  it.each([
    `<table><tr><th data-cite="label">Turno auxiliar</th>
      <td data-cite="condition">Solo en Brumés.</td></tr></table>`,
    `<dl><dt data-cite="label">Turno auxiliar</dt>
      <dd data-cite="condition">Solo en Brumés.</dd></dl>`,
    `<dl><div><dt data-cite="label">Turno auxiliar</dt>
      <dd data-cite="condition">Solo en Brumés.</dd></div></dl>`,
  ])("cites the original label and value separately (%#)", async (markup) => {
    const { output, citations } = await extractLanguageCells(
      `<p data-cite="language">Neotano</p>${markup}`,
    );

    expectConditionalLanguage(output);
    expect(citations).toEqual([
      ["language", "Neotano"],
      ["label", "Turno auxiliar"],
      ["condition", "Solo en Brumés."],
    ]);
  });

  it("keeps several conditions in order and redacts private cells", async () => {
    const { output, citations } = await extractLanguageCells(`
      <table><tr>
        <td>Idioma</td><td data-cite="language">Neotano</td>
        <td data-cite="first-label">Grupo auxiliar:</td>
        <td data-cite="first-condition">Brumés.</td>
        <td data-cite="second-label">Turno remoto</td>
        <td data-cite="second-condition">Verdano. ficcion@example.test</td>
        <td>Nombre y apellidos</td><td>Nombre Sintético Irrepetible</td>
      </tr></table>`);

    expectConditionalLanguage(output);
    expect(citations).toEqual([
      ["language", "Neotano"],
      ["first-label", "Grupo auxiliar:"],
      ["first-condition", "Brumés."],
      ["second-label", "Turno remoto"],
      ["second-condition", "Verdano."],
    ]);
    expect(JSON.stringify(output)).not.toMatch(
      /ficcion@example\.test|Nombre Sintético Irrepetible/,
    );
  });

  it("keeps a labeled level note distinct from a teaching condition", async () => {
    const { output, citations } = await extractLanguageCells(`
      <p data-cite="language">Neotano</p>
      <dl><dt>Nivel recomendado</dt><dd>Competencia intermedia</dd></dl>`);

    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(output.qualityReport.needsReview).toBe(false);
    expect(citations).toEqual([["language", "Neotano"]]);
  });

  it("keeps a teaching condition that only the complete pair expresses", async () => {
    const { output, citations } = await extractLanguageCells(`
      <p data-cite="language">Neotano</p>
      <dl><dt data-cite="label">Docencia</dt>
        <dd data-cite="condition">Para movilidad</dd></dl>`);

    expectConditionalLanguage(output);
    expect(citations).toEqual([
      ["language", "Neotano"],
      ["label", "Docencia"],
      ["condition", "Para movilidad"],
    ]);
  });
});

describe("FU-02 contact pairs in language evidence", () => {
  const phone = "000456789";
  const continuation = "Ficción Rastro Privado";
  const language = '<p data-cite="language">Neotano</p>';
  // The same word can be an invented language or a contact. Neither a
  // familiar ending nor a known neighbouring language proves its meaning.
  it.each([
    ["Contacto", "Neotano y Rastrés."],
    ["Contacto", "Rastrés y Neotano."],
    ["Contacto", "Inglés y Rastrés."],
    ["Contacto", "Brumés y Neotano."],
    ["Teléfono", "Rastrés"],
    ["Teléfono", "Brumés."],
    ["Teléfono", "Rastrés e inglés"],
    ["Teléfono", "Solo en Rastrés."],
    ["Teléfono", "Solo en Brumés."],
    ["Teléfono", "Brumés, nivel A2."],
    ["Teléfono", "Brumés, nivel C1."],
    ["Contacto", "Brumés, nivel B2."],
    ["Contacto", "Rastrés, nivel B2."],
    ["Contacto", "Rastrés, nivel B2 e inglés."],
    ["Contacto", "Only in Rastrés."],
  ])(
    "holds unknown terms in a possible %s column (%s)",
    async (label, marker) => {
      const { input, output, citations } =
        await extractLanguageCells(`${language}<table>
      <thead><tr><th colspan="2">${label}</th><th>${phone}</th></tr></thead>
      <tbody><tr><th data-cite="label">Turno segundo</th><td>${marker}</td><td></td></tr></tbody>
      </table>`);
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        expect(result).not.toContain(phone);
        expect(result).not.toMatch(/Rastrés|Brumés/);
      }
      expect(citations).toContainEqual(["label", "Turno segundo"]);
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.needsReview).toBe(true);
    },
  );
  it.each([
    "Brumés y Neotano.",
    "Brumés.",
    "Solo en Brumés.",
    "Brumés, nivel B2.",
  ])(
    "keeps the original unknown terms with explicit horizontal contact scope (%s)",
    async (value) => {
      const { input, output, citations } =
        await extractLanguageCells(`${language}<table>
        <thead><tr><th scope="row" colspan="2">Contacto</th><th>${phone}</th></tr></thead>
        <tbody><tr><th data-cite="label">Turno segundo</th><td data-cite="condition">${value}</td><td></td></tr></tbody>
        </table>`);
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno segundo"],
        ["condition", value],
      ]);
      expect(JSON.stringify(output)).not.toContain(phone);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
    },
  );
  it.each([
    ["", "Rastroprivado"],
    ["<td></td>", "Rastroprivado"],
    ["<td></td>", "Rastroprivado."],
    ["<td></td>", "Rastrés"],
    ["<td></td>", "Rastro y Apellidoficticio."],
  ])(
    "holds a possible name under an unscoped contact heading (%s, %s)",
    async (padding, marker) => {
      const { input, output, citations } =
        await extractLanguageCells(`${language}<table>
      <thead><tr>${padding}<th id="desk" colspan="2">Contacto</th><th>${phone}</th></tr></thead>
      <tbody><tr>${padding}<th data-cite="label" scope="row">Turno segundo</th><td>${marker}</td><td></td></tr></tbody>
      </table>`);
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        expect(result).not.toContain(phone);
        expect(result).not.toContain(marker);
      }
      expect(citations).toContainEqual(["label", "Turno segundo"]);
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.needsReview).toBe(true);
    },
  );
  it.each([
    "Español",
    "Inglés.",
    "Inglés y español.",
    "Francés, español e inglés.",
    "Inglés / alemán",
    "Solo en danés.",
    "Francés y castellano.",
    "Danés.",
    "Solo en noruego.",
    "Sueco, nivel B2.",
    "Holandés y neerlandés.",
    "Finés / estonio.",
    "Euskera, catalán y castellano.",
    "English and Swedish.",
    "Only in Danish.",
    "Italian, level C1.",
    "Danés, nivel B2.",
  ])(
    "cites the whole evidenced teaching value beside a contact heading (%s)",
    async (value) => {
      const { input, output, citations } =
        await extractLanguageCells(`${language}<table>
      <thead><tr><th colspan="2">Contacto</th><th>${phone}</th></tr></thead>
      <tbody><tr><th data-cite="label">Turno segundo</th><td data-cite="condition">${value}</td><td></td></tr></tbody>
      </table>`);
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno segundo"],
        ["condition", value],
      ]);
      expect(JSON.stringify(output)).not.toContain(phone);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
    },
  );
  it.each([
    ["<th></th>", "<td></td>"],
    ['<td colspan="2">&nbsp;</td>', '<td colspan="2"> </td>'],
    ["<th><br></th><th> </th>", "<td></td><td></td>"],
  ])(
    "keeps a teaching pair below a padded horizontal contact (%s)",
    async (head, body) => {
      const { input, output, citations } = await extractLanguageCells(
        `${language}<table>
        <thead><tr>${head}<th colspan="2">Contacto</th><th>${phone}</th></tr></thead>
        <tbody><tr>${body}<th data-cite="label">Turno auxiliar</th><td data-cite="condition">Danés, nivel B2.</td><td></td></tr></tbody>
      </table>`,
      );
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Danés, nivel B2."],
      ]);
      expect(JSON.stringify(output)).not.toContain(phone);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
    },
  );
  it.each([
    ["", "RastroPrivadoSintetico"],
    ["<td></td>", continuation],
    ["<td></td>", "０００４５"],
  ])(
    "keeps only the public pair when a shift row has an extra contact value (%s, %s)",
    async (padding, privateValue) => {
      const { input, output, citations } = await extractLanguageCells(
        `${language}<table>
        <thead><tr>${padding}<th colspan="2">Contacto</th><th>${phone}</th></tr></thead>
        <tbody><tr>${padding}<th scope="row" data-cite="label">Turno auxiliar</th><td>${privateValue}</td><td data-cite="condition">Brumés, nivel B2.</td></tr></tbody>
      </table>`,
      );
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        expect(result).not.toContain(phone);
        expect(result).not.toContain(privateValue);
      }
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Brumés, nivel B2."],
      ]);
    },
  );
  it.each([
    "RastroPrivadoSintetico",
    continuation,
    "rastro de contacto",
    "Rastro Privado.",
    "B2 ０００４",
  ])(
    "holds ambiguous single values under a contact heading (%s)",
    async (privateValue) => {
      const { input, output } = await extractLanguageCells(
        `${language}<table>
        <thead><tr><th></th><th colspan="2">Contacto</th><th>${phone}</th></tr></thead>
        <tbody><tr><td></td><th data-cite="label">Turno segundo</th><td>${privateValue}</td><td></td></tr></tbody>
      </table>`,
      );
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        expect(result).not.toContain(phone);
        expect(result).not.toContain(privateValue);
      }
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.needsReview).toBe(true);
    },
  );
  it.each(["Atención", "Referencia interna"])(
    "does not infer teaching scope from an arbitrary row heading (%s)",
    async (label) => {
      const markup = `${language}<table>
      <thead><tr><th colspan="2">Contacto</th><th>${phone}</th></tr></thead>
      <tbody>
      <tr><th>${label}</th><td>${continuation}</td></tr>
      <tr><th data-cite="label">Turno segundo</th><td data-cite="condition">Danés, nivel B2.</td></tr>
      </tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expectConditionalLanguage(output);
      expect(citations).toContainEqual(["label", "Turno segundo"]);
      expect(citations).toContainEqual(["condition", "Danés, nivel B2."]);
      expect(JSON.stringify(output)).not.toContain(continuation);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(
        continuation,
      );
    },
  );
  it.each([
    ["", 'headers="desk"'],
    ["", ""],
    ['scope="colgroup"', 'headers="shift desk"'],
  ])(
    "redacts a named contact below other rows without dropping their restrictions (%s, %s)",
    async (scope, reference) => {
      const markup = `${language}<table>
      <thead><tr><th id="shift">Turno</th><th id="desk" ${scope} colspan="2">Contacto</th><th>${phone}</th></tr></thead>
      <tbody>
      <tr><th scope="row">Turno inicial</th><td headers="desk">00045</td><td headers="desk">6789</td><td></td></tr>
      <tr><th data-cite="label" scope="row">Turno avanzado</th><td ${reference}>${continuation}</td><td></td><td data-cite="condition">Brumés.</td></tr>
      </tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expectConditionalLanguage(output);
      expect(citations).toContainEqual(["label", "Turno avanzado"]);
      expect(citations).toContainEqual(["condition", "Brumés."]);
      expect(JSON.stringify(output)).not.toMatch(
        /00045|6789|Ficción Rastro Privado/,
      );
      expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(
        /00045|6789|Ficción Rastro Privado/,
      );
    },
  );
  it.each(["desk", "shift desk", "duplicate", "alias"])(
    "honours a contact reference outside its visual column (%s)",
    async (ref) => {
      const markup = `${language}<table>
      <thead><tr><th colspan="2" id="desk">Contacto</th><th id="duplicate">${phone}</th><th id="shift">Grupo</th></tr>
      <tr><th id="duplicate" scope="col">Teléfono</th><th id="alias" headers="desk">Local</th><th></th><th></th></tr></thead>
      <tbody><tr><th data-cite="label">Turno auxiliar</th><td data-cite="condition">Danés, nivel B2.</td><td></td><td headers="${ref}">${continuation}</td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expect(citations).toContainEqual(["condition", "Danés, nivel B2."]);
      expect(JSON.stringify(output)).not.toContain(continuation);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(
        continuation,
      );
    },
  );
  it.each([
    ["Danés, nivel B2.", ""],
    ["Danés, nivel C1.", "<tr><td>0004</td><td>56789</td></tr>"],
    ["Danés, nivel A2.", "<tr><th>Contacto</th><td>０００４５</td></tr>"],
    ["Solo en danés.", "<tr><td>0004</td><td>56789</td></tr>"],
  ])(
    "keeps a labelled teaching restriction under an implicit contact pair (%s, %s)",
    async (value, extra) => {
      const markup = `${language}<table>
      <thead><tr><th colspan="2">Teléfono</th><th>${phone}</th></tr></thead>
      <tbody>${extra}<tr><th data-cite="label">Turno auxiliar</th><td data-cite="condition">${value}</td><td></td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        if (!result) throw new Error("Missing normalized content");
        expect(result.normalize("NFKC")).not.toMatch(/0004|56789/);
      }
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", value],
      ]);
    },
  );
  it.each(["B200045", "B2 0004", "A2 ０００４", "B2@prueba.test"])(
    "does not mistake contact parts for a level (%s)",
    async (value) => {
      const { input, output } = await extractLanguageCells(`${language}<table>
      <thead><tr><th>Grupo</th><th colspan="2">Teléfono</th><th>${phone}</th></tr></thead>
      <tbody><tr><th data-cite="label">Turno auxiliar</th><td>${value}</td><td></td><td data-cite="condition">Brumés.</td></tr></tbody>
    </table>`);
      expectConditionalLanguage(output);
      for (const result of [
        JSON.stringify(output),
        await uamHtmlNormalizer.normalize(input),
      ]) {
        if (!result) throw new Error("Missing normalized content");
        expect(result.normalize("NFKC")).not.toMatch(/0004|prueba\.test/);
      }
    },
  );
  it.each([
    ["", "<td>00045</td><td>6789</td>"],
    ["", "<td>0004</td><td>5 6789</td>"],
    ["", "<td>00045</td><td></td>"],
    ["", "<td>000456789</td><td></td>"],
    ['scope="colgroup"', "<td>00045</td><td>6789</td>"],
  ])(
    "redacts a contact spanning columns while keeping the group language (%s %s)",
    async (scope, cells) => {
      const markup = `${language}<table>
      <thead><tr><th data-cite="heading">Grupo</th><th colspan="2" ${scope}>Teléfono</th><th>000135246</th></tr></thead>
      <tbody><tr><th data-cite="label" scope="row">Turno auxiliar</th>${cells}<td data-cite="condition">Brumés.</td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expectConditionalLanguage(output);
      expect(citations).toContainEqual(["condition", "Brumés."]);
      expect(citations).toContainEqual(["label", "Turno auxiliar"]);
      expect(JSON.stringify(output)).not.toMatch(/0004|6789|000135246/);
      expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(
        /0004|6789|000135246/,
      );
    },
  );
  it.each(["", 'scope="col"'])(
    "keeps a second contact private below a header which also carries a value (%s)",
    async (scope) => {
      const body = "000875643";
      const { input, output, citations } =
        await extractLanguageCells(`${language}<table>
      <thead><tr><th ${scope}>Teléfono</th><th>${phone}</th></tr></thead>
      <tbody><tr><td>${body}</td><td></td></tr></tbody>
    </table>`);
      expect(citations).toEqual([["language", "Neotano"]]);
      for (const value of [phone, body]) {
        expect(JSON.stringify(output)).not.toContain(value);
        expect(await uamHtmlNormalizer.normalize(input)).not.toContain(value);
      }
    },
  );
  it("uses each literal cell for a longer unstructured restriction row", async () => {
    const { output, citations } =
      await extractLanguageCells(`${language}<table><tr>
      <th data-cite="label">Turno auxiliar</th><td data-cite="modality">Solo en</td><td data-cite="language-group">Brumés.</td>
    </tr></table>`);
    expectConditionalLanguage(output);
    expect(citations).toEqual([
      ["language", "Neotano"],
      ["label", "Turno auxiliar"],
      ["modality", "Solo en"],
      ["language-group", "Brumés."],
    ]);
  });
  it.each([1, 2])(
    "preserves the restriction below a horizontal contact with implicit scope and span %i",
    async (span) => {
      const markup = `${language}<table>
      <thead><tr><th colspan="${span}">Teléfono</th><th>${phone}<br>${continuation}</th></tr></thead>
      <tbody><tr><th data-cite="label">Turno auxiliar</th><td data-cite="condition">Francés.</td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Francés."],
      ]);
      expect(JSON.stringify(output)).not.toMatch(
        /000456789|Ficción Rastro Privado/,
      );
      expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(
        /000456789|Ficción Rastro Privado/,
      );
    },
  );

  it.each([
    ["Código", "col"],
    ["Código de la asignatura", ""],
  ])(
    "ends a split telephone at a cell assigned to the academic column %s",
    async (title, scope) => {
      const { input } = await extractLanguageCells(language);
      const cell =
        '<td headers="academic-code" data-field="code">000987654</td>';
      const table = `<table>
      <thead><tr><th>Concepto</th><th colspan="2">Valor</th><th id="academic-code" scope="${scope}">${title}</th></tr></thead>
      <tbody><tr><th scope="row">Teléfono</th><td>00045</td><td>6789</td>${cell}</tr></tbody>
    </table>`;
      input.bytes = Buffer.from(
        input.bytes
          .toString()
          .replace("FICT9 - ", "")
          .replace("<dl><dt>Código</dt><dd>FICT9</dd>", `${table}<dl>`),
      );
      const output = await extractDocument(input, uamExtractionProfile);
      expect(output.fields.code).toBe("000987654");
      const citation = output.fragments.find((entry) => entry.field === "code");
      expect(citation?.text).toBe("000987654");
      const doc = parse(serialize(parseHtml5(input.bytes.toString())));
      expect(
        doc
          .querySelectorAll(citation?.locator.selector ?? "missing")
          .map((node) => node.text),
      ).toEqual(["000987654"]);
      const normalized = await uamHtmlNormalizer.normalize(input);
      expect(normalized).toContain("000987654");
      expect(normalized).not.toMatch(/00045|6789/);
      expect(JSON.stringify(output)).not.toMatch(/00045|6789|academic-code/);
    },
  );

  it.each([
    '<th id="numeric">Teléfono</th>',
    '<th id="numeric">Código</th><th id="numeric">Teléfono</th>',
    '<th id="other">Código</th>',
    '<th id="numeric" scope="row">Código</th>',
  ])(
    "keeps a split telephone private without a unique academic column (%s)",
    async (head) => {
      const { input, output } = await extractLanguageCells(`${language}
      <table><thead><tr><th>Concepto</th><th>Valor</th>${head}</tr></thead>
      <tbody><tr><th scope="row">Teléfono</th><td>00045</td><td headers="numeric">6789</td></tr></tbody></table>`);
      expect(JSON.stringify(output)).not.toMatch(/00045|6789/);
      expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(
        /00045|6789/,
      );
    },
  );
  it.each([
    ["row", 1],
    ["ROW", 2],
    ["rowgroup", 2],
  ])(
    "keeps the teaching restriction below a horizontal header (%s, %i)",
    async (scope, span) => {
      const markup = `${language}<table>
      <thead><tr><th scope="${scope}" colspan="${span}">Teléfono</th><th>${phone}<br>${continuation}</th></tr></thead>
      <tbody><tr><th data-cite="label">Turno auxiliar</th><td data-cite="condition">Brumés.</td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expectConditionalLanguage(output);
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Brumés."],
      ]);
      expect(JSON.stringify(output)).not.toMatch(
        /000456789|Ficción Rastro Privado/,
      );
      expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(
        /000456789|Ficción Rastro Privado/,
      );
    },
  );

  it.each([
    [
      "<thead>",
      "</thead><tbody><tr><td></td><td></td><td></td></tr></tbody>",
      "th",
      'scope="row"',
    ],
    [
      "<thead>",
      "</thead><tbody><tr><td></td><td></td><td></td></tr></tbody>",
      "th",
      "",
    ],
    ["", "", "td", ""],
    ["", "", "th", 'scope="row"'],
  ])(
    "drops all consecutive parts of a contact across cells (%s %s %s %s)",
    async (before, after, tag, scope) => {
      const row = `<tr><th ${scope}>Teléfono</th><${tag}>00045</${tag}><${tag}>67</${tag}><${tag}>89</${tag}></tr>`;
      const control = await extractLanguageCells(language);
      const { input, output, citations, section } = await extractLanguageCells(
        `${language}<table>${before}${row}${after}</table>`,
      );
      expect(section?.text).toBe(control.section?.text);
      expect(output.fields.languages).toEqual(["Neotano"]);
      expect(citations).toEqual([["language", "Neotano"]]);
      expect(await uamHtmlNormalizer.normalize(input)).toBe(
        await uamHtmlNormalizer.normalize(control.input),
      );
    },
  );

  it("stops a split contact at the next academic pair and preserves its numeric code", async () => {
    const { input, output, section } = await extractLanguageCells(
      `${language}<table><tr><th>Teléfono</th><td>00045</td><td>6789</td><th>Código</th><td>000987654</td></tr></table>`,
      "000987654",
    );
    expect(section?.text).toContain("000987654");
    expect(output.fields.code).toBe("000987654");
    expect(JSON.stringify(output)).not.toMatch(/00045|6789/);
    expect(await uamHtmlNormalizer.normalize(input)).not.toMatch(/00045|6789/);
  });

  it.each([
    [
      "telephone row",
      `<table><tr><th>Teléfono</th><td data-private>${phone}</td></tr></table>`,
    ],
    [
      "telephone pair in a header group",
      `<table><thead><tr><th>Teléfono</th><td data-private>${phone}</td></tr></thead></table>`,
    ],
    [
      "telephone value in a header cell",
      `<table><tr><th>Teléfono</th><th data-private>${phone}</th></tr></table>`,
    ],
    [
      "empty cells surrounding a telephone label",
      `<table><tr><td> </td><th>Teléfono：</th><td>&nbsp;</td><td data-private>${phone}</td></tr></table>`,
    ],
    [
      "telephone cell with its own heading",
      `<table><tr><td><div class="row_header">Teléfono</div><div data-private>${phone}</div></td></tr></table>`,
    ],
    [
      "multiline contact cell",
      `<table><tr><td data-private><p>Teléfono:</p><p>${phone}</p></td></tr></table>`,
    ],
    [
      "adjacent email and telephone pairs",
      `<table><tr><th>Correo:</th><td data-private>ficticio@example.test</td><th>Teléfono</th><th data-private>${phone}</th></tr></table>`,
    ],
    [
      "telephone definition",
      `<dl><dt>Teléfono</dt><dd data-private>${phone}</dd></dl>`,
    ],
    [
      "multiline fax definition",
      `<dl><div><dt>Fax：</dt><dd data-private><p>${phone}</p><p>${continuation}</p></dd>
        <dd data-private>000456780</dd></div></dl>`,
    ],
    [
      "email definition with additional contact text",
      `<dl><dt>Correo electrónico</dt><dd data-private>ficcion@example.test<br>${continuation}</dd></dl>`,
    ],
  ])(
    "redacts the %s before producing text and selectors",
    async (_label, markup) => {
      const { input, output, citations, section } = await extractLanguageCells(
        language + markup,
      );
      const clean = await extractLanguageCells(language);
      const parsed = parseHtmlDocument(
        input.bytes,
        uamExtractionProfile,
        input.contentType,
        true,
      );

      expect(parsed.querySelectorAll("[data-private]")).toEqual([]);
      expect(output.fields).toEqual(clean.output.fields);
      expect(output.qualityReport.needsReview).toBe(false);
      expect(section?.text).toBe("Neotano");
      expect(section?.pairs).toEqual([]);
      expect(citations).toEqual([["language", "Neotano"]]);
      expect(await uamHtmlNormalizer.normalize(input)).toBe(
        await uamHtmlNormalizer.normalize(clean.input),
      );
    },
  );

  it.each([
    ["td", "Teléfono", "last"],
    ["th", "Móvil:", "first"],
  ])(
    "removes multiline contact cells while preserving teaching evidence (%s)",
    async (tag, contactLabel, position) => {
      const academicCells = `
      <${tag}>Idioma</${tag}><td data-cite="language">Neotano</td>
      <${tag} data-cite="label">Turno auxiliar</${tag}>
      <td data-cite="condition">Solo en Brumés.</td>`;
      const contactCells = `<${tag}>${contactLabel}</${tag}>
      <td data-private id="ficcion-privada">${phone}<br>${continuation}</td>`;
      const cells =
        position === "first"
          ? contactCells + academicCells
          : academicCells + contactCells;
      const { input, output, citations, section } = await extractLanguageCells(
        `<table><tr>${cells}</tr></table>`,
      );
      const clean = await extractLanguageCells(
        `<table><tr>${academicCells}</tr></table>`,
      );

      expectConditionalLanguage(output);
      expect(output.fields).toEqual(clean.output.fields);
      expect(section?.text).toBe(clean.section?.text);
      expect(
        section?.pairs.map(({ label, value, valueOffset }) => ({
          label,
          value,
          valueOffset,
        })),
      ).toEqual(
        clean.section?.pairs.map(({ label, value, valueOffset }) => ({
          label,
          value,
          valueOffset,
        })),
      );
      expect(citations).toEqual([
        ["language", "Neotano"],
        ["label", "Turno auxiliar"],
        ["condition", "Solo en Brumés."],
      ]);
      expect(JSON.stringify(output)).not.toMatch(
        /000456789|Ficción Rastro Privado|ficcion-privada/,
      );
      expect(await uamHtmlNormalizer.normalize(input)).toBe(
        await uamHtmlNormalizer.normalize(clean.input),
      );
    },
  );

  it("keeps an academic identifier of the same form beside a private value", async () => {
    const academicCode = "000987654";
    const { input, output } = await extractLanguageCells(
      `${language}<dl><dt>Teléfono</dt><dd>${phone}</dd></dl>`,
      academicCode,
    );
    expect(output.fields.code).toBe(academicCode);
    expect(
      output.document.sections.flatMap(({ pairs }) => pairs),
    ).toContainEqual(
      expect.objectContaining({ label: "Código", value: academicCode }),
    );
    const normalized = await uamHtmlNormalizer.normalize(input);
    expect(normalized).toContain(academicCode);
    expect(normalized).not.toContain(phone);
  });

  it.each(['scope="col"', ""])(
    "preserves the language anchor beside a vertical contact column (%s)",
    async (scope) => {
      const markup = `<table>
      <thead><tr><th ${scope}>Teléfono</th><th ${scope}>Idioma</th></tr></thead>
      <tbody><tr><td data-private>${phone}</td><td data-cite="language">Neotano</td></tr></tbody>
    </table>`;
      const { input, output, citations } = await extractLanguageCells(markup);
      expect(JSON.stringify(output)).not.toContain(phone);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
      expect(citations).toContainEqual(["language", "Neotano"]);
    },
  );

  it("retains a teaching pair after a contact cell carrying its own internal label", async () => {
    const markup = `<table><tr>
      <td data-private><strong class="row_header">Fax:</strong><div>${phone}</div></td>
      <th>Idioma</th><td data-cite="language">Neotano</td>
    </tr></table>`;
    const { input, output, citations } = await extractLanguageCells(markup);
    expect(JSON.stringify(output)).not.toContain(phone);
    expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
    expect(citations).toEqual([["language", "Neotano"]]);
  });

  it.each(["th", "td"])(
    "keeps the physical boundary of an empty contact pair before a teaching pair (%s)",
    async (key) => {
      const pair = `<${key}>Idioma</${key}><td data-cite="value">Neotano</td>`;
      const row = `<${key}>Teléfono</${key}><td></td>${pair}`;
      const candidate = await extractLanguageCells(
        `<table><tr>${row}</tr></table>`,
      );
      const control = await extractLanguageCells(
        `<table><tr>${pair}</tr></table>`,
      );
      expect(candidate.output.fields.languages).toEqual(["Neotano"]);
      expect(candidate.output.qualityReport).toEqual(
        control.output.qualityReport,
      );
      expect(candidate.citations).toEqual([["value", "Neotano"]]);
      expect(await uamHtmlNormalizer.normalize(candidate.input)).toBe(
        await uamHtmlNormalizer.normalize(control.input),
      );
    },
  );

  it.each(["Idioma 2027/28", "1.7. Idioma", "Periodo 2"])(
    "keeps a numbered academic heading beside an implicit contact column (%s)",
    async (title) => {
      const { input, output, citations, section } =
        await extractLanguageCells(`<table>
        <thead><tr><th>Teléfono</th><th data-cite="title">${title}</th></tr></thead>
        <tbody><tr><td data-private>${phone}</td><td data-cite="value">Neotano</td></tr></tbody>
      </table>`);
      expect(JSON.stringify(output)).not.toContain(phone);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(phone);
      expect(section?.text).toContain(title);
      expect(citations).toContainEqual(["value", "Neotano"]);
    },
  );

  it("redacts a wrapped telephone value in a header followed by another row", async () => {
    const markup = `<table>
      <thead><tr><th>Teléfono</th><th data-private>${phone}<br>${continuation}</th></tr></thead>
      <tbody><tr><td></td><td data-cite="value">Neotano</td></tr></tbody>
    </table>`;
    const { input, output, citations } = await extractLanguageCells(markup);
    for (const privateText of [phone, continuation]) {
      expect(JSON.stringify(output)).not.toContain(privateText);
      expect(await uamHtmlNormalizer.normalize(input)).not.toContain(
        privateText,
      );
    }
    expect(citations).toContainEqual(["value", "Neotano"]);
  });
});
