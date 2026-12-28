import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { proposalPaper } from "./paper";

const item = (
  id: string,
  over: Partial<ProposalBlockItem> = {},
): ProposalBlockItem => ({
  editionId: id,
  courseId: null,
  code: id,
  title: `Curso ${id}`,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: null,
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
  ...over,
});
const block = (over: Partial<ProposalBlock> = {}): ProposalBlock => ({
  id: "b",
  status: "recomendada",
  originItems: [item("a")],
  destinationItems: [item("x"), item("y")],
  analysisId: "an",
  ruleIds: [],
  citations: [],
  notes: null,
  ...over,
});
const edition = (editionId: string, academicYear: string, day: string) => ({
  editionId,
  academicYear,
  sourceUrl: `https://example.test/${editionId}`,
  capturedAt: new Date(`${day}T10:00:00Z`),
});

describe("proposalPaper", () => {
  it("cites the guides by year with the days they were read", () => {
    const paper = proposalPaper({
      blocks: [block()],
      academicYear: "2026-27",
      editions: [
        edition("x", "2026-27", "2026-12-12"),
        edition("y", "2026-27", "2026-11-02"),
      ],
      outdated: [],
    });
    expect(paper.sources).toEqual([
      {
        side: "destino",
        year: "2026-27",
        read: {
          from: "2026-11-02T10:00:00.000Z",
          to: "2026-12-12T10:00:00.000Z",
        },
        guides: [
          { title: "Curso x", href: "https://example.test/x" },
          { title: "Curso y", href: "https://example.test/y" },
        ],
      },
    ]);
    // Nothing is cited for a course without a public guide.
    expect(paper.unsourced).toEqual(["Curso a"]);
    expect(paper.otherYears).toEqual([]);
  });

  it("warns about guides of another year, only when the year is known", () => {
    const editions = [edition("x", "2025-26", "2026-01-01")];
    expect(
      proposalPaper({
        blocks: [block()],
        academicYear: "2026-27",
        editions,
        outdated: [],
      }).otherYears,
    ).toEqual(["2025-26"]);
    expect(
      proposalPaper({
        blocks: [block()],
        academicYear: null,
        editions,
        outdated: [],
      }).otherYears,
    ).toEqual([]);
  });

  it("keeps the status and says what was added by hand", () => {
    const [row] = proposalPaper({
      blocks: [block({ status: "sin_evaluar", analysisId: null })],
      academicYear: null,
      editions: [],
      outdated: [],
    }).rows;
    expect(row).toMatchObject({ status: "sin_evaluar", byHand: true });
  });

  it("keeps an outdated block and says so, with its own credits", () => {
    const { rows } = proposalPaper({
      blocks: [block(), block({ id: "c" })],
      academicYear: null,
      editions: [],
      outdated: ["b"],
    });
    expect(rows).toMatchObject([
      { id: "b", status: "recomendada", outdated: true },
      { id: "c", outdated: false },
    ]);
    expect(rows[0]?.destination.map((c) => c.credits)).toEqual(["6", "6"]);
  });

  it("never links to an address that is not a web page", () => {
    const [row] = proposalPaper({
      blocks: [
        block({
          destinationItems: [item("x", { sourceUrl: "javascript:alert(1)" })],
        }),
      ],
      academicYear: null,
      editions: [],
      outdated: [],
    }).rows;
    expect(row?.destination[0]?.href).toBeNull();
  });

  it.each(["s/f.", "2026", "2026-02-30", "2026-13-01T10:00:00Z"])(
    "treats the stored date %s as unknown and keeps citing the guide",
    (sourceDate) => {
      const { sources } = proposalPaper({
        blocks: [
          block({
            originItems: [
              item("a", {
                academicYear: "2026-27",
                sourceUrl: "https://example.test/a",
                sourceDate,
              }),
            ],
            destinationItems: [],
          }),
        ],
        academicYear: null,
        editions: [],
        outdated: [],
      });
      expect(sources).toMatchObject([
        { side: "origen", read: null, guides: [{ title: "Curso a" }] },
      ]);
    },
  );

  it("reads both a day and an instant as source dates", () => {
    const read = (sourceDate: string) =>
      proposalPaper({
        blocks: [
          block({
            destinationItems: [
              item("x", {
                academicYear: "2026-27",
                sourceUrl: "https://example.test/x",
                sourceDate,
              }),
            ],
          }),
        ],
        academicYear: null,
        editions: [],
        outdated: [],
      }).sources[0]?.read?.from;
    for (const date of ["2026-09-01", "2026-09-01T10:00:00.000Z"])
      expect(read(date)).toBe(date);
  });

  const dated = (id: string, sourceDate: string) =>
    item(id, {
      academicYear: "2026-27",
      sourceUrl: `https://example.test/${id}`,
      sourceDate,
    });
  const read = (...items: ProposalBlockItem[]) =>
    proposalPaper({
      blocks: [block({ destinationItems: items })],
      academicYear: null,
      editions: [],
      outdated: [],
    }).sources;

  it("does not lend the date of a guide to another one without it", () => {
    expect(
      read(dated("x", "2026-09-01"), dated("y", "s/f."), dated("z", "s/f.")),
    ).toMatchObject([
      {
        read: { from: "2026-09-01", to: "2026-09-01" },
        guides: [{ title: "Curso x" }],
      },
      { read: null, guides: [{ title: "Curso y" }, { title: "Curso z" }] },
    ]);
  });

  it("orders the dates by when they happened, whatever their time zone", () => {
    const early = "2026-09-02T00:30:00+02:00";
    const late = "2026-09-01T23:30:00Z";
    for (const order of [
      [early, late],
      [late, early],
    ])
      expect(
        read(...order.map((date, i) => dated(`g${i}`, date)))[0]?.read,
      ).toEqual({ from: early, to: late });
  });
});
