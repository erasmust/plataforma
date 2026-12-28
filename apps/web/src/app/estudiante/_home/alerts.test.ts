import { describe, expect, it } from "vitest";
import { alertsView } from "./alerts";
import type {
  HomeAlert,
  NextStep,
  SourcedDeadline,
  StudentHome,
} from "./types";

const deadline: SourcedDeadline = {
  key: "call:learning-agreement::2026-12-15",
  label: "Learning Agreement",
  startsAt: null,
  endsAt: "2026-12-15",
  daysLeft: 8,
  sourceUrl: "https://example.test/convocatoria",
  sourceQuote: "Plazo del Learning Agreement.",
};

function home(alerts: HomeAlert[], nextStep: NextStep): StudentHome {
  return {
    asOf: "2026-12-07",
    state: "en_marcha",
    context: null,
    origin: null,
    nextStep,
    alerts,
    destinations: [
      {
        institutionId: "br",
        code: "BR",
        name: "Brno",
        country: "CZ",
        coverage: "disponible",
        analysis: null,
        totals: null,
      },
      {
        institutionId: "dr",
        code: "DR",
        name: "Dresde",
        country: "DE",
        coverage: "sin_guias",
        analysis: null,
        totals: null,
      },
    ],
    focus: { destinationId: "br", courseId: null },
    matrix: [],
    evidence: null,
    proposal: null,
    deadlines: [deadline],
    lastVisitSince: null,
  };
}

const all: HomeAlert[] = [
  { kind: "plazo", deadline },
  { kind: "guia_cambiada", destinationId: "br", analysisId: "a-br" },
  { kind: "guias_incompletas", destinationId: "dr", coverage: "sin_guias" },
];

describe("alertsView", () => {
  it("leaves out the alert that is already the next step", () => {
    const review = alertsView(
      home(all, {
        rule: "revisar_guia_cambiada",
        destinationId: "br",
        analysisId: "a-br",
      }),
    );
    expect(review.map((v) => v.kind)).toEqual(["plazo", "guias_incompletas"]);
  });

  it("links each alert to where it is solved, with the destination name", () => {
    const views = alertsView(home(all, { rule: "anadir_destinos" }));
    expect(views).toEqual([
      {
        kind: "plazo",
        key: `plazo:${deadline.key}`,
        label: "Learning Agreement",
        days: 8,
        date: "2026-12-15",
        href: "https://example.test/convocatoria",
      },
      {
        kind: "guia_cambiada",
        key: "guia:a-br",
        destination: "Brno",
        href: "/estudiante/analisis/a-br",
      },
      {
        kind: "guias_incompletas",
        key: "cobertura:dr",
        destination: "Dresde",
        coverage: "sin_guias",
        href: "/estudiante/comparar",
      },
    ]);
  });

  it("never links a deadline source that is not http(s)", () => {
    const views = alertsView(
      home(
        [
          {
            kind: "plazo",
            deadline: { ...deadline, sourceUrl: "javascript:alert(1)" },
          },
        ],
        { rule: "anadir_destinos" },
      ),
    );
    expect(views[0]).toMatchObject({ kind: "plazo", href: null });
  });
});
