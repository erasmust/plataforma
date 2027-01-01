import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { parse } from "node-html-parser";
import { parse as parseHtml5, serialize } from "parse5";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { computeFingerprints } from "../normalizer.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import { DEFAULT_USER_AGENT, RobotsCache } from "../robots.ts";
import {
  buildUamGuideUrl,
  buildUamListingUrl,
  discoverUamGuides,
  parseUamGuideUrl,
  parseUamListingHtml,
  toSigmaAcademicYear,
  UAM_CONNECTOR_ID,
  UAM_MIN_INTERVAL_SECONDS,
  UAM_NORMALIZER_VERSION,
  uamExtractionProfile,
  uamHtmlNormalizer,
} from "./uam.ts";

function buildFictitiousUamGuideHtml(
  options: {
    englishTabNoise?: string;
    coordinatorName?: string;
    privateContent?: string;
  } = {},
): Uint8Array {
  const englishNoise =
    options.englishTabNoise ??
    "This is a non-sworn machine translation and may contain errors.";
  const coordinatorName =
    options.coordinatorName ?? "Dra. Coordinadora Ficticia UAM";

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">
  <meta name="author" content="Prof. Metadato Ficticio UAM">
  <title>Guía Docente Ficticia SIGMA</title>
</head>
<body>
  <div id="tab-en" data-lang="en">
    <p>${englishNoise}</p>
    <h1>Machine Learning Fictitious Wrong English Tab</h1>
    <dl>
      <dt>1.0. Code</dt><dd>99999</dd>
      <dt>1.5. Semester</dt><dd>First (wrong)</dd>
      <dt>1.6. Number of ECTS credits</dt><dd>99.0</dd>
      <dt>1.7. Language of instruction</dt><dd>English</dd>
    </dl>
    <h2>1.12. Learning outcomes</h2>
    <p>Wrong English machine translation outcomes.</p>
    <h2>1.13. Contents</h2>
    <p>Wrong English machine translation contents.</p>
  </div>

  <div id="tab-es" data-lang="es">
    <h1 class="titulo-asignatura">Aprendizaje Automático Ficticio</h1>
    <table>
      <tr><th>Código</th><td>20077</td></tr>
      <tr><th>1.1. Materia</th><td>Ciencia de Datos</td></tr>
      <tr><th>1.4. Curso</th><td>3</td></tr>
      <tr><th>1.5. Semestre</th><td>Segundo semestre</td></tr>
      <tr><th>1.6. Número de créditos ECTS</th><td>6.0</td></tr>
      <tr><th>1.7. Idioma</th><td>Español</td></tr>
    </table>

    <h2>1.11. Coordinador/a de la asignatura</h2>
    <p>${coordinatorName} - <a href="https://autoservicio.uam.es/paginas-blancas/ficha?id=999">https://autoservicio.uam.es/paginas-blancas/ficha?id=999</a></p>
    <p>Correo: coordinacion.ficticia@uam.test · Tel.: +34 91 555 77 88</p>

    <h2>1.12. Competencias y resultados de aprendizaje</h2>
    <p>Diseñar, entrenar y validar modelos supervisados y no supervisados con rigor estadístico.</p>

    <h2>1.13. Contenidos</h2>
    <p>Tema 1: Regresión, clasificación y regularización.</p>
    ${options.privateContent ?? ""}
    <p>Tema 2: Árboles de decisión, ensembles y evaluación sin fuga de datos. Consultas: ayuda.ficticia@uam.test (https://autoservicio.uam.es/paginas-blancas/docente-ficticio).</p>
  </div>
</body>
</html>`;

  return new Uint8Array(Buffer.from(html, "latin1"));
}

describe("UAM SIGMA HTML connector parsers, normalizer and extraction profile (I1-09, FU-02)", () => {
  it("extracts a large bilingual guide without decoding inline images or changing its text fingerprint", async () => {
    const body = "A".repeat(3 * 1024 * 1024);
    const image = (data: string) =>
      `<img src="data:image/jpeg;base64,${data}" alt=""/>`;
    const guide = (data: string) =>
      buildFictitiousUamGuideHtml({
        privateContent: image(data),
        englishTabNoise: image(data),
      });
    const bytes = guide(body);
    const input = {
      bytes,
      contentType: "text/html; charset=ISO-8859-1",
      url: "https://example.test/guide",
    };
    const before = Buffer.from(bytes);
    const output = await extractDocument(input, uamExtractionProfile);
    expect(output.fields.contents).toContain("Regresión, clasificación");
    expect(output.fields.contents).toContain("Árboles de decisión");
    expect(JSON.stringify(output)).not.toMatch(
      /AAAAA|@uam\.test|99999|Coordinadora Ficticia/,
    );
    const large = await computeFingerprints(input, uamHtmlNormalizer);
    const small = await computeFingerprints(
      { ...input, bytes: guide("AAAA") },
      uamHtmlNormalizer,
    );
    expect(large.normalizerVersion).toBe(UAM_NORMALIZER_VERSION);
    expect(large.fileSha256).not.toBe(small.fileSha256);
    expect(large.normalizedTextSha256).toBe(small.normalizedTextSha256);
    expect(Buffer.compare(before, bytes)).toBe(0);
  });

  it("compacts quoted image sources after other attributes only in the opted-in profile", async () => {
    const bytes = buildFictitiousUamGuideHtml({
      privateContent:
        '<img alt="" src=\'data:image/png;base64,' +
        "A".repeat(5 * 1024 * 1024) +
        "'/>",
    });
    const output = await extractDocument({ bytes }, uamExtractionProfile);
    expect(output.fields.contents).toContain("Regresión, clasificación");
    await expect(
      extractDocument(
        { bytes },
        { ...uamExtractionProfile, compactInlineImages: false },
      ),
    ).rejects.toThrow(/byte limit/);
  });

  it("retains the HTML parser limits for large text, malformed images and oversized envelopes", async () => {
    for (const privateContent of [
      "x".repeat(5 * 1024 * 1024),
      '<img src="data:image/jpeg;base64,' +
        "A".repeat(5 * 1024 * 1024) +
        '!" />',
      '<img src="data:image/jpeg;base64,' +
        "A".repeat(8 * 1024 * 1024) +
        '" />',
    ]) {
      await expect(
        extractDocument(
          { bytes: buildFictitiousUamGuideHtml({ privateContent }) },
          uamExtractionProfile,
        ),
      ).rejects.toThrow(/byte limit/);
    }
  });

  it("removes staff names in placement and final-project labels inside academic content", async () => {
    const makeGuide = (name: string) => ({
      bytes: buildFictitiousUamGuideHtml({
        privateContent: `<p>Tutor/a de prácticas: ${name}</p>
        <dl><dt>Director/a de TFG</dt><dd>${name}</dd></dl>`,
      }),
      contentType: "text/html; charset=ISO-8859-1",
      url: "https://example.test/guides/20077",
    });
    const original = makeGuide("Persona Ficticia");
    const extraction = await extractDocument(original, uamExtractionProfile);
    const normalized = await uamHtmlNormalizer.normalize(original);

    expect(JSON.stringify(extraction)).not.toContain("Persona Ficticia");
    expect(normalized).toEqual(
      await uamHtmlNormalizer.normalize(makeGuide("Otro Nombre Ficticio")),
    );
    expect(extraction.fields.contents).toContain("Tema 1");
    expect(extraction.fields.contents).toContain("Tema 2");
  });

  it("keeps ambiguous credits and periods by plan pending review", async () => {
    const bytes = Buffer.from(
      `<html><body><div id="pilles">
        <h2>90101 - Asignatura Ficticia</h2>
        <h3>1.5. Semestre</h3>
        <p>590-Segundo semestre</p><p>591-Primer semestre</p>
        <h3>1.6. Número de créditos ECTS</h3><p>6 o 12 ECTS</p>
        <h3>1.7. Idioma</h3><p>Español</p>
        <h3>1.13. Contenidos</h3><p>Temario ficticio de ejemplo.</p>
      </div></body></html>`,
      "latin1",
    );
    const extraction = await extractDocument(
      { bytes, contentType: "text/html; charset=ISO-8859-1" },
      uamExtractionProfile,
    );
    expect(extraction.fields.period).toBeNull();
    expect(extraction.fields.credits).toBeNull();
    expect(extraction.qualityReport.reasons).toEqual([
      "missing:credits",
      "missing:period",
    ]);
  });

  it("uses the populated Spanish guide panel and keeps conditional language as a citation", async () => {
    const html = `<html><body>
        <div id="pilles"><div id="accordiones"><h3>Panel auxiliar</h3></div></div>
        <div id="pillen"><h2>90999 - Wrong title</h2><h3>1.6. Credits</h3><p>99</p></div>
        <div id="pilles"><div id="accordiones">
          <h2>90101 - Asignatura Ficticia</h2>
          <h3>1.5. Semestre</h3><p>Primer semestre</p>
          <h3>1.6. Número de créditos ECTS</h3><p>6.0</p>
          <h3>1.7. Idioma</h3><p>Español o inglés, según grupo</p>
          <h3>1.13. Contenidos</h3><p>Temario ficticio de ejemplo.</p>
        </div></div>
      </body></html>`;
    const bytes = Buffer.from(html, "latin1");
    const extraction = await extractDocument(
      { bytes, contentType: "text/html; charset=ISO-8859-1" },
      uamExtractionProfile,
    );
    expect(extraction.fields.code).toBe("90101");
    expect(extraction.fields.credits?.value).toBe("6.0");
    expect(extraction.fields.languages).toEqual([]);
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(extraction.fragments).toContainEqual(
      expect.objectContaining({
        field: "languages",
        text: "Español o inglés, según grupo",
      }),
    );
    const contents = extraction.fragments.find((f) => f.field === "contents");
    const headings = parse(html).querySelectorAll(
      contents?.locator.selector ?? "missing",
    );
    expect(headings.map((heading) => heading.text)).toEqual([
      "1.13. Contenidos",
    ]);
    expect(headings[0]?.nextElementSibling?.text).toBe(contents?.text);
  });

  it("builds and parses canonical listing and guide URLs and normalizes academic years", () => {
    expect(toSigmaAcademicYear("2026-27")).toBe("2026");
    expect(toSigmaAcademicYear("2026")).toBe("2026");

    const listingUrl = buildUamListingUrl({
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica/",
      academicYear: "2026-27",
      centreCode: "350",
      planCode: "771",
    });
    expect(listingUrl).toBe(
      "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]BuscarPubGuiaDocAs?entradaPublica=true&idiomaPais=es.ES&_anoAcademico=2026&_centro=350&_planEstudio=771",
    );

    const guideUrl = buildUamGuideUrl({
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      formFields: {
        _codigoPlan: "771",
        _codAsignatura: "20077",
        _anoAcademico: "2026",
        _docentes: "Prof. Debe Eliminarse",
        _campoNoPermitido: "valor-privado",
        _centroDesc20077: "350",
      },
    });
    expect(guideUrl).not.toContain("Debe");
    expect(guideUrl).not.toContain("_docentes");
    expect(guideUrl).not.toContain("_campoNoPermitido");
    expect(guideUrl).not.toContain("_centroDesc20077");

    const parsed = parseUamGuideUrl(
      `${guideUrl}&_campoExtra=no-permitido&profesor=Dr.%20Oculto`,
    );
    expect(parsed).toEqual({
      endpointUrl:
        "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs",
      formFields: {
        _anoAcademico: "2026",
        _codAsignatura: "20077",
        _codigoPlan: "771",
      },
    });
  });

  it("strips the teachers column completely from the UAM listing HTML before reading rows (FU-02, D18)", () => {
    const listingHtml = `<!DOCTYPE html>
    <html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_centroDesc" value="Escuela Politécnica Superior" />
        <input type="hidden" name="_estudioDesc" value="Grado en Ciencia e Ingeniería de Datos" />
        <input type="hidden" name="_codigoPlan" value="771" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Semestre</th>
            <th>Grupos</th>
            <th>Docentes</th>
            <th>Idioma</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>3</td>
            <td>20077</td>
            <td>
              Aprendizaje Automático Ficticio
              <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
                <input type="hidden" name="_codAsignatura" value="20077" />
                <input type="hidden" name="_numGrupos" value="2" />
                <input type="hidden" name="_codigoCurso" value="3" />
                <input type="hidden" name="_docentesLista" value="Prof. Oculto Ficticio" />
              </form>
            </td>
            <td>6.0</td>
            <td>2</td>
            <td>2311, 2312</td>
            <td>Prof. Docente Listado Uno; Dra. Docente Listado Dos</td>
            <td>Español</td>
          </tr>
          <tr>
            <td>2</td>
            <td>20042</td>
            <td>Estadística Aplicada Ficticia</td>
            <td>6.0</td>
            <td>1</td>
            <td>2211</td>
            <td>Prof. Docente Listado Tres</td>
            <td>Español</td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(listingHtml, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.droppedTeacherCells).toBe(2);
    expect(parsed.guides).toHaveLength(2);
    expect(parsed.guides[0]).toMatchObject({
      code: "20077",
      title: "Aprendizaje Automático Ficticio",
      courseYear: "3",
      credits: "6.0",
      period: "2",
      language: "Español",
      formFields: {
        _anoAcademico: "2026",
        _centroDesc: "Escuela Politécnica Superior",
        _codAsignatura: "20077",
        _codigoCurso: "3",
        _codigoPlan: "771",
        _estudioDesc: "Grado en Ciencia e Ingeniería de Datos",
        _numGrupos: "2",
      },
    });
    expect(parsed.guides[1]).toMatchObject({
      code: "20042",
      title: "Estadística Aplicada Ficticia",
      courseYear: "2",
      credits: "6.0",
      period: "1",
      language: "Español",
    });

    const serialized = JSON.stringify(parsed.guides);
    for (const forbidden of [
      "Docente Listado Uno",
      "Docente Listado Dos",
      "Docente Listado Tres",
      "Oculto Ficticio",
      "_docentesLista",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("parses live-shaped UAM SIGMA shared-form listing with 'Grupos de la asignatura e idioma' header and suffixed hidden inputs (FU-02)", () => {
    const liveShapedHtml = `<!DOCTYPE html>
    <html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
        <input type="hidden" name="_anoAcademico" value="2026" />
      </form>
      <input type="hidden" id="_numGrupos19958" value="1" />
      <input type="hidden" id="_centroDesc19958" value="Escuela Politécnica Superior" />
      <input type="hidden" id="_estudioDesc19958" value="Grado en Ciencia e Ingeniería de Datos" />
      <input type="hidden" id="_codigoPlan19958" value="771" />
      <input type="hidden" id="_codigoCurso19958" value="4" />
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Centro</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e idioma</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>4</td>
            <td>EPS</td>
            <td>19958</td>
            <td><a href="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','19958')">CIBERSEGURIDAD FICTICIA</a></td>
            <td>6.0</td>
            <td>Segundo semestre</td>
            <td>Grupo 411 · Español</td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(liveShapedHtml, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.guides).toHaveLength(1);
    expect(parsed.guides[0]).toMatchObject({
      code: "19958",
      title: "CIBERSEGURIDAD FICTICIA",
      courseYear: "4",
      credits: "6.0",
      period: "Segundo semestre",
      formFields: {
        _anoAcademico: "2026",
        _centroDesc: "Escuela Politécnica Superior",
        _codAsignatura: "19958",
        _codigoCurso: "4",
        _codigoPlan: "771",
        _estudioDesc: "Grado en Ciencia e Ingeniería de Datos",
        _numGrupos: "1",
      },
    });
  });

  it("extracts ONLY the Spanish tab in ISO-8859-1, preserves 6.0 ECTS and strips 1.11 Coordinador/a and paginas-blancas (FU-02)", async () => {
    const bytes = buildFictitiousUamGuideHtml();
    const output = await extractDocument(
      { bytes, contentType: "text/html; charset=ISO-8859-1" },
      uamExtractionProfile,
    );

    expect(output.profileId).toBe(UAM_CONNECTOR_ID);
    expect(output.fields.code).toBe("20077");
    expect(output.fields.title).toBe("Aprendizaje Automático Ficticio");
    expect(output.fields.credits).toEqual({
      value: "6.0",
      system: "ECTS",
      raw: "6.0",
    });
    expect(output.fields.period).toBe("Segundo semestre");
    expect(output.fields.languages).toEqual(["Español"]);
    expect(output.fields.learningOutcomes).toContain("rigor estadístico");
    expect(output.fields.contents).toContain("Regresión, clasificación");
    expect(output.qualityReport.needsReview).toBe(false);
    expect(output.qualityReport.missingFields).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toEqual([]);

    const serialized = JSON.stringify({
      fields: output.fields,
      fragments: output.fragments,
      document: output.document,
    });
    for (const forbidden of [
      "Wrong English Tab",
      "Wrong English machine translation",
      "99999",
      "99.0",
      "English",
      "Metadato Ficticio UAM",
      "1.11. Coordinador",
      "Coordinadora Ficticia UAM",
      "paginas-blancas",
      "coordinacion.ficticia@uam.test",
      "ayuda.ficticia@uam.test",
      "555 77 88",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(output.pii.breakdown.metadata).toBe(1);
    expect(output.pii.breakdown.sections).toBeGreaterThanOrEqual(1);
    expect(output.pii.breakdown.personalUrls).toBeGreaterThanOrEqual(1);
    expect(output.pii.breakdown.emails).toBeGreaterThanOrEqual(1);
  });

  it("also strips 1.11 Coordinador/a when rendered as a two-cell table row", async () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <div id="tab-es">
        <h1>Bases de Datos Ficticias</h1>
        <table>
          <tr><td>Código</td><td>20088</td></tr>
          <tr><td>1.5. Semestre</td><td>Primer semestre</td></tr>
          <tr><td>1.6. Número de créditos ECTS</td><td>6.0</td></tr>
          <tr><td>1.7. Idioma</td><td>Español</td></tr>
          <tr><td>1.11. Coordinador/a</td><td>Dr. Coordinador En Tabla Ficticio</td></tr>
        </table>
        <h2>1.12. Competencias y resultados de aprendizaje</h2>
        <p>Modelar esquemas relacionales normalizados.</p>
        <h2>1.13. Contenidos</h2>
        <p>Álgebra relacional, SQL y control de concurrencia.</p>
      </div>
    </body></html>`;

    const output = await extractDocument(
      {
        bytes: new Uint8Array(Buffer.from(html, "latin1")),
        contentType: "text/html",
      },
      uamExtractionProfile,
    );

    expect(output.fields.code).toBe("20088");
    expect(output.fields.credits?.value).toBe("6.0");
    expect(JSON.stringify(output)).not.toContain(
      "Coordinador En Tabla Ficticio",
    );
  });

  it.each([
    "<p>Docente / Lecturer: Marcador Privado Ficticio</p>",
    "<p>Docente/Lecturer:</p><p>Marcador Privado</p>",
    "<p>Docente / Lecturer:<br>Marcador Privado Ficticio</p>",
    "<p>Nombre y apellidos: Primer Nombre</p><p>Marcador Privado Ficticio</p>",
    "<p>Nombre y apellidos: Primer Nombre</p><div>marcador privado ficticio</div>",
    "<p>Nombre y apellidos: Marcador Privado Ficticio</p>",
    "<p>Nombre y apellidos:</p><p>Marcador Privado Ficticio</p>",
    "<p>Nombre y apellidos:</p><p>Marcador Privado</p><p>Segundo Marcador Privado</p>",
    "<p>Nombre y apellidos:</p><p>Marcador Privado</p><p>segundo marcador privado</p>",
    "<h4>Name and surname</h4><div>Marcador Privado</div><div>Segundo Marcador Privado</div>",
    "<p>Nombre y apellidos:<br>Marcador Privado<br>Segundo Marcador Privado</p>",
    "<p>First name and surname: Marcador Privado Ficticio</p>",
    "<p>Name and surname: Marcador Privado Ficticio</p>",
    "<h4>Nombre y apellidos: Marcador Privado Ficticio</h4>",
    "<h3>Nombre y apellidos</h3><p>Marcador Privado Ficticio</p>",
  ])(
    "redacts labeled names inside outcomes before extracting or fingerprinting (%#)",
    async (label) => {
      const bytes = Buffer.from(
        '<html><body><div id="pilles"><h2>12345 - Materia ficticia</h2>' +
          "<h3>1.12. Competencias y resultados de aprendizaje</h3>" +
          "<p>Calcular la complejidad.</p>" +
          label +
          "<h3>1.13. Contenidos</h3><p>Grafos.</p></div></body></html>",
        "latin1",
      );
      const output = await extractDocument({ bytes }, uamExtractionProfile);
      const normalized = await uamHtmlNormalizer.normalize({
        bytes,
        url: "https://example.test/guide",
        contentType: "text/html",
      });
      expect(output.fields.learningOutcomes).toBe("Calcular la complejidad.");
      expect(output.fields.contents).toBe("Grafos.");
      expect(normalized).toContain("Calcular la complejidad.");
      expect(JSON.stringify([output, normalized])).not.toMatch(
        /Marcador Privado|Nombre y apellidos/i,
      );
    },
  );

  it.each([
    "<h4>Nombre y apellidos</h4><p>Marcador Privado</p>",
    "<table><tr><td>Grupo</td><td>A</td><td>Nombre y apellidos</td><td>Marcador Privado</td></tr><tr><td>Tema</td><td>Grafos</td><td>Subtema</td><td>Arboles</td></tr></table>",
    "<table><tr><td>Tipo</td><td>Nombre y apellidos</td></tr><tr><td>Grupo</td><td>Marcador Privado</td></tr></table>",
    "<table><tr><td>Nombre y apellidos</td><td>Tipo</td></tr><tr><td>Marcador Privado</td><td>Grupo</td></tr></table>",
    '<table><tr><td colspan="3">Datos</td></tr><tr><td>Tipo</td><td>Nombre y apellidos</td><td>Grupo</td></tr><tr><td>Materia</td><td>Marcador Privado</td><td>A</td></tr></table>',
  ])("retains academic text adjacent to personal labels (%#)", async (body) => {
    const bytes = Buffer.from(
      '<html><body><div id="pilles"><h2>12345 - Materia ficticia</h2>' +
        "<h3>1.12. Competencias y resultados de aprendizaje</h3><p>Calcular.</p>" +
        body +
        "<p>Clasificar grafos.</p><h3>1.13. Contenidos</h3><p>Grafos.</p></div></body></html>",
      "latin1",
    );
    const result = await extractDocument({ bytes }, uamExtractionProfile);
    const normalized = await uamHtmlNormalizer.normalize({
      bytes,
      url: "https://example.test/guide",
      contentType: "text/html",
    });
    expect(result.fields.learningOutcomes).toContain("Clasificar grafos.");
    expect(normalized).toContain("Clasificar grafos.");
    expect(JSON.stringify([result, normalized])).not.toMatch(
      /Marcador Privado|Nombre y apellidos/i,
    );
  });

  it.each([
    "<h4>Nombre y apellidos: Marcador Privado</h4><p>Grafos Dirigidos</p>",
    "<table><tr><td>Nombre y apellidos</td><td>Marcador Privado</td></tr><tr><td>Tema</td><td>Grafos Dirigidos</td></tr></table>",
  ])("retains a title after a completed personal field (%#)", async (body) => {
    const bytes = buildFictitiousUamGuideHtml({ privateContent: body });
    const result = await extractDocument({ bytes }, uamExtractionProfile);
    const normalized = await uamHtmlNormalizer.normalize({
      bytes,
      url: "https://example.test/guide",
      contentType: "text/html",
    });
    expect(result.fields.contents).toContain("Grafos Dirigidos");
    expect(normalized).toContain("Grafos Dirigidos");
    expect(JSON.stringify([result, normalized])).not.toContain(
      "Marcador Privado",
    );
  });

  it("flags a possible name continuation without disclosing the uncertain text", async () => {
    const bytes = buildFictitiousUamGuideHtml({
      privateContent:
        "<p>Nombre y apellidos:</p><p>Persona Ficticia</p><p>Tramo Ambiguo</p><p>Clasificar grafos.</p>",
    });
    const result = await extractDocument({ bytes }, uamExtractionProfile);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.contents).toContain("Clasificar grafos.");
    expect(JSON.stringify(result)).not.toMatch(
      /Persona Ficticia|Tramo Ambiguo/,
    );
  });

  it("preserves the academic key of the row after a private key-value pair", async () => {
    const bytes = Buffer.from(
      '<html><body><div id="pilles"><h2>89999 - Grafos</h2><table><tr><td>Nombre y apellidos</td><td>Marcador Privado</td></tr><tr><td>Créditos</td><td>6</td></tr></table></div></body></html>',
      "latin1",
    );
    const result = await extractDocument({ bytes }, uamExtractionProfile);
    expect(result.fields.credits?.value).toBe("6");
    expect(JSON.stringify(result)).not.toContain("Marcador Privado");
  });

  it("prefers the original coded course heading to a nested topic and preserves its pre-redaction selector", async () => {
    const html =
      '<html><body><div id="pilles"><div class="coordinador">Hidden</div><div><h2>89999 - Grafos</h2><h3>1.13. Contenidos</h3><h1>Tema concreto</h1></div></div></body></html>';
    const result = await extractDocument(
      { bytes: Buffer.from(html) },
      uamExtractionProfile,
    );
    expect(result.fields.title).toBe("Grafos");
    for (const f of result.fragments.filter((f) =>
      ["code", "title"].includes(f.field),
    )) {
      const { selector, startOffset, endOffset } = f.locator;
      const nodes = parse(html).querySelectorAll(selector ?? "missing");
      expect(nodes).toHaveLength(1);
      expect(nodes[0]?.text.slice(startOffset, endOffset)).toBe(f.text);
    }
  });

  it("normalizes only the Spanish PII-free text so English-tab or coordinator noise does not alter normalizedTextSha256 (AR-13)", async () => {
    const html1 = buildFictitiousUamGuideHtml({
      englishTabNoise: "Translation build v1",
      coordinatorName: "Dr. Uno Ficticio",
    });
    const html2 = buildFictitiousUamGuideHtml({
      englishTabNoise: "Translation build v2 (changed)",
      coordinatorName: "Dra. Dos Ficticia",
    });

    const fp1 = await computeFingerprints(
      {
        bytes: html1,
        contentType: "text/html; charset=ISO-8859-1",
        url: "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs",
      },
      uamHtmlNormalizer,
    );
    const fp2 = await computeFingerprints(
      {
        bytes: html2,
        contentType: "text/html; charset=ISO-8859-1",
        url: "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs",
      },
      uamHtmlNormalizer,
    );

    expect(fp1.fileSha256).not.toBe(fp2.fileSha256);
    expect(fp1.normalizedTextSha256).toBe(fp2.normalizedTextSha256);
    expect(fp1.normalizerVersion).toBe(UAM_NORMALIZER_VERSION);
  });

  describe("headings pasted by the author inside an official section", () => {
    const guide = (contents: string) => `<html><body><div id="pilles">
      <h2>89999 - Curso sintético</h2>
      <div><h3>1.6. Número de créditos ECTS</h3><p>6.0</p></div>
      <div><h3>1.13. Contenidos del programa</h3>${contents}</div>
      <div><h3>1.14. Referencias de consulta</h3><p>Manual ficticio.</p></div>
    </div></body></html>`;
    const extract = (contents: string) =>
      extractDocument(
        { bytes: Buffer.from(guide(contents), "latin1") },
        uamExtractionProfile,
      );

    it("keeps the whole syllabus and cites each part", async () => {
      const contents =
        "<p>Programa detallado</p><ol><li><h4>Grafos</h4><ol><li><p>Caminos</p></li></ol></li></ol><h4>Redes</h4><p>Protocolos</p>";
      const output = await extract(contents);
      expect(output.fields.contents).toBe(
        ["Programa detallado", "Grafos", "Caminos", "Redes", "Protocolos"].join(
          "\n\n",
        ),
      );
      expect(output.qualityReport.missingFields).not.toContain("contents");
      const quotes = output.fragments.filter((f) => f.field === "contents");
      expect(quotes).toHaveLength(5);
      const page = parse(serialize(parseHtml5(guide(contents))));
      for (const { locator } of quotes)
        expect(
          page.querySelectorAll(locator.selector ?? "missing"),
        ).toHaveLength(1);
      expect(output.fields.contents).not.toContain("Manual ficticio");
    });

    it("reads a syllabus that opens with a pasted heading", async () => {
      const output = await extract("<h4>Grafos</h4><p>Caminos</p>");
      expect(output.fields.contents).toBe("Grafos\n\nCaminos");
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    it("adds no doubt to a syllabus without pasted headings", async () => {
      const output = await extract("<p>Grafos y caminos</p>");
      expect(output.fields.contents).toBe("Grafos y caminos");
      expect(output.qualityReport.reasons).not.toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    // Sanitizing does not know every way to name a person. Doubt means review.
    it.each([
      "<h4>Profesora: Persona</h4><h4>Reservada</h4>",
      "<h4>Profesores</h4><p>Persona Reservada</p>",
      "<h4>Profesora:</h4><h4>Persona Reservada</h4>",
      "<h4>Profesorado</h4><h4>Persona Reservada</h4><p>Despacho 1</p>",
      "<h4>Profesora Persona Reservada</h4>",
      "<h4>Responsable</h4><p>Persona Reservada</p>",
      "<h4>Tutorías</h4><p>Persona Reservada</p>",
      "<h4>Coordinación</h4><p>Persona Reservada</p>",
      "<h4>Contacto</h4><p>Persona Reservada</p>",
      "<h4>Dra. Persona Reservada</h4>",
      "<h4>Impartido por Persona Reservada</h4>",
      "<h4>Persona Reservada</h4>",
      "<h4>Reservada, Persona de la</h4>",
      "<h4>Grafos</h4><p>Dr. Persona Reservada</p>",
      "<h4>Grafos</h4><h5>Persona Reservada</h5>",
      // The label is already gone here. Its trace is the text that is missing.
      "<h4>Equipo docente</h4><h4>Teoría</h4><p>Persona Reservada</p>",
      "<h4>Profesorado</h4><p>dato</p><h4>Grupo 1</h4><p>Persona Reservada</p>",
      "<h4>Profesorado</h4><h4>Persona Reservada, lunes</h4>",
      "<h4>Coordinadora</h4><h4>Reservada</h4>",
    ])("withholds a possible person and asks for review: %s", async (block) => {
      const output = await extract(`<p>Programa</p>${block}`);
      expect(output.fields.contents).toContain("Programa");
      expect(JSON.stringify([output.fields, output.fragments])).not.toMatch(
        /Persona|Reservada/,
      );
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    // The surname does not say whose it is. Only the line before does.
    it.each([
      "<h4>Profesora: Persona</h4><p>Reservada</p>",
      "<p>Profesora: Persona</p><p>Reservada de la Reservada</p>",
      "<p>Profesora: Persona<br>Reservada</p>",
      "<h4>Coordinador: Persona</h4><div>Reservada</div>",
      "<h4>Profesora: Persona</h4><ul><li>Reservada Reservada</li></ul>",
      "<h4>Profesora: Persona Reservada</h4><p>Reservada</p>",
      "<h4>Profesora</h4><p>Persona</p><p>Reservada</p>",
      "<p>Profesora: Persona</p><p>Reservada</p><p>Reservada</p>",
    ])("withholds the rest of a name in the next block: %s", async (block) => {
      const output = await extract(
        `<p>Programa</p>${block}<p>Tema 2. Grafos</p>`,
      );
      expect(output.fields.contents).toBe("Programa\nTema 2. Grafos");
      expect(JSON.stringify(output)).not.toMatch(/Persona|Reservada/);
      expect(output.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    // A guest speaker is staff too, also in a syllabus without headings.
    it.each([
      "<h4>Grafos</h4><p>Ponente: Persona Reservada</p>",
      "<h4>Tema 1 - Ponente: Persona Reservada</h4><p>Grafos</p>",
      "<h4>TEMA 1 - PONENTES: PERSONA RESERVADA</h4>",
      "<h4>Ponentes</h4><p>Persona Reservada</p>",
      "<p>Ponente: Persona Reservada</p>",
      "<p>PONENTES: PERSONA RESERVADA</p>",
      "<p>Ponente/a: Persona Reservada</p>",
      "<p>Ponente (UAM): Persona Reservada</p>",
      "<p>Ponente - Persona Reservada</p>",
      "<p>Ponente Persona Reservada</p>",
      "<p>Ponente Reservada</p>",
      "<p>Ponente: Dra. P. Reservada</p>",
      "<p>Ponente</p><p>Persona Reservada</p>",
      "<p><strong>Ponente:</strong> Persona</p><p>Reservada</p>",
      "<ul><li>Ponente: Persona Reservada</li></ul>",
      "<dl><dt>Ponente</dt><dd>Persona Reservada</dd></dl>",
      "<p>Tema 1 - Ponente: Persona Reservada</p>",
      "<p>Tema 1: Grafos. Ponente: Persona</p><p>Reservada</p>",
      "<p>Grafos (ponente: Persona Reservada)</p>",
      "<p>Sesión con la ponente Persona de la Reservada</p>",
      "<p>Conferenciantes: Persona Reservada</p>",
      "<p>Conferenciante invitada: Persona Reservada</p>",
      "<p>Invitado: Persona Reservada</p>",
      "<p>Tema 1 - Invitada: Persona Reservada</p>",
      "<p>Profesora invitada: Persona Reservada</p>",
      "<p>Charla invitada: Persona Reservada</p>",
      "<p>Guest speaker: Persona Reservada</p>",
      "<table><tr><th>Tema</th><th>Ponente</th></tr><tr><td>Grafos</td><td>Persona Reservada</td></tr></table>",
      "<table><tr><td>Tema</td><td>Ponentes</td></tr><tr><td>Grafos</td><td>Persona Reservada</td></tr></table>",
      "<table><tr><th>Ponente</th><td>Persona Reservada</td></tr><tr><th>Tema</th><td>Grafos</td></tr></table>",
      "<table><tr><td>Tema 1</td><td>Grafos. Ponente: Persona Reservada</td></tr></table>",
    ])("withholds a guest speaker: %s", async (block) => {
      const output = await extract(
        `<p>Programa</p>${block}<p>Tema 2. Redes</p>`,
      );
      expect(output.fields.contents).toContain("Programa");
      expect(JSON.stringify([output.fields, output.fragments])).not.toMatch(
        /Persona|Reservada/i,
      );
    });

    // How the label is joined, how the name is cased and where it breaks say
    // nothing about whether it is a name.
    const speakerForms = [
      "Ponente",
      "PONENTES",
      "Tema 1 - Ponente",
      "Tema 1. Grafos. Ponente",
      "Sesión con la ponente",
      "Nombre del ponente",
      "Invitada",
      "Charla invitada",
    ].flatMap((label) =>
      [":", " :", " -", " &ndash;", " &mdash;", "-"].flatMap((separator) =>
        ["Persona Reservada", "persona reservada", "PERSONA RESERVADA"].flatMap(
          (name) => {
            const [first, last] = name.split(" ");
            const start = `${label}${separator}`;
            return ["p", "h4"].flatMap((tag) => [
              `<${tag}>${start} ${name}</${tag}>`,
              `<${tag}>${start} ${first}</${tag}><p>${last}</p>`,
              `<${tag}>${start} ${first}<br>${last}</${tag}>`,
              `<${tag}>${start}</${tag}><p>${name}</p>`,
            ]);
          },
        ),
      ),
    );

    it("withholds a speaker for every separator, case, break and block", async () => {
      const leaks: string[] = [];
      const lostTopics: string[] = [];
      for (const block of speakerForms) {
        const output = await extract(
          `<p>Programa</p>${block}<p>Tema 2. Redes</p>`,
        );
        if (
          /persona|reservada/i.test(
            JSON.stringify([output.fields, output.fragments]),
          )
        )
          leaks.push(block);
        if (!output.fields.contents?.includes("Tema 2. Redes"))
          lostTopics.push(block);
      }
      expect(leaks).toEqual([]);
      expect(lostTopics).toEqual([]);
    }, 60_000);

    it.each([
      "<p>Ponente persona reservada</p>",
      "<p>PONENTE RESERVADA</p>",
      "<p>Tema 1. Ponente Persona</p><p>Reservada</p>",
      "<p>Sesión con la ponente Persona</p><p>Reservada</p>",
      "<p>Ponente, persona reservada</p>",
      "<p>Ponente | persona reservada</p>",
      "<p>Ponente (persona reservada)</p>",
      "<p>Ponente - de la Reservada, Persona</p>",
      "<p>Ponente - moderadora: Persona Reservada</p>",
      "<p>Charla invitada</p><p>Persona Reservada</p>",
      "<p>Charlas invitadas: persona reservada y persona reservada</p>",
      "<ul><li>Ponente - persona</li><li>reservada</li></ul>",
      "<h4>Ponente - Persona</h4><h4>Reservada</h4>",
      "<h4>ponente - persona</h4><h4>reservada</h4>",
    ])("withholds a speaker without a clear label: %s", async (block) => {
      const output = await extract(
        `<p>Programa</p>${block}<p>Tema 2. Redes</p>`,
      );
      expect(output.fields.contents).toContain("Programa");
      expect(JSON.stringify([output.fields, output.fragments])).not.toMatch(
        /persona|reservada/i,
      );
    });

    // What follows a speaker is withheld until a topic or a section starts. What
    // a line looks like cannot decide it: each of these got through once.
    const nameTails = [
      "Reservada (UAM)",
      "Reservada (invitada)",
      "Reservada, profesora titular",
      "Reservada, catedrática de la Universidad Ficticia.",
      "Reservada - Universidad Ficticia",
      "Reservada: Universidad Ficticia",
      "reservada (uam)",
      "Dra. P. Reservada, UAM",
    ].flatMap((tail) => [
      `<p>Ponente: Persona</p><p>${tail}</p>`,
      `<p>Ponente: Persona<br>${tail}</p>`,
      `<p>Ponente - Persona</p><div>${tail}</div>`,
      `<p>Ponente:</p><p>Persona</p><p>${tail}</p>`,
      `<p>Tema 1. Grafos. Ponente: Persona</p><p>${tail}</p>`,
      `<h4>Ponente: Persona</h4><p>${tail}</p>`,
    ]);
    const speakerLists = [
      ["1. ", "2. ", "3. ", "4. "],
      ["1) ", "2) ", "3) ", "4) "],
      ["a) ", "b) ", "c) ", "d) "],
      ["1.- ", "2.- ", "3.- ", "4.- "],
      ["- ", "- ", "- ", "- "],
      ["&ndash; ", "&ndash; ", "&ndash; ", "&ndash; "],
      ["&bull; ", "&bull; ", "&bull; ", "&bull; "],
      ["", "", "", ""],
    ].flatMap((markers) => {
      const people = [
        "Persona Reservada",
        "Otra Ficticia",
        "Tercera Ficticia (UAM)",
        "cuarta ficticia, catedrática",
      ].map((name, index) => `${markers[index]}${name}`);
      const [first, ...rest] = people;
      const all = (tag: string, lines: string[]) =>
        lines.map((line) => `<${tag}>${line}</${tag}>`).join("");
      return [
        `<p>Ponentes: ${first}</p>${all("p", rest)}`,
        `<p>Ponentes: ${people.join("<br>")}</p>`,
        `<p>Ponentes:</p>${all("p", people)}`,
        `<p>Ponentes</p><p>${people.join("<br>")}</p>`,
        `<p>Ponentes:</p><ol>${all("li", people)}</ol>`,
        `<p>Ponentes:</p><ul>${all("li", people)}</ul>`,
        `<p>Ponentes: ${first}</p><ul>${all("li", rest)}</ul>`,
        `<p>Ponentes: ${first}</p><table><tr>${all("td", rest)}</tr></table>`,
        `<p>Ponentes</p><table><tr><td>Tema 1</td>${all("td", people)}</tr></table>`,
        `<table><tr><td>Ponentes: ${people.join("<br>")}</td></tr></table>`,
        `<table><tr><td>Grafos</td><td>Ponentes: ${first}${all("p", rest)}</td></tr></table>`,
        `<p>Conferencias invitadas</p><ul>${all("li", people)}</ul>`,
        `<h4>Ponentes</h4>${all("p", people)}`,
        `<h4>Ponentes: ${first}</h4><ol>${all("li", rest)}</ol>`,
      ];
    });

    it("withholds everything after a speaker until the next topic", async () => {
      const leaks: string[] = [];
      const lostTopics: string[] = [];
      const silent: string[] = [];
      for (const block of [...nameTails, ...speakerLists]) {
        const output = await extract(
          `<p>Programa</p>${block}<p>Tema 2. Redes</p>`,
        );
        if (
          /persona|reservada|ficticia|otra|tercera|cuarta|catedr|titular|invitada|uam/i.test(
            JSON.stringify([output.fields.contents, output.fragments]),
          )
        )
          leaks.push(block);
        if (!output.fields.contents?.includes("Tema 2. Redes"))
          lostTopics.push(block);
        if (!output.qualityReport.reasons.includes("ambiguous_name_boundary"))
          silent.push(block);
      }
      expect(leaks).toEqual([]);
      expect(lostTopics).toEqual([]);
      expect(silent).toEqual([]);
    }, 60_000);

    // The reader already drops what hangs from a heading that is not safe, here
    // also the topic below. It never does so without a review.
    it.each([
      "<h4>Ponente: Persona</h4><h4>Reservada (invitada)</h4>",
      "<h4>Ponente: Persona</h4><h4>Reservada, profesora titular</h4>",
      "<h4>Ponentes: 1. Persona Reservada</h4><h4>2. Otra Ficticia</h4><h4>3. tercera ficticia (UAM)</h4>",
      "<h4>Ponentes:</h4><h4>1. Persona Reservada (UAM)</h4><p>2. Otra Ficticia</p>",
    ])("withholds speakers that go on in other headings: %s", async (block) => {
      const output = await extract(
        `<p>Programa</p>${block}<p>Tema 2. Redes</p>`,
      );
      expect(output.fields.contents).toBe("Programa");
      expect(JSON.stringify([output.fields, output.fragments])).not.toMatch(
        /persona|reservada|ficticia/i,
      );
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    it.each([
      "Tema 2. Redes",
      "UNIDAD II: Redes",
      "Bibliografía",
      "Se estudian las redes y sus protocolos.",
    ])("resumes the syllabus after a speaker at: %s", async (line) => {
      const output = await extract(
        `<p>Ponente: Persona</p><p>Reservada (UAM)</p><p>${line}</p><p>Protocolos de red: capas (OSI)</p>`,
      );
      expect(output.fields.contents).toBe(
        `${line}\nProtocolos de red: capas (OSI)`,
      );
    });

    it.each([
      "Se presenta la Dra. Persona Reservada.",
      "Se analizan los trabajos de Persona Reservada.",
    ])("does not read a person as the next topic: %s", async (line) => {
      const output = await extract(
        `<p>Programa</p><p>Ponente: Otra Ficticia</p><p>${line}</p>`,
      );
      expect(output.fields.contents).toBe("Programa");
    });

    it("stops withholding prose after a limit, but never a list of names", async () => {
      const prose = Array.from(
        { length: 15 },
        (_, i) => `<p>Un grafo tiene vértices y aristas (${i + 1})</p>`,
      ).join("");
      const kept = await extract(`<p>Ponente: Persona Reservada</p>${prose}`);
      expect(kept.fields.contents).toBe(
        "Un grafo tiene vértices y aristas (13)\nUn grafo tiene vértices y aristas (14)\nUn grafo tiene vértices y aristas (15)",
      );
      expect(kept.qualityReport.reasons).toContain("ambiguous_name_boundary");

      const people = Array.from(
        { length: 30 },
        (_, i) => `<li>${i + 1}. Otra Ficticia (UAM), catedrática</li>`,
      ).join("");
      const list = await extract(
        `<p>Programa</p><p>Ponentes:</p><ol>${people}</ol><p>Tema 2. Redes</p>`,
      );
      expect(list.fields.contents).toBe("Programa\nTema 2. Redes");
    });

    it.each([
      "<p>Tema 1. Grafos. Ponente: Persona Reservada</p>",
      "<p>El ponente: voz y gesto</p>",
      "<p>Ponente eficaz</p>",
      "<p>Charla invitada: aplicaciones de los grafos</p>",
      "<table><tr><td>Tema 1</td><td>Grafos. Ponente: Persona Reservada</td></tr></table>",
    ])(
      "asks for review when a topic may go with a speaker: %s",
      async (block) => {
        const output = await extract(`${block}<p>Tema 2. Redes</p>`);
        expect(output.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
      },
    );

    it("keeps the topics around a guest speaker", async () => {
      const output = await extract(
        "<p>Tema 1. Grafos</p><p>Ponente: Persona Reservada</p><p>Tema 2. Redes</p>",
      );
      expect(output.fields.contents).toBe("Tema 1. Grafos\nTema 2. Redes");
    });

    it("asks for review when text follows a speaker inside a topic", async () => {
      const output = await extract(
        "<p>Tema 1. Grafos. Ponente: Persona Reservada</p><p>Se estudian los grafos dirigidos.</p>",
      );
      expect(output.fields.contents).toBe("Se estudian los grafos dirigidos.");
      expect(output.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it.each([
      "El papel del ponente en un debate",
      "Tema 3. El ponente y su público",
      "Ponentes y moderadores",
      "Ponencias de los estudiantes",
      "Técnicas del conferenciante: voz y gesto",
      "Roles: ponente - moderador - público",
      "Ponente, moderador y público",
      "Técnicas del conferenciante - voz y gesto",
      "Cualidades del buen ponente: voz y gesto",
      "Formación para ponentes: voz y gesto",
      "Ponentes en congresos internacionales",
      "Conferencias invitadas: aplicaciones de los grafos",
      "Sistema operativo invitado: Linux y Windows Server",
      "Virtualización: anfitrión e invitado",
    ])("keeps a topic about speakers or guests: %s", async (topic) => {
      const plain = await extract(`<p>${topic}</p><p>Redes</p>`);
      expect(plain.fields.contents).toBe(`${topic}\nRedes`);
      const pasted = await extract(`<h4>${topic}</h4><p>${topic}</p>`);
      expect(pasted.fields.contents).toBe(`${topic}\n\n${topic}`);
    });

    it("keeps capitals that are not a name", async () => {
      const topic = "EL PAPEL DEL PONENTE EN EL DEBATE";
      const output = await extract(`<p>${topic}</p><p>Redes</p>`);
      expect(output.fields.contents).toBe(`${topic}\nRedes`);
    });

    // Same version, same fingerprint: the university did not edit the guide.
    it("does not change the fingerprint of a retained guide", async () => {
      const { normalizedTextSha256, normalizerVersion } =
        await computeFingerprints(
          {
            bytes: Buffer.from(
              guide(
                "<p>Tema 1. Grafos</p><p>Ponente: Persona Reservada</p><p>Tema 2. Redes</p>",
              ),
              "latin1",
            ),
            contentType: "text/html",
            url: "https://ejemplo.es/guia",
          },
          uamHtmlNormalizer,
        );
      expect(normalizerVersion).toBe("uam-sigma-html-norm@1.4.3");
      expect(normalizedTextSha256).toBe(
        "b8e58b65e9180f98a0f564afb34d06fb6f7f643f73f5043d19d7e8207a23bc0d",
      );
    });

    it("notices a guide that only gains the rest of a name", () => {
      const read = (rest: string) =>
        uamHtmlNormalizer.normalize({
          bytes: Buffer.from(
            guide(`<p>Profesora: Persona</p>${rest}<p>Tema 2. Grafos</p>`),
            "latin1",
          ),
          contentType: "text/html",
          url: "https://ejemplo.es/guia",
        });
      const added = read("<p>Reservada</p>");
      expect(added).not.toBe(read(""));
      expect(added).not.toContain("Reservada");
    });

    it("keeps the term that names an academic value", async () => {
      const output = await extract(
        "<p>Profesora: Persona</p><dl><dt>Semestre</dt><dd>Segundo semestre</dd></dl>",
      );
      expect(output.fields.contents).toContain("Semestre");
      expect(output.qualityReport.reasons).not.toContain(
        "ambiguous_name_boundary",
      );
    });

    it("reads a field whose term takes two lines", async () => {
      const output = await extract(
        "<p>Profesora: Persona</p><dl><dt>Número<br>de créditos ECTS</dt><dd>6.0</dd></dl>",
      );
      expect(JSON.stringify(output)).toMatch(/Número\s*de créditos ECTS/);
      expect(output.qualityReport.reasons).not.toContain(
        "ambiguous_name_boundary",
      );
    });

    it("reads a long term once", async () => {
      const started = performance.now();
      const output = await extract(
        `<p>Profesora: Persona</p><dl><dt>${"Reservada<br>".repeat(4_000)}</dt><dd>Tema 2. Grafos</dd></dl>`,
      );
      expect(performance.now() - started).toBeLessThan(4_000);
      expect(JSON.stringify(output)).not.toContain("Reservada");
    });

    it("withholds a surname written as a term", async () => {
      const output = await extract(
        "<p>Profesora: Persona</p><dl><dt>Reservada</dt><dd>Tema 2. Grafos</dd></dl>",
      );
      expect(JSON.stringify(output)).not.toMatch(/Persona|Reservada/);
      expect(output.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it("withholds a long list of loose lines in one pass", async () => {
      const started = performance.now();
      await extract(
        `<p>Profesora: Persona</p>${"Reservada<br>".repeat(4_000)}`,
      );
      expect(performance.now() - started).toBeLessThan(5_000);
    });

    // Without the heading, what hangs from it would read as part of the topics.
    it.each([
      "<h4>Reservada Reservada</h4><p>Otra Persona, despacho 3</p>",
      "<h4>Tutorías</h4><p>Otra Persona, lunes.</p>",
      "<h4>Bibliografía</h4><p>Manual de Redes.</p>",
      "<h4>Evaluación</h4><p>Examen final 70 %.</p>",
    ])("keeps the limit that a heading sets: %s", async (block) => {
      const output = await extract(
        `<p>Tema 1. Grafos</p><p>Profesora: Persona</p>${block}`,
      );
      expect(output.fields.contents).toBe("Tema 1. Grafos");
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    it("asks for review when prose follows a staff line", async () => {
      const output = await extract(
        "<p>Profesora: Persona</p><p>Se estudian los grafos dirigidos.</p>",
      );
      expect(output.fields.contents).toBe("Se estudian los grafos dirigidos.");
      expect(output.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it("asks for review when another staff label follows alone", async () => {
      const output = await extract(
        "<p>Tema 1. Grafos</p><p>Profesora: Persona</p><p>Despacho</p>",
      );
      expect(output.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it("needs no review when a numbered topic follows a staff line", async () => {
      const output = await extract(
        "<p>Profesora: Persona</p><p>Tema 1. Grafos dirigidos</p>",
      );
      expect(output.fields.contents).toBe("Tema 1. Grafos dirigidos");
      expect(output.qualityReport.reasons).not.toContain(
        "ambiguous_name_boundary",
      );
    });

    it.each([
      ["another section", "<h4>1.14. Referencias</h4><p>Ajeno</p>"],
      ["a bibliography", "<h4>Bibliografía</h4><p>Ajeno</p>"],
      ["an assessment", "<h4>4. Evaluación</h4><p>Ajeno</p>"],
      ["a topic outside the section", "<h3>Tema 2</h3><p>Ajeno</p>"],
      ["a numbered topic", "<h3>1.1. Grafos dirigidos</h3><p>Ajeno</p>"],
      ["a similar title", "<h3>2. Metodología de diseño</h3><p>Ajeno</p>"],
      ["working time", "<h4>3. Tiempo de trabajo</h4><p>Ajeno</p>"],
      ["a redacted heading", "<h4>+34 914 971 234</h4><p>Ajeno</p>"],
    ])("stops before %s and says a part may be missing", async (_, block) => {
      const output = await extract(`<h4>Grafos</h4><p>Caminos</p>${block}`);
      expect(output.fields.contents).toBe("Grafos\n\nCaminos");
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:pasted_headings",
      );
    });

    it.each(["Profesorado", "Coordinador/a de la asignatura"])(
      "drops a private %s block pasted among the topics",
      async (heading) => {
        const output = await extract(
          `<h4>Grafos</h4><p>Caminos</p><h4>${heading}</h4><p>Persona Reservada</p><h4>Redes</h4><p>Protocolos</p>`,
        );
        expect(output.fields.contents).toContain("Caminos");
        expect(JSON.stringify(output)).not.toContain("Persona Reservada");
      },
    );
  });

  describe("SIGMA unit lists inside the contents paragraph", () => {
    const unit =
      "<h3>UNIDAD 1: Grafos</h3><ul><li>Árboles y <em>ciclos</em>.</li></ul>";
    const section = "<h3><strong>1.13. Contenidos del programa</strong></h3>";
    const extract = async (body: string) => {
      const html = `<html><body>
        <div id="pillen">${section}<p>${unit.replace("Grafos", "English")}</p></div>
        <div id="pilles"><h2>12345 - Curso sintético</h2>
          <div><h3>1.6. Número de créditos ECTS</h3><p>6.0</p></div>
          <div><h3>1.11. Coordinador/a</h3><p>Dato reservado</p></div>
          <div>${body}</div>
          <div><h3>1.14. Referencias</h3><p>${unit.replace("Grafos", "Bibliografía")}</p></div>
        </div></body></html>`;
      const output = await extractDocument(
        { bytes: Buffer.from(html, "latin1") },
        uamExtractionProfile,
      );
      return { html, output };
    };

    it("cites the complete paragraph, without following units in another section", async () => {
      const units = `${unit}<h3>UNIDAD 2: Caminos</h3><ul><li>Pesos.</li><li>Costes.</li></ul>`;
      const paragraph = `<p>${units}</p>`;
      const { html, output } = await extract(`${section}${paragraph}`);
      const text =
        "UNIDAD 1: Grafos\nÁrboles y ciclos.\nUNIDAD 2: Caminos\nPesos.\nCostes.";
      expect(output.fields.contents).toBe(text);
      const fragments = output.fragments.filter((f) => f.field === "contents");
      expect(fragments).toHaveLength(1);
      const locator = fragments[0]?.locator;
      expect(fragments[0]?.text).toBe(text);
      // The headings close the P in HTML5. Cite the section heading, not an empty P.
      expect(locator).toMatchObject({
        selector: expect.stringMatching(/^body >/),
        startOffset: 0,
        endOffset: text.length,
      });
      const paragraphPath = "#pilles > div:nth-of-type(3) > p";
      expect(parse(html).querySelector(paragraphPath)?.text).toBe(
        text.replaceAll("\n", ""),
      );
      const repaired = parse(serialize(parseHtml5(html)));
      expect(
        repaired.querySelectorAll(paragraphPath).map((node) => node.text),
      ).toEqual(["", ""]);
      const anchors = repaired.querySelectorAll(locator?.selector ?? "missing");
      expect(anchors.map((node) => [node.tagName, node.text])).toEqual([
        ["H3", "1.13. Contenidos del programa"],
      ]);
      expect(
        anchors[0]?.parentNode?.children
          .slice(1)
          .map((n) => n.text)
          .join(""),
      ).toBe(text.replaceAll("\n", ""));
      expect(JSON.stringify(output)).not.toMatch(/English|reservado/);
      expect(JSON.stringify(output.fragments)).not.toContain("Bibliografía");
      expect(
        output.document.sections.some((s) => s.heading === "1.14. Referencias"),
      ).toBe(true);
    });

    it.each([
      `<h3>1.12. Objetivos</h3><p>${unit}</p>`,
      `${section}<p lang="en">${unit}</p>`,
      `${section}<h3>1.14. Referencias</h3><p>${unit}</p>`,
      `${section}<h3>1.11. Coordinador/a</h3><p>${unit}</p>`,
      `${section}<p><h3>Excepciones</h3><ul><li>Otros casos</li></ul></p>`,
      `${section}<p>${unit}<h3>1.14. Referencias</h3><ul><li>Otro</li></ul></p>`,
      `${section}<p>${unit}<h3>Profesorado</h3><ul><li>Dato reservado</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3></p>`,
      `${section}<div class="coordinador">Dato reservado</div><p>${unit}</p>`,
      `${section}<p>${unit}<h3>UNIDAD 2: Otro</h3><ul><li>1.14. Bibliografía</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li><h3>Excepciones</h3>Otra sección</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>Dato <a href="/paginas-blancas">reservado</a></li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>Dato contacto@example.test</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li lang="en">English</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>java.lang.RuntimeException: fallo</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>&mdash;</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>Profesor: Dato reservado</li></ul></p>`,
      `${section}<p><h3>UNIDAD 1: Grafos</h3><ul><li>Ponente: Dato reservado</li></ul></p>`,
    ])("abstains outside an unambiguous unit list (%#)", async (body) => {
      const { output } = await extract(body);
      expect(output.fields.contents).toBeNull();
      expect(output.qualityReport.reasons).toContain("missing:contents");
      expect(output.fragments.some((f) => f.field === "contents")).toBe(false);
    });
  });

  describe("SIGMA original section heading locators", () => {
    const shiftingHead = "<head><noscript><img></noscript></head>";

    describe("HTML5 literal markup", () => {
      const decoy = "<h2>89998 - Señuelo</h2>";
      const heading = "<h2>89999 - Grafos</h2>";
      const guide = (contents: string) =>
        `<html><body><div id="pilles">${contents}</div></body></html>`;

      it.each(["textarea", "title", "xmp", "noembed", "noframes", "iframe"])(
        "rejects a coded heading written as %s text and keeps a real heading",
        async (tag) => {
          const literal = `<${tag}>${decoy}</${tag}>`;
          const alone = await extract(guide(literal));
          expect(alone.fields).toMatchObject({ code: null, title: null });
          expect(alone.fragments).toEqual([]);
          expect(alone.qualityReport.needsReview).toBe(true);

          const html = guide(literal + heading);
          const output = await extract(html);
          expect(output.fields).toMatchObject({
            code: "89999",
            title: "Grafos",
          });
          expect(output.qualityReport.reasons).not.toContain(
            "doubtful:code:multiple_course_codes",
          );
          for (const fragment of output.fragments) {
            const { selector, startOffset, endOffset } = fragment.locator;
            const repaired = parse(serialize(parseHtml5(html)));
            const nodes = repaired.querySelectorAll(selector ?? "missing");
            expect(nodes.map((node) => node.text)).toEqual(["89999 - Grafos"]);
            expect(nodes[0]?.text.slice(startOffset, endOffset)).toBe(
              fragment.text,
            );
          }
        },
      );

      it.each([
        `<plaintext>${decoy}`,
        `<script><!--<script></script>${decoy}--></script>`,
        `<noscript>${decoy}</noscript>`,
      ])(
        "keeps the course identity outside a literal or suppressed block (%#)",
        async (literal) => {
          const alone = await extract(guide(literal));
          expect(alone.fields).toMatchObject({ code: null, title: null });
          const output = await extract(guide(heading + literal));
          expect(output.fields).toMatchObject({
            code: "89999",
            title: "Grafos",
          });
          expect(output.fragments.map(({ text }) => text)).toEqual([
            "89999",
            "Grafos",
          ]);
        },
      );

      it("filters literal labels, CSS values and headings before selecting fields", async () => {
        const output = await extract(
          guide(`<textarea>
          <dl><dt>Código</dt><dd>89998</dd><dt>Asignatura</dt><dd>Señuelo</dd></dl>
          <p data-field="code">89997</p><h1>Título de ejemplo</h1>
          <h3>1.13. Contenidos</h3><p>Texto de ejemplo.</p>
          </textarea>${heading}<h3>1.13. Contenidos</h3><p>Comparar árboles.</p>`),
        );
        expect(output.fields).toMatchObject({
          code: "89999",
          title: "Grafos",
          contents: "Comparar árboles.",
        });
        expect(output.fragments.map(({ text }) => text)).toEqual([
          "89999",
          "Grafos",
          "Comparar árboles.",
        ]);
      });

      it("filters apparent CSS matches discarded by HTML5 in a select element", async () => {
        const output = await extract(
          guide(`<select>${decoy}
          <p data-field="code">89997</p><h1>Título de ejemplo</h1>
          </select>${heading}`),
        );
        expect(output.fields).toMatchObject({ code: "89999", title: "Grafos" });
        expect(output.fragments.map(({ text }) => text)).toEqual([
          "89999",
          "Grafos",
        ]);
      });
    });

    it.each([
      [shiftingHead, "<h2>89999 - Grafos</h2>"],
      [shiftingHead, '<p data-field="code">89999</p><h1>Grafos</h1>'],
      [
        "",
        "<div><h1>Tema concreto</h1><noscript></div></noscript><h2>89999 - Grafos</h2></div>",
      ],
    ])(
      "preserves code and title priority even if there is no stable CSS route (%#)",
      async (head, content) => {
        const output = await extract(
          `<html>${head}<body><div id="pilles">${content}</div></body></html>`,
        );
        expect(output.fields).toMatchObject({ code: "89999", title: "Grafos" });
        for (const [field, text] of [
          ["code", "89999"],
          ["title", "Grafos"],
        ]) {
          expect(output.fragments.find((f) => f.field === field)).toMatchObject(
            {
              text,
              locator: { selector: null },
            },
          );
        }
      },
    );

    it.each([
      [shiftingHead, ""],
      ["", '<h3 data-section="1.11">1.13. Contenidos</h3>'],
    ])(
      "retains the unit quote but no selector if the original heading becomes unavailable (%#)",
      async (head, removedHeading) => {
        const output = await extract(`<html>${head}<body><div id="pilles">
        <h3>1.13. Contenidos</h3>${removedHeading}
        <p><h3>UNIDAD 1: Grafos</h3><ul><li>Ciclos.</li></ul></p>
        </div></body></html>`);
        const text = "UNIDAD 1: Grafos\nCiclos.";
        expect(output.fields.contents).toBe(text);
        expect(
          output.fragments.find((f) => f.field === "contents"),
        ).toMatchObject({
          text,
          locator: { selector: null, startOffset: 0, endOffset: text.length },
        });
      },
    );

    it("does not substitute a generic section heading for an unlocatable value", async () => {
      const output = await extract(`<html><body><div id="pilles">
        <h3>Información</h3><dl><dt>1.13. Contenidos</dt>
        <noscript></dl></noscript><dd>Comparar árboles.</dd></dl>
        </div></body></html>`);
      expect(
        output.fragments.find((f) => f.field === "contents"),
      ).toMatchObject({
        text: "Comparar árboles.",
        locator: { selector: null },
      });
      expect(output.qualityReport.reasons).toContain(
        "doubtful:contents:unlocatable_evidence",
      );
    });
    it("flags a language citation without a stable path to its value", async () => {
      const output = await extract(`<html><body><div id="pilles">
        <h3>Datos</h3><dl><dt>1.7. Idioma</dt>
        <noscript></dl></noscript><dd>Inglés</dd></dl>
        </div></body></html>`);
      expect(
        output.fragments.find((f) => f.field === "languages"),
      ).toMatchObject({
        text: "Inglés",
        locator: { selector: null },
      });
      expect(output.qualityReport.reasons).toContain(
        "doubtful:languages:unlocatable_evidence",
      );
    });
    const outcomeHeading = "1.12.2. Resultados de aprendizaje";
    const coordination = `<div data-section="1.11" id="persona-ficticia"><h3>1.11. Coordinador/a</h3><p>Persona Ficticia</p></div>`;
    const wrap = (
      previous: string,
      target: string,
      coordinator = coordination,
    ) => `<!doctype html>
      <html><body><div id="pilles"><div id="accordiones">
        <div><h3>1.6. Número de créditos ECTS</h3><p>6.0</p></div>
        ${coordinator}
        <div><h3>1.12.1. Competencias</h3>${previous}</div>
        <div>${target}</div>
        <div><h3>1.12.3. Recursos</h3><p>Otro apartado.</p></div>
      </div></div></body></html>`;
    const extract = (html: string) =>
      extractDocument(
        { bytes: Buffer.from(html, "latin1") },
        uamExtractionProfile,
      );

    it.each([
      "<p>Texto anterior.</p>",
      "<h3>Tema interno</h3><p>Texto anterior.</p>",
    ])(
      "anchors after removed coordination even when the previous block has internal headings (%#)",
      async (previous) => {
        const quote = "Comparar árboles.\nExplicar caminos.";
        const html = wrap(
          previous,
          `<h3>${outcomeHeading}</h3><p>Comparar árboles.</p><p>Explicar caminos.</p>`,
        );
        const output = await extract(html);
        const fragment = output.fragments.find((f) => f.text === quote);
        expect(fragment).toMatchObject({
          field: "learningOutcomes",
          text: quote,
          locator: {
            section: outcomeHeading,
            startOffset: 0,
            endOffset: quote.length,
          },
        });
        const matches = parse(html).querySelectorAll(
          fragment?.locator.selector ?? "missing",
        );
        expect(matches.map((node) => [node.tagName, node.text])).toEqual([
          ["H3", outcomeHeading],
        ]);
        expect(
          matches[0]?.parentNode?.children
            .slice(1)
            .map((child) => child.text)
            .join("\n"),
        ).toBe(quote);
        expect(JSON.stringify(output)).not.toMatch(
          /Persona Ficticia|persona-ficticia/,
        );
      },
    );

    it.each([coordination, ""])(
      "anchors to the second heading before the table when HTML5 closes the paragraph (%#)",
      async (coordinator) => {
        const table =
          "<table><tbody><tr><td>Modelos</td><td>Comparar árboles.</td></tr></tbody></table>";
        const repeated = `<h3>${outcomeHeading}</h3>`;
        const heading = `<h4>${outcomeHeading}</h4>`;
        const output = await extract(
          wrap("", `${repeated}<p>${heading}${table}</p>`, coordinator),
        );
        // The in-body HTML5 rule closes P at the H4 start tag and treats the final
        // orphan </p> as an empty paragraph. This fixture spells out that tree.
        const browserDom = parse(
          wrap("", `${repeated}<p></p>${heading}${table}<p></p>`, coordinator),
        );
        const quote = "Modelos: Comparar árboles.";
        expect(output.fields.learningOutcomes).toBe(quote);
        const fragment = output.fragments.find(
          (f) => f.field === "learningOutcomes",
        );
        expect(fragment).toMatchObject({
          text: quote,
          locator: {
            section: outcomeHeading,
            startOffset: 0,
            endOffset: quote.length,
          },
        });
        const matches = browserDom.querySelectorAll(
          fragment?.locator.selector ?? "missing",
        );
        expect(matches.map((node) => [node.tagName, node.text])).toEqual([
          ["H4", outcomeHeading],
        ]);
        expect(
          matches[0]?.nextElementSibling
            ?.querySelectorAll("td")
            .map((cell) => cell.text)
            .join(": "),
        ).toBe(quote);
        expect(JSON.stringify(output)).not.toMatch(
          /Persona Ficticia|persona-ficticia/,
        );
      },
    );

    it("anchors a mixed contents section by position despite repeated panel IDs", async () => {
      const heading = "1.13. Contenidos";
      const html = wrap(
        "",
        `<h3>${heading}</h3><p>Construir árboles.</p>
        <table><tbody><tr><td>Modelos</td><td>Comparar caminos.</td></tr></tbody></table>`,
      );
      const withDuplicate = html.replace(
        "</body>",
        `<div id="pilles"><div id="accordiones"><div><h3>1.6. Número de créditos ECTS</h3></div><div><h3>${heading}</h3></div></div></div></body>`,
      );
      const quote = "Construir árboles.\nModelos: Comparar caminos.";
      const original = await extract(html);
      const ambiguous = await extract(withDuplicate);
      const fragment = original.fragments.find((f) => f.field === "contents");
      expect(fragment).toMatchObject({
        text: quote,
        locator: { section: heading, startOffset: 0, endOffset: quote.length },
      });
      const matches = parse(html).querySelectorAll(
        fragment?.locator.selector ?? "missing",
      );
      expect(matches.map((node) => [node.tagName, node.text])).toEqual([
        ["H3", heading],
      ]);
      const located = ambiguous.fragments.find((f) => f.field === "contents");
      expect(located).toEqual(fragment);
      const nodes = parse(
        serialize(parseHtml5(withDuplicate)),
      ).querySelectorAll(located?.locator.selector ?? "missing");
      expect(nodes.map((n) => n.text)).toEqual([heading]);
      expect(nodes[0]?.nextElementSibling?.text).toBe("Construir árboles.");
    });

    it("anchors within the Spanish wrapper when another panel shares the ID", async () => {
      const quote = "Comparar árboles.";
      const heading = "1.13. Contenidos";
      const html = wrap("", `<h3>${heading}</h3><p>${quote}</p>`).replace(
        "</body>",
        `<div id="pillen"><div id="accordiones"><div><h3>Traducción ficticia</h3></div></div></div></body>`,
      );
      const output = await extract(html);
      const fragment = output.fragments.find((f) => f.field === "contents");
      const nodes = parse(html).querySelectorAll(
        fragment?.locator.selector ?? "missing",
      );
      expect(nodes.map((node) => node.text)).toEqual([heading]);
      expect(nodes[0]?.closest("#pilles")).toBeTruthy();
      expect(nodes[0]?.nextElementSibling?.text).toBe(quote);
    });

    it("anchors the right heading after HTML5 moves a div before its table", async () => {
      const quote = "Comparar árboles.";
      const heading = "1.13. Contenidos";
      const other = "<div><h3>Otro encabezado</h3></div>";
      const malformedTable = `<table>${other}</table>`;
      const html = wrap(
        "",
        `<h3>${heading}</h3><p>${quote}</p>`,
        malformedTable,
      );
      const repaired = parse(serialize(parseHtml5(html)));
      const previousSelector =
        "#accordiones > div:nth-of-type(3) > h3:first-of-type";
      expect(
        repaired.querySelectorAll(previousSelector).map((node) => node.text),
      ).toEqual(["1.12.1. Competencias"]);
      const output = await extract(html);
      const fragment = output.fragments.find((f) => f.field === "contents");
      expect(fragment).toMatchObject({
        text: quote,
        locator: {
          selector: expect.stringMatching(/^body >/),
          section: heading,
          startOffset: 0,
          endOffset: quote.length,
        },
      });
      const nodes = repaired.querySelectorAll(
        fragment?.locator.selector ?? "missing",
      );
      expect(nodes.map((n) => n.text)).toEqual([heading]);
      expect(nodes[0]?.nextElementSibling?.text).toBe(quote);
    });

    it.each([
      ["h2", "tr", "1.13. Contenidos", "contents"],
      ["h3", "tr", "1.13. Contenidos", "contents"],
      ["h3", "td", outcomeHeading, "learningOutcomes"],
    ])(
      "anchors %s after an orphan %s outside a table",
      async (tag, orphan, heading, field) => {
        const quote = "Comparar árboles.";
        const cell = `<td><div><${tag}>Otro apartado</${tag}></div></td>`;
        const html = wrap(
          "",
          `<${tag}>${heading}</${tag}><p>${quote}</p>`,
          orphan === "tr" ? `<tr>${cell}</tr>` : cell,
        );
        const output = await extract(html);
        const fragment = output.fragments.find((f) => f.field === field);
        expect(fragment).toMatchObject({
          text: quote,
          locator: {
            section: heading,
            startOffset: 0,
            endOffset: quote.length,
          },
        });
        const nodes = parse(serialize(parseHtml5(html))).querySelectorAll(
          fragment?.locator.selector ?? "missing",
        );
        expect(nodes.map((n) => n.text)).toEqual([heading]);
        expect(nodes[0]?.nextElementSibling?.text).toBe(quote);
      },
    );

    it("does not point at another section if scripting changes sibling positions", async () => {
      const html = wrap(
        "",
        "<h3>1.13. Contenidos</h3><p>Comparar árboles.</p>",
      ).replace("<body>", "<head><noscript><img></noscript></head><body>");
      const output = await extract(html);
      const fragment = output.fragments.find((f) => f.field === "contents");
      expect(fragment).toMatchObject({
        text: "Comparar árboles.",
        locator: {
          selector: null,
          section: "1.13. Contenidos",
          startOffset: 0,
          endOffset: 17,
        },
      });
    });

    it("anchors the original heading in tab-es after removing coordination", async () => {
      const quote = "Comparar árboles.";
      const heading = "1.13. Contenidos";
      const html = wrap("", `<h3>${heading}</h3><p>${quote}</p>`).replace(
        '<div id="pilles"><div id="accordiones">',
        '<div><div id="tab-es">',
      );
      const output = await extract(html);
      const fragment = output.fragments.find((f) => f.field === "contents");
      const nodes = parse(html).querySelectorAll(
        fragment?.locator.selector ?? "missing",
      );
      expect(nodes.map((node) => node.text)).toEqual([heading]);
      expect(nodes[0]?.nextElementSibling?.text).toBe(quote);
    });

    it.each(["1.12.2. Resultados de aprendizaje", "1.13. Contenidos"])(
      "keeps the label citation and offsets without exposing a source ID (%#)",
      async (label) => {
        const quote = "Comparar árboles.";
        const html = `<html><body><div id="tab-es"><h3>Datos académicos</h3>
          <div id="persona-ficticia-etiqueta"><p>${label}: ${quote}</p></div></div></body></html>`;
        const output = await extract(html);
        const fragment = output.fragments.find((f) => f.text === quote);
        expect(fragment).toMatchObject({
          locator: {
            selector: expect.stringMatching(/^body >/),
            startOffset: label.length + 2,
            endOffset: label.length + 2 + quote.length,
          },
        });
        expect(JSON.stringify(output)).not.toContain(
          "persona-ficticia-etiqueta",
        );
        const nodes = parse(html).querySelectorAll(
          fragment?.locator.selector ?? "missing",
        );
        expect(nodes.map((n) => n.text)).toEqual([`${label}: ${quote}`]);
      },
    );
  });

  it("extracts and normalizes live-shaped UAM SIGMA Bootstrap #pilles/#accordiones guides strictly from the Spanish tab (FU-02)", async () => {
    const buildLiveShapedSigmaHtml = (options: {
      englishNoise: string;
      coordinatorName: string;
    }) => {
      const html = `<!DOCTYPE html>
      <html lang="es">
      <head>
        <meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">
        <title>Guía Docente SIGMA Ficticia</title>
      </head>
      <body>
        <div id="content">
          <div id="pillen" class="tab-pane fade in ">
            <div id="accordionen" class="panel-group">
              <p>${options.englishNoise}</p>
              <h2>99999 - WRONG ENGLISH MACHINE TRANSLATION</h2>
              <div><h3>1.5. Semester</h3><p>Second semester (wrong)</p></div>
              <div><h3>1.6. Number of ECTS credits</h3><p>99.0</p></div>
              <div><h3>1.7. Language of instruction</h3><p>English</p></div>
              <div><h3>1.13. Course contents</h3><p>Wrong English contents.</p></div>
            </div>
          </div>
          <div id="pilles" class="tab-pane fade in active">
            <div id="accordiones" class="panel-group">
              <div><strong>Curso Académico:</strong> 2026/27</div>
              <h2>Guía Docente</h2>
              <h2><strong>20054 - ÁLGEBRA LINEAL FICTICIA</strong></h2>
              <div>
                <h3><strong>Información de la Guía Docente</strong></h3>
                <p><strong>Código - Nombre:</strong> 20054 - ÁLGEBRA LINEAL FICTICIA</p>
                <p><strong>Titulación:</strong> 771 - Graduado/a en Ciencia e Ingeniería de Datos</p>
              </div>
              <div><h3><strong>1. Detalles de la asignatura</strong></h3></div>
              <div><h3><strong>1.1. Materia</strong></h3><p>Matemáticas</p></div>
              <div><h3><strong>1.5. Semestre</strong></h3><p>Primer semestre</p></div>
              <div><h3><strong>1.6. Número de créditos ECTS</strong></h3><p>6.0</p></div>
              <div><h3><strong>1.7. Idioma</strong></h3><p>Español</p></div>
              <div>
                <h3><strong>1.11. Coordinador/a de la asignatura</strong></h3>
                <div><a href="https://autoservicio.uam.es/paginas-blancas/ver?id=42">${options.coordinatorName}</a></div>
              </div>
              <div><h3><strong>1.12. Competencias y resultados del aprendizaje</strong></h3></div>
              <div>
                <h3><strong>1.12.1. Competencias / Resultados del proceso de formación y aprendizaje</strong></h3>
                <p>CG1 - Resolver problemas matemáticos con rigor.</p>
              </div>
              <div>
                <h3><strong>1.12.2. Resultados de aprendizaje</strong></h3>
                <p>Aplicar espacios vectoriales y transformaciones lineales en ciencia de datos.</p>
              </div>
              <div>
                <h3><strong>1.12.4. El uso de tecnologías de Inteligencia Artificial Generativa (IAGen) en esta asignatura</strong></h3>
                <p>Política de uso de IAGen ficticia que no es un resultado de aprendizaje.</p>
              </div>
              <div>
                <h3><strong>1.13. Contenidos del programa</strong></h3>
                <p>Tema 1: Sistemas lineales, matrices y factorizaciones ortogonales.</p>
                <p>Tema 2: Autovalores, autovectores y descomposición en valores singulares.</p>
              </div>
            </div>
          </div>
        </div>
      </body>
      </html>`;
      return new Uint8Array(Buffer.from(html, "latin1"));
    };

    const bytes1 = buildLiveShapedSigmaHtml({
      englishNoise: "This is a non-sworn machine translation build A.",
      coordinatorName: "Prof. Coordinador Ficticio Uno",
    });
    const bytes2 = buildLiveShapedSigmaHtml({
      englishNoise: "This is a non-sworn machine translation build B.",
      coordinatorName: "Dra. Coordinadora Ficticia Dos",
    });

    const output = await extractDocument(
      { bytes: bytes1, contentType: "text/html; charset=ISO-8859-1" },
      uamExtractionProfile,
    );

    expect(output.fields.code).toBe("20054");
    expect(output.fields.title).toBe("ÁLGEBRA LINEAL FICTICIA");
    expect(output.fields.credits).toEqual({
      value: "6.0",
      system: "ECTS",
      raw: "6.0",
    });
    expect(output.fields.period).toBe("Primer semestre");
    expect(output.fields.languages).toEqual(["Español"]);
    expect(output.fields.learningOutcomes).toContain("CG1 - Resolver");
    expect(output.fields.learningOutcomes).toContain("espacios vectoriales");
    expect(output.fields.learningOutcomes).not.toContain("IAGen");
    expect(output.fields.contents).toContain("factorizaciones ortogonales");
    expect(output.qualityReport.needsReview).toBe(false);
    expect(output.qualityReport.missingFields).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toEqual([]);
    expect(output.fragments.length).toBeGreaterThanOrEqual(7);

    const serialized = JSON.stringify({
      fields: output.fields,
      fragments: output.fragments,
      document: output.document,
    });
    for (const forbidden of [
      "WRONG ENGLISH",
      "99999",
      "99.0",
      "English",
      "non-sworn machine translation",
      "Coordinador Ficticio Uno",
      "paginas-blancas",
      "1.11",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    const fp1 = await computeFingerprints(
      {
        bytes: bytes1,
        contentType: "text/html; charset=ISO-8859-1",
        url: "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs",
      },
      uamHtmlNormalizer,
    );
    const fp2 = await computeFingerprints(
      {
        bytes: bytes2,
        contentType: "text/html; charset=ISO-8859-1",
        url: "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs",
      },
      uamHtmlNormalizer,
    );

    expect(fp1.fileSha256).not.toBe(fp2.fileSha256);
    expect(fp1.normalizedTextSha256).toBe(fp2.normalizedTextSha256);
    expect(fp1.normalizedTextSha256).not.toBe(fp1.fileSha256);
    expect(fp1.normalizerVersion).toBe(UAM_NORMALIZER_VERSION);
  });

  it("strips nested teacher sub-tables inside the live 'Grupos de la asignatura e Idioma' column (FU-02, D18)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi"><input type="hidden" name="_anoAcademico" value="2026" /></form>
      <input type="hidden" id="_numGrupos20054" value="711" />
      <input type="hidden" id="_centroDesc20054" value="350" />
      <input type="hidden" id="_estudioDesc20054" value="2061" />
      <input type="hidden" id="_codigoPlan20054" value="771" />
      <input type="hidden" id="_codigoCurso20054" value="1" />
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Centro</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>350</td>
            <td>20054</td>
            <td>ÁLGEBRA LINEAL FICTICIA</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table>
                <tr>
                  <td>711 - TEORÍA</td>
                  <td>Primer semestre</td>
                  <td>Prof. Docente Anidado Ficticio</td>
                  <td>Castellano</td>
                  <td></td>
                </tr>
              </table>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.droppedTeacherCells).toBe(1);
    expect(parsed.guides).toHaveLength(1);
    expect(parsed.guides[0]).toMatchObject({
      code: "20054",
      title: "ÁLGEBRA LINEAL FICTICIA",
      credits: "6.0",
      period: "Primer semestre",
    });
    expect(JSON.stringify(parsed)).not.toContain("Docente Anidado Ficticio");
  });

  it("preserves allowlisted suffixed hidden inputs inside SIGMA tablesorter-childRow nested tables for two courses with distinct suffixes and values without leaking teachers or non-academic fields (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" id="formu_Edi" action="null" method="post">
        <input type="hidden" name="_anoAcademicoCambiado" id="_anoAcademicoCambiado" value="S" />
        <input type="hidden" name="_codAsignatura" id="_codAsignatura" value="" />
        <input type="hidden" name="_anoAcademico" id="_anoAcademico" value="2026" />
        <input type="hidden" name="_numGrupos" id="_numGrupos" value="" />
        <input type="hidden" name="_centroDesc" id="_centroDesc" value="350 - Escuela Politécnica Superior" />
        <input type="hidden" name="_estudioDesc" id="_estudioDesc" value="" />
        <input type="hidden" name="_codigoPlan" id="_codigoPlan" value="771 - Graduado/a en Ciencia e Ingeniería de Datos" />
        <input type="hidden" name="_codigoCurso" id="_codigoCurso" value="" />
        <input type="hidden" name="incomingStudent" id="incomingStudent" value="N" />
        <input type="hidden" name="entradaPublica" id="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" id="idiomaPais" value="es.ES" />
        <input type="hidden" name="_docentes" value="Prof. Oculto Compartido" />
        <input type="hidden" name="_campoPrivado" value="no-debe-salir" />
      </form>
      <table id="tablaAsignaturas">
        <thead>
          <tr>
            <th>Curso</th>
            <th>Centro</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>350</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">20054</a></td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">ÁLGEBRA LINEAL FICTICIA</a></td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td><a data-target="#accordion3">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6">
              <div id="accordion3">
                <table>
                  <tbody>
                    <input type="hidden" name="_centroDesc20054" id="_centroDesc20054" value="350" />
                    <input type="hidden" name="_estudioDesc20054" id="_estudioDesc20054" value="2061" />
                    <input type="hidden" name="_codigoPlan20054" id="_codigoPlan20054" value="771" />
                    <input type="hidden" name="_codigoCurso20054" id="_codigoCurso20054" value="1" />
                    <input type="hidden" name="_numGrupos20054" id="_numGrupos20054" value="711,7110" />
                    <input type="hidden" name="_docentes20054" id="_docentes20054" value="Prof. Oculto Subtabla Uno" />
                    <input type="hidden" name="_campoExtra20054" id="_campoExtra20054" value="secreto-uno" />
                    <input type="text" id="_numGrupos20054" value="9999" />
                    <tr>
                      <td>711 - TEORÍA</td>
                      <td>Primer semestre</td>
                      <td>Prof. Docente Subtabla Uno</td>
                      <td>Castellano</td>
                      <td></td>
                    </tr>
                    <tr>
                      <td>7110 - PRÁCTICAS</td>
                      <td>Primer semestre</td>
                      <td>Dra. Docente Subtabla Dos</td>
                      <td>Castellano</td>
                      <td></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
          <tr>
            <td>3</td>
            <td>351</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20074')">20074</a></td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20074')">MÉTODOS ESTADÍSTICOS FICTICIOS</a></td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td><a data-target="#accordion23">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6">
              <div id="accordion23">
                <table>
                  <tbody>
                    <input type="hidden" name="_centroDesc20074" id="_centroDesc20074" value="351" />
                    <input type="hidden" name="_estudioDesc20074" id="_estudioDesc20074" value="2062" />
                    <input type="hidden" name="_codigoPlan20074" id="_codigoPlan20074" value="772" />
                    <input type="hidden" name="_codigoCurso20074" id="_codigoCurso20074" value="3" />
                    <input type="hidden" name="_numGrupos20074" id="_numGrupos20074" value="731,7310" />
                    <input type="hidden" name="_profesor20074" id="_profesor20074" value="Dra. Oculta Subtabla Dos" />
                    <input type="hidden" name="_notaInterna20074" id="_notaInterna20074" value="secreto-dos" />
                    <tr>
                      <td>731 - TEORÍA</td>
                      <td>Primer semestre</td>
                      <td>Prof. Docente Subtabla Tres</td>
                      <td>Castellano</td>
                      <td></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026-27",
      planCode: "771",
    });

    expect(parsed.droppedTeacherCells).toBe(3);
    expect(parsed.guides).toHaveLength(2);

    const [first, second] = parsed.guides;
    expect(first).toMatchObject({
      code: "20054",
      title: "ÁLGEBRA LINEAL FICTICIA",
      courseYear: "1",
      credits: "6.0",
      period: "Primer semestre",
      formFields: {
        _anoAcademico: "2026",
        _centroDesc: "350",
        _codAsignatura: "20054",
        _codigoCurso: "1",
        _codigoPlan: "771",
        _estudioDesc: "2061",
        _numGrupos: "711,7110",
        entradaPublica: "true",
        idiomaPais: "es.ES",
        incomingStudent: "N",
      },
      guideUrl:
        "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=350&_codAsignatura=20054&_codigoCurso=1&_codigoPlan=771&_estudioDesc=2061&_numGrupos=711%2C7110&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N",
    });

    expect(second).toMatchObject({
      code: "20074",
      title: "MÉTODOS ESTADÍSTICOS FICTICIOS",
      courseYear: "3",
      credits: "6.0",
      period: "Primer semestre",
      formFields: {
        _anoAcademico: "2026",
        _centroDesc: "351",
        _codAsignatura: "20074",
        _codigoCurso: "3",
        _codigoPlan: "772",
        _estudioDesc: "2062",
        _numGrupos: "731,7310",
        entradaPublica: "true",
        idiomaPais: "es.ES",
        incomingStudent: "N",
      },
      guideUrl:
        "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=351&_codAsignatura=20074&_codigoCurso=3&_codigoPlan=772&_estudioDesc=2062&_numGrupos=731%2C7310&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N",
    });

    for (const guide of parsed.guides) {
      const roundTrip = parseUamGuideUrl(guide.guideUrl);
      expect(roundTrip?.formFields.idiomaPais).toBe("es.ES");
      expect(
        buildUamGuideUrl({ formFields: roundTrip?.formFields ?? {} }),
      ).toBe(guide.guideUrl);
    }

    const serialized = JSON.stringify(parsed);
    for (const forbidden of [
      "Docente Subtabla Uno",
      "Docente Subtabla Dos",
      "Docente Subtabla Tres",
      "Oculto Compartido",
      "Oculto Subtabla Uno",
      "Oculta Subtabla Dos",
      "_docentes",
      "_profesor",
      "_campoPrivado",
      "_campoExtra",
      "_notaInterna",
      "_anoAcademicoCambiado",
      "secreto-uno",
      "secreto-dos",
      "9999",
      "350 - Escuela",
      "771 - Graduado",
      "_centroDesc20054",
      "_centroDesc20074",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("preserves suffixed hidden inputs inside inline nested tables within each course row without crossing values between courses (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi">
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_centroDesc" value="350 - Etiqueta Larga" />
        <input type="hidden" name="_codigoPlan" value="771 - Plan Largo" />
        <input type="hidden" name="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" value="es.ES" />
        <input type="hidden" name="incomingStudent" value="N" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>20054</td>
            <td>ÁLGEBRA LINEAL INLINE</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table>
                <tbody>
                  <input type="hidden" id="_centroDesc20054" value="350" />
                  <input type="hidden" id="_estudioDesc20054" value="2061" />
                  <input type="hidden" id="_codigoPlan20054" value="771" />
                  <input type="hidden" id="_codigoCurso20054" value="1" />
                  <input type="hidden" id="_numGrupos20054" value="711,7110" />
                  <input type="hidden" id="_tutor20054" value="Prof. Inline Ignorado" />
                  <tr>
                    <td>711 - TEORÍA</td>
                    <td>Primer semestre</td>
                    <td>Prof. Docente Inline Uno</td>
                    <td>Castellano</td>
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
          <tr>
            <td>3</td>
            <td>20074</td>
            <td>ESTADÍSTICA INLINE</td>
            <td>6.0</td>
            <td>Segundo semestre</td>
            <td>
              <table>
                <tbody>
                  <input type="hidden" id="_centroDesc20074" value="352" />
                  <input type="hidden" id="_estudioDesc20074" value="2065" />
                  <input type="hidden" id="_codigoPlan20074" value="775" />
                  <input type="hidden" id="_codigoCurso20074" value="3" />
                  <input type="hidden" id="_numGrupos20074" value="735,7350" />
                  <tr>
                    <td>735 - TEORÍA</td>
                    <td>Segundo semestre</td>
                    <td>Dra. Docente Inline Dos</td>
                    <td>Castellano</td>
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.droppedTeacherCells).toBe(2);
    expect(parsed.guides).toHaveLength(2);
    expect(parsed.guides[0]?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20054",
      _codigoCurso: "1",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "711,7110",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(parsed.guides[1]?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "352",
      _codAsignatura: "20074",
      _codigoCurso: "3",
      _codigoPlan: "775",
      _estudioDesc: "2065",
      _numGrupos: "735,7350",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(JSON.stringify(parsed)).not.toContain("Docente Inline");
    expect(JSON.stringify(parsed)).not.toContain("Inline Ignorado");
  });

  it("fails closed on course identity mismatches, crossed child rows, mixed nested tables, conflicting duplicates and teacher-column inputs (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi">
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" value="es.ES" />
        <input type="hidden" name="incomingStudent" value="N" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Docentes</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <!-- 1. Identity conflict: cell code 20101 vs lanzarUrl 20199 -->
          <tr>
            <td>1</td>
            <td>20101</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20199')">CONFLICTO ENLACE</a></td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio A</td>
            <td></td>
          </tr>
          <!-- 2. Identity conflict: cell code 20102 vs row form _codAsignatura 20198 -->
          <tr>
            <td>1</td>
            <td>20102</td>
            <td>CONFLICTO FORMULARIO
              <form name="formu_Edi"><input type="hidden" name="_codAsignatura" value="20198" /></form>
            </td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio B</td>
            <td></td>
          </tr>
          <!-- 3. Crossed childRow: row 20103 paired with 20104's suffixed inputs -->
          <tr>
            <td>1</td>
            <td>20103</td>
            <td>FILA CRUZADA</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio C</td>
            <td><a data-target="#accordion103">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6">
              <div id="accordion103">
                <table>
                  <tbody>
                    <input type="hidden" id="_numGrupos20104" name="_numGrupos20104" value="799" />
                    <input type="hidden" id="_estudioDesc20104" name="_estudioDesc20104" value="2099" />
                    <tr><td>799</td><td>S1</td><td>Prof. Cruzado</td><td>ES</td></tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
          <!-- 4. Row 20104 has NO childRow of its own: must NOT steal 20104 fields from 20103's childRow -->
          <tr>
            <td>2</td>
            <td>20104</td>
            <td>MATERIA AISLADA</td>
            <td>6.0</td>
            <td>Segundo semestre</td>
            <td>
              Prof. En Columna Docentes
              <input type="hidden" id="_numGrupos20104" name="_numGrupos20104" value="888" />
            </td>
            <td></td>
          </tr>
          <!-- 5. Mixed multi-course nested table (both 20105 and 20106 in same nested table) -->
          <tr>
            <td>2</td>
            <td>20105</td>
            <td>SUBTABLA MEZCLADA</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio D</td>
            <td>
              <table>
                <tbody>
                  <input type="hidden" id="_numGrupos20105" value="715" />
                  <input type="hidden" id="_numGrupos20106" value="716" />
                  <tr><td>715</td><td>S1</td><td>Prof. Mezclado</td><td>ES</td></tr>
                </tbody>
              </table>
            </td>
          </tr>
          <!-- 6. Broken data-target accordion linkage (#accordion107 vs #accordion999) -->
          <tr>
            <td>3</td>
            <td>20107</td>
            <td>ACORDEÓN DESALINEADO</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio E</td>
            <td><a data-target="#accordion107">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6">
              <div id="accordion999">
                <table>
                  <tbody>
                    <input type="hidden" id="_numGrupos20107" value="717" />
                    <tr><td>717</td><td>S1</td><td>Prof. Desalineado</td><td>ES</td></tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
          <!-- 7. Conflicting id vs name on suffixed input -->
          <tr>
            <td>3</td>
            <td>20108</td>
            <td>ID Y NAME CRUZADOS</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio F</td>
            <td>
              <table>
                <tbody>
                  <input type="hidden" id="_numGrupos20108" name="_numGrupos20109" value="718" />
                  <tr><td>718</td><td>S1</td><td>Prof. IdName</td><td>ES</td></tr>
                </tbody>
              </table>
            </td>
          </tr>
          <!-- 8. Conflicting duplicate values for same course and field -->
          <tr>
            <td>4</td>
            <td>20110</td>
            <td>DUPLICADO CONFLICTIVO</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>Prof. Ficticio G</td>
            <td>
              <table>
                <tbody>
                  <input type="hidden" id="_numGrupos20110" value="710" />
                  <input type="hidden" id="_numGrupos20110" value="720" />
                  <tr><td>710</td><td>S1</td><td>Prof. Duplicado</td><td>ES</td></tr>
                </tbody>
              </table>
            </td>
          </tr>
          <!-- 9. Valid control course unaffected by preceding broken rows -->
          <tr>
            <td>4</td>
            <td>20111</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20111')">MATERIA VÁLIDA CONTROL</a></td>
            <td>6.0</td>
            <td>Segundo semestre</td>
            <td>Prof. Ficticio H</td>
            <td><a data-target="#accordion111">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6">
              <div id="accordion111">
                <table>
                  <tbody>
                    <input type="hidden" id="_centroDesc20111" name="_centroDesc20111" value="350" />
                    <input type="hidden" id="_estudioDesc20111" name="_estudioDesc20111" value="2061" />
                    <input type="hidden" id="_codigoPlan20111" name="_codigoPlan20111" value="771" />
                    <input type="hidden" id="_codigoCurso20111" name="_codigoCurso20111" value="4" />
                    <input type="hidden" id="_numGrupos20111" name="_numGrupos20111" value="741" />
                    <tr><td>741</td><td>S2</td><td>Prof. Control</td><td>ES</td></tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.guides.map((g) => g.code)).toEqual(["20104", "20111"]);

    // 20104 must NOT receive 799/2099 from 20103's crossed child row nor 888 from the Docentes column.
    expect(parsed.guides[0]?.formFields).toEqual({
      _anoAcademico: "2026",
      _codAsignatura: "20104",
      _codigoCurso: "2",
      _codigoPlan: "771",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });

    // 20111 control row keeps all 10 valid academic fields.
    expect(parsed.guides[1]?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20111",
      _codigoCurso: "4",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "741",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });

    const serialized = JSON.stringify(parsed);
    for (const forbidden of [
      "Prof.",
      "799",
      "888",
      "2099",
      "CONFLICTO",
      "FILA CRUZADA",
      "SUBTABLA MEZCLADA",
      "ACORDEÓN DESALINEADO",
      "ID Y NAME CRUZADOS",
      "DUPLICADO CONFLICTIVO",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("discards a course when its suffixed hidden inputs disagree with its own rowFormFields while still overriding global sharedForm labels (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" id="formu_Edi">
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_centroDesc" value="350 - Escuela Politécnica Superior" />
        <input type="hidden" name="_codigoPlan" value="771 - Graduado/a en Ciencia e Ingeniería de Datos" />
        <input type="hidden" name="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" value="es.ES" />
        <input type="hidden" name="incomingStudent" value="N" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <!-- Conflict on _codigoPlan: suffixed 771 vs rowForm 772 -->
          <tr>
            <td>1</td>
            <td>20201</td>
            <td>CHOQUE PLAN PROPIO
              <form name="formu_Edi">
                <input type="hidden" name="_codAsignatura" value="20201" />
                <input type="hidden" name="_codigoPlan" value="772" />
              </form>
            </td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_codigoPlan20201" value="771" />
                <input type="hidden" id="_centroDesc20201" value="350" />
                <input type="hidden" id="_estudioDesc20201" value="2061" />
                <input type="hidden" id="_codigoCurso20201" value="1" />
                <input type="hidden" id="_numGrupos20201" value="711" />
                <tr><td>711</td><td>S1</td><td>Prof. Choque Plan</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
          <!-- Conflict on _codigoCurso: suffixed 1 vs rowForm 3 -->
          <tr>
            <td>1</td>
            <td>20202</td>
            <td>CHOQUE CURSO PROPIO
              <form name="formu_Edi">
                <input type="hidden" name="_codAsignatura" value="20202" />
                <input type="hidden" name="_codigoCurso" value="3" />
              </form>
            </td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_codigoPlan20202" value="771" />
                <input type="hidden" id="_centroDesc20202" value="350" />
                <input type="hidden" id="_estudioDesc20202" value="2061" />
                <input type="hidden" id="_codigoCurso20202" value="1" />
                <input type="hidden" id="_numGrupos20202" value="712" />
                <tr><td>712</td><td>S1</td><td>Prof. Choque Curso</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
          <!-- Consistent suffixed + rowForm (shared _codigoPlan=771 + disjoint _numGrupos/_codigoCurso) -->
          <tr>
            <td>2</td>
            <td>20203</td>
            <td>MATERIA CONSISTENTE
              <form name="formu_Edi">
                <input type="hidden" name="_codAsignatura" value="20203" />
                <input type="hidden" name="_codigoPlan" value="771" />
                <input type="hidden" name="_codigoCurso" value="2" />
                <input type="hidden" name="_numGrupos" value="721" />
              </form>
            </td>
            <td>6.0</td>
            <td>Segundo semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_codigoPlan20203" value="771" />
                <input type="hidden" id="_centroDesc20203" value="350" />
                <input type="hidden" id="_estudioDesc20203" value="2061" />
                <tr><td>721</td><td>S2</td><td>Prof. Consistente</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
          <!-- Standard live-shaped SIGMA course overriding global sharedForm labels -->
          <tr>
            <td>1</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">20054</a></td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">ÁLGEBRA LINEAL</a></td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td><a data-target="#accordion3">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6"><div id="accordion3"><table><tbody>
              <input type="hidden" id="_centroDesc20054" name="_centroDesc20054" value="350" />
              <input type="hidden" id="_estudioDesc20054" name="_estudioDesc20054" value="2061" />
              <input type="hidden" id="_codigoPlan20054" name="_codigoPlan20054" value="771" />
              <input type="hidden" id="_codigoCurso20054" name="_codigoCurso20054" value="1" />
              <input type="hidden" id="_numGrupos20054" name="_numGrupos20054" value="711,7110" />
              <tr><td>711</td><td>S1</td><td>Prof. Canonico</td><td>ES</td></tr>
            </tbody></table></div></td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.guides.map((g) => g.code)).toEqual(["20203", "20054"]);
    expect(parsed.guides[0]?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20203",
      _codigoCurso: "2",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "721",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(parsed.guides[1]?.guideUrl).toBe(
      "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=350&_codAsignatura=20054&_codigoCurso=1&_codigoPlan=771&_estudioDesc=2061&_numGrupos=711%2C7110&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N",
    );
    expect(JSON.stringify(parsed)).not.toContain("CHOQUE");
    expect(JSON.stringify(parsed)).not.toContain("Escuela Politécnica");
  });

  it("refuses ambiguous conflicting _anoAcademico inherited from sharedForm while preserving self-sufficient rows (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" id="formu_Edi">
        <input type="hidden" name="_anoAcademico" value="2025" />
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_centroDesc" value="350 - Escuela Politécnica Superior" />
        <input type="hidden" name="_codigoPlan" value="771 - Graduado/a en Ciencia e Ingeniería de Datos" />
        <input type="hidden" name="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" value="es.ES" />
        <input type="hidden" name="incomingStudent" value="N" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <!-- Self-sufficient row: supplies its own unambiguous _anoAcademico=2026 -->
          <tr>
            <td>1</td>
            <td>20301</td>
            <td>AUTOSUFICIENTE AÑO
              <form name="formu_Edi">
                <input type="hidden" name="_codAsignatura" value="20301" />
                <input type="hidden" name="_anoAcademico" value="2026" />
              </form>
            </td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_centroDesc20301" value="350" />
                <input type="hidden" id="_estudioDesc20301" value="2061" />
                <input type="hidden" id="_codigoPlan20301" value="771" />
                <input type="hidden" id="_codigoCurso20301" value="1" />
                <input type="hidden" id="_numGrupos20301" value="711,7110" />
                <tr><td>711</td><td>S1</td><td>Prof. Autosuficiente</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
          <!-- Dependent row: lacks its own _anoAcademico so it would inherit ambiguous sharedForm -->
          <tr>
            <td>3</td>
            <td>20302</td>
            <td>DEPENDIENTE AÑO AMBIGUO</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_centroDesc20302" value="350" />
                <input type="hidden" id="_estudioDesc20302" value="2061" />
                <input type="hidden" id="_codigoPlan20302" value="771" />
                <input type="hidden" id="_codigoCurso20302" value="3" />
                <input type="hidden" id="_numGrupos20302" value="731,7310" />
                <tr><td>731</td><td>S1</td><td>Prof. Dependiente</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026-27",
      planCode: "771",
    });

    expect(parsed.guides.map((g) => g.code)).toEqual(["20301"]);
    expect(parsed.guides[0]?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20301",
      _codigoCurso: "1",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "711,7110",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(JSON.stringify(parsed)).not.toContain("20302");
    expect(JSON.stringify(parsed)).not.toContain("2025");
  });

  it("preserves courses whose own suffixed fields override an ambiguous sharedForm _centroDesc while discarding rows that rely on it (I1-09, FU-02)", () => {
    const html = `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
      <form name="formu_Edi" id="formu_Edi">
        <input type="hidden" name="_anoAcademico" value="2026" />
        <input type="hidden" name="_centroDesc" value="350 - Escuela Politécnica Superior" />
        <input type="hidden" name="_centroDesc" value="351 - Centro Conflictivo" />
        <input type="hidden" name="_codigoPlan" value="771 - Graduado/a en Ciencia e Ingeniería de Datos" />
        <input type="hidden" name="entradaPublica" value="true" />
        <input type="hidden" name="idiomaPais" value="es.ES" />
        <input type="hidden" name="incomingStudent" value="N" />
      </form>
      <table>
        <thead>
          <tr>
            <th>Curso</th>
            <th>Código Asignatura</th>
            <th>Asignatura</th>
            <th>Créditos</th>
            <th>Periodo</th>
            <th>Grupos de la asignatura e Idioma</th>
          </tr>
        </thead>
        <tbody>
          <!-- Self-sufficient for _centroDesc via its own suffixed hidden inputs -->
          <tr>
            <td>1</td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">20054</a></td>
            <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">ÁLGEBRA LINEAL</a></td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td><a data-target="#accordion3">+</a></td>
          </tr>
          <tr class="tablesorter-childRow">
            <td colspan="6"><div id="accordion3"><table><tbody>
              <input type="hidden" id="_centroDesc20054" name="_centroDesc20054" value="350" />
              <input type="hidden" id="_estudioDesc20054" name="_estudioDesc20054" value="2061" />
              <input type="hidden" id="_codigoPlan20054" name="_codigoPlan20054" value="771" />
              <input type="hidden" id="_codigoCurso20054" name="_codigoCurso20054" value="1" />
              <input type="hidden" id="_numGrupos20054" name="_numGrupos20054" value="711,7110" />
              <tr><td>711</td><td>S1</td><td>Prof. Uno</td><td>ES</td></tr>
            </tbody></table></div></td>
          </tr>
          <!-- Missing its own _centroDesc: depends on the ambiguous sharedForm field -->
          <tr>
            <td>3</td>
            <td>20303</td>
            <td>DEPENDIENTE CENTRO AMBIGUO</td>
            <td>6.0</td>
            <td>Primer semestre</td>
            <td>
              <table><tbody>
                <input type="hidden" id="_estudioDesc20303" value="2061" />
                <input type="hidden" id="_codigoPlan20303" value="771" />
                <input type="hidden" id="_codigoCurso20303" value="3" />
                <input type="hidden" id="_numGrupos20303" value="731,7310" />
                <tr><td>731</td><td>S1</td><td>Prof. Dos</td><td>ES</td></tr>
              </tbody></table>
            </td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseUamListingHtml(html, {
      baseUrl: "https://secretaria-virtual.uam.es/doa/consultaPublica",
      academicYear: "2026",
      planCode: "771",
    });

    expect(parsed.guides.map((g) => g.code)).toEqual(["20054"]);
    expect(parsed.guides[0]?.guideUrl).toBe(
      "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=350&_codAsignatura=20054&_codigoCurso=1&_codigoPlan=771&_estudioDesc=2061&_numGrupos=711%2C7110&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N",
    );
    expect(JSON.stringify(parsed)).not.toContain("20303");
    expect(JSON.stringify(parsed)).not.toContain("Centro Conflictivo");
  });
});

describe("FU-02 language declarations", () => {
  const heading = "<h3>1.7. Idioma</h3>";
  const requirement = "<h3>1.8. Requisitos previos</h3>";
  const contents = "<h3>1.13. Contenidos</h3>";

  it("distinguishes a language list from conflicting paragraphs in the capture digest", async () => {
    const list = "<ul><li>Neotano</li><li>Brumés</li></ul>";
    const paragraphs = "<p>Neotano</p><p>Brumés</p>";
    const first = await extract(heading + list);
    const second = await extract(heading + paragraphs);
    expect(first.output.fields.languages).toEqual(["Neotano", "Brumés"]);
    expect(second.output.fields.languages).toEqual([]);
    expect(second.output.qualityReport.reasons).toContain(
      "doubtful:languages:conflicting_values",
    );
    const hash = async (value: string) => {
      const inputs = {
        url: "https://fu02.test/guia",
        bytes: Buffer.from(`<!doctype html><html><body>
          <div id="pillen">Translation</div>
          <div id="pilles">${heading}${value}</div>
        </body></html>`),
        contentType: "text/html; charset=UTF-8",
      };
      return computeFingerprints(inputs, uamHtmlNormalizer);
    };
    const listCapture = await hash(list);
    const alternative = await hash(paragraphs);
    const decorated = await hash(
      '<div data-label="ignored" id="synthetic-name"><ul><li><b>Neotano</b></li><li>Brumés</li></ul></div>',
    );
    for (const fp of [listCapture, alternative, decorated]) {
      expect(fp.normalizerVersion).toBe(UAM_NORMALIZER_VERSION);
    }
    expect(listCapture.fileSha256).not.toBe(decorated.fileSha256);
    expect(listCapture.normalizedTextSha256).toBe(
      decorated.normalizedTextSha256,
    );
    expect(listCapture.normalizedTextSha256).not.toBe(
      alternative.normalizedTextSha256,
    );
  });

  async function extract(markup: string, plan = "FICT-A") {
    const html = `<!doctype html><html><body>
      <div id="pillen"><h3>1.7. Idioma</h3><p>Élfico</p></div>
      <div id="pilles">${markup}</div>
    </body></html>`;
    const output = await extractDocument(
      {
        bytes: Buffer.from(html),
        contentType: "text/html; charset=UTF-8",
        sourceUrl: `https://fu02.test/guia?_codAsignatura=FICT9&_codigoPlan=${plan}`,
      },
      uamExtractionProfile,
    );
    const fragments = output.fragments.filter((f) => f.field === "languages");
    const original = parse(serialize(parseHtml5(html)));
    const cites = fragments.map(({ text, locator }) => {
      const section = output.document.sections.find(
        (s) =>
          (s.heading === locator.section &&
            s.text.slice(locator.startOffset, locator.endOffset) === text) ||
          (locator.section === null &&
            s.selector === locator.selector &&
            s.heading?.slice(locator.startOffset, locator.endOffset) === text),
      );
      expect(section).toBeDefined();
      const nodes = original.querySelectorAll(locator.selector ?? "missing");
      expect(nodes).toHaveLength(1);
      return { text, node: nodes[0]?.getAttribute("class") };
    });
    return { output, cites };
  }

  it.each([
    [requirement, "Neotano"],
    [contents, "Brumés"],
    [contents, "El prototipo se presenta en lengua brumesa."],
  ])("prefers 1.7 over an out-of-scope pair (%#)", async (other, value) => {
    const { output, cites } = await extract(
      `${heading}<p class="value"><strong>Neo</strong>tano</p>
        ${other}<p>Idioma: ${value}</p>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it.each([
    '<p class="value">Neotano</p>',
    '<p class="value">Idioma: Neotano</p>',
    '<table><tr><th>Idioma</th><td class="value">Neotano</td></tr></table>',
  ])(
    "preserves the declaration before a separate writing note (%#)",
    async (value) => {
      const { output, cites } = await extract(
        `${heading}${value}<p>La memoria del proyecto deberá redactarse en Brumés.</p>`,
      );
      expect(output.fields.languages).toEqual(["Neotano"]);
      expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
      expect(output.qualityReport.reasons).not.toContain(
        "doubtful:languages:conditional_language",
      );
    },
  );

  it.each([
    ['<p class="value">Neotano y Brumés</p>', "Neotano y Brumés"],
    [
      '<ul class="value"><li>Neotano</li><li>Brumés</li></ul>',
      "Neotano\nBrumés",
    ],
    [
      '<table><tr><th>1.7. Idioma</th><td><ul class="value"><li>Neotano</li><li>Brumés</li></ul></td></tr></table>',
      "Neotano\nBrumés",
    ],
  ])(
    "preserves explicit language lists and their literals (%#)",
    async (value, text) => {
      const { output, cites } = await extract(
        `${heading}${value}<p>Material de apoyo disponible en el aula virtual.</p>`,
      );
      expect(output.fields.languages).toEqual(["Neotano", "Brumés"]);
      expect(cites).toEqual([{ text, node: "value" }]);
    },
  );

  it.each([
    [null, "Neotano o Brumés, según el grupo."],
    [
      "Neotano",
      "Si se abre un turno adicional, las clases se impartirán en Brumés.",
    ],
    ["Neotano y Brumés", "Grupo de tarde: docencia solo en Brumés."],
    [
      "Neotano",
      "Para recibir docencia en Brumés, será obligatorio acreditar el nivel B2.",
    ],
  ])(
    "preserves the condition governing instruction (%#)",
    async (value, condition) => {
      const { output, cites } = await extract(
        `${heading}${value ? `<p class="value">${value}</p>` : ""}
        <p class="condition">${condition}</p>`,
      );
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(cites).toEqual([
        ...(value ? [{ text: value, node: "value" }] : []),
        { text: condition, node: "condition" },
      ]);
    },
  );

  it("keeps a level requirement distinct from the language declaration", async () => {
    const { output, cites } = await extract(
      `${heading}<p class="value">Neotano</p><p>Nivel recomendado: B2.</p>
        ${requirement}<p>Idioma: Brumés</p>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it.each([
    ["Nivel recomendado: B2.", true],
    ["Nivel recomendado para las clases: B2.", false],
    ["Los materiales se facilitan solo en Brumés para las clases.", false],
    ["El trabajo de clase se redactará en Brumés.", false],
    [
      "La memoria se redactará en la lengua en que se imparte la asignatura.",
      false,
    ],
  ])("separates notes from the declaration (%#)", async (note, before) => {
    const value = '<p class="value">Neotano</p>';
    const ancillary = `<p>${note}</p>`;
    const { output, cites } = await extract(
      heading + (before ? ancillary + value : value + ancillary),
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it.each([
    "Neotano. La memoria se redactará en Brumés.",
    "Neotano (nivel recomendado: B2)",
    "Neotano, material docente",
    "Neotano; materiales de clase disponibles en Brumés.",
  ])("keeps a discrete value before an inline note (%#)", async (text) => {
    const { output, cites } = await extract(
      `${heading}<p class="value">${text}</p>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it.each([
    [
      '<p class="condition">Grupo auxiliar: Brumés con nivel B2.</p>',
      "Grupo auxiliar: Brumés con nivel B2.",
    ],
    [
      '<p class="condition">Nota: solo se imparte en Brumés en el turno auxiliar.</p>',
      "Nota: solo se imparte en Brumés en el turno auxiliar.",
    ],
    [
      '<table><tr><th class="scope">Turno auxiliar</th><td class="condition">Solo en Brumés.</td></tr></table>',
      "Solo en Brumés.",
    ],
    [
      '<dl><div><dt class="scope">Turno auxiliar</dt><dd class="condition">Solo en Brumés.</dd></div></dl>',
      "Solo en Brumés.",
    ],
    [
      '<dl><dt class="scope">Turno auxiliar</dt><dd class="condition">Solo en Brumés.</dd></dl>',
      "Solo en Brumés.",
    ],
  ])(
    "cites the condition with its original label (%#)",
    async (form, literal) => {
      const { output, cites } = await extract(
        `${heading}<p class="value">Neotano</p>${form}`,
      );
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(cites).toEqual([
        { text: "Neotano", node: "value" },
        ...(form.includes('class="scope"')
          ? [{ text: "Turno auxiliar", node: "scope" }]
          : []),
        { text: literal, node: "condition" },
      ]);
    },
  );

  it("cites the subheading that governs the teaching condition", async () => {
    const { output, cites } = await extract(
      `${heading}<p class="value">Neotano</p>
        <h4 class="scope">1.7.1. Condiciones de impartición</h4>
        <p class="condition">La elección queda a criterio de cada grupo.</p>
        ${requirement}<p>Idioma: Élfico</p>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(output.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(cites).toEqual([
      { text: "Neotano", node: "value" },
      { text: "1.7.1. Condiciones de impartición", node: "scope" },
      {
        text: "La elección queda a criterio de cada grupo.",
        node: "condition",
      },
    ]);
  });

  it.each([
    ["Neotano", "La comisión decidirá cuál se utiliza en cada edición."],
    ["Neotano", "Nota: la comisión decidirá cuál se utiliza en cada edición."],
    ["", "Es obligatorio acreditar un nivel B2 de Brumés."],
    ["", "La memoria se redactará en Brumés, Neotano figura en la ficha."],
  ])("retains ambiguous evidence for review (%#)", async (value, prose) => {
    const { output, cites } = await extract(
      `<h2>90101 - Asignatura Ficticia</h2>
        <h3>1.5. Semestre</h3><p>Primer semestre</p>
        <h3>1.6. Número de créditos ECTS</h3><p>6 ECTS</p>
        ${heading}${value ? `<p class="value">${value}</p>` : ""}
        <p class="review">${prose}</p>
        ${contents}<p>Modelado de un prototipo ficticio.</p>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toContainEqual({
      field: "languages",
      reason: "unstructured_language",
    });
    expect(output.qualityReport.reasons).not.toContain(
      "doubtful:languages:conditional_language",
    );
    expect(cites).toContainEqual({ text: prose, node: "review" });
    const reason = "doubtful:languages:unstructured_language";
    if (value) {
      expect(output.qualityReport.reasons).toContain(reason);
      expect(output.qualityReport.needsReview).toBe(true);
    } else {
      // A level or a writing requirement alone says nothing about delivery.
      expect(output.qualityReport.reasons).not.toContain(reason);
      expect(output.qualityReport.needsReview).toBe(false);
    }
  });

  it.each([
    '<ul class="value"><li>Idioma: Neotano</li><li>Brumés</li></ul>',
    '<ol class="value"><li>Idioma: Neotano</li><li>Brumés</li></ol>',
  ])("keeps the list after an inline label (%#)", async (form) => {
    const { output, cites } = await extract(heading + form);
    expect(output.fields.languages).toEqual(["Neotano", "Brumés"]);
    expect(cites).toEqual([{ text: "Neotano\nBrumés", node: "value" }]);
  });

  it("preserves each list item across line breaks", async () => {
    const { output, cites } = await extract(
      `${heading}<ul class="value"><li><div>Neotano</div><div>septentrional</div></li>
        <li>Brumés<br>meridional</li></ul>`,
    );
    expect(output.fields.languages).toEqual([
      "Neotano septentrional",
      "Brumés meridional",
    ]);
    expect(cites).toEqual([
      { text: "Neotano\nseptentrional\nBrumés\nmeridional", node: "value" },
    ]);
  });

  it.each([
    "<dl><dt>1.7. Idioma</dt><dd>&nbsp;</dd></dl>",
    "<dl><div><dt>1.7. Idioma:</dt></div></dl>",
    "<p>1.7. Idioma:</p>",
    "<p>1.7. Idioma：</p>",
  ])(
    "blocks fallback when a numbered label has no value (%#)",
    async (form) => {
      const { output, cites } = await extract(
        `<h3>Datos</h3><p>Idioma: Brumés</p>${form}`,
      );
      expect(output.fields.languages).toEqual([]);
      expect(cites).toEqual([]);
    },
  );

  it("rejects a numbered heading nested inside contents", async () => {
    const { output, cites } = await extract(
      `${contents}<h4>1.7. Idioma</h4><p>Brumés</p>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(cites).toEqual([]);
  });

  it.each([
    "No disponible.",
    "No consta",
    "Aún por concretar",
    "Sin información",
    "No se ha especificado",
    "Sin datos",
    "Pendiente de confirmar",
    "N/D",
  ])("keeps the unavailable marker as review evidence (%s)", async (marker) => {
    const { output, cites } = await extract(
      `${heading}<p class="value">${marker}</p>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toContainEqual({
      field: "languages",
      reason: "placeholder",
    });
    expect(cites).toEqual([{ text: marker, node: "value" }]);
  });

  it("only reads blocks inside the numbered section's container", async () => {
    const { output, cites } = await extract(
      `<div>${heading}<p class="value">Neotano</p></div>
        <div><p>Idioma: Brumés</p><p>Solo se imparte en Brumés.</p></div>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it("does not extend the language scope to a heading outside its container", async () => {
    const { output, cites } = await extract(
      `<div>${heading}<p class="value">Neotano</p></div>
        <div><h4>Condiciones de impartición</h4><p>Solo se imparte en Brumés.</p></div>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it("finds the value after a wrapper containing only the heading", async () => {
    const { output, cites } = await extract(
      `<div><div>${heading}</div><div><p class="value">Neotano</p></div></div>
        ${contents}<p>Idioma: Brumés</p>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it("uses the value block inside a labeled cell and keeps private text out", async () => {
    const { output, cites } = await extract(
      `<table><tr><th>1.7. Idioma</th><td>
        <p class="value">Neotano</p>
        <p>La memoria deberá redactarse en Brumés. Contacto: redactora@example.test</p>
      </td></tr></table>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
    expect(JSON.stringify(output)).not.toContain("redactora@example.test");
  });

  it("does not promote a short note to a language value", async () => {
    const { output } = await extract(
      `${heading}<p class="note">Material disponible</p>`,
    );
    expect(output.fields.languages).toEqual([]);
  });

  it.each(["", heading, `${heading}<p>&nbsp;</p>`])(
    "abstains when the numbered declaration is absent or empty (%#)",
    async (value) => {
      const { output, cites } = await extract(
        `${value}${requirement}<p>Idioma: Brumés</p>
        ${contents}<p>Idioma de impartición: Élfico</p>`,
      );
      expect(output.fields.languages).toEqual([]);
      expect(cites).toEqual([]);
    },
  );

  it("preserves conflicting numbered declarations for review", async () => {
    const { output, cites } = await extract(
      `${heading}<p class="first">Neotano</p><p class="second">Brumés</p>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(output.qualityReport.reasons).toContain(
      "doubtful:languages:conflicting_values",
    );
    expect(cites).toEqual([
      { text: "Neotano", node: "first" },
      { text: "Brumés", node: "second" },
    ]);
  });

  it.each([
    '<dl><dt>Idioma de impartición</dt><dd class="value">Neotano</dd></dl>',
    '<table><tr><th>Idioma</th><td class="value">Neotano</td></tr></table>',
    '<table><tr><td><strong class="row_header">Idioma</strong><p class="value">Neotano</p></td></tr></table>',
  ])("keeps an unnumbered identification form (%#)", async (form) => {
    const { output, cites } = await extract(
      `<h3>Datos de la asignatura</h3>${form}${contents}<p>Idioma: Brumés</p>`,
    );
    expect(output.fields.languages).toEqual(["Neotano"]);
    expect(cites).toEqual([{ text: "Neotano", node: "value" }]);
  });

  it("does not fill an empty numbered field from an unnumbered form", async () => {
    const { output, cites } = await extract(
      `<h3>Datos</h3><table>
        <tr><th>Idioma</th><td>Neotano</td></tr>
        <tr><th>1.7. Idioma</th><td>&nbsp;</td></tr>
      </table>`,
    );
    expect(output.fields.languages).toEqual([]);
    expect(cites).toEqual([]);
  });

  it("retains each plan's value offsets when a literal already occurs in the section", async () => {
    const plans = [
      ["FICT-A", "Neotano", "A"],
      ["FICT-B", "Brumés", "B"],
    ] as const;
    for (const [plan, value, marker] of plans) {
      const { output, cites } = await extract(
        `${heading}<div><p>Observación ${marker}: ${value} figura en los recursos.</p>
          <p class="value-${marker}">${value}</p></div>`,
        plan,
      );
      expect(output.fields.code).toBe("FICT9");
      expect(output.fields.languages).toEqual([value]);
      expect(cites).toEqual([{ text: value, node: `value-${marker}` }]);
      expect(
        output.fragments.find((f) => f.field === "languages")?.locator
          .startOffset,
      ).toBe(
        `Observación ${marker}: ${value} figura en los recursos.\n`.length,
      );
    }
  });
});

describe("discoverUamGuides duplicate listing rows (I1-09)", () => {
  const course = {
    code: "TEST-01",
    title: "Asignatura ficticia",
    credits: "6",
    language: "Espa&ntilde;ol",
    period: "1",
    year: "1",
    _numGrupos: "1",
  };

  function row(values: typeof course, teacherColumn = "") {
    const { code, title, credits, language, period, year, _numGrupos } = values;
    return `<tr><td>${code}</td><td>${title}</td><td>${credits}</td>
      <td>${language}</td><td>${period}</td><td>${year}</td>
      <td><input type="hidden" name="_numGrupos" value="${_numGrupos}"></td>
      <td>${teacherColumn}</td></tr>`;
  }

  function discoverRows(...rows: string[]) {
    const html = `<table><tr><th>C&oacute;digo</th><th>Asignatura</th><th>ECTS</th>
      <th>Idioma</th><th>Semestre</th><th>Curso</th><th>Formulario</th>
      <th>Docentes</th></tr>${rows.join("")}</table>`;
    return discoverUamGuides({
      baseUrl: "http://127.0.0.1",
      academicYear: "2026-27",
      centreCode: "TEST-CENTRE",
      planCode: "TEST-PLAN",
      allowPrivateAddresses: true,
      rateLimiter: new HostRateLimiter({ sleep: async () => {} }),
      robotsCache: new RobotsCache(),
      fetchFn: async (url) =>
        new URL(url instanceof Request ? url.url : url).pathname ===
        "/robots.txt"
          ? new Response(null, { status: 404 })
          : new Response(html, { headers: { "content-type": "text/html" } }),
    });
  }

  describe.each(["forward", "reversed"])("%s row order", (order) => {
    it.each([
      ["title", "Otra asignatura ficticia"],
      ["credits", "9"],
      ["language", "Ingl&eacute;s"],
      ["period", "2"],
      ["year", "2"],
      ["_numGrupos", "2"],
    ])(
      "rejects a conflict in %s even with an unrelated valid row",
      async (field, value) => {
        const rows = [row(course), row({ ...course, [field]: value })];
        if (order === "reversed") rows.reverse();

        expect(
          await discoverRows(row({ ...course, code: "TEST-02" }), ...rows),
        ).toMatchObject({
          outcome: "failed",
          errorCode: "conflicting_guide_rows",
          guides: [],
          droppedTeacherCells: 0,
        });
      },
    );
  });

  it("keeps one guide when the rows match after removing the teacher column", async () => {
    const result = await discoverRows(
      row(course),
      row(course, '<input type="hidden" name="_numGrupos" value="2">'),
    );

    expect(result.outcome).toBe("ok");
    expect(result.droppedTeacherCells).toBe(0);
    expect(result.guides).toHaveLength(1);
    expect(result.guides[0]).toMatchObject({
      code: course.code,
      formFields: { _numGrupos: course._numGrupos },
    });
  });
});

describe("discoverUamGuides against a local simulated HTTP server (I1-09)", () => {
  type RouteHandler = (req: IncomingMessage, res: ServerResponse) => void;

  let baseUrl = "";
  let closeServer: () => Promise<void>;
  const routes = new Map<string, RouteHandler>();
  const requests: { url: string; userAgent: string | undefined }[] = [];

  beforeAll(async () => {
    const server = createServer((req, res) => {
      const reqUrl = req.url ?? "/";
      requests.push({ url: reqUrl, userAgent: req.headers["user-agent"] });
      const pathname = reqUrl.split("?", 1)[0] ?? "/";
      const handler = routes.get(reqUrl) ?? routes.get(pathname);
      if (handler) {
        handler(req, res);
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}/doa/consultaPublica`;
    closeServer = () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
  });

  afterAll(async () => {
    await closeServer();
  });

  function virtualClock() {
    let clock = 700_000;
    const waited: number[] = [];
    const now = () => clock;
    const sleep = async (ms: number) => {
      waited.push(ms);
      clock += ms;
    };
    return {
      now,
      sleep,
      waited,
      rateLimiter: new HostRateLimiter({ now, sleep }),
      robotsCache: new RobotsCache({ now }),
    };
  }

  it("discovers UAM guides from ISO-8859-1 listing while discarding teachers and honoring 5s spacing", async () => {
    routes.clear();
    requests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(404);
      res.end();
    });
    routes.set(
      "/doa/consultaPublica/look[conpub]BuscarPubGuiaDocAs",
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
        res.end(
          Buffer.from(
            `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
            <table>
              <tr><th>Curso</th><th>Código</th><th>Asignatura</th><th>Créditos</th><th>Semestre</th><th>Docentes</th><th>Idioma</th></tr>
              <tr>
                <td>3</td><td>20077</td>
                <td>Aprendizaje Automático
                  <form name="formu_Edi"><input type="hidden" name="_codAsignatura" value="20077" /><input type="hidden" name="_anoAcademico" value="2026" /><input type="hidden" name="_codigoPlan" value="771" /></form>
                </td>
                <td>6.0</td><td>2</td><td>Dr. Profesor Ficticio Listado</td><td>Español</td>
              </tr>
            </table>
          </body></html>`,
            "latin1",
          ),
        );
      },
    );

    const { now, sleep, waited, rateLimiter, robotsCache } = virtualClock();
    const result = await discoverUamGuides({
      baseUrl,
      academicYear: "2026-27",
      centreCode: "350",
      planCode: "771",
      allowPrivateAddresses: true,
      rateLimiter,
      robotsCache,
      now,
      sleep,
    });

    expect(result.outcome).toBe("ok");
    expect(result.droppedTeacherCells).toBe(1);
    expect(result.guides).toHaveLength(1);
    expect(result.guides[0]).toMatchObject({
      code: "20077",
      title: "Aprendizaje Automático",
      credits: "6.0",
      language: "Español",
    });
    expect(JSON.stringify(result)).not.toContain("Profesor Ficticio Listado");
    expect(requests.every((r) => r.userAgent === DEFAULT_USER_AGENT)).toBe(
      true,
    );
    expect(waited.length).toBeGreaterThanOrEqual(1);
    expect(waited.every((ms) => ms >= UAM_MIN_INTERVAL_SECONDS * 1_000)).toBe(
      true,
    );
  });

  it("refuses listing HTML that declares a TDM meta reservation", async () => {
    routes.clear();
    requests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(404);
      res.end();
    });
    routes.set(
      "/doa/consultaPublica/look[conpub]BuscarPubGuiaDocAs",
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
        res.end(
          '<!DOCTYPE html><html><head><meta name="tdm-reservation" content="1"></head><body>Reserved</body></html>',
        );
      },
    );

    const { now, sleep, rateLimiter, robotsCache } = virtualClock();
    const result = await discoverUamGuides({
      baseUrl,
      academicYear: "2026",
      centreCode: "350",
      planCode: "771",
      allowPrivateAddresses: true,
      rateLimiter,
      robotsCache,
      now,
      sleep,
    });

    expect(result.outcome).toBe("reserved");
    expect(result.guides).toEqual([]);
  });

  it("discovers live-shaped SIGMA nested-table courses via HTTP with exact per-course suffixed form fields and zero teacher leaks", async () => {
    routes.clear();
    requests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(404);
      res.end();
    });
    routes.set(
      "/doa/consultaPublica/look[conpub]BuscarPubGuiaDocAs",
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
        res.end(
          Buffer.from(
            `<!DOCTYPE html><html><head><meta charset="ISO-8859-1"></head><body>
            <form name="formu_Edi" id="formu_Edi">
              <input type="hidden" name="_anoAcademico" value="2026" />
              <input type="hidden" name="_centroDesc" value="350 - Escuela Politécnica Superior" />
              <input type="hidden" name="_codigoPlan" value="771 - Graduado/a en Ciencia e Ingeniería de Datos" />
              <input type="hidden" name="entradaPublica" value="true" />
              <input type="hidden" name="idiomaPais" value="es.ES" />
              <input type="hidden" name="incomingStudent" value="N" />
            </form>
            <table id="tablaAsignaturas">
              <thead>
                <tr>
                  <th>Curso</th><th>Centro</th><th>Código Asignatura</th><th>Asignatura</th>
                  <th>Créditos</th><th>Periodo</th><th>Grupos de la asignatura e Idioma</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>1</td><td>350</td>
                  <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">20054</a></td>
                  <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20054')">ÁLGEBRA LINEAL</a></td>
                  <td>6.0</td><td>Primer semestre</td><td><a data-target="#accordion3">+</a></td>
                </tr>
                <tr class="tablesorter-childRow">
                  <td colspan="6"><div id="accordion3"><table><tbody>
                    <input type="hidden" id="_centroDesc20054" name="_centroDesc20054" value="350" />
                    <input type="hidden" id="_estudioDesc20054" name="_estudioDesc20054" value="2061" />
                    <input type="hidden" id="_codigoPlan20054" name="_codigoPlan20054" value="771" />
                    <input type="hidden" id="_codigoCurso20054" name="_codigoCurso20054" value="1" />
                    <input type="hidden" id="_numGrupos20054" name="_numGrupos20054" value="711,7110" />
                    <tr><td>711 - TEORÍA</td><td>Primer semestre</td><td>Prof. HTTP Uno Ficticio</td><td>Castellano</td><td></td></tr>
                  </tbody></table></div></td>
                </tr>
                <tr>
                  <td>3</td><td>350</td>
                  <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20074')">20074</a></td>
                  <td><a onclick="javascript:lanzarUrl('look[conpub]MostrarPubGuiaDocAs','2026','20074')">MÉTODOS ESTADÍSTICOS AVANZADOS</a></td>
                  <td>6.0</td><td>Primer semestre</td><td><a data-target="#accordion23">+</a></td>
                </tr>
                <tr class="tablesorter-childRow">
                  <td colspan="6"><div id="accordion23"><table><tbody>
                    <input type="hidden" id="_centroDesc20074" name="_centroDesc20074" value="350" />
                    <input type="hidden" id="_estudioDesc20074" name="_estudioDesc20074" value="2061" />
                    <input type="hidden" id="_codigoPlan20074" name="_codigoPlan20074" value="771" />
                    <input type="hidden" id="_codigoCurso20074" name="_codigoCurso20074" value="3" />
                    <input type="hidden" id="_numGrupos20074" name="_numGrupos20074" value="731,7310" />
                    <tr><td>731 - TEORÍA</td><td>Primer semestre</td><td>Dra. HTTP Dos Ficticia</td><td>Castellano</td><td></td></tr>
                  </tbody></table></div></td>
                </tr>
              </tbody>
            </table>
          </body></html>`,
            "latin1",
          ),
        );
      },
    );

    const { now, sleep, waited, rateLimiter, robotsCache } = virtualClock();
    const result = await discoverUamGuides({
      baseUrl,
      academicYear: "2026-27",
      centreCode: "350",
      planCode: "771",
      allowPrivateAddresses: true,
      rateLimiter,
      robotsCache,
      now,
      sleep,
    });

    expect(result.outcome).toBe("ok");
    expect(result.droppedTeacherCells).toBe(2);
    expect(result.guides).toHaveLength(2);

    const g20054 = result.guides.find((g) => g.code === "20054");
    const g20074 = result.guides.find((g) => g.code === "20074");
    expect(g20054?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20054",
      _codigoCurso: "1",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "711,7110",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(g20074?.formFields).toEqual({
      _anoAcademico: "2026",
      _centroDesc: "350",
      _codAsignatura: "20074",
      _codigoCurso: "3",
      _codigoPlan: "771",
      _estudioDesc: "2061",
      _numGrupos: "731,7310",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    });
    expect(parseUamGuideUrl(g20054?.guideUrl ?? "")?.formFields).toEqual(
      g20054?.formFields,
    );
    expect(parseUamGuideUrl(g20074?.guideUrl ?? "")?.formFields).toEqual(
      g20074?.formFields,
    );
    expect(JSON.stringify(result)).not.toContain("HTTP Uno Ficticio");
    expect(JSON.stringify(result)).not.toContain("HTTP Dos Ficticia");
    expect(waited.every((ms) => ms >= UAM_MIN_INTERVAL_SECONDS * 1_000)).toBe(
      true,
    );
  });
});
