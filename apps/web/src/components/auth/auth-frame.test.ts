import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isAuthPath } from "./auth-frame";

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, file), "utf8");

describe("isAuthPath", () => {
  it.each([
    "/entrar",
    "/entrar/verificacion",
    "/registro",
    "/registro/revisa-tu-correo",
    "/recuperar-contrasena",
    "/restablecer-contrasena",
  ])("matches auth route %s", (path) => {
    expect(isAuthPath(path)).toBe(true);
  });

  it.each([
    "/",
    "/estudiante",
    "/cuenta/seguridad",
    "/entrar-otro",
    "/registros",
  ])("ignores non-auth route %s", (path) => {
    expect(isAuthPath(path)).toBe(false);
  });
});

describe("auth presentation contracts (B3, M6, MA-04)", () => {
  it("AuthFrame renders on bg-background with a mobile illustration band and 44px logo target", () => {
    const source = read("auth-frame.tsx");
    expect(source).toContain("bg-background");
    expect(source).not.toContain("bg-surface");
    expect(source).not.toContain("hidden bg-tint");
    expect(source).toContain("bled.webp");
    expect(source).not.toContain("object-[46%_50%]");
    expect(source).toContain("min-h-11");
  });

  it("PasswordInput toggle reaches the 44px mobile touch target", () => {
    const source = read("password-input.tsx");
    expect(source).toContain("min-h-11");
    expect(source).toContain("min-w-11");
    expect(source).not.toContain("inset-y-1");
  });

  it("AuthLink reaches the 44px mobile touch target", () => {
    const source = read("auth-link.tsx");
    expect(source).toContain("min-h-11");
    expect(source).toContain("min-w-11");
  });

  it("AuthNotice frames confirmation states without shadows or gradients", () => {
    const source = read("auth-notice.tsx");
    expect(source).toContain("bg-surface");
    expect(source).toContain("border-border");
    expect(source).toContain("rounded-lg");
    expect(source).not.toMatch(/shadow-|bg-gradient|from-|to-/);
  });

  it("auth-frame.css harmonizes dark mode and guards reduced motion without opacity 0", () => {
    const css = read("auth-frame.css");
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain("prefers-color-scheme: dark");
    expect(css).toContain(':root:not([data-theme="light"])');
    expect(css).toContain("prefers-reduced-motion: no-preference");
    expect(css).not.toMatch(/opacity\s*:\s*0\b/);
  });
});
