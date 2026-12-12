import { describe, expect, it } from "vitest";
import {
  type Command,
  normalizeText,
  scoreCommand,
  searchCommands,
} from "./commands";

const c = (
  id: string,
  group: Command["group"],
  label: string,
  extra: Partial<Command> = {},
): Command => ({ id, group, label, href: `/${id}`, ...extra });

const COMMANDS: Command[] = [
  c("inicio", "secciones", "Inicio"),
  c("explorador", "secciones", "Explorador de destinos"),
  c("bo", "destinos", "Bolonia (demostración)", { keywords: ["IT", "UNIBO"] }),
  c("lo", "destinos", "Łódź (demostración)"),
  c("red", "asignaturas", "Redes I", { keywords: ["18490"] }),
  c("red-bo", "celdas", "Redes I en Bolonia (demostración)", {
    hint: "Condicional",
    reveal: true,
  }),
  c("draft", "acciones", "Abrir el borrador de Bolonia (demostración)"),
];

describe("normalizeText", () => {
  it("ignores case, accents and Polish letters", () => {
    expect(normalizeText("  Łódź  ESTADÍSTICA ")).toBe("lodz estadistica");
  });
});

describe("scoreCommand", () => {
  it("needs every word and prefers word starts in the label", () => {
    const redes = COMMANDS[4] as Command;
    expect(scoreCommand(redes, "red")).toBeGreaterThan(
      scoreCommand(redes, "ede"),
    );
    expect(scoreCommand(redes, "redes bolonia")).toBe(0);
    expect(scoreCommand(redes, "18490")).toBeGreaterThan(0);
  });
});

describe("searchCommands", () => {
  it("without a query lists everything but the cells, in group order", () => {
    const sections = searchCommands(COMMANDS, "  ");
    expect(sections.map((s) => s.group)).toEqual([
      "acciones",
      "destinos",
      "asignaturas",
      "secciones",
    ]);
  });

  it("finds without accents and across groups", () => {
    expect(
      searchCommands(COMMANDS, "lodz").flatMap((s) =>
        s.commands.map((x) => x.id),
      ),
    ).toEqual(["lo"]);
    const redes = searchCommands(COMMANDS, "redes bol");
    expect(redes.map((s) => s.group)).toEqual(["celdas"]);
    expect(
      searchCommands(COMMANDS, "bolonia").flatMap((s) =>
        s.commands.map((x) => x.id),
      ),
    ).toEqual(["draft", "bo", "red-bo"]);
  });

  it("finds by keywords and hints", () => {
    expect(
      searchCommands(COMMANDS, "unibo").flatMap((s) =>
        s.commands.map((x) => x.id),
      ),
    ).toEqual(["bo"]);
    expect(
      searchCommands(COMMANDS, "condicional").flatMap((s) =>
        s.commands.map((x) => x.id),
      ),
    ).toEqual(["red-bo"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(searchCommands(COMMANDS, "zzz")).toEqual([]);
  });

  it("keeps all section links visible when the agenda joins the palette", () => {
    const sections = Array.from({ length: 7 }, (_, i) =>
      c(`s${i}`, "secciones", `Sección ${i}`),
    );
    expect(searchCommands(sections, "")[0]?.commands).toEqual(sections);
  });

  it("caps destination results", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      c(`d${i}`, "destinos", `Destino ${i}`),
    );
    expect(searchCommands(many, "destino")[0]?.commands).toHaveLength(6);
  });
});
