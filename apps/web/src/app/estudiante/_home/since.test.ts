import { describe, expect, it } from "vitest";
import { sinceLastVisit } from "./since";
import type {
  HomeDestination,
  HomeDestinationAnalysis,
  SourcedDeadline,
  StudentHome,
} from "./types";

const SINCE = "2026-12-05T10:00:00.000Z";
const BEFORE = "2026-12-04T10:00:00.000Z";
const AFTER = "2026-12-06T10:00:00.000Z";

const analysis = (
  status: HomeDestinationAnalysis["status"],
  completedAt: string | null,
  reviewMarkedAt: string | null = null,
): HomeDestinationAnalysis => ({
  id: `a-${status}`,
  status,
  isPartial: false,
  completedAt,
  reviewMarkedAt,
});

const destination = (
  id: string,
  a: HomeDestinationAnalysis | null,
): HomeDestination => ({
  institutionId: id,
  code: id.toUpperCase(),
  name: `Destino ${id}`,
  country: "IT",
  coverage: "disponible",
  analysis: a,
  totals: null,
});

const deadline = (key: string, daysLeft: number | null): SourcedDeadline => ({
  key,
  label: `Plazo ${key}`,
  startsAt: null,
  endsAt: null,
  daysLeft,
  sourceUrl: "https://example.test/plazos",
  sourceQuote: "Cita ficticia.",
});

function home(over: Partial<StudentHome>): StudentHome {
  return {
    asOf: "2026-12-08",
    state: "en_marcha",
    context: null,
    origin: null,
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations: [],
    focus: { destinationId: null, courseId: null },
    matrix: [],
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: SINCE,
    ...over,
  };
}

describe("sinceLastVisit (M6-08)", () => {
  it("says nothing on the first visit or when nothing is new", () => {
    expect(sinceLastVisit(home({ lastVisitSince: null }))).toBeNull();
    expect(
      sinceLastVisit(
        home({
          destinations: [destination("bo", analysis("completed", BEFORE))],
        }),
      ),
    ).toBeNull();
    expect(
      sinceLastVisit(home({ state: "sin_destinos", lastVisitSince: SINCE })),
    ).toBeNull();
  });

  it("lists analyses finished or failed after the previous visit", () => {
    const view = sinceLastVisit(
      home({
        destinations: [
          destination("bo", analysis("completed", AFTER)),
          destination("lo", analysis("failed", AFTER)),
          destination("dr", analysis("queued", null)),
        ],
      }),
    );
    expect(view?.items).toEqual([
      {
        kind: "fallido",
        destinationId: "lo",
        destination: "Destino lo",
        analysisId: "a-failed",
      },
      {
        kind: "analizado",
        destinationId: "bo",
        destination: "Destino bo",
        analysisId: "a-completed",
      },
    ]);
  });

  it("names a changed guide only when the change is newer than the visit", () => {
    const changedNow = sinceLastVisit(
      home({
        destinations: [
          destination("br", analysis("needs_review", BEFORE, AFTER)),
        ],
      }),
    );
    expect(changedNow?.items).toEqual([
      {
        kind: "guia_cambiada",
        destinationId: "br",
        destination: "Destino br",
        analysisId: "a-needs_review",
      },
    ]);
    // Marked before the previous visit: already known, not new.
    expect(
      sinceLastVisit(
        home({
          destinations: [
            destination("br", analysis("needs_review", BEFORE, BEFORE)),
          ],
        }),
      ),
    ).toBeNull();
  });

  it("lists a deadline that entered the last two weeks since then", () => {
    // Three days since the visit: 9 days left now were 12 then (already
    // close); 13 left now were 16 then (new); 20 left is not close yet.
    const view = sinceLastVisit(
      home({
        deadlines: [
          deadline("la", 9),
          deadline("nom", 13),
          deadline("far", 20),
          deadline("none", null),
        ],
      }),
    );
    expect(view?.items).toEqual([
      { kind: "plazo", key: "nom", label: "Plazo nom", daysLeft: 13 },
    ]);
  });

  it("counts calendar days in Madrid since the visit, not periods of 24 hours", () => {
    const news = (lastVisitSince: string, daysLeft: number) =>
      sinceLastVisit(
        home({ lastVisitSince, deadlines: [deadline("nom", daysLeft)] }),
      )?.items.length ?? 0;
    // Visit two days ago at 11:00: 13 days left now were 15 then.
    expect(news("2026-12-06T10:00:00.000Z", 13)).toBe(1);
    expect(news("2026-12-07T10:00:00.000Z", 14)).toBe(1);
    expect(news("2026-12-07T10:00:00.000Z", 13)).toBe(0);
    // 23:30 UTC on the 6th is already the 7th in Madrid.
    expect(news("2026-12-06T23:30:00.000Z", 13)).toBe(0);
    expect(news("2026-12-08T07:00:00.000Z", 14)).toBe(0);
  });

  it("puts changed guides first and shows three things at most", () => {
    const view = sinceLastVisit(
      home({
        destinations: [
          destination("bo", analysis("completed", AFTER)),
          destination("br", analysis("needs_review", BEFORE, AFTER)),
          destination("dr", analysis("completed", AFTER)),
          destination("lo", analysis("failed", AFTER)),
        ],
      }),
    );
    expect(view?.since).toBe(SINCE);
    expect(view?.items.map((i) => i.kind)).toEqual([
      "guia_cambiada",
      "fallido",
      "analizado",
    ]);
  });
});
