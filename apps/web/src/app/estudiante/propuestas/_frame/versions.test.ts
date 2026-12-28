import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { quotedWords, versionChanges, versionList } from "./versions";

const item = (courseId: string, title: string) => ({
  editionId: `e-${courseId}`,
  courseId,
  code: courseId.toUpperCase(),
  title,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S2" as const,
  academicYear: "2026-27",
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
});

const red = {
  originItems: [item("red", "Redes I")],
  destinationItems: [item("reti", "Reti di Calcolatori")],
};
const so = {
  originItems: [item("so", "Sistemas Operativos")],
  destinationItems: [item("sop", "Sistemi Operativi")],
};
const est = {
  originItems: [
    item("est", "Estadística II"),
    item("ia", "Inteligencia Artificial"),
  ],
  destinationItems: [item("sl", "Statistical Learning")],
};

const version = (
  n: number,
  blocks: (typeof red)[],
  doubts: { resolved: boolean }[] = [],
) => ({
  id: `v${n}`,
  versionNumber: n,
  createdAt: new Date(`2026-12-0${n}T10:00:00Z`),
  destinationInstitutionId: "norte",
  snapshot: {
    blocks,
    doubts,
    destinationInstitution: { name: "Campus histórico", code: "PR" },
  },
});

describe("proposal versions (M6-11, block 4)", () => {
  it("lists the versions newest first with their contents", () => {
    expect(
      versionList([
        version(1, [red]),
        version(2, [red, so], [{ resolved: false }, { resolved: true }]),
      ]),
    ).toEqual([
      {
        id: "v2",
        filename: "propuesta-campus-historico-pr-norte-no-oficial-v2.pdf",
        number: 2,
        createdAt: "2026-12-02T10:00:00.000Z",
        blocks: 2,
        openDoubts: 1,
      },
      {
        id: "v1",
        filename: "propuesta-campus-historico-pr-norte-no-oficial-v1.pdf",
        number: 1,
        createdAt: "2026-12-01T10:00:00.000Z",
        blocks: 1,
        openDoubts: 0,
      },
    ]);
  });

  it("says what the draft adds and removes against the last version", () => {
    expect(
      versionChanges([red, est], [version(1, [so]), version(2, [red, so])]),
    ).toEqual({
      base: 2,
      added: [
        "Estadística II + Inteligencia Artificial ↔ Statistical Learning",
      ],
      removed: ["Sistemas Operativos ↔ Sistemi Operativi"],
    });
  });

  it("has no changes when the draft is the last version, and nothing to compare without one", () => {
    expect(versionChanges([so, red], [version(1, [red, so])])).toEqual({
      base: 1,
      added: [],
      removed: [],
    });
    expect(versionChanges([red], [])).toBeNull();
  });

  it("knows the same block when the draft only carries its editions", () => {
    const editionsOnly = {
      originItems: red.originItems.map((i) => ({ ...i, courseId: null })),
      destinationItems: red.destinationItems.map((i) => ({
        ...i,
        courseId: null,
      })),
    };
    expect(versionChanges([editionsOnly, so], [version(1, [red])])).toEqual({
      base: 1,
      added: ["Sistemas Operativos ↔ Sistemi Operativi"],
      removed: [],
    });
  });
});

it("says that there are more words to change than the named ones", () => {
  const t = createTranslator({
    locale: "es",
    messages,
    namespace: "StudentProposalFrame",
  });
  expect(quotedWords(["a", "b"], null)).toBe("«a» y «b»");
  const more = quotedWords(["a", "b"], t("saveForbiddenMore"));
  expect(more).toBe("«a», «b» y otras más");
  expect(t("saveForbiddenWording", { count: 2, words: more })).toContain(
    "aparecen «a», «b» y otras más, que se pueden leer",
  );
});
