import { globSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pageAddress, returnPath, signInHref } from "./return-path";

const ID = "3f1c2a4e-0b6d-4c1e-9a57-1d2e3f4a5b6c";

describe("returnPath", () => {
  it.each([
    `/estudiante/plan?destino=${ID}&asignatura=${ID}`,
    `/estudiante/plan?asignatura=${ID}`,
    "/estudiante/plan?asignatura=codigo-inf-203",
    `/estudiante/plan/imprevistos?destino=${ID}&cae=${ID}`,
    `/estudiante/plan/imprevistos?destino=${ID}&cae=codigo-inf-203&con=${ID}%2B${ID}`,
    `/estudiante/analisis/${ID}?bloque=${ID}`,
    `/estudiante/analisis/${ID}?bloque=curso-${ID}`,
    `/estudiante/propuestas/${ID}`,
    `/estudiante/documentos?version=${ID}`,
    "/equipo/normas",
    "/cuenta/seguridad?motivo=equipo",
  ])("keeps %s", (path) => {
    expect(returnPath(path)).toBe(path);
  });

  it("keeps the parameters in a browser that cannot count them", () => {
    const size = Object.getOwnPropertyDescriptor(
      URLSearchParams.prototype,
      "size",
    );
    if (!size) throw new Error("no size");
    Object.defineProperty(URLSearchParams.prototype, "size", {
      configurable: true,
      get: () => undefined,
    });
    const path = `/estudiante/plan?asignatura=${ID}`;
    expect(returnPath(path)).toBe(path);
    Object.defineProperty(URLSearchParams.prototype, "size", size);
  });

  it("drops searches, unknown parameters and values that are not what they say", () => {
    expect(returnPath("/estudiante/comparar?q=texto+libre&orden=x")).toBe(
      "/estudiante/comparar",
    );
    expect(
      returnPath(
        `/estudiante/plan?destino=texto%20libre&asignatura=${ID}&nota=x`,
      ),
    ).toBe(`/estudiante/plan?asignatura=${ID}`);
    expect(returnPath(`/estudiante/analisis/${ID}?bloque=otra%20cosa`)).toBe(
      `/estudiante/analisis/${ID}`,
    );
    expect(returnPath(`/estudiante/analisis/${ID}?bloque=curso-otra`)).toBe(
      `/estudiante/analisis/${ID}`,
    );
    expect(returnPath(`/estudiante/plan?destino=${ID}&destino=${ID}`)).toBe(
      "/estudiante/plan",
    );
    expect(
      returnPath(`/estudiante/plan?asignatura=codigo-${"x".repeat(41)}`),
    ).toBe("/estudiante/plan");
  });

  it.each([
    "//evil.example",
    "https://evil.example/estudiante",
    "/desconocida",
    "/estudiante/texto-libre",
    "/estudiante/analisis/no-es-un-id",
    "/estudiante/..//evil.example",
    null,
  ])("goes home for %s", (value) => {
    expect(returnPath(value)).toBe("/estudiante");
  });

  it("knows every page that asks for a session", () => {
    const app = join(import.meta.dirname, "../app");
    const pages = globSync("{estudiante,equipo,cuenta}/**/page.tsx", {
      cwd: app,
    })
      .map((file) => `/${file.replace(/\/page\.tsx$/, "")}`)
      .filter((path) => !path.includes("...") && path !== "/cuenta/eliminada");
    expect(pages.length).toBeGreaterThan(15);
    for (const page of pages) {
      const path = page.replace("[seccion]", "planes").replace(/\[\w+\]/g, ID);
      expect(returnPath(path)).toBe(path);
    }
  });
});

it("builds every sign-in address with the same rules", () => {
  expect(signInHref("/estudiante/comparar?q=x")).toBe(
    "/entrar?siguiente=%2Festudiante%2Fcomparar",
  );
  expect(signInHref("/equipo", "/entrar/verificacion")).toBe(
    "/entrar/verificacion?siguiente=%2Fequipo",
  );
  expect(
    pageAddress("/estudiante/plan", {
      destino: ["a", "b"],
      asignatura: "codigo-1",
      otra: undefined,
    }),
  ).toBe("/estudiante/plan?asignatura=codigo-1");
});
