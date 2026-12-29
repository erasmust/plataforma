import { describe, expect, it } from "vitest";
import es from "../../../../../../messages/es.json";
import { type ChangeStudent, changeNotes } from "./change-notes";
import { CHANGE_NOTES } from "./change-notes.data";

const student: ChangeStudent = {
  erasmusCode: "E MADRID04",
  centre: "Escuela Politécnica Superior",
  academicYear: "2026-27",
  period: "S2",
};
const TODAY = "2026-12-29";
const windows = (over: Partial<ChangeStudent>, today = TODAY) =>
  changeNotes(CHANGE_NOTES, { ...student, ...over }, today)
    .filter((n) => n.window)
    .map((n) => [n.id, n.applies, n.state]);

describe("what a source says about changing the agreement", () => {
  it("gives the dates only inside the scope of their source", () => {
    expect(windows({})).toEqual([["uam_eps_segundo", "si", "por_abrir"]]);
    expect(windows({ period: "S1" })).toEqual([
      ["uam_eps_primero", "si", "cerrado"],
    ]);
    expect(windows({ period: "anual" })).toHaveLength(2);
    // Another centre, another university, or a fact that is missing.
    expect(windows({ centre: "Facultad de Ciencias" })).toEqual([]);
    expect(windows({ centre: null })).toEqual([]);
    expect(windows({ erasmusCode: "E MADRID26" })).toEqual([]);
    expect(windows({ erasmusCode: null })).toEqual([]);
    expect(windows({ period: "desconocido" })).toEqual([]);
  });

  it("never gives the dates of another year as this one's", () => {
    expect(windows({ academicYear: "2027-28" })).toEqual([
      ["uam_eps_segundo", "otro_curso", "por_abrir"],
    ]);
    expect(windows({ academicYear: null })).toEqual([
      ["uam_eps_segundo", "otro_curso", "por_abrir"],
    ]);
  });

  it("counts both ends of the window", () => {
    const state = (today: string) => windows({}, today)[0]?.[2];
    expect(state("2027-01-31")).toBe("por_abrir");
    expect(state("2027-02-01")).toBe("abierto");
    expect(state("2027-03-31")).toBe("abierto");
    expect(state("2027-04-01")).toBe("cerrado");
  });

  it("does not claim to know the programme of the stay", () => {
    const other = changeNotes(
      CHANGE_NOTES,
      { ...student, erasmusCode: null },
      TODAY,
    );
    expect(other.length).toBeGreaterThan(0);
    expect(other.every((n) => n.applies === "programa")).toBe(true);
  });

  it("every note has a quote, a public source and the day it was read", () => {
    for (const n of CHANGE_NOTES) {
      expect(n.quote.trim()).not.toBe("");
      expect(n.sourceUrl).toMatch(/^https:\/\//);
      expect(n.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (!n.window) expect(es.StudentFallback).toHaveProperty(`note_${n.id}`);
    }
  });
});

it("the page never states an academic outcome", () => {
  expect(JSON.stringify(es.StudentFallback)).not.toMatch(
    /aprobad|convalid|reconocid|similitud|probab|fácil|%/i,
  );
});
