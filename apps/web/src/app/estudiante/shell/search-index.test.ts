import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import { buildStudentHome, type HomeSources } from "../_home/build-home";
import { cellCommands, searchCommands, withCommon } from "./commands";
import { searchIndex } from "./search-index";

// The search finds the same courses and destinations on every page (M5 of the
// audit of the connections between screens). Synthetic data.

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentCommands",
});
const status = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentHomeEvidence",
});

const SAVED_AT = new Date("2026-11-10T10:00:00Z");
const COURSES = ["Redes", "Estadística"];
const home = (destinations: string[], courses = COURSES) =>
  buildStudentHome({
    now: new Date("2026-12-04T10:00:00Z"),
    query: {},
    context: {
      id: "ctx",
      updatedAt: SAVED_AT,
      academicYear: "2026-27",
      period: "S2",
      languages: [],
      originCourseIds: courses,
    },
    originEditions: courses.map((title, i) => ({
      editionId: `o-${title}`,
      courseId: title,
      code: `10${i}`,
      title,
      creditsValue: "6",
      creditsSystem: "ECTS",
      extractionId: `x-${title}`,
    })),
    interests: destinations.map((id, i) => ({
      destinationInstitutionId: id,
      offerId: null,
      priority: i + 1,
      createdAt: SAVED_AT,
    })),
    institutions: destinations.map((id) => ({
      id,
      code: id.toUpperCase(),
      name: id,
      country: "IT",
    })),
    screening: [],
    analyses: [],
    editions: [],
    fragments: [],
    drafts: [],
    versions: [],
    provenTotals: new Map(),
  } satisfies HomeSources);

const all = (...args: Parameters<typeof home>) => {
  const index = searchIndex(home(...args), t as never, status as never);
  return [
    ...index.commands,
    ...cellCommands(index, (names) => t("cell", names)),
  ];
};
const labels = (commands: ReturnType<typeof all>, query: string) =>
  searchCommands(commands, query).flatMap((s) =>
    s.commands.map((c) => c.label),
  );

describe("searchIndex", () => {
  it("finds destinations, courses and each course in each destination", () => {
    const commands = all(["Bolonia", "Brno"]);
    expect(labels(commands, "brno")).toContain("Brno");
    expect(labels(commands, "redes")[0]).toBe("Redes");
    expect(labels(commands, "101")).toContain("Estadística");
    const [pair] = searchCommands(commands, "redes brno").flatMap(
      (s) => s.commands,
    );
    expect(pair).toMatchObject({
      group: "celdas",
      href: "/estudiante?destino=Brno&asignatura=Redes",
      hint: "Sin analizar",
      reveal: true,
    });
  });

  it("finds the courses before there is any destination", () => {
    expect(all([])).toEqual([
      expect.objectContaining({
        label: "Redes",
        href: "/estudiante/asignaturas",
      }),
      expect.objectContaining({ label: "Estadística" }),
    ]);
    expect(all([], [])).toEqual([]);
  });

  it("does not repeat what the page already offers", () => {
    const page = {
      id: "explorer:Brno",
      group: "destinos",
      label: "Brno",
      href: "/estudiante/comparar?destino=Brno",
    } as const;
    const joined = withCommon([page], all(["Bolonia", "Brno"]));
    const brno = joined.filter((c) => c.label === "Brno");
    expect(brno).toEqual([page]);
    expect(labels(joined, "bolonia")).toContain("Bolonia");
  });
});
