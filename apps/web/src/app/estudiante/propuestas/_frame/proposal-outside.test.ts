import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import es from "../../../../../messages/es.json";
import type { PlanOrigin } from "../../plan/_plan/plan";
import { ProposalOutside } from "./proposal-outside";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: keyof typeof es) =>
    createTranslator({ locale: "es", messages: es, namespace }),
}));

const course = (over: Partial<PlanOrigin>): PlanOrigin => ({
  key: "c",
  courseId: "c",
  title: "Dibujo",
  credits: null,
  system: null,
  noGuide: null,
  outside: false,
  otherEdition: false,
  covered: false,
  ambiguous: false,
  copy: null,
  blockId: null,
  status: null,
  reason: null,
  suggestion: null,
  selected: false,
  href: "/estudiante/plan?asignatura=c",
  ...over,
});
const html = async (...courses: PlanOrigin[]) =>
  renderToStaticMarkup(await ProposalOutside({ courses }));

const NO_GUIDE = "Sin guía publicada para compararla";

it.each([
  ["sin_guia", NO_GUIDE],
  ["fuera_plan", "No la tenemos en tu plan actual"],
  ["plan_desconocido", "No se puede comprobar si es de tu plan de estudios"],
] as const)(
  "gives its own reason to a course without credits: %s",
  async (noGuide, text) => {
    const page = await html(course({ noGuide, reason: noGuide }));
    expect(page).toContain(text);
    if (noGuide !== "sin_guia") expect(page).not.toContain(NO_GUIDE);
  },
);

it("tells what the analysis found for a course with its guide", async () => {
  const page = await html(
    course({ credits: "6", system: "ECTS", reason: "sin_resultado" }),
  );
  expect(page).toContain("El análisis no propone nada para ella");
  expect(page).not.toContain(NO_GUIDE);
});

it("shows nothing when every course is in the proposal", async () => {
  expect(await html()).toBe("");
});
