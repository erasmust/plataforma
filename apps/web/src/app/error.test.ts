import { containsForbiddenAcademicStatusTerm } from "@ea/mobility";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import es from "../../messages/es.json";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode }) =>
    createElement("a", props, children),
}));
vi.mock("../lib/fonts", () => ({ geist: { variable: "font-geist" } }));
vi.mock("./globals.css", () => ({}));
vi.hoisted(() => {
  // next.config.ts writes it in the build.
  process.env.GLOBAL_ERROR_TEXTS = JSON.stringify({
    title: "No hemos podido cargar esta página",
    body: "",
    retry: "Reintentar",
    home: "Ir a la portada",
    appName: "Erasmust",
  });
});

import { ErrorScreen } from "../components/error-screen";
import AppError from "./error";
import GlobalError from "./global-error";

// Next also hands over the error; the screens do not even accept it.
const props = {
  error: new Error("connect ECONNREFUSED for student@example.test"),
  retry: vi.fn(),
};

const render = (screen: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      {
        locale: "es",
        timeZone: "Europe/Madrid",
        messages: es,
      } as Parameters<typeof NextIntlClientProvider>[0],
      screen,
    ),
  );

function expectScreen(html: string) {
  expect(html).toContain('role="alert"');
  expect(html).toContain("No hemos podido cargar esta página");
  expect(html).toMatch(/<button[^>]*>Reintentar<\/button>/);
  expect(html).toMatch(/<a href="\/"[^>]*>Ir a la portada<\/a>/);
  expect(html).not.toContain("ECONNREFUSED");
  expect(html).not.toContain("student@example.test");
}

describe("error screens outside an area", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["/estudiante", 1],
    ["/equipo/revision", 0],
  ])("says it in Spanish on %s and frames it once", (pathname, frames) => {
    route.pathname = pathname;
    const html = render(createElement(AppError, props));
    expectScreen(html);
    // The root layout already frames the pages that bring no frame.
    expect(html.split("<main").length - 1).toBe(frames);
  });

  it("replaces the whole document when the root layout fails", () => {
    const html = renderToStaticMarkup(createElement(GlobalError, props));
    expectScreen(html);
    expect(html).toContain('<html lang="es"');
    expect(html).toContain("Erasmust");
  });

  it("tries again when asked", () => {
    const onRetry = vi.fn();
    const screen = ErrorScreen({
      title: "",
      body: "",
      retryLabel: "Reintentar",
      homeLabel: "",
      onRetry,
    });
    const [button] = screen.props.children[2].props.children;
    button.props.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("claims no academic status", () => {
    for (const text of Object.values(es.AppError))
      expect(containsForbiddenAcademicStatusTerm(text)).toBe(false);
  });
});
