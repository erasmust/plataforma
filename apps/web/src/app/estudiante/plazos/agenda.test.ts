import { describe, expect, it } from "vitest";
import { offerDeadlines } from "../offer-deadlines";
import { type AgendaDestination, buildAgenda, monthGrid } from "./agenda";
import { calendarTargets } from "./timeline";

type Offer = AgendaDestination["offers"][number];
const today = "2026-12-20";
const source = {
  sourceQuote: "Cita de ejemplo.",
  sourceUrl: "https://example.test/convocatoria",
};
const milestone = (
  key: string,
  endsAt: string | null,
  startsAt: string | null = null,
) => ({ ...source, key, label: key, startsAt, endsAt });
const offer = (id: string, over: Partial<Offer> = {}): Offer => ({
  ...source,
  offerId: id,
  callId: `call-${id}`,
  callTitle: `Convocatoria ${id}`,
  academicYear: "2026-27",
  programmeName: "Programa",
  agreementCode: null,
  destinationCentreName: null,
  applicationOpensAt: null,
  applicationClosesAt: today,
  callSourceQuote: "Solicitudes hasta el 20.",
  callSourceUrl: source.sourceUrl,
  callDeadlines: [],
  ...over,
});
const dest = (
  id: string,
  offers: Offer[],
  savedId: string | null = null,
): AgendaDestination => ({ id, name: `Destino ${id}`, savedId, offers });
const read = (o: Offer) => buildAgenda([dest("d", [o])], today);

describe("M6-14 · agenda", () => {
  it("uses the saved call in either order, never falls back to another one and ignores foreign filters", () => {
    const a = offer("a"),
      b = offer("b");
    for (const offers of [
      [a, b],
      [b, a],
    ]) {
      const view = buildAgenda([dest("d", offers, "b")], today, "foreign");
      expect(view.selected).toBeUndefined();
      expect(view.upcoming.map((e) => e.call.offerId)).toEqual(["b"]);
      expect(view.upcoming[0]?.evidence[0]?.sourceQuote).toBe(
        b.callSourceQuote,
      );
    }
    expect(buildAgenda([dest("d", [a], "b")], today)).toMatchObject({
      upcoming: [],
      issues: [{ reason: "missing" }],
    });
  });
  it("separates alternatives but shares each event across agreements and destinations", () => {
    const a = offer("a"),
      b = offer("b"),
      c = { ...a, offerId: "c" };
    const entries = [dest("1", [a, b]), dest("2", [a, c])];
    const view = buildAgenda(entries, today);
    expect(view.upcoming).toHaveLength(2);
    expect(
      view.upcoming[0]?.scope.map((s) => [s.offer.offerId, s.alternative]),
    ).toEqual([
      ["a", true],
      ["a", false],
      ["c", false],
    ]);
    expect(
      buildAgenda(entries, today, "2").upcoming[0]?.scope.map((s) => s.id),
    ).toEqual(["2", "2"]);
    expect(entries[0]?.savedId).toBeNull();
  });
  it("keeps all events including same-day steps, undated entries and past deadlines", () => {
    const o = offer("a", {
      callDeadlines: [
        milestone("other", today),
        milestone("late", "2027-01-03"),
        milestone("next", "2026-12-29"),
        milestone("past", "2026-12-01"),
        milestone("relative", null),
        milestone("open", null, "2026-11-01"),
        milestone("starts", "2027-01-04", "2027-01-02"),
      ],
    });
    const view = read(o);
    expect(view.upcoming.map((e) => e.date)).toEqual([
      today,
      today,
      "2026-12-29",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(view.past.map((e) => e.date)).toEqual(["2026-12-01"]);
    expect(view.pending.map((e) => e.label)).toEqual(["open", "relative"]);
    expect(
      [...view.upcoming, ...view.pending, ...view.past]
        .map((e) => e.label)
        .sort(),
    ).toEqual(
      offerDeadlines([o])
        .map((e) => e.label)
        .sort(),
    );
  });
  it.each(["application", "solicitud"])(
    "does not choose between a disputed %s closure and the published window",
    (key) => {
      const conflicting = {
        ...milestone(key, "2026-12-21"),
        sourceQuote: "El portal indica el día 21.",
      };
      const v = read(offer("a", { callDeadlines: [conflicting, conflicting] }));
      expect(v.upcoming).toEqual([]);
      expect(
        offerDeadlines([offer("a", { callDeadlines: [conflicting] })]),
      ).toMatchObject([
        { conflict: true, endsAt: today },
        { conflict: true, endsAt: "2026-12-21" },
      ]);
      expect(v.pending).toMatchObject([
        { conflict: true, start: null, end: null, date: null },
      ]);
      expect(v.pending[0]?.evidence.map((e) => e.sourceQuote)).toEqual([
        "Solicitudes hasta el 20.",
        conflicting.sourceQuote,
      ]);
      expect(
        read(offer("a", { callDeadlines: [milestone(key, today)] })).upcoming,
      ).toHaveLength(1);
    },
  );
  it.each(["application", "solicitud"])(
    "keeps the call citation alongside matching and conflicting %s milestones (#362)",
    (key) => {
      const matching = {
        key,
        label: "Solicitud",
        startsAt: "2026-12-01",
        endsAt: "2026-12-20",
        sourceUrl: "https://example.test/portal-solicitud",
        sourceQuote:
          "Portal de movilidad: solicitud del 1 al 20 de diciembre de 2026.",
      };
      const conflicting = {
        key,
        label: "Solicitud",
        startsAt: "2026-12-01",
        endsAt: "2026-12-22",
        sourceUrl: "https://example.test/aviso-ampliacion",
        sourceQuote:
          "Aviso del centro: solicitudes abiertas hasta el 22 de diciembre de 2026.",
      };
      const route = offer("a", {
        applicationOpensAt: "2026-12-01",
        applicationClosesAt: "2026-12-20",
        callSourceUrl: "https://example.test/convocatoria",
        callSourceQuote:
          "Convocatoria oficial: solicitud del 1 al 20 de diciembre de 2026.",
        callDeadlines: [matching, matching, conflicting],
      });
      const view = buildAgenda([dest("d", [route])], "2026-12-10");
      expect(view.upcoming).toEqual([]);
      expect(view.past).toEqual([]);
      expect(view.pending).toMatchObject([
        {
          conflict: true,
          start: null,
          end: null,
          date: null,
        },
      ]);
      expect(
        view.pending[0]?.evidence.map((e) => ({
          sourceUrl: e.sourceUrl,
          sourceQuote: e.sourceQuote,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
        })),
      ).toEqual([
        {
          sourceUrl: route.callSourceUrl,
          sourceQuote: route.callSourceQuote,
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
        },
        {
          sourceUrl: matching.sourceUrl,
          sourceQuote: matching.sourceQuote,
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
        },
        {
          sourceUrl: conflicting.sourceUrl,
          sourceQuote: conflicting.sourceQuote,
          startsAt: "2026-12-01",
          endsAt: "2026-12-22",
        },
      ]);
      expect(view.pending[0]?.application).toBe(true);
    },
  );
  it("deduplicates only identical entries across step, URL, quote, start and end (#362)", () => {
    const identical = {
      key: "solicitud",
      label: "Solicitud",
      startsAt: "2026-12-01",
      endsAt: "2026-12-20",
      sourceUrl: "https://example.test/convocatoria",
      sourceQuote: "Solicitudes del 1 al 20 de diciembre.",
    };
    const sameOnly = offer("a", {
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-20",
      callSourceUrl: identical.sourceUrl,
      callSourceQuote: identical.sourceQuote,
      callDeadlines: [identical, { ...identical, key: "application" }],
    });
    expect(
      buildAgenda([dest("d", [sameOnly])], "2026-12-10").upcoming[0]?.evidence,
    ).toHaveLength(1);
    expect(offerDeadlines([sameOnly])).toHaveLength(1);
    expect(offerDeadlines([sameOnly], "summary")).toHaveLength(1);

    const route = offer("a", {
      ...sameOnly,
      callDeadlines: [
        identical,
        { ...identical, key: "application" },
        { ...identical, sourceUrl: "https://example.test/otra-url" },
        { ...identical, sourceQuote: "Otra cita literal." },
        { ...identical, key: "subsanacion", label: "Subsanación" },
      ],
    });
    const view = buildAgenda([dest("d", [route])], "2026-12-10");
    expect(view.pending).toEqual([]);
    expect(view.upcoming).toHaveLength(2);
    expect(
      view.upcoming[0]?.evidence.map((e) => [e.sourceUrl, e.sourceQuote]),
    ).toEqual([
      [identical.sourceUrl, identical.sourceQuote],
      ["https://example.test/otra-url", identical.sourceQuote],
      [identical.sourceUrl, "Otra cita literal."],
    ]);
    expect(view.upcoming[1]).toMatchObject({
      label: "Subsanación",
      conflict: false,
    });
    expect(view.upcoming[1]?.evidence).toHaveLength(1);

    const second = {
      ...identical,
      sourceUrl: "https://example.test/portal-b",
      sourceQuote: "Portal B: solicitudes del 1 al 20 de diciembre.",
    };
    for (const [first, other] of [
      [identical, second],
      [second, identical],
    ] as const) {
      const pair = offer("a", {
        ...sameOnly,
        callDeadlines: [first, other, first],
      });
      const expected = [
        [first.sourceUrl, first.sourceQuote],
        [other.sourceUrl, other.sourceQuote],
      ];
      expect(
        buildAgenda(
          [dest("d", [pair])],
          "2026-12-10",
        ).upcoming[0]?.evidence.map((e) => [e.sourceUrl, e.sourceQuote]),
      ).toEqual(expected);
      expect(
        offerDeadlines([pair]).map((d) => [d.sourceUrl, d.sourceQuote]),
      ).toEqual(expected);
      expect(
        offerDeadlines([pair], "summary").map((d) => [
          d.sourceUrl,
          d.sourceQuote,
        ]),
      ).toEqual([expected[0]]);
    }
  });
  it("flags a conflict when only startsAt differs without tainting subsanación (#362)", () => {
    const route = offer("a", {
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-20",
      callSourceUrl: "https://example.test/convocatoria",
      callSourceQuote: "Convocatoria: 1 al 20 de diciembre.",
      callDeadlines: [
        {
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-03",
          endsAt: "2026-12-20",
          sourceUrl: "https://example.test/inicio-distinto",
          sourceQuote: "Portal: 3 al 20 de diciembre.",
        },
        {
          key: "subsanacion",
          label: "Subsanación",
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
          sourceUrl: "https://example.test/subsanacion",
          sourceQuote: "Subsanación del 1 al 20 de diciembre.",
        },
      ],
    });
    const view = buildAgenda([dest("d", [route])], "2026-12-10");
    expect(view.pending).toMatchObject([
      { conflict: true, date: null, start: null, end: null },
    ]);
    expect(view.pending[0]?.evidence).toHaveLength(2);
    expect(view.upcoming).toMatchObject([
      { label: "Subsanación", conflict: false, date: "2026-12-20" },
    ]);
  });
  it("keeps corroborating sources together without repeating the event in Home", () => {
    const evidence = milestone("correction", today);
    const route = offer("a", {
      applicationClosesAt: null,
      callDeadlines: [evidence, { ...evidence, sourceQuote: "Segunda cita." }],
    });
    expect(read(route).upcoming[0]?.evidence).toHaveLength(2);
    expect(offerDeadlines([route], "summary")).toHaveLength(1);
    expect(offerDeadlines([route])).toHaveLength(2);
  });
  it("shows gaps without turning missing dates into closures", () => {
    const empty = offer("a", { callSourceQuote: " ", callDeadlines: [] });
    expect(
      buildAgenda([dest("1", []), dest("2", [empty])], today).issues.map(
        (i) => i.reason,
      ),
    ).toEqual(["unavailable", "noDates"]);
    const window = read(
      offer("a", { applicationClosesAt: null, applicationOpensAt: today }),
    );
    expect(window.upcoming[0]).toMatchObject({ date: today, end: null });
  });
  it("never gives an end date to an event without a checkable date", () => {
    const view = read(
      offer("a", {
        callDeadlines: [
          milestone("solicitud", "2026-12-22"),
          milestone("relative", null),
          milestone("opened", null, "2026-12-01"),
          milestone("reversed", "2026-12-21", "2026-12-28"),
        ],
      }),
    );
    expect(view.pending.map((e) => [e.date, e.end])).toEqual([
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    const targets = [...view.upcoming, ...view.pending].map((e) => ({
      ...e,
      id: e.key,
    }));
    expect(calendarTargets(targets)).toEqual([]);
  });
  it("lines up Mondays and Sundays and includes leap days", () => {
    expect(monthGrid("2026-06")[0]?.[0]).toBe("2026-06-01");
    expect(monthGrid("2026-11")[0]?.[6]).toBe("2026-11-01");
    expect(monthGrid("2028-02").flat().filter(Boolean).at(-1)).toBe(
      "2028-02-29",
    );
  });
});
