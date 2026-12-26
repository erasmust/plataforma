import { describe, expect, it } from "vitest";
import { isAuthPath } from "./auth-frame";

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
