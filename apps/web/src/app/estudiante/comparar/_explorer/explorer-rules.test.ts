import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import es from "../../../../../messages/es.json";
import type { ExplorerRule } from "./explorer";
import { RulesSection } from "./explorer-view";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: keyof typeof es) =>
    createTranslator({ locale: "es", messages: es, namespace }),
}));

function rule(verdict: ExplorerRule["verdict"], count: number): ExplorerRule {
  return {
    key: verdict,
    ruleId: "lang",
    dimension: "idioma",
    verdict,
    reason: null,
    sourceQuote: "Lengua de docencia",
    sourceUrl: "https://example.org/norma",
    courses: Array.from({ length: count }, (_, i) => ({
      courseId: verdict + i,
      editionId: `${verdict}-edition-${i}`,
      code: `C${i}`,
      title: `Materia ${i}`,
      academicYear: "2026-27",
    })),
  };
}

async function render(...rules: ExplorerRule[]) {
  return renderToStaticMarkup(await RulesSection({ rules }));
}

describe("Explorer rules presentation", () => {
  it("keeps the scope general without blaming missing data on the course guide", async () => {
    const html = await render({
      ...rule("no_se_puede_comprobar", 0),
      reason: "missing_data",
      sourceUrl: "javascript:void(0)",
    });
    expect(html).toContain("Alcance general del destino");
    expect(html).toContain("No se puede comprobar");
    expect(html).toContain("Faltan datos para comprobarlo.");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("javascript:");
  });
  it("shows each opposing verdict alongside its own courses and public source", async () => {
    const excluded = rule("no_cumple", 1);
    excluded.courses = excluded.courses.map((course) => ({
      ...course,
      title: "Derecho",
    }));
    const html = await render(rule("cumple", 3), excluded);
    const items = html.split("</li>");
    expect(items[0]).toContain("Cumple");
    expect(items[0]).toContain("3 asignaturas");
    expect(items[0]).toContain("Materia 2");
    expect(items[0]).not.toContain("Derecho");
    expect(items[1]).toContain("No cumple");
    expect(items[1]).toContain("Asignatura:");
    expect(items[1]).toContain("Derecho");
    expect(items[1]).not.toContain("Materia 2");
    expect(html).not.toContain("<details");
    for (const item of items.slice(0, 2)) {
      expect(item).toContain("Lengua de docencia");
      expect(item).toContain('href="https://example.org/norma"');
      expect(item).toContain('rel="noopener noreferrer"');
    }
  });
  it("provides distinct native disclosures and keeps all affected courses", async () => {
    const html = await render(rule("cumple", 4), rule("no_cumple", 4));
    const summaries = Array.from(
      html.matchAll(/<summary[^>]*>(.*?)<\/summary>/g),
      (m) => m[1],
    );
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toContain("Ver las 4 asignaturas afectadas");
    expect(summaries[0]).toContain("de idioma (cumple)");
    expect(summaries[1]).toContain("de idioma (no cumple)");
    expect(html.match(/Materia [0-3]/g)).toHaveLength(8);
  });
});
