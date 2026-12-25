import { describe, expect, it, vi } from "vitest";
import { type Link, reviewSemester } from "./fixtures/arrival-return-links.ts";

const scope = {
  institution: "alpha",
  campus: "north",
  stage: "arrival",
} as const;
const link: Link = {
  ...scope,
  url: "https://alpha.invalid/guide",
  robots: true,
  legalNoticeAllows: true,
  instructionsVerifiedAt: "2025-11-03",
  lastChecked: "2026-1",
};

describe("M5-05 · revisión semestral de enlaces por el equipo", () => {
  it.each([
    [200, "reachable"],
    [301, "pending"],
    [302, "pending"],
    [403, "restricted"],
    [404, "broken"],
    [429, "pending"],
    [503, "pending"],
    ["timeout", "pending"],
  ] as const)(
    "clasifica %s sin renovar la evidencia ni seguir saltos",
    (result, status) => {
      const simulate = vi.fn(() => result);
      expect(reviewSemester(scope, "2026-2", [link], simulate)).toEqual([
        {
          ...scope,
          url: link.url,
          reviewer: "team",
          semester: "2026-2",
          status,
          instructionsVerifiedAt: "2025-11-03",
        },
      ]);
      expect(simulate).toHaveBeenCalledExactlyOnceWith(link.url);
    },
  );

  it.each([
    [false, true, "restricted"],
    [true, false, "restricted"],
    [null, true, "pending"],
    [true, null, "pending"],
  ] as const)(
    "respeta robots %s y aviso legal %s antes de simular",
    (robots, legalNoticeAllows, status) => {
      const simulate = vi.fn(() => 200 as const);
      expect(
        reviewSemester(
          scope,
          "2026-2",
          [{ ...link, robots, legalNoticeAllows }],
          simulate,
        ),
      ).toMatchObject([{ status }]);
      expect(simulate).not.toHaveBeenCalled();
    },
  );

  it("aísla institución, campus, etapa y semestre aunque compartan URL", () => {
    const simulate = vi.fn(() => 200 as const);
    const back = { ...scope, stage: "return" } as const;
    const links: Link[] = [
      link,
      { ...link, ...back, institution: "beta" },
      { ...link, ...back, campus: "south" },
      { ...link, ...back, lastChecked: "2026-2" },
      { ...link, ...back, lastChecked: null, instructionsVerifiedAt: null },
    ];
    expect(reviewSemester(back, "2026-2", links, simulate)).toMatchObject([
      { ...back, status: "reachable", instructionsVerifiedAt: null },
    ]);
    expect(simulate).toHaveBeenCalledTimes(1);
  });
});
