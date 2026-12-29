import type { Balance, MinimumLoad } from "@ea/engine";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import es from "../../../../../../messages/es.json";
import {
  balanceValues,
  listLevel,
  minimumNote,
  minimumVerdict,
  noneKey,
} from "./copy";

/** The sentences as they are read, with fictional figures. */
const t = createTranslator({
  locale: "es",
  messages: es,
  namespace: "StudentFallback",
});
const ects = (amount: string) => ({ amount, system: "ECTS" });
type Side = MinimumLoad["destination"];
const cumple: Side = { verdict: "cumple", missing: null };
const unknown: Side = { verdict: "no_se_puede_comprobar", missing: null };
const short = (amount: string): Side => ({
  verdict: "no_cumple",
  missing: ects(amount),
});
const load = (destination: Side, origin: Side): MinimumLoad => ({
  ruleId: "minimo",
  verdict:
    destination.verdict === origin.verdict
      ? destination.verdict
      : "no_se_puede_comprobar",
  minimum: ects("20"),
  destination,
  origin,
  sourceUrl: "https://example.test",
  sourceQuote: "Cita ficticia.",
});
const say = (l: MinimumLoad) => {
  const { key, values } = minimumNote(l);
  return t(key, values);
};

describe("the minimum load", () => {
  it("says that it depends on the side only when both are known", () => {
    expect(say(load(cumple, short("4")))).toContain(
      "Llegas si cuentan los créditos de destino, pero no",
    );
    expect(say(load(short("4"), cumple))).toContain(
      "Llegas si cuentan los créditos de tus asignaturas, pero no",
    );
  });

  it("never gives the unknown side as met nor as missed", () => {
    for (const [l, known, other] of [
      [load(unknown, short("14")), "tus asignaturas no llegas", "de destino"],
      [load(short("14"), unknown), "de destino no llegas", "tus asignaturas"],
      [load(unknown, cumple), "tus asignaturas llegas", "de destino"],
      [load(cumple, unknown), "de destino llegas", "tus asignaturas"],
    ] as const) {
      const text = say(l);
      expect(text).toContain(known);
      expect(text).toMatch(
        new RegExp(`${other}, no se puede comprobar\\.`, "u"),
      );
      expect(text).not.toContain("Te quedarías a");
    }
    expect(say(load(unknown, unknown))).toBe("El mínimo es 20 ECTS.");
  });

  it("gives both shortfalls when they differ", () => {
    expect(say(load(short("2"), short("2")))).toBe(
      "El mínimo es 20 ECTS. Te quedarías a 2.",
    );
    expect(say(load(short("2"), short("6")))).toBe(
      "El mínimo es 20 ECTS. Te quedarías a 2 con los créditos de destino y a 6 con los de tus asignaturas.",
    );
  });

  it("does not say that you drop below when you already were", () => {
    const verdict = (before: MinimumLoad | undefined) =>
      t(
        "minimumVerdict",
        minimumVerdict(load(short("2"), short("2")), before && [before]),
      );
    expect(verdict(load(cumple, cumple))).toBe("Bajas del mínimo");
    expect(verdict(load(short("1"), short("1")))).toBe(
      "Sigues por debajo del mínimo",
    );
    expect(verdict(load(cumple, short("1")))).toBe("Quedas por debajo");
    expect(verdict(undefined)).toBe("Quedas por debajo");
  });
});

describe("the totals of the agreement", () => {
  const say = (destination: string, origin: string, difference: string) =>
    t("balanceAfter", {
      ...balanceValues({
        destination: ects(destination),
        origin: ects(origin),
        difference: ects(difference),
        state: difference === "0" ? "igual" : "fuera",
      } satisfies Balance),
      maximum: "1",
      before: "0",
    });

  it("does not celebrate that nothing equals nothing", () => {
    expect(say("0", "0", "0")).toBe(
      "No quedaría ninguna asignatura que comparar. Ahora suman lo mismo.",
    );
    expect(say("12", "12", "0")).toContain("sumarían lo mismo: 12 ECTS");
    expect(say("16", "12", "4")).toContain("4 ECTS de diferencia");
  });
});

describe("without a replacement", () => {
  const say = (unread: "sin_guias" | "sin_materia" | null, looked = 3) =>
    t.markup(noneKey(unread), {
      destination: "Universidad ficticia",
      looked,
      link: (text) => `[${text}]`,
    });

  it("says that it did not know how to look, not that there is none", () => {
    expect(say("sin_materia")).toBe(
      "No hemos sabido encontrar repuesto: solo reconocemos algunas materias. [Mira tú las guías libres].",
    );
    expect(say("sin_guias")).toContain("No tenemos guías suficientes");
    expect(say(null)).toContain("entre las 3 guías libres");
  });

  it("does not blame a language for the subjects we do not know", () => {
    const text = t.markup("unrelated", {
      count: 2,
      link: (chunks) => `[${chunks}]`,
    });
    expect(text).toBe(
      "En 2 guías libres no hemos encontrado temas en común. Solo reconocemos algunas materias. [Mira tú las guías libres].",
    );
  });
});

describe("the state of each course in the list", () => {
  const state = (
    level: "propio" | "parcial",
    strength: "completa" | "por_comprobar" | null,
  ) =>
    t("level", {
      value: listLevel({ level, reserve: strength && { strength } }),
    });

  it("only a whole replacement is one that it has", () => {
    expect(state("propio", "completa")).toBe("Con posible repuesto");
    expect(state("propio", "por_comprobar")).toBe("Por comprobar");
    expect(state("parcial", null)).toBe("Solo hay repuesto para una parte");
  });
});

describe("the count of cases", () => {
  const say = (pending: number, unknown: number) =>
    t("resilience", {
      credits: "30",
      system: "ECTS",
      kept: 2,
      cases: 5,
      pending,
      unknown,
    }).replace(/^.* en 2 de 5 casos/u, "");

  it("keeps apart what has to be settled and what is not known", () => {
    expect(say(0, 0)).toBe(".");
    expect(say(2, 0)).toBe(", y 2 con algo por resolver.");
    expect(say(0, 1)).toBe(", y 1 no se puede comprobar.");
    expect(say(0, 2)).toBe(", y 2 no se pueden comprobar.");
    expect(say(1, 1)).toBe(
      ", 1 con algo por resolver y 1 no se puede comprobar.",
    );
    expect(say(1, 2)).toBe(
      ", 1 con algo por resolver y 2 no se pueden comprobar.",
    );
  });
});

describe("other sentences", () => {
  it("a course in use always says where", () => {
    const why = (courses: string, period = "S1", reason = "en_otra_union") =>
      t("discardedReason", { reason, courses, languages: "", period });
    expect(why("Redes")).toBe("Ya la usas para Redes.");
    expect(why("no")).toBe("Ya está en tu semestre.");
    expect(why("no", "anual", "otro_periodo")).toBe(
      "Dura todo el curso y tú vas un semestre.",
    );
    expect(why("no", "S2", "otro_periodo")).toBe(
      "Se da en el otro semestre, cuando no estás.",
    );
  });

  it("the dates of another year carry their year and no tense", () => {
    const dates = { from: "1 feb 2027", until: "31 mar 2027", year: "2026/27" };
    expect(t("deadlineOther", dates)).toBe(
      "Las fechas de 2026/27 son del 1 feb 2027 al 31 mar 2027.",
    );
    expect(t("note_window", dates)).toContain("de 2026/27");
  });
});
