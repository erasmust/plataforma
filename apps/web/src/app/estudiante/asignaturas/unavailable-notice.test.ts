import { createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import es from "../../../../messages/es.json";
import { UnavailableNotice } from "./unavailable-notice";

vi.mock("next-intl", async (original) => {
  const actual = await original<typeof import("next-intl")>();
  return {
    ...actual,
    useTranslations: (namespace: keyof typeof es) =>
      actual.createTranslator({ locale: "es", messages: es, namespace }),
  };
});

const t = createTranslator({
  locale: "es",
  messages: es,
  namespace: "StudentCourses",
});
const outside = { outsidePlan: true, planUnknown: false };
const noGuide = { outsidePlan: false, planUnknown: false };
const unknown = { outsidePlan: false, planUnknown: true };
const html = (courses: (typeof outside)[]) =>
  renderToStaticMarkup(createElement(UnavailableNotice, { courses }));

it("counts the courses outside the plan and the ones without a guide", () => {
  const mixed = html([outside, noGuide, noGuide]);
  expect(mixed).toContain(t("severalReasonsTitle"));
  expect(mixed).toContain(t("outsidePlanBody", { count: 1 }));
  expect(mixed).toContain(t("unavailableBannerBody", { count: 2 }));
});

it.each([
  ["outsidePlanTitle", "outsidePlanBody", outside],
  ["unavailableBannerTitle", "unavailableBannerBody", noGuide],
  ["planUnknownTitle", "planUnknownBody", unknown],
] as const)(
  "gives a single reason its own title: %s",
  (title, body, course) => {
    const single = html([course, course]);
    expect(single).toContain(t(title));
    expect(single).toContain(t(body, { count: 2 }));
    expect(single.match(/<p/g)).toHaveLength(1);
  },
);

it("says nothing without them", () => {
  expect(html([])).toBe("");
});
