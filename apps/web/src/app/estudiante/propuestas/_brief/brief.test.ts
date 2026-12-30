import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { proposalBrief, REPEATS_MINIMUM_LOAD } from "./brief";
import type { EditionChange } from "./edition-change";
import { item, match, RULE, ruleChecks, version } from "./fixture";

const build = (
  snapshot: ReturnType<typeof version>,
  more: Partial<Parameters<typeof proposalBrief>[0]> = {},
) =>
  proposalBrief({
    snapshot,
    versionNumber: 2,
    checks: ruleChecks({ minimum_load: { verdict: "cumple" } }),
    outdated: [],
    changes: new Map(),
    ...more,
  });

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const kinds = (rows: { points: { kind: string }[] }[]) =>
  rows.flatMap((r) => r.points.map((p) => p.kind));

const est = item("EST", "Estadística", "6");
const stat = item("STAT", "Statistics", "6");

describe("proposalBrief (M6-34)", () => {
  it("puts what needs a decision first and what is ready last", () => {
    const brief = build(
      version([
        match("lista", [est], [stat]),
        match(
          "decidir",
          [item("RED", "Redes", "6")],
          [item("NET", "Networks", "10")],
        ),
        match(
          "dato",
          [item("BD", "Bases de Datos", "6")],
          [item("DB", "Databases", "6", { period: "desconocido" })],
        ),
      ]),
    );
    expect(ids(brief.decide)).toEqual(["decidir"]);
    expect(ids(brief.ask)).toEqual(["dato"]);
    expect(ids(brief.ready)).toEqual(["lista"]);
    expect(brief.totals).toEqual({
      destination: { value: "22", system: "ECTS" },
      origin: { value: "18", system: "ECTS" },
    });
    expect(brief.ready[0]?.quotes.map((q) => q.side)).toEqual([
      "destino",
      "origen",
    ]);
  });

  it("never calls ready what is not recommended today or has no quote", () => {
    const blocks = [
      match("condicional", [est], [stat], { status: "condicional" }),
      match("a-mano", [est], [stat], { status: "sin_evaluar" }),
      match("vieja", [est], [stat]),
      match("sin-cita", [est], [stat], { citations: [] }),
    ];
    const brief = build(version(blocks), { outdated: ["vieja"] });
    expect(brief.ready).toEqual([]);
    expect(
      brief.decide
        .map((r) => r.points[0])
        .map((p) => (p && "status" in p ? p.status : p?.kind)),
    ).toEqual(["condicional", "sin_evaluar", "desactualizada", "sin_cita"]);
  });

  it("shows the rule that a match does not fit, with its quote", () => {
    const brief = build(
      version([match("a", [est], [item("X", "Stats", "10")])]),
      {
        checks: ruleChecks({
          block_credits: { verdict: "no_cumple", blocks: [[1, "no_cumple"]] },
        }),
      },
    );
    expect(brief.decide[0]?.points).toEqual([
      {
        kind: "norma",
        type: "block_credits",
        verdict: "no_cumple",
        source: RULE,
      },
    ]);
  });

  it("without a rule asks about credits only when they differ", () => {
    expect(build(version([match("a", [est], [stat])])).decide).toEqual([]);
    const brief = build(
      version([match("a", [est], [item("X", "Stats", "10")])]),
    );
    expect(brief.decide[0]?.points).toMatchObject([
      { kind: "norma", verdict: "no_se_puede_comprobar", source: null },
    ]);
  });

  it("asks the destination for a semester or a language the guide leaves out", () => {
    const snapshot = version([
      match("a", [est], [item("X", "Stats", "6", { period: "desconocido" })]),
    ]);
    const edition = snapshot.editions.find((e) => e.code === "X");
    if (edition) {
      edition.languages = [];
      edition.periodRaw = "Autumn or spring";
    }
    const [row] = build(snapshot, {
      checks: ruleChecks({
        language: {
          verdict: "no_se_puede_comprobar",
          blocks: [[1, "no_se_puede_comprobar"]],
        },
        period: {
          verdict: "no_se_puede_comprobar",
          blocks: [[1, "no_se_puede_comprobar"]],
        },
      }),
    }).ask;
    expect(row?.points).toMatchObject([
      { kind: "sin_semestre", says: "Autumn or spring" },
      { kind: "sin_idioma" },
    ]);
  });

  it("warns of guides of another year and asks about a change only if it matters", () => {
    const change = (cited: "older" | "newer", newer: string) =>
      ({
        cited,
        older: { year: "2025-26", readOn: null, href: null, section: null },
        newer: { year: newer, readOn: null, href: null, section: null },
        differences: [{ kind: "practicas", from: "40", to: "20" }],
      }) satisfies EditionChange;
    const old = item("EST", "Estadística", "6", { academicYear: "2026-27" });
    const snapshot = version([match("a", [old], [stat])]);
    const open = build(snapshot, {
      changes: new Map([["edition-EST", change("newer", "2026-27")]]),
    });
    expect(open.otherYears).toMatchObject([
      { side: "origen", course: { title: "Estadística", year: "2026-27" } },
    ]);
    expect(kinds(open.decide)).toEqual(["edicion"]);
    // The guide of the stay settles it: it is said, not asked.
    const settled = build(version([match("a", [est], [stat])]), {
      changes: new Map([["edition-EST", change("newer", "2027-28")]]),
    });
    expect(kinds(settled.ready)).toEqual(["edicion"]);
  });

  it("keeps free text of the student out, except the open doubts", () => {
    const brief = build(
      version([match("a", [est], [stat], { notes: "Me llamo Marta" })], {
        doubts: [
          {
            id: "d1",
            text: "¿Hay examen oral?",
            resolved: false,
            blockId: "a",
            sourceUrl: stat.sourceUrl,
          },
          {
            id: "d2",
            text: "Ya resuelta",
            resolved: true,
            blockId: null,
            sourceUrl: null,
          },
        ],
      }),
    );
    expect(JSON.stringify(brief)).not.toMatch(/Marta|Ya resuelta/);
    expect(brief.ask[0]?.points).toMatchObject([
      { kind: "duda", course: { title: "Statistics" } },
    ]);
  });

  it("does not ask twice for the minimum load the analysis already noted", () => {
    const [, noted = ""] = REPEATS_MINIMUM_LOAD;
    const doubts = [
      { id: "d", text: noted, resolved: false, blockId: null, sourceUrl: null },
    ];
    const brief = build(version([match("a", [est], [stat])], { doubts }), {
      checks: ruleChecks({}),
    });
    expect(brief.load).toEqual({
      verdict: "no_se_puede_comprobar",
      sources: [],
    });
    expect(brief.doubts).toEqual([]);
    // Once the load is met there is no other line about it: the state counts
    // the doubt as open until the student closes it, so the brief shows it.
    const met = build(version([match("a", [est], [stat])], { doubts }), {
      checks: ruleChecks({ minimum_load: { verdict: "cumple" } }),
    });
    expect(met.load).toBeNull();
    expect(met.doubts).toMatchObject([{ id: "d", text: noted }]);
    expect(met.state.written).toBe(1);
    // The same words the engine writes.
    const engine = readFileSync(
      join(
        import.meta.dirname,
        "../../../../../../../packages/core/engine/src/analysis-blocks.ts",
      ),
      "utf8",
    );
    for (const text of REPEATS_MINIMUM_LOAD) expect(engine).toContain(text);
  });

  it("reads an empty version", () => {
    const brief = build(version([]), { checks: [] });
    expect([brief.decide, brief.ask, brief.ready]).toEqual([[], [], []]);
    expect(brief.totals).toEqual({ destination: null, origin: null });
  });
});
