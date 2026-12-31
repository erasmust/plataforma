import { describe, expect, it } from "vitest";
import { base, DATASET, TODAY } from "./fixture.ts";
import { importResearch, indexSource } from "./import.ts";
import { factBaseProblems } from "./model.ts";

const dato = (patch: Record<string, unknown> = {}) => ({
  id: "alfa-habitacion",
  tema: "coste",
  pregunta: "Precio de una habitación",
  texto: "Una habitación cuesta entre 300 y 400 € al mes.",
  valor: { min: 300, max: 400, moneda: "EUR", periodo: "mes" },
  fecha: { desde: null, hasta: null, curso: "2026/27" },
  cita: "Rooms cost from 300 to 400 EUR",
  idioma: "en",
  url: "https://www.uni.test/rooms",
  titulo: "Rooms",
  consultado: "2027-01-02",
  vigencia: "curso 2026-27",
  para_quien: "Cualquier estudiante",
  notas: null,
  ...patch,
});
const run = (
  datos: unknown[],
  patch: Record<string, unknown> = {},
  into = base({}),
) =>
  importResearch(
    { ambito: "ciudad:alfa", datos, sin_comprobar: [], ...patch },
    into,
    TODAY,
  );
const reasons = (result: ReturnType<typeof run>) =>
  result.refused.map(({ problems }) => problems.join(" | ")).join(" || ");

describe("importing research", () => {
  it("turns a fact into a stored one that passes the check", () => {
    const result = run([dato()]);
    expect(result.refused).toEqual([]);
    expect(result.added).toEqual(["alfa-habitacion"]);
    expect(factBaseProblems(result.base, TODAY)).toEqual([]);
    expect(result.base.files[0]?.facts[0]).toMatchObject({
      question: "room_rent",
      course: "2026-27",
      audience: "any",
      evidence: [{ kind: "quote", reviewBy: "2027-08-31" }],
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["no quote", { cita: "" }, "está vacío"],
    ["no reading day", { consultado: null }, "checkedOn"],
    ["an expired validity", { vigencia: "2027-01-01" }, "caduca"],
    ["an unknown topic", { tema: "ocio" }, "tema desconocido"],
    ["an unknown question", { pregunta: "¿Mola?" }, "room_rent"],
    ["a field nobody reads", { fuente: "x" }, "campo desconocido"],
    ["an address", { notas: "Escribe a ana@uni.test" }, "lleva un correo"],
  ])("refuses one with %s and says why", (_, patch, reason) => {
    const result = run([dato(patch), dato({ id: "good" })]);
    expect(reasons(result)).toContain(reason);
    expect(result.added).toEqual(["good"]);
  });

  it("refuses the file of a place that is not registered", () => {
    expect(reasons(run([dato()], { ambito: "ciudad:gamma" }))).toContain(
      "places.json",
    );
    expect(reasons(run([dato()], { ambito: null }))).toContain("places.json");
  });

  it("refuses a repeated id, here or in another scope", () => {
    expect(reasons(run([dato(), dato()]))).toContain("id repetido");
    const first = run([dato()]).base;
    expect(reasons(run([dato()], { ambito: "ciudad:beta" }, first))).toContain(
      "otro ámbito",
    );
  });

  it("can be repeated, and tells what changed", () => {
    const first = run([dato()]).base;
    expect(run([dato()], {}, first).unchanged).toHaveLength(1);
    const again = run([dato({ texto: "Son de 300 a 400 €." })], {}, first);
    expect(again.replaced).toEqual(["alfa-habitacion"]);
    expect(again.base.files).toHaveLength(1);
  });

  it.each([
    ["Estudiantes de la UE", "eu"],
    ["Estudiantes de fuera de la UE", "non_eu"],
    ["Extracomunitarios", "non_eu"],
    ["UE y no UE", "any"],
    [null, "any"],
  ])("reads who «%s» are", (para_quien, audience) => {
    expect(run([dato({ para_quien })]).base.files[0]?.facts[0]?.audience).toBe(
      audience,
    );
  });

  it.each([
    ["2027-05-31", null, "2027-05-31"],
    ["curso 2026-27", null, "2027-08-31"],
    ["", "2027-28", "2028-02-06"],
    ["Sin curso indicado", null, "2027-08-31"],
    ["Curso 2024/25", null, "2027-08-31"],
    ["Desde el 01/11/2026", null, "2027-08-31"],
  ])("reviews «%s» of course %s by %s", (vigencia, curso, day) => {
    const [stored] =
      run([dato({ vigencia, fecha: { curso } })]).base.files[0]?.facts ?? [];
    expect(stored?.evidence[0]).toMatchObject({ reviewBy: day });
  });

  it("takes texts by language and the origin of any country", () => {
    const texto = { pt: "Um quarto custa entre 300 e 400 €." };
    const result = run([dato({ texto })], { ambito: "origen:XH" });
    expect(result.refused).toEqual([]);
    expect(result.base.files[0]).toMatchObject({
      scope: "origin:XH",
      facts: [{ text: texto }],
    });
  });

  it("keeps the gaps with where they were looked for", () => {
    const gap = {
      tema: "coste",
      clave: "deposit",
      pregunta: "¿Devuelven la fianza?",
      donde_se_miro: ["uni.test/rooms", "town.test"],
    };
    const result = run([], { sin_comprobar: [gap] });
    expect(result.base.files[0]?.unchecked).toEqual([
      {
        question: "deposit",
        asked: { es: "¿Devuelven la fianza?" },
        lookedAt: { es: "uni.test/rooms; town.test" },
      },
    ]);
    expect(
      reasons(run([], { sin_comprobar: [{ ...gap, donde_se_miro: "" }] })),
    ).toContain("dónde se miró");
  });

  const registro = {
    conjunto: DATASET.name,
    editor: DATASET.publisher,
    version: DATASET.version,
    url: DATASET.url,
    descargado: DATASET.retrievedOn,
    vigencia: DATASET.reviewBy,
    licencia: DATASET.license,
    licencia_url: DATASET.licenseUrl,
    atribucion: DATASET.attribution,
    fila: "station=1;month=01",
    dato: 2,
  };
  const { cita: _c, url: _u, titulo: _t, idioma: _i, ...sinCita } = dato();
  const clima = {
    ...sinCita,
    id: "alfa-clima",
    tema: "vida",
    pregunta: "climate",
    texto: "En enero hace 2 grados de media.",
    valor: { min: 2, max: 2, moneda: null, periodo: "°C" },
    fecha: null,
  };

  it("keeps a record with its data set apart, licence included", () => {
    const result = run([{ ...clima, registro }]);
    expect(result.refused).toEqual([]);
    expect(result.base.datasets).toEqual({
      "normales-climaticas-1991-2020": DATASET,
    });
    expect(
      reasons(run([{ ...clima, registro: { ...registro, atribucion: "" } }])),
    ).toContain("registro.atribucion");
    // Changing the attribution without a new version would rewrite the rest.
    expect(
      reasons(
        run(
          [{ ...clima, registro: { ...registro, atribucion: "Otra" } }],
          {},
          result.base,
        ),
      ),
    ).toContain("ya consta con otros datos");
  });

  it("takes an estimate only with its method and its sources", () => {
    const estimacion = { metodo: "Gasto de España × índice", ano: 2026 };
    const { base: into } = run([]);
    const country = { ambito: "pais:XA" };
    const guess = dato({
      pregunta: "food",
      texto: "Comer cuesta unos 700 € al mes.",
      valor: { min: 700, max: 700, moneda: "EUR", periodo: "month" },
      estimacion,
      pruebas: [dato(), { registro }],
    });
    const result = run([guess], country, into);
    expect(result.refused).toEqual([]);
    expect(
      result.base.files.find(({ scope }) => scope === "country:XA")?.facts[0]
        ?.evidence,
    ).toHaveLength(2);
    expect(
      reasons(run([{ ...guess, estimacion: { ano: 2026 } }], country)),
    ).toContain("method");
    expect(reasons(run([{ ...guess, estimacion: null }], country))).toContain(
      "700 no aparece",
    );
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["its course", {}, "current"],
    ["an old article", { vigencia: "artículo del 23/06/2025" }, "outdated"],
    ["a page of this winter", { vigencia: "leída el 03/11/2026" }, "current"],
    ["a page without a date", { vigencia: "lista sin fecha" }, "undated"],
    ["a day to read it again", { vigencia: "2027-08-31" }, "undated"],
    ["the years of a climate", { vigencia: "media de 1991-2020" }, "outdated"],
    ["what the research says", { actualidad: "desfasada" }, "outdated"],
    ["a word of ours", { actualidad: "vieja" }, ""],
  ])("dates a fact by %s", (_, patch, freshness) => {
    const fecha = patch.vigencia ? null : undefined;
    const result = run([dato({ ...patch, ...(fecha === null && { fecha }) })]);
    expect(result.base.files[0]?.facts[0]?.freshness ?? "").toBe(freshness);
  });

  it("files a question in free words and keeps them", () => {
    const { base: stored } = run([
      dato({ clave: "room_rent", pregunta: "¿Y a precio de mercado?" }),
    ]);
    expect(stored.files[0]?.facts[0]).toMatchObject({
      question: "room_rent",
      about: { es: "¿Y a precio de mercado?" },
    });
  });

  it("refuses a gap that names somebody", () => {
    const gap = {
      tema: "coste",
      clave: "food",
      pregunta: "Cuánto cuesta comer",
      donde_se_miro: "Lo dijo ana@uni.test",
    };
    const result = run([], { sin_comprobar: [gap] });
    expect(reasons(result)).toContain("lleva un correo");
    expect(result.base.files[0]?.unchecked).toEqual([]);
  });

  it("keeps the page that only a person can open", () => {
    const gap = {
      tema: "coste",
      clave: "food",
      pregunta: "Cuánto cuesta comer",
      donde_se_miro: "La página pide un captcha",
      // One of the sites that we do not read: a link to it is fine.
      bloqueada: "https://www.finn.no/food",
    };
    const { base: stored } = run([], { sin_comprobar: [gap] });
    expect(stored.files[0]?.unchecked[0]?.blockedUrl).toBe(
      "https://www.finn.no/food",
    );
  });

  it("writes an index with every file, in a stable order", () => {
    const source = indexSource(["city-b.json", "city-a.json"]);
    expect(source.indexOf("city-a")).toBeLessThan(source.indexOf("city-b"));
    expect(source).toContain("files: [f0, f1]");
  });
});
