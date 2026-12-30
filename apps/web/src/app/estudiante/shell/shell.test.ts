import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  parseThemePreference,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  themeAttributeFor,
} from "../../../lib/theme";
import { StatusIcon } from "../_home/status-icon";
import { summarizeStudentContext } from "./context-summary";
import {
  isEdgeToEdgePage,
  isNavItemActive,
  isWideStudentPage,
  openPage,
  STUDENT_BAR_KEYS,
  sectionCurrent,
  studentNavigation,
} from "./navigation";
import { visit } from "./sidebar-state";

describe("student navigation", () => {
  it("lists five sections and keeps the study plan tools below theirs", () => {
    const navigation = studentNavigation();
    expect(
      navigation.filter((item) => !item.parent).map((item) => item.href),
    ).toEqual([
      "/estudiante",
      "/estudiante/comparar",
      "/estudiante/plan",
      "/estudiante/plazos",
      "/estudiante/fuentes",
    ]);
    expect(
      navigation
        .filter((item) => item.parent === "sources")
        .map((item) => item.href),
    ).toEqual([
      "/estudiante/fuentes",
      "/estudiante/fuentes/normas",
      "/estudiante/fuentes/tuyas",
      "/catalogo",
    ]);
    expect(
      navigation
        .filter((item) => item.parent === "courses")
        .map((item) => item.href),
    ).toEqual([
      "/estudiante/plan",
      "/estudiante/asignaturas",
      "/estudiante/analisis",
      "/estudiante/propuestas",
      "/estudiante/documentos",
    ]);
  });

  it("lists the pages of the destinations and marks one at a time (M6-25)", () => {
    const navigation = studentNavigation();
    const section = navigation.find((item) => item.key === "explorer");
    if (!section) throw new Error("section");
    expect(
      navigation.filter((i) => i.parent === "explorer").map((i) => i.href),
    ).toEqual([
      "/estudiante/comparar",
      "/estudiante/comparar/mapa",
      "/estudiante/comparar/guardados",
      "/estudiante/comparar/frente-a-frente",
    ]);
    for (const [path, key] of [
      ["/estudiante/comparar", "table"],
      ["/estudiante/comparar/", "table"],
      ["/estudiante/comparar/mapa", "map"],
      ["/estudiante/comparar/guardados", "saved"],
      ["/estudiante/comparar/frente-a-frente", "compare"],
    ] as const) {
      expect(openPage(path, section, navigation)?.key).toBe(key);
      expect(sectionCurrent(path, section, navigation)).toBe("true");
      expect(isWideStudentPage(path)).toBe(true);
      expect(isEdgeToEdgePage(path)).toBe(true);
    }
    expect(openPage("/estudiante", section, navigation)).toBeUndefined();
    expect(isEdgeToEdgePage("/estudiante/comparar-otro")).toBe(false);
  });

  it("tells the open page from the section that contains it", () => {
    const navigation = studentNavigation();
    const current = (pathname: string) =>
      STUDENT_BAR_KEYS.map((key) => {
        const section = navigation.find((item) => item.key === key);
        return section && sectionCurrent(pathname, section, navigation);
      });
    expect(current("/estudiante")).toEqual([
      "page",
      undefined,
      undefined,
      undefined,
    ]);
    expect(current("/estudiante/plan")[2]).toBe("true");
    // Below the semester and without an entry of its own.
    expect(current("/estudiante/plan/imprevistos")[2]).toBe("page");
    expect(current("/estudiante/asignaturas")[2]).toBe("true");
    expect(current("/estudiante/propuestas/abc")).toEqual([
      undefined,
      undefined,
      "true",
      undefined,
    ]);
    const sources = (pathname: string, degreePath?: string) => {
      const all = studentNavigation(degreePath);
      const section = all.find((item) => item.key === "sources");
      return section && sectionCurrent(pathname, section, all);
    };
    expect(sources("/estudiante/fuentes")).toBe("true");
    expect(sources("/estudiante/fuentes/normas")).toBe("true");
    expect(sources("/catalogo")).toBe("true");
    expect(sources("/catalogo/i1/d1", "/catalogo/i1/d1")).toBe("true");
    expect(sources("/catalogo", "/catalogo/i1/d1")).toBe("true");
    expect(sources("/catalogo/i2", "/catalogo/i1/d1")).toBe("true");
    expect(sources("/catalogos", "/catalogo/i1/d1")).toBeUndefined();
    expect(current("/estudiante/contexto")).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("marks home only on its own path", () => {
    expect(isNavItemActive("/estudiante", "/estudiante")).toBe(true);
    expect(isNavItemActive("/estudiante/", "/estudiante")).toBe(true);
    expect(isNavItemActive("/estudiante/analisis", "/estudiante")).toBe(false);
    expect(isNavItemActive("/estudiante/contexto", "/estudiante")).toBe(false);
  });

  it("marks a section on its subpages but not on look-alike paths", () => {
    expect(
      isNavItemActive("/estudiante/analisis/abc", "/estudiante/analisis"),
    ).toBe(true);
    expect(
      isNavItemActive("/estudiante/propuestas", "/estudiante/propuestas"),
    ).toBe(true);
    expect(
      isNavItemActive("/estudiante/analisis-extra", "/estudiante/analisis"),
    ).toBe(false);
  });

  it("uses the full width on the redesigned pages only", () => {
    expect(isWideStudentPage("/estudiante")).toBe(true);
    expect(isWideStudentPage("/estudiante/plazos")).toBe(true);
    expect(isWideStudentPage("/estudiante/documentos")).toBe(true);
    expect(isWideStudentPage("/estudiante/contexto")).toBe(true);
    expect(isWideStudentPage("/estudiante/asignaturas")).toBe(true);
    expect(isWideStudentPage("/estudiante/plan")).toBe(true);
    expect(isEdgeToEdgePage("/estudiante/plan")).toBe(true);
    expect(isWideStudentPage("/estudiante/plan/imprevistos")).toBe(true);
    expect(isEdgeToEdgePage("/estudiante/plan/imprevistos")).toBe(true);
    expect(isEdgeToEdgePage("/estudiante/asignaturas")).toBe(false);
    expect(isWideStudentPage("/estudiante/analisis/abc")).toBe(true);
    expect(isWideStudentPage("/estudiante/analisis/abc/")).toBe(true);
    expect(isWideStudentPage("/estudiante/analisis")).toBe(false);
    expect(isWideStudentPage("/estudiante/analisis/abc/otra")).toBe(false);
    expect(isWideStudentPage("/estudiante/comparar")).toBe(true);
    expect(isWideStudentPage("/estudiante/propuestas/abc")).toBe(true);
    expect(isWideStudentPage("/estudiante/propuestas")).toBe(false);
  });
});

describe("status icons", () => {
  it("draws «A revisar» unlike any other status", () => {
    const draw = (status: Parameters<typeof StatusIcon>[0]["status"]) =>
      renderToStaticMarkup(createElement(StatusIcon, { status }));
    for (const other of [
      "recomendada",
      "condicional",
      "sin_evaluar",
      "sin_cubrir",
      "sin_analisis",
      "analizando",
      "fallido",
    ] as const)
      expect(draw("a_revisar")).not.toBe(draw(other));
  });
});

describe("theme preference", () => {
  it("accepts only light and dark; anything else follows the system", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("<script>")).toBe("system");
  });

  it("removes the attribute to follow the system", () => {
    expect(themeAttributeFor("dark")).toBe("dark");
    expect(themeAttributeFor("light")).toBe("light");
    expect(themeAttributeFor("system")).toBeNull();
  });

  it("the early script only writes light or dark from its own key", () => {
    expect(THEME_INIT_SCRIPT).toContain(JSON.stringify(THEME_STORAGE_KEY));
    for (const stored of ["dark", "light", "system", "x", null]) {
      const root = { dataset: {} as Record<string, string> };
      const storage = { getItem: () => stored };
      new Function("document", "localStorage", THEME_INIT_SCRIPT)(
        { documentElement: root },
        storage,
      );
      const expected =
        stored === "dark" || stored === "light" ? stored : undefined;
      expect(root.dataset.theme).toBe(expected);
    }
  });
});

describe("context summary", () => {
  const context = {
    institutionId: "i1",
    degreeId: "d1",
    academicYear: "2026-27",
    period: "S2" as const,
    languages: ["Inglés B2", "Italiano A2"],
  };

  it("uses the institution code, the degree name and a readable year", () => {
    expect(
      summarizeStudentContext(
        context,
        { id: "i1", code: "UAM", name: "Universidad Autónoma de Madrid" },
        {
          id: "d1",
          institution: { id: "i1" },
          name: "Grado en Ingeniería Informática",
        },
      ),
    ).toEqual({
      institution: "UAM",
      degree: "Grado en Ingeniería Informática",
      degreePath: "/catalogo/i1/d1",
      academicYear: "2026/27",
      period: "S2",
      languages: ["Inglés B2", "Italiano A2"],
    });
  });

  it("never invents names when a record is missing", () => {
    expect(summarizeStudentContext(context, undefined, null)).toBeNull();
    expect(
      summarizeStudentContext(
        { ...context, academicYear: null },
        { id: "i1", code: "UAM", name: "UAM" },
        null,
      ),
    ).toMatchObject({ degree: null, degreePath: null, academicYear: null });
  });

  it.each([
    { id: "d1", institution: { id: "i2" }, name: "Otro centro" },
    { id: "d2", institution: { id: "i1" }, name: "Otro grado" },
  ])("falls back to the public catalog for a mismatched degree", (degree) => {
    const summary = summarizeStudentContext(
      context,
      { id: "i1", code: "A", name: "Centro A" },
      degree,
    );
    expect(summary).toMatchObject({ degree: null, degreePath: null });
    expect(
      studentNavigation(summary?.degreePath).find(
        (item) => item.key === "catalog",
      )?.href,
    ).toBe("/catalogo");
  });
});

describe("the trail behind «Volver»", () => {
  it("adds pages, ignores the same one and goes back one at a time", () => {
    let trail = visit([], "/estudiante");
    trail = visit(trail, "/estudiante");
    expect(trail).toEqual(["/estudiante"]);
    trail = visit(visit(trail, "/a"), "/b");
    expect(trail).toEqual(["/estudiante", "/a", "/b"]);
    expect(visit(trail, "/a", true)).toEqual(["/estudiante", "/a"]);
    // A link to the page before is a step forward: there is more to go back.
    expect(visit(trail, "/a")).toEqual(["/estudiante", "/a", "/b", "/a"]);
  });
});
