import { describe, expect, it } from "vitest";
import {
  parseThemePreference,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  themeAttributeFor,
} from "../../../lib/theme";
import { summarizeStudentContext } from "./context-summary";
import { isNavItemActive, isWideStudentPage, STUDENT_NAV } from "./navigation";

describe("student navigation", () => {
  it("lists only the sections that have real data", () => {
    expect(STUDENT_NAV.map((item) => item.href)).toEqual([
      "/estudiante",
      "/estudiante/comparar",
      "/estudiante/analisis",
      "/estudiante/propuestas",
      "/estudiante/plazos",
      "/estudiante/documentos",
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
    expect(isWideStudentPage("/estudiante/analisis/abc")).toBe(true);
    expect(isWideStudentPage("/estudiante/analisis/abc/")).toBe(true);
    expect(isWideStudentPage("/estudiante/analisis")).toBe(false);
    expect(isWideStudentPage("/estudiante/analisis/abc/otra")).toBe(false);
    expect(isWideStudentPage("/estudiante/comparar")).toBe(true);
    expect(isWideStudentPage("/estudiante/propuestas/abc")).toBe(true);
    expect(isWideStudentPage("/estudiante/propuestas")).toBe(false);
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
        { id: "d1", name: "Grado en Ingeniería Informática" },
      ),
    ).toEqual({
      institution: "UAM",
      degree: "Grado en Ingeniería Informática",
      academicYear: "2026/27",
      period: "S2",
      languages: ["Inglés B2", "Italiano A2"],
    });
  });

  it("never invents names when a record is missing", () => {
    expect(summarizeStudentContext(context, undefined, undefined)).toBeNull();
    expect(
      summarizeStudentContext(
        { ...context, academicYear: null },
        { id: "i1", code: "UAM", name: "UAM" },
        undefined,
      ),
    ).toMatchObject({ degree: null, academicYear: null });
  });
});
