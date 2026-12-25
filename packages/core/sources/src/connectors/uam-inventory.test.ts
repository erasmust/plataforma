import { describe, expect, it, vi } from "vitest";
import type { politeHttpRequest } from "../http-polite.ts";
import { parseUamAdmissionsTable } from "./uam-admissions.ts";
import {
  collectUamInventory,
  parseUamDirectoryHtml,
  parseUamPlanLinksHtml,
  parseUamPlanListing,
  type UamInventory,
} from "./uam-inventory.ts";

const directory = `<main>
  <a href="/uam/doble-ejemplo">CienciasDoble Grado en Álgebras y LógicasIdioma: Español</a>
  <a href="/uam/ensayo">CienciasGrado en Ensayo (Centro Adscrito)</a>
</main>`;
const programUrl = "https://www.uam.es/uam/doble-ejemplo";
const listingUrl =
  "https://secretaria-virtual.uam.es/doa/consultaPublica/look[conpub]BuscarPubGuiaDocAs?entradaPublica=true&idiomaPais=es.ES&_anoAcademico=2026&_centro=901&_planEstudio=801";
const englishUrl = listingUrl.replace("es.ES", "en.GB");
const skipped = {
  reason: "excluded_interface_language",
  evidence: {
    entradaPublica: "true",
    idiomaPais: "en.GB",
    _anoAcademico: "2026",
    _centro: "901",
    _planEstudio: "801",
  },
};
const card = `<main><h1>Doble Grado en Álgebras y Lógicas</h1>
  <a href="${listingUrl.replaceAll("[", "%5b").replaceAll("]", "%5d")}">Guías docentes</a>
  <a href="https://adscrito.example.test/guias">Guías docentes del centro</a>
</main>`;
const rowWithoutGuide =
  "<tr><td>1</td><td>90102</td><td>Sin guía</td><td>6.0</td><td>Segundo semestre</td><td>Otra Persona Ficticia</td></tr>";
const rowWithGuide = `<tr>
      <td>1</td><td><a href="javascript:lanzarUrl('MostrarPubGuiaDocAs','formu_Edi','90101')">90101</a></td>
      <td>Álgebra ficticia</td><td>6.0</td><td>Primer semestre</td><td>Persona Ficticia</td>
      <td>
        <input type="hidden" name="_centroDesc90101" value="901">
        <input type="hidden" name="_estudioDesc90101" value="701">
        <input type="hidden" name="_codigoPlan90101" value="801">
        <input type="hidden" name="_codigoCurso90101" value="1">
        <input type="hidden" name="_numGrupos90101" value="1">
      </td>
    </tr>`;
const listing = `<main>
  <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs">
    <input type="hidden" name="entradaPublica" value="true">
    <input type="hidden" name="idiomaPais" value="es.ES">
  </form>
  <table>
    <tr><th>Curso</th><th>Código</th><th>Asignatura</th><th>Créditos</th><th>Semestre</th><th>Docentes</th></tr>
    ${rowWithGuide}
    ${rowWithoutGuide}
  </table>
</main>`;

const scope = {
  academicYear: "2026-27",
  centerCode: "901",
  planCode: "801",
  listingUrl,
  evidence: { url: programUrl, quote: "Doble Grado en Álgebras y Lógicas" },
};
const unverified = {
  code: null,
  reason: "listing_denominator_unverified",
  evidence: scope.evidence,
};
const selector =
  '<select name="_anoAcademico"><option selected value="2026">2026/2027</option></select>';
function table(...codes: string[]) {
  return `${selector}<table><tr><th>Código</th><th>Asignatura</th></tr>
    ${codes.map((code) => `<tr><td>${code}</td><td>Ensayo</td></tr>`).join("")}</table>`;
}

function documentResponse(url: string, body: string) {
  return {
    outcome: "ok" as const,
    httpStatus: 200,
    finalUrl: url,
    headers: new Headers(),
    contentType: "text/html; charset=utf-8",
    bytes: new TextEncoder().encode(body),
    attempts: 1,
  };
}

async function checkpoint(html: string) {
  let saved = "";
  await collectUamInventory({
    academicYear: scope.academicYear,
    request: async ({ url }) =>
      documentResponse(
        url,
        url === programUrl
          ? card
          : url === listingUrl
            ? html
            : url.endsWith("/todos-grados")
              ? directory
              : "<main></main>",
      ),
    persist: (state) => {
      saved = JSON.stringify(state);
    },
  });
  return JSON.parse(saved) as UamInventory;
}

describe("UAM inventory", () => {
  it("records only the public parameters of each skipped reference once per card", () => {
    const parsed = parseUamPlanLinksHtml(
      `<main>
        <a href="${englishUrl}">Guías docentes</a>
        <a href="${englishUrl}&amp;contact=private%40example.test#private">Persona Ficticia</a>
        <iframe src="${englishUrl.replace("[conpub]", "%5Bconpub%5D").replace("2026", "2025")}" title="Otra edición"></iframe>
        <a href="${englishUrl.replace("en.GB", "fr.FR")}">Otra interfaz</a>
      </main>`,
      programUrl,
    );
    expect(parsed).toEqual({
      officialTitle: null,
      academicLinks: [],
      plans: [],
      skippedListings: [
        skipped,
        {
          ...skipped,
          evidence: { ...skipped.evidence, _anoAcademico: "2025" },
        },
        { ...skipped, evidence: { ...skipped.evidence, idiomaPais: "fr.FR" } },
      ],
    });
  });

  it("ignores out-of-scope, malformed and ambiguous references", () => {
    const rejected = [
      englishUrl.replace("https:", "http:"),
      englishUrl.replace("uam.es", "example.test"),
      englishUrl.replace("Buscar", "Mostrar"),
      englishUrl.replace("true", "false"),
      englishUrl.replace("idiomaPais=en.GB", ""),
      englishUrl.replace("en.GB", "es.es"),
      englishUrl.replace("en.GB", "private%40example.test"),
      englishUrl.replace("901", "abc"),
      englishUrl.replace("801", "123456789"),
      englishUrl.replace("2026", "2026-27"),
      englishUrl.replace("_anoAcademico=2026", ""),
      ...[
        "entradaPublica=false",
        "idiomaPais=es.ES",
        "idiomaPais=en.GB",
        "_anoAcademico=2025",
        "_centro=902",
        "_planEstudio=802",
      ].map((extra) => `${englishUrl}&${extra}`),
    ];
    const html = `<main>
      <a href="${englishUrl}">Guías de máster</a>
      <a href="${englishUrl}">Contacto: private@example.test</a>
      ${rejected.map((url) => `<a href="${url}">Guías docentes</a>`).join("")}
    </main>`;
    expect(parseUamPlanLinksHtml(html, programUrl)).toMatchObject({
      skippedListings: [],
      plans: [],
    });
    const spanishFirst = `<a href="${listingUrl}&idiomaPais=en.GB">Guías docentes</a>`;
    expect(parseUamPlanLinksHtml(spanishFirst, programUrl)).toMatchObject({
      skippedListings: [],
      plans: [{ centerCode: "901", planCode: "801" }],
    });
  });

  it.each([false, true])(
    "keeps skipped links off the request list and resumes mixed v1 cards (Spanish link: %s)",
    async (spanish) => {
      const indexUrl = "https://www.uam.es/eps/estudios/guias-docentes";
      const reference = `<a href="${englishUrl}">Guías docentes</a>`;
      const documents = new Map([
        [
          programUrl,
          reference +
            (spanish ? `<a href="${listingUrl}">Guías docentes</a>` : ""),
        ],
        [indexUrl, reference.replace("2026", "2025")],
        [listingUrl, listing],
      ]);
      const request = vi.fn<typeof politeHttpRequest>(async ({ url }) =>
        documentResponse(
          url,
          url.endsWith("/todos-grados")
            ? directory
            : (documents.get(url) ?? "<main></main>"),
        ),
      );
      let saved = "";
      const options = {
        academicYear: scope.academicYear,
        request,
        persist: (state: UamInventory) => {
          saved = JSON.stringify(state);
        },
      };
      await collectUamInventory(options);
      const existing = JSON.parse(saved) as UamInventory;
      expect(existing.cards[programUrl]?.skippedListings).toEqual([skipped]);
      expect(existing.supplemental[indexUrl]?.skippedListings).toEqual([
        {
          ...skipped,
          evidence: { ...skipped.evidence, _anoAcademico: "2025" },
        },
      ]);
      expect(existing.plans).toEqual(
        spanish ? [parseUamPlanListing(listing, scope)] : [],
      );
      expect(
        request.mock.calls
          .map(([call]) => call.url)
          .filter((url) => url.includes("secretaria-virtual")),
      ).toEqual(spanish ? [listingUrl] : []);
      const legacy = existing.cards["https://www.uam.es/uam/ensayo"];
      if (!legacy) throw new Error("Missing test card");
      expect(legacy.skippedListings).toEqual([]);
      delete legacy.skippedListings;
      request.mockClear();
      const resumed = await collectUamInventory({ ...options, existing });
      expect(request).not.toHaveBeenCalled();
      expect(resumed.cards["https://www.uam.es/uam/ensayo"]).not.toHaveProperty(
        "skippedListings",
      );
      expect(resumed.cards[programUrl]?.skippedListings).toEqual([skipped]);
    },
  );

  it.each([selector, table(), table("??", "***")])(
    "keeps the total unknown without valid listing codes (%#)",
    async (html) => {
      expect((await checkpoint(html)).plans).toMatchObject([
        { expectedCount: null, guides: [], incidents: [unverified] },
      ]);
    },
  );

  it("keeps a short code incident separate and counts a valid code even without a guide", () => {
    expect(parseUamPlanListing(table("12"), scope)).toMatchObject({
      expectedCount: null,
      guides: [],
      incidents: [{ code: "12", reason: "no_canonical_guide" }, unverified],
    });
    expect(parseUamPlanListing(table("90102"), scope)).toMatchObject({
      expectedCount: 1,
      guides: [],
      incidents: [{ code: "90102", reason: "no_canonical_guide" }],
    });
  });

  it.each(["Álgebra ficticia", "Lógica ficticia"])(
    "flags a repeated listing code with second title %s",
    (secondTitle) => {
      const repeated = rowWithGuide.replace("Álgebra ficticia", secondTitle);
      const unique = rowWithGuide.replaceAll("90101", "90103");
      const html = listing.replace("</table>", `${repeated}${unique}</table>`);
      expect(parseUamPlanListing(html, scope)).toMatchObject({
        expectedCount: 3,
        guides: [{ code: "90103", title: "Álgebra ficticia" }],
        incidents: [
          { code: "90101", reason: "duplicate_listing_code" },
          { code: "90102", reason: "no_canonical_guide" },
        ],
      });
    },
  );

  it("rejects a partial plan from a different year before resuming", async () => {
    const existing = await checkpoint(table());
    const plan = existing.plans[0];
    if (!plan) throw new Error("Missing test plan");
    plan.academicYear = "2025-26";
    const request = vi.fn<typeof politeHttpRequest>();
    await expect(
      collectUamInventory({
        academicYear: scope.academicYear,
        existing,
        request,
        persist: vi.fn(),
      }),
    ).rejects.toThrow("academic year");
    expect(request).not.toHaveBeenCalled();
  });

  it("does not retry a permanent legacy listing failure after clearing the plan code", async () => {
    const existing = await checkpoint(table());
    const plan = existing.plans[0];
    if (!plan) throw new Error("Missing test plan");
    plan.incidents = [
      { code: plan.planCode, reason: "HTTP_403", evidence: plan.evidence },
    ];
    const request = vi.fn<typeof politeHttpRequest>();
    await collectUamInventory({
      academicYear: scope.academicYear,
      existing,
      request,
      persist: vi.fn(),
    });
    expect(request).not.toHaveBeenCalled();
    expect(existing.plans[0]?.incidents).toEqual([
      { code: null, reason: "HTTP_403", evidence: plan.evidence },
    ]);
  });

  it.each([0, null])(
    "rechecks an unverified v1 total (%s) once per resume, in place",
    async (expectedCount) => {
      const existing = await checkpoint(table());
      const plan = existing.plans[0];
      if (!plan) throw new Error("Missing test plan");
      plan.expectedCount = expectedCount;
      plan.incidents =
        expectedCount === 0 ? [] : [{ ...unverified, code: plan.planCode }];
      const request = vi
        .fn<typeof politeHttpRequest>()
        .mockResolvedValueOnce(documentResponse(listingUrl, table()))
        .mockResolvedValueOnce(documentResponse(listingUrl, table("90102")));
      const resume = () =>
        collectUamInventory({
          academicYear: scope.academicYear,
          existing,
          request,
          persist: vi.fn(),
        });
      await resume();
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ url: listingUrl, minIntervalSeconds: 5 }),
      );
      expect(existing.plans).toMatchObject([
        { expectedCount: null, incidents: [unverified] },
      ]);
      await resume();
      await resume();
      expect(request).toHaveBeenCalledTimes(2);
      expect(existing.plans).toMatchObject([
        {
          expectedCount: 1,
          guides: [],
          incidents: [{ code: "90102", reason: "no_canonical_guide" }],
        },
      ]);
    },
  );

  it("keeps partial progress across incomplete listings and failures and stops at a permanent denial", async () => {
    const existing = await checkpoint(
      table("12") + listing.replace("<th>Código</th>", "<th>Referencia</th>"),
    );
    const partial = structuredClone(existing.plans[0]);
    if (!partial) throw new Error("Missing test plan");
    expect(partial).toMatchObject({
      expectedCount: null,
      guides: [{ code: "90101" }],
      incidents: [{ code: "12", reason: "no_canonical_guide" }, unverified],
    });
    const request = vi
      .fn<typeof politeHttpRequest>()
      .mockResolvedValueOnce(documentResponse(listingUrl, table()))
      .mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "HTTP_503",
        httpStatus: 503,
      })
      .mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "HTTP_503",
        httpStatus: 503,
      })
      .mockResolvedValueOnce(documentResponse(listingUrl, selector))
      .mockResolvedValue({
        outcome: "reserved",
        errorCode: "TDM_RESERVED",
        httpStatus: 200,
      });
    const resume = async () => {
      await collectUamInventory({
        academicYear: scope.academicYear,
        existing,
        request,
        persist: vi.fn(),
      });
      return existing.plans;
    };
    const failed = (reason: string) => [
      {
        ...partial,
        incidents: [...partial.incidents, { code: null, reason }],
      },
    ];
    expect(await resume()).toEqual([partial]);
    expect(await resume()).toMatchObject(failed("HTTP_503"));
    expect(await resume()).toMatchObject(failed("HTTP_503"));
    expect(await resume()).toEqual([partial]);
    expect(await resume()).toMatchObject(failed("TDM_RESERVED"));
    expect(await resume()).toMatchObject(failed("TDM_RESERVED"));
    expect(request).toHaveBeenCalledTimes(5);
  });

  it("only replaces partial progress once a listing reconciles the known courses and guides", async () => {
    let existing = await checkpoint(
      table("12") + listing.replace("<th>Código</th>", "<th>Referencia</th>"),
    );
    const request = vi.fn<typeof politeHttpRequest>();
    const resume = async (html: string) => {
      request.mockResolvedValueOnce(documentResponse(listingUrl, html));
      await collectUamInventory({
        academicYear: scope.academicYear,
        existing,
        request,
        persist: (state) => {
          existing = JSON.parse(JSON.stringify(state));
        },
      });
      return existing.plans;
    };
    const unresolved = {
      expectedCount: null,
      guides: [{ code: "90101" }],
      incidents: [
        { code: "12", reason: "no_canonical_guide" },
        { code: "90102", reason: "no_canonical_guide" },
        unverified,
      ],
    };
    expect(await resume(table("90102"))).toMatchObject([unresolved]);
    expect(await resume(table("90102"))).toMatchObject([unresolved]);
    // The guide is back, but the other valid code has disappeared.
    expect(await resume(listing.replace(rowWithoutGuide, ""))).toMatchObject([
      unresolved,
    ]);
    expect(await resume(table("90101", "90102"))).toMatchObject([
      {
        expectedCount: null,
        guides: [{ code: "90101" }],
        incidents: expect.arrayContaining([
          unverified,
          expect.objectContaining({
            code: "90101",
            reason: "no_canonical_guide",
          }),
        ]),
      },
    ]);
    expect(await resume(listing)).toMatchObject([
      {
        expectedCount: 2,
        guides: [{ code: "90101" }],
        incidents: [{ code: "90102", reason: "no_canonical_guide" }],
      },
    ]);
    expect(request).toHaveBeenCalledTimes(5);
  });

  it("rechecks a listing when a linked course is absent from the visible code count", async () => {
    const incomplete = listing.replace(">90101</a>", "></a>");
    const partial = await checkpoint(incomplete);
    expect(partial.plans).toMatchObject([
      {
        expectedCount: null,
        guides: [{ code: "90101" }],
        incidents: [
          { code: "90102", reason: "no_canonical_guide" },
          unverified,
        ],
      },
    ]);

    // A v1 checkpoint can still carry the smaller count from the visible cells.
    const previous = partial.plans[0];
    if (!previous) throw new Error("Missing test plan");
    previous.expectedCount = 1;
    previous.incidents = previous.incidents.filter(({ code }) => code !== null);
    const request = vi
      .fn<typeof politeHttpRequest>()
      .mockResolvedValueOnce(documentResponse(listingUrl, incomplete))
      .mockResolvedValueOnce(documentResponse(listingUrl, listing));
    const resume = (existing: UamInventory) =>
      collectUamInventory({
        academicYear: scope.academicYear,
        existing,
        request,
        persist: vi.fn(),
      });
    const inconsistent = await resume(partial);
    expect(inconsistent.plans[0]?.expectedCount).toBeNull();
    expect(inconsistent.plans[0]?.incidents).toContainEqual(unverified);
    const recovered = await resume(inconsistent);
    expect(recovered.plans).toMatchObject([
      {
        expectedCount: 2,
        guides: [{ code: "90101" }],
        incidents: [{ code: "90102", reason: "no_canonical_guide" }],
      },
    ]);
    await resume(recovered);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps the institutional directory, external portals, and SIGMA plan IDs distinct", () => {
    expect(parseUamDirectoryHtml(directory)).toMatchObject([
      {
        type: "double",
        affiliated: false,
        quote: "Doble Grado en Álgebras y Lógicas",
      },
      {
        type: "degree",
        affiliated: true,
        quote: "Grado en Ensayo (Centro Adscrito)",
      },
    ]);
    expect(parseUamPlanLinksHtml(card, programUrl)).toMatchObject({
      plans: [{ centerCode: "901", planCode: "801", quote: "Guías docentes" }],
      academicLinks: [{ url: "https://adscrito.example.test/guias" }],
    });
  });

  it("records the official listing denominator and resumes without requesting completed pages", async () => {
    const request = vi.fn(async ({ url }) => {
      const body =
        url === programUrl
          ? card
          : url === listingUrl
            ? listing
            : url.endsWith("/ensayo")
              ? "<main><h1>Grado en Ensayo</h1></main>"
              : directory;
      return documentResponse(url, body);
    });
    const persist = vi.fn();
    const existing = await collectUamInventory({
      academicYear: "2026-27",
      request,
      persist,
    });
    expect(existing.plans).toHaveLength(1);
    expect(existing.plans[0]).toMatchObject({
      expectedCount: 2,
      guides: [{ code: "90101", title: "Álgebra ficticia" }],
      incidents: [{ code: "90102", reason: "no_canonical_guide" }],
    });
    expect(JSON.stringify(existing)).not.toContain("Persona Ficticia");
    expect(request).toHaveBeenCalledTimes(7);
    expect(
      request.mock.calls.every(([call]) => call.minIntervalSeconds === 5),
    ).toBe(true);
    request.mockClear();
    await collectUamInventory({
      academicYear: "2026-27",
      existing,
      request,
      persist,
    });
    expect(request).not.toHaveBeenCalled();

    const savedPlan = existing.plans[0];
    if (!savedPlan) throw new Error("Missing test plan");
    savedPlan.guides = [];
    savedPlan.expectedCount = null;
    savedPlan.incidents = [
      { code: "801", reason: "HTTP_503", evidence: savedPlan.evidence },
    ];
    const program = existing.cards[programUrl];
    const affiliate = existing.cards["https://www.uam.es/uam/ensayo"];
    if (!program || !affiliate) throw new Error("Missing test cards");
    program.failure = "NETWORK_ERROR";
    affiliate.failure = "TDM_RESERVED";
    await collectUamInventory({
      academicYear: "2026-27",
      existing,
      request,
      persist,
    });
    expect(request.mock.calls.map(([call]) => call.url)).toEqual([
      programUrl,
      listingUrl,
    ]);
    expect(existing.plans).toHaveLength(1);
    expect(existing.plans[0]?.guides.map((guide) => guide.code)).toEqual([
      "90101",
    ]);
    expect(
      existing.plans[0]?.incidents.map((incident) => incident.code),
    ).toEqual(["90102"]);
  });

  it("counts admitted affiliates and variants independently of guide coverage", () => {
    const item = (str: string, x: number, y: number) => ({
      str,
      x,
      y,
      width: 10,
      height: 7,
      fontSize: 10,
      fontFamily: "",
      dir: "ltr" as const,
      hasEOL: false,
    });
    const pages = [
      [item("curso académico 2026-2027", 120, 450)],
      [
        item("Grado de Ensayo", 195, 400),
        item("27", 354, 400),
        item("Ensayo bilingüe", 505, 400),
        item("0", 663, 400),
      ],
      [
        item("DOBLES GRADOS", 301, 326),
        item("Ensayo - Lógicas", 218, 300),
        item("12", 465, 300),
      ],
      [
        item("Grado de Ensayo (campus ficticio)", 193, 399),
        item("10", 351, 399),
      ],
    ];
    const admissions = parseUamAdmissionsTable(
      pages,
      "https://www.uam.es/BOUAM/documento/0/ejemplo.pdf",
      "2026-27",
    );
    expect(admissions.offerings).toMatchObject([
      { type: "degree", sector: "own", offeredPlaces: 27 },
      { type: "degree", sector: "own", offeredPlaces: 0 },
      { type: "double", sector: "own", offeredPlaces: 12 },
      {
        type: "degree",
        sector: "affiliated",
        offeredPlaces: 10,
        evidence: {
          url: expect.stringMatching(/#page=4$/),
          quote: "Grado de Ensayo (campus ficticio)",
        },
      },
    ]);
    expect(() =>
      parseUamAdmissionsTable(
        pages,
        "https://example.test/boletin.pdf",
        "2025-26",
      ),
    ).toThrow("academic year");
  });
});
