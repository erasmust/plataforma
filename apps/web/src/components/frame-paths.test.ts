import { describe, expect, it } from "vitest";
import { bringsOwnFrame } from "./frame-paths";

describe("pages that bring their own frame", () => {
  it.each([
    "/",
    "/estudiante",
    "/estudiante/analisis/abc",
    "/catalogo",
    "/catalogo/i1",
    "/catalogo/i1/d1",
    "/cuenta/seguridad",
  ])("%s", (pathname) => {
    expect(bringsOwnFrame(pathname)).toBe(true);
  });

  it.each([
    "/estudiantes",
    "/catalogos",
    "/catalogo/i1/d1/otra",
    "/cuenta/eliminada",
    "/cuenta",
    "/equipo",
    "/entrar",
  ])("not %s", (pathname) => {
    expect(bringsOwnFrame(pathname)).toBe(false);
  });
});
