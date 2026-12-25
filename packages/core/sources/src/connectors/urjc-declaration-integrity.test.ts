import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { scrubPiiText } from "../extraction/pii.ts";
import {
  buildSyntheticPdf,
  type SyntheticPdfInput,
} from "../extraction/test-pdf.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

const cover = "GUÍA DOCENTE";
const degree = "GRADO EN TRAZADOS";
const title = "Trazado experimental";
const id = "I.-Identificación de la asignatura";
const code = "Código: SYN-303";
const credits = "Créditos: 6";
const contents = "IV.-Contenidos";
const mailbox = "buzonficticio@example.invalid";
const url = "https://www.urjc.es/pdi/marcadorficticio";
const first = [cover, title, degree];
const second = [id, code, credits];
const last = [contents, "Objetos."];
const emptyFields = {
  title: null,
  code: null,
  credits: null,
  period: null,
  languages: [],
  contents: null,
  learningOutcomes: null,
};

async function read(
  pages: SyntheticPdfInput["pages"],
  sourceUrl?: string,
  includeSectionFragments = false,
) {
  const bytes = buildSyntheticPdf({ pages });
  const input = {
    bytes,
    contentType: "application/pdf",
    url: "https://example.test/guide",
  };
  const output = await extractDocument(
    { bytes, sourceUrl },
    { ...urjcExtractionProfile, includeSectionFragments },
  );
  const projection = await urjcPdfNormalizer.normalizeForCapture?.(input);
  expect(projection?.text).toBe(await urjcPdfNormalizer.normalize(input));
  expect(projection?.text).toBeTruthy();
  expect
    .soft(JSON.stringify({ output, projection }))
    .not.toMatch(/marcadorficticio|buzonficticio|example\.invalid/iu);
  return { ...output, projection };
}

describe("FU-01 · privacidad en filas con varias celdas o retiradas", () => {
  it("comprueba también un cargo repartido entre ítems", async () => {
    const r = await read(
      [
        [
          cover,
          "Asignatura: Trazado",
          { text: "experimental Do", x: 48, y: 728 },
          { text: "cente Marcadorficticio", x: 190, y: 728 },
          degree,
        ],
        second,
        last,
      ],
      undefined,
      true,
    );
    expect(r.fields.title).toBeNull();
    expect(r.projection?.partial).toBe(true);
  });
  it("mantiene la abstención conservadora ante el prefijo de un cargo", async () => {
    const r = await read([
      [
        cover,
        "Asignatura: Trazado",
        { text: "experimental", x: 48, y: 728 },
        { text: "Tutoriales de diseño", x: 200, y: 728 },
        degree,
      ],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it.each(
    [190, 195, 200, 201, 208].flatMap((x) =>
      [0, 9, 20].map((gap) => ({ x, gap })),
    ),
  )(
    "retira el cargo entre ítems aun al desplazar las columnas ($x, $gap)",
    async ({ x, gap }) => {
      const r = await read(
        [
          [
            cover,
            "Asignatura: Trazado",
            { text: "experimental de aplicaciones", x: 48, y: 728 },
            { text: "Docente", x, y: 728 },
            { text: "Marcadorficticio", x: x + 41 + gap, y: 728 },
            degree,
          ],
          second,
          last,
        ],
        undefined,
        true,
      );
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
    },
  );
  it.each([
    ["Docente Marcadorficticio"],
    ["· Docente Marcadorficticio"],
    ["experimental de aplicaciones docente marcadorficticio"],
    ["experimental Professor Marcadorficticio"],
    ["experimental Subject", "coordinator Marcadorficticio"],
    ["experimental Do-", "cente Marcadorficticio"],
    ["experimental Do", "cente Marcadorficticio"],
    ["experimental Do cente Marcadorficticio"],
  ])(
    "examina el título completo con el cargo y el valor juntos (%#)",
    async (...lines) => {
      const r = await read(
        [[cover, `Asignatura: ${title}`, ...lines, degree], second, last],
        undefined,
        true,
      );
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.fields.code).toBe("SYN-303");
    },
  );
  it.each([
    "Asignatura: Trazado Docente Marcadorficticio",
    "Trazado · Teacher Marcadorficticio",
  ])("retira también el título de un único ítem (%#)", async (line) => {
    const r = await read(
      [[cover, line, degree], second, last],
      undefined,
      true,
    );
    expect(r.fields.title).toBeNull();
    expect(r.projection?.partial).toBe(true);
  });
  it.each(
    [cover, id, contents].flatMap((heading) =>
      ["Docente Marcadorficticio", "· Docente Marcadorficticio."].map(
        (item) => ({ heading, item }),
      ),
    ),
  )(
    "retira también el ítem de contacto bajo una reimpresión de $heading (%#)",
    async ({ heading, item }) => {
      const r = await read(
        [
          first,
          second,
          [heading, "Actividad."],
          [heading, item, "Otra actividad."],
          last,
        ],
        undefined,
        true,
      );
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.needsReview).toBe(true);
    },
  );
  it("una etiqueta con valor también se protege en la primera columna", async () => {
    const r = await read([
      [
        cover,
        "Asignatura: Trazado",
        { text: "Docente Marcadorficticio", x: 48, y: 728 },
        { text: "experimental", x: 320, y: 728 },
        degree,
      ],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.projection?.partial).toBe(true);
  });
  it("mantiene la espera al repetir el rótulo en la misma página", async () => {
    const r = await read([
      first,
      second,
      [
        contents,
        "Actividades.",
        "Nombre y apellidos:",
        `${contents}:`,
        "Marcadorficticio",
        "Otras.",
      ],
    ]);
    expect(r.fields.contents).toBe("Actividades.\n\nOtras.");
  });
  it.each([
    ["experimental", "Docente", 320],
    [contents, "Docente", 320],
    ["experimental", "Docente", 250],
    [contents, "Docente", 250],
    ["experimental", "Docente", 241],
    ["experimental", "Docente", null],
    ["experimental", "Teacher", null],
    ["experimental", "· Docente", null],
    ["experimental de aplicaciones", "Docente", null],
    [contents, "· Docente", null],
    [contents, "Subject coordinator", null],
  ] as const)(
    "protege la celda con cargo y valor independientemente del espaciado (%#)",
    async (text, role, x) => {
      const r = await read([
        [
          cover,
          "Asignatura: Trazado",
          { text, x: 48, y: 728 },
          { text: x ? role : `${role} Marcadorficticio`, x: 200, y: 728 },
          ...(x ? [{ text: "Marcadorficticio", x, y: 728 }] : []),
          degree,
        ],
        second,
        last,
      ]);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
      if (text === "experimental") expect(r.fields.title).toBeNull();
    },
  );
  it("mantiene la frontera si la etiqueta anidada cierra una celda", async () => {
    const r = await read([
      [
        cover,
        { text: "Asignatura: Docente", x: 48, y: 744 },
        { text: "Marcadorficticio", x: 220, y: 744 },
        degree,
      ],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
    expect(r.projection?.partial).toBe(true);
  });
  it("mantiene la cita de un título repartido en celdas sin etiqueta privada", async () => {
    const r = await read([
      [
        cover,
        "Asignatura: Trazado",
        { text: "experimental", x: 48, y: 728 },
        { text: "de figuras", x: 200, y: 728 },
        degree,
      ],
      second,
      last,
    ]);
    expect(r.fields.title).toBe("Trazado experimental de figuras");
    expect(r.fragments.find((f) => f.field === "title")?.text).toBe(
      "Trazado\nexperimental de figuras",
    );
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it("mantiene el texto académico sin contacto aunque varíe la separación", async () => {
    const r = await read([
      [
        cover,
        "Asignatura: Trazado",
        { text: "experimental de aplicaciones", x: 48, y: 728 },
        { text: "de figuras", x: 200, y: 728 },
        degree,
      ],
      second,
      [
        contents,
        "Teachers use reference materials.",
        "Lecturers review the assignment.",
      ],
    ]);
    expect(r.fields.title).toBe(
      "Trazado experimental de aplicaciones de figuras",
    );
    expect(r.fields.contents).toBe(
      "Teachers use reference materials.\nLecturers review the assignment.",
    );
    expect(r.qualityReport.needsReview).toBe(false);
    expect(r.projection?.partial).toBe(false);
  });
  it.each([
    "Docente",
    "Profesora",
    "Teacher",
    "Subject coordinator",
    "Tutor",
    "Lecturers",
  ])(
    "retira la celda «%s» sin separador y su valor inferior",
    async (label) => {
      const r = await read([
        [
          cover,
          "Asignatura: Trazado",
          { text: "experimental", x: 48, y: 728 },
          { text: label, x: 200, y: 728 },
          { text: "Marcadorficticio", x: 200, y: 710 },
          degree,
        ],
        second,
        last,
      ]);
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
    },
  );
  it.each([
    "Asignatura: Docente",
    "Denominación: Profesor",
    "Asignatura: Lecturer",
    "Título de la asignatura: Responsable de la asignatura",
  ])("reconoce la etiqueta anidada «%s»", async (line) => {
    const r = await read([
      [cover, line, "Marcadorficticio", degree],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
    expect(r.projection?.partial).toBe(true);
  });
  it.each(["IV.-Contenidos Docente", "IV.-Contenidos Professor"])(
    "protege la celda sin separador en el rótulo «%s»",
    async (heading) => {
      const r = await read([first, second, [heading, "Marcadorficticio"]]);
      expect(r.fields.contents).toBeNull();
      expect(r.projection?.partial).toBe(true);
    },
  );
  it.each(
    ["Nombre y apellidos:", "Actividades. Docente", "Teacher:"].flatMap(
      (label) =>
        [contents, `${contents}:`, "IV. Contenidos", "IV.-CONTENIDOS ."].map(
          (heading) => ({ label, heading }),
        ),
    ),
  )(
    "mantiene la espera de $label tras la reimpresión de $heading",
    async ({ label, heading }) => {
      const r = await read([
        first,
        second,
        [contents, "Actividades.", label],
        [heading, "Marcadorficticio", "Otras."],
      ]);
      expect(r.fields.contents).toBe("Actividades.\n\nOtras.");
      expect(
        r.fragments.filter((f) => f.field === "contents").map((f) => f.text),
      ).toEqual(["Actividades.", "Otras."]);
    },
  );
  it("una sección diferente termina la espera del nombre", async () => {
    const r = await read([
      first,
      second,
      [contents, "Actividades.", "Nombre y apellidos:"],
      ["III.-Resultados de aprendizaje", "Analizar figuras."],
    ]);
    expect(r.fields.learningOutcomes).toBe("Analizar figuras.");
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it.each([
    ["Trazado 555", "000 000"],
    ["Trazado 555 000", "000"],
    ["Trazado 555", "000", "000"],
    ["Asignatura: Trazado 555", "000 000"],
    ["Asignatura: Trazado Tel: 555", "000 000"],
    ["Asignatura: Trazado 55", "000 00 00"],
  ])(
    "comprueba también los contactos en el título presentado (%#)",
    async (...lines) => {
      const r = await read([[cover, ...lines, degree], second, last]);
      expect(JSON.stringify(r)).not.toMatch(/555|000/);
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.fields.credits?.value).toBe("6");
    },
  );
  it("retira también el teléfono en identificación sin desplazar las citas válidas", async () => {
    const r = await read([
      first,
      [id, "Denominación: Trazado 555", "000 000", code, credits],
      last,
    ]);
    expect(JSON.stringify(r)).not.toMatch(/555|000/);
    expect(r.projection?.partial).toBe(true);
    expect(r.fields.title).toBe(title);
    expect(r.fragments.find((f) => f.field === "code")?.locator).toMatchObject({
      page: 2,
      section: id,
      startOffset: "Código: ".length,
      endOffset: code.length,
    });
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it.each([
    ["Formación docente en", "el aula"],
    ["Formación docente", "en el aula"],
    ["Teaching materials for", "teachers in training"],
    ["Análisis 101", "edición 2025-26"],
  ])(
    "conserva los términos académicos en su contexto (%#)",
    async (...lines) => {
      const r = await read([[cover, ...lines, degree], second, last]);
      expect(r.fields.title).toBe(lines.join(" "));
      expect(r.fragments.find((f) => f.field === "title")?.text).toBe(
        lines.join("\n"),
      );
      expect(r.projection?.partial).toBe(false);
      expect(r.qualityReport.needsReview).toBe(false);
    },
  );
  it.each([
    "Nombre y apellidos:",
    "First name and surname:",
    "Teacher:",
    "Docente:",
    "Nombre y apellidos",
  ])(
    "retira la celda contigua «%s» antes de formar el título",
    async (label) => {
      const r = await read([
        [
          cover,
          "Asignatura: Trazado",
          { text: "experimental", x: 48, y: 728 },
          { text: `${label} Marcadorficticio`, x: 200, y: 728 },
          degree,
        ],
        second,
        last,
      ]);
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
    },
  );

  it.each([
    ["Trazado experimental Nombre y apellidos:", "Marcadorficticio"],
    ["Trazado experimental Nombre y apellidos: Marcadorficticio"],
    ["Trazado experimental | First name and surname: Marcadorficticio"],
    [`Trazado Nombre ${mailbox} y apellidos: Marcadorficticio`],
    ["Trazado Nombre y", "apellidos: Marcadorficticio"],
    ["Trazado Nombre y apellidos Marcadorficticio docente", "en el aula"],
    ["Trazado First name", "and surname:", "Marcadorficticio"],
    ["Trazado Nombre", "y", "apellidos: Marcadorficticio"],
    ["Trazado Teacher: Dato", "Marcadorficticio"],
    ["Trazado Docente: Dato", "Marcadorficticio"],
    ["Trazado Nom-", "bre y apellidos: Marcadorficticio"],
    ["Trazado First name and sur-", "name: Marcadorficticio"],
  ])(
    "protege las etiquetas personales desplazadas o partidas (%#)",
    async (...lines) => {
      const r = await read([[cover, ...lines, degree], second, last]);
      expect(r.fields.title).toBeNull();
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
    },
  );

  it("mantiene la revisión de una etiqueta personal sin separador", async () => {
    const r = await read([
      first,
      second,
      [contents, "Objetos.", "Nombre y apellidos", "Marcadorficticio"],
    ]);
    expect(r.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(r.fields.contents).toBe("Objetos.");
    expect(r.projection?.partial).toBe(true);
  });
  it.each([
    ["IV.-Contenidos Nombre y apellidos: Marcadorficticio"],
    ["IV.-Contenidos Nombre y", "apellidos: Marcadorficticio"],
    ["IV.-Contenidos First name", "and surname:", "Marcadorficticio"],
  ])(
    "retira también la celda personal del propio rótulo (%#)",
    async (...lines) => {
      const r = await read([first, second, lines]);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
      expect(r.fields.contents).toBeNull();
    },
  );
  it("protege la etiqueta repartida entre páginas", async () => {
    const r = await read([
      [cover, "Trazado Nombre y"],
      ["apellidos: Marcadorficticio", degree],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
    expect(r.projection?.partial).toBe(true);
  });
  it.each([
    `Tel: 000 ${mailbox} 000 000`,
    `000 ${mailbox} 000 ${mailbox} 000`,
    `Tel: 000 ${url} 000 000`,
    `Tel: 000 ${mailbox} 000 000 ${mailbox}`,
  ])("no recompone un teléfono al reunir tramos (%#)", async (line) => {
    const r = await read([first, second, [contents, line]]);
    expect(JSON.stringify(r)).not.toContain("000");
    expect(r.fields.contents).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
    expect(r.projection?.partial).toBe(true);
    expect(
      scrubPiiText(r.projection?.text ?? "", urjcExtractionProfile.pii)
        .breakdown.phones,
    ).toBe(0);
  });
  it("recalcula las posiciones tras retirar una fila recompuesta", async () => {
    const r = await read([
      first,
      second,
      [contents, "Antes.", `Tel: 000 ${mailbox} 000 000`, "Después."],
    ]);
    expect(JSON.stringify(r)).not.toContain("000");
    expect(r.fragments.filter((f) => f.field === "contents")).toMatchObject([
      {
        text: "Antes.",
        locator: { page: 3, section: contents, startOffset: 0, endOffset: 6 },
      },
      {
        text: "Después.",
        locator: { page: 3, section: contents, startOffset: 7, endOffset: 15 },
      },
    ]);
    expect(r.qualityReport.needsReview).toBe(true);
  });
});

describe("FU-01 · procedencia de los campos", () => {
  it.each(
    [
      "Docente",
      "Teacher",
      "Equipo docente",
      "Docente Marcadorficticio",
    ].flatMap((role) =>
      [
        id,
        "I.-Datos de la asignatura",
        "II.-Información",
        "VI.-Otra sección",
      ].map((heading) => ({ role, heading })),
    ),
  )(
    "bloquea la mezcla aunque se descarte $heading con $role",
    async ({ role, heading }) => {
      const r = await read(
        [
          first,
          second,
          [
            { text: heading, x: 48, y: 760 },
            { text: role, x: 320, y: 760 },
            { text: "Marcadorficticio", x: 320, y: 744 },
            "Código: SYN-404",
            "Créditos: 9",
          ],
          [contents, "Contenido de SYN-404."],
        ],
        undefined,
        true,
      );
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.reasons).toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(r.fragments).toEqual([]);
      expect(r.fields).toEqual(emptyFields);
    },
  );
  it.each([
    "Código:",
    "Cod. asignatura: SYN-404",
    "Código de la asignatura: SYN-404",
    "Código",
    "· Código: SYN-404",
  ])(
    "cuenta solo el indicio del código en el directorio retirado (%#)",
    async (line) => {
      const r = await read(
        [
          first,
          second,
          ["IX.-Profesorado", "Marcadorficticio", line, "Créditos: 9"],
          last,
        ],
        undefined,
        true,
      );
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.reasons).toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(r.fragments).toEqual([]);
      expect(r.fields).toEqual(emptyFields);
      expect(r.projection?.text).not.toContain("SYN-404");
    },
  );
  it("no invalida la guía por un directorio sin indicio de código", async () => {
    const r = await read([
      first,
      second,
      ["IX.-Profesorado", "Marcadorficticio"],
      last,
    ]);
    expect(r.fields.code).toBe("SYN-303");
    expect(r.fields.title).toBe(title);
    expect(r.qualityReport.needsReview).toBe(false);
  });
  describe("Código Ético en el directorio retirado", () => {
    function readStaffDirectory(...lines: string[]) {
      return read(
        [first, second, last, ["IX.-Profesorado", ...lines]],
        undefined,
        true,
      );
    }

    it("conserva los campos y las citas del control «Normas de conducta»", async () => {
      const control = await readStaffDirectory("Normas de conducta");
      const result = await readStaffDirectory("Código Ético");

      expect(control.fields).toMatchObject({
        title,
        code: "SYN-303",
        credits: { value: "6" },
        contents: "Objetos.",
      });
      expect(control.fragments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "title", text: title }),
          expect.objectContaining({ field: "code", text: "SYN-303" }),
          expect.objectContaining({ field: "credits", text: "6" }),
          expect.objectContaining({ field: "contents", text: "Objetos." }),
        ]),
      );
      expect(control.qualityReport.needsReview).toBe(false);
      expect(control.projection?.partial).toBe(false);
      expect(control.pii.breakdown.sections).toBe(1);
      expect(control.projection?.text).not.toMatch(
        /Profesorado|Normas de conducta/,
      );
      expect(result.pii.breakdown.sections).toBe(1);
      expect(result.projection?.text).toBe(control.projection?.text);
      expect.soft(result.fields).toEqual(control.fields);
      expect.soft(result.fragments).toEqual(control.fragments);
      expect.soft(result.qualityReport).toEqual(control.qualityReport);
      expect.soft(result.projection?.partial).toBe(false);
    });

    it.each([
      { position: "en el sufijo", lines: ["Código Ético: SYN-404"] },
      { position: "sin separador", lines: ["Código Ético SYN-404"] },
      {
        position: "en un rótulo distinto",
        lines: ["Código de la asignatura Ético"],
      },
      { position: "antes", lines: ["Código: SYN-404 · Código Ético"] },
      { position: "después", lines: ["Código Ético · Código: SYN-404"] },
      {
        position: "en otra fila",
        lines: ["Código Ético", "Código:", "SYN-404"],
      },
      {
        position: "en una variante de declaración",
        lines: ["Código Ético · Código de la asignatura: SYN-404"],
      },
    ])(
      "conserva el bloqueo con un indicio de código $position",
      async ({ lines }) => {
        const result = await readStaffDirectory(...lines);

        expect(result.pii.breakdown.sections).toBe(1);
        expect(result.fields).toEqual(emptyFields);
        expect(result.fragments).toEqual([]);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:code:multiple_course_codes",
        );
        expect(result.projection?.partial).toBe(true);
        expect(result.projection?.text).not.toMatch(
          /Profesorado|Código Ético|SYN-404/,
        );
      },
    );
  });
  it("una identificación retirada impide atribuir el contenido incluso sin un segundo código legible", async () => {
    const r = await read([
      first,
      second,
      [`${id} Docente`, "Marcadorficticio", "Créditos: 9"],
      last,
    ]);
    expect(r.fields.code).toBeNull();
    expect(r.fields.credits).toBeNull();
    expect(r.fields.contents).toBeNull();
    expect(r.fragments).toEqual([]);
    expect(r.projection?.partial).toBe(true);
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it.each([
    "Código: SYN-404,",
    "Cod. asignatura: SYN-404;",
    `Código: SYN-404 ${mailbox}`,
    `Código de la asignatura: SYN-404 ${url}`,
    `Código: ${mailbox}`,
    `${mailbox} Código: SYN-404`,
    "Código: SYN-404 Docente: Marcadorficticio",
  ])("bloquea un segundo código aunque pierda su cita (%#)", async (other) => {
    const r = await read([first, [...second, other], last]);
    expect(r.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(r.fields).toEqual(emptyFields);
    expect(r.fragments).toEqual([]);
  });
  it("no desatiende el segundo código con la etiqueta en una fila separada", async () => {
    const r = await read([first, [...second, "Código:", "SYN-404"], last]);
    expect(r.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(r.fragments).toEqual([]);
    expect(r.fields.title).toBeNull();
  });
  it("admite dos códigos idénticos cuando la declaración citada es íntegra", async () => {
    const r = await read([first, [...second, code], last]);
    expect(r.fields.code).toBe("SYN-303");
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it("no reemplaza el único código dañado por un parámetro de la URL", async () => {
    const r = await read(
      [first, [id, `Código: SYN-303 ${mailbox}`, credits], last],
      "https://example.test/guide?txtAsignatura=999999",
    );
    expect(r.fields.code).toBeNull();
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it.each([
    ["credits", `Créditos: 6 ${mailbox} ECTS`],
    ["credits", `Créditos: ${mailbox} 6 ECTS`],
    ["credits", `Créditos: 6 ECTS ${mailbox}`],
    ["languages", `Idioma: ${mailbox} Inglés`],
    ["languages", `Idioma: Inglés ${mailbox}`],
    ["period", `Período de impartición ${mailbox} otoño`],
    ["period", `Teaching period: Autumn ${mailbox}`],
    ["period", `Semestre: ${mailbox} otoño`],
    ["languages", `Language in wich the subject is taught ${mailbox} English`],
    ["languages", `Idioma: ${mailbox}`],
    ["credits", `Nºde créditos: ${mailbox}`],
  ] as const)(
    "se abstiene ante una fila modificada de %s (%#)",
    async (field, line) => {
      const r = await read([
        first,
        [id, line, code, ...(field === "credits" ? [] : [credits])],
        last,
      ]);
      expect(r.fields[field]).toEqual(field === "languages" ? [] : null);
      expect(r.fragments.some((f) => f.field === field)).toBe(false);
      expect(r.qualityReport.reasons).toContain(
        `doubtful:${field}:unlocatable_evidence`,
      );
      expect(r.fields.title).toBe(title);
      expect(r.fields.code).toBe("SYN-303");
      expect(r.projection?.partial).toBe(true);
    },
  );
  it("no toma prestado el intervalo del ejemplo de otra sección", async () => {
    const r = await read([
      first,
      [id, `Créditos: 6 ${mailbox} ECTS`, id, "Ejemplos: 6 ECTS", code],
      last,
    ]);
    expect(r.fields.credits).toBeNull();
    expect(r.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it("conserva el conflicto sin citar el valor cortado", async () => {
    const r = await read([
      first,
      [...second, `Créditos: 9 ${mailbox} ECTS`],
      last,
    ]);
    expect(r.fields.credits).toBeNull();
    expect(r.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
    expect(
      r.fragments.filter((f) => f.field === "credits").map((f) => f.text),
    ).toEqual(["6"]);
  });
  it("conserva la contradicción de idiomas sin citar una declaración cortada", async () => {
    const r = await read([
      first,
      [...second, "Idioma: Español", `Idioma: ${mailbox} Inglés`],
      last,
    ]);
    expect(r.fields.languages).toEqual([]);
    expect(r.qualityReport.reasons).toContain(
      "doubtful:languages:conflicting_values",
    );
    expect(
      r.fragments.filter((f) => f.field === "languages").map((f) => f.text),
    ).toEqual(["Español"]);
  });
  it("no afirma créditos si la cita es ambigua", async () => {
    const r = await read([first, [id, credits, id, credits, code], last]);
    expect(r.fields.credits).toBeNull();
    expect(r.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it("ancla el periodo sin dos puntos en su propia fila", async () => {
    const label = "Período de impartición ";
    const example = "Ejemplo: otoño";
    const r = await read([
      first,
      [id, example, `${label}otoño`, code, credits],
      last,
    ]);
    const startOffset = example.length + 1 + label.length;
    expect(r.fields.period).toBe("otoño");
    expect(r.fragments.filter((f) => f.field === "period")).toMatchObject([
      {
        text: "otoño",
        locator: {
          page: 2,
          section: id,
          startOffset,
          endOffset: startOffset + 5,
        },
      },
    ]);
    expect(r.qualityReport.needsReview).toBe(false);
  });
});

describe("FU-01 · límites de portada y citas", () => {
  it.each(["Inglés A", "Inglés B", "INGLÉS A", "Inglés DE"])(
    "el nivel de %s no invalida una declaración dudosa de créditos",
    async (value) => {
      const r = await read([
        [cover, `Asignatura: ${value}`, "Créditos 6 para prácticas", degree],
        [id, code, "Créditos: 9"],
        last,
      ]);
      expect(r.fields.title).toBe(value);
      expect(r.fields.credits).toBeNull();
      expect(r.qualityReport.reasons).toContain(
        "doubtful:credits:unparseable_credits",
      );
    },
  );
  it.each([
    ["Tipo de asignatura: Obligatoria", degree],
    ["Idioma de impartición: Inglés", degree],
    ["GRADO FICTICIO", "Curso académico: 2026-27"],
    ["GRADO FICTICIO", "Créditos: 6", "Curso académico: 2026-27"],
  ])("limita el título ante metadatos de portada (%#)", async (...lines) => {
    const r = await read([
      [cover, `Asignatura: ${title}`, ...lines],
      second,
      last,
    ]);
    expect(r.fields.title).toBe(title);
    expect(r.fragments.find((f) => f.field === "title")?.text).toBe(title);
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it.each([
    "Créditos 6 obligatorios",
    "Credits 6 compulsory",
    "Créditos 6 de carácter obligatorio",
    "Créditos 6 para prácticas",
    "Credits 6 in optional modules",
  ])(
    "no oculta una fila de créditos dudosa en el título (%s)",
    async (line) => {
      const r = await read([
        [cover, `Asignatura: ${title}`, line, degree],
        [id, code, "Créditos: 9"],
        last,
      ]);
      expect(r.fields.title).toBe(title);
      expect(r.fields.credits).toBeNull();
      expect(r.qualityReport.reasons).toContain(
        "doubtful:credits:unparseable_credits",
      );
      expect(
        r.fragments.filter((f) => f.field === "credits").map((f) => f.text),
      ).toEqual([line.slice(line.indexOf(" ") + 1), "9"]);
    },
  );
  it.each(["Curso académico: 2026-27", "Curso academico 2026/27"])(
    "delimita el título ante «%s»",
    async (line) => {
      const r = await read([
        [cover, `Asignatura: ${title}`, line, degree],
        second,
        last,
      ]);
      expect(r.fields.title).toBe(title);
      expect(r.qualityReport.needsReview).toBe(false);
    },
  );
  it.each(["GUIA DOCENTE", "Teaching Guide"])(
    "reconoce una continuación bajo la cabecera equivalente «%s»",
    async (heading) => {
      const r = await read([
        [cover, "Asignatura: Trazado"],
        [heading, mailbox, "experimental", degree],
        second,
        last,
      ]);
      expect(r.fields.title).toBeNull();
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.needsReview).toBe(true);
    },
  );
  it.each(
    [
      "Código 101 para juristas",
      "Créditos 101 para juristas",
      "Credits 101 in practice",
    ].flatMap((line) =>
      ["Introducción al", "Introducción a"].map((lead) => ({ line, lead })),
    ),
  )("mantiene la continuación «$lead / $line»", async ({ line, lead }) => {
    const r = await read([[cover, lead, line, degree], second, last]);
    expect(r.fields.title).toBe(`${lead} ${line}`);
    expect(r.fields.credits?.value).toBe("6");
    expect(r.fragments.find((f) => f.field === "title")?.text).toBe(
      `${lead}\n${line}`,
    );
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it.each([
    "Créditos de la asignatura: 6",
    "Nºde créditos: 6",
    "Créditos ECTS de la asignatura: 6",
    "Nº of credits 6",
    "Créditos 6 ECTS",
  ])("no incorpora la declaración «%s» al título", async (line) => {
    const r = await read([
      [cover, `Asignatura: ${title}`, line, degree],
      second,
      last,
    ]);
    expect(r.fields.title).toBe(title);
    expect(r.fields.credits?.value).toBe("6");
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it.each(["Asignatura: Trazado", "Trazado"])(
    "no da por terminado un título si la página siguiente hereda la portada (%#)",
    async (line) => {
      const r = await read([
        [cover, line],
        [mailbox, "experimental", degree],
        second,
        last,
      ]);
      expect(r.fields.title).toBeNull();
      expect(r.fragments.some((f) => f.field === "title")).toBe(false);
      expect(r.qualityReport.needsReview).toBe(true);
      expect(r.projection?.partial).toBe(true);
    },
  );
  it.each([
    [cover, "Trazado"],
    [cover, "Asignatura: Trazado"],
    [id, "Denominación: Trazado"],
  ])(
    "se abstiene ante una continuación limpia en una página heredada (%#)",
    async (...beginning) => {
      const r = await read([beginning, ["experimental", degree], second, last]);
      expect(r.fields.title).toBeNull();
      expect(r.projection?.partial).toBe(true);
      expect(r.qualityReport.needsReview).toBe(true);
    },
  );
  it("una cabecera de portada reimpresa no prueba el fin de la declaración", async () => {
    const r = await read([
      [cover, "Asignatura: Trazado"],
      [cover, mailbox, "experimental", degree],
      second,
      last,
    ]);
    expect(r.fields.title).toBeNull();
    expect(r.projection?.partial).toBe(true);
    expect(r.qualityReport.needsReview).toBe(true);
  });
  it("no confunde un intervalo de créditos con prosa del título", async () => {
    const r = await read([
      [cover, title, "Créditos 4 a 9", degree],
      second,
      last,
    ]);
    expect(r.fields.title).toBe(title);
    expect(r.fields.credits).toBeNull();
    expect(r.qualityReport.reasons).toContain("doubtful:credits:credit_range");
  });
  it("conserva un título completo antes de una marca de grado en la página siguiente", async () => {
    const r = await read([[cover, title], [degree], second, last]);
    expect(r.fields.title).toBe(title);
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it("conserva la coma y los intervalos a ambos lados de una URL", async () => {
    const r = await read([first, second, [contents, `Planos, ${url} curvas.`]]);
    expect(r.fields.contents).toBe("Planos, curvas.");
    expect(r.fragments.filter((f) => f.field === "contents")).toMatchObject([
      {
        text: "Planos,",
        locator: { page: 3, section: contents, startOffset: 0, endOffset: 7 },
      },
      {
        text: "curvas.",
        locator: { page: 3, section: contents, startOffset: 8, endOffset: 15 },
      },
    ]);
    expect(r.qualityReport.needsReview).toBe(false);
  });
  it.each([
    [[`Uno. ${mailbox} ${mailbox} Dos.`], ["Uno.", "Dos."]],
    [
      [`Uno. ${mailbox} Dos.`, `Tres. ${mailbox} Cuatro.`],
      ["Uno.", "Dos.\nTres.", "Cuatro."],
    ],
  ] as const)(
    "mantiene cortes sucesivos y adyacentes (%#)",
    async (lines, quotes) => {
      const r = await read([first, second, [contents, ...lines]]);
      const parts = r.fragments.filter((f) => f.field === "contents");
      expect(parts.map((f) => f.text)).toEqual(quotes);
      let start = 0;
      for (const part of parts) {
        expect(part.locator).toMatchObject({
          page: 3,
          section: contents,
          startOffset: start,
          endOffset: start + part.text.length,
        });
        start += part.text.length + 1;
      }
      expect(r.qualityReport.needsReview).toBe(false);
    },
  );
});
