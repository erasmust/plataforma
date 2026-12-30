import { describe, expect, it } from "vitest";
import { coverageOf } from "./coverage.ts";
import { base, DATASET, fact, plainFact, quote, TODAY } from "./fixture.ts";
import type { FactBase } from "./model.ts";
import type { QuestionKey } from "./questions.ts";
import { buildSheet, type SheetQuery, textIn } from "./sheet.ts";

const sheet = (facts: FactBase, patch: Partial<SheetQuery> = {}) =>
  buildSheet(facts, {
    destination: { website: "https://www.uni.test/en" },
    origin: { website: "https://home.test", country: "XH" },
    course: "2026-27",
    semester: "S2",
    today: TODAY,
    ...patch,
  });
const pick = (
  result: ReturnType<typeof sheet>,
  question: QuestionKey = "room_rent",
) => {
  const all = <T extends { question: string }>(items: T[]) =>
    items.filter((item) => item.question === question);
  return {
    answers: all(result.topics.flatMap((topic) => topic.answers)),
    gaps: all(result.topics.flatMap((topic) => topic.gaps)),
  };
};
const ids = (items: { id: string }[] = []) => items.map(({ id }) => id);
const euros = (min: number, max = min) => ({
  min,
  max,
  currency: "EUR",
  per: "month",
});

describe("inheritance", () => {
  const facts = base({
    eu: [plainFact({ id: "card", question: "health_card" })],
    "country:XA": [fact({ id: "country-room" })],
    "city:alfa": [fact({ id: "alfa-room" })],
  });

  it("gives a new city what its country already has", () => {
    const beta = sheet(facts, { destination: { city: "city:beta" } });
    expect(beta.places.map(({ name }) => name.es)).toEqual([
      "Unión Europea",
      "País A",
      "Beta",
    ]);
    expect(ids(pick(beta).answers[0]?.facts)).toEqual(["country-room"]);
    expect(pick(beta, "health_card").answers).toHaveLength(1);
  });

  it("lets the narrowest scope win and keeps the other", () => {
    const [answer] = pick(sheet(facts)).answers;
    expect(ids(answer?.facts)).toEqual(["alfa-room"]);
    expect(ids(answer?.others)).toEqual(["country-room"]);
    expect(answer?.facts[0]?.place).toEqual({ es: "Alfa" });
  });

  it("falls back to the country when the university is unknown", () => {
    const result = sheet(facts, {
      destination: { website: "https://other.test", country: "XA" },
    });
    expect(result.places.at(-1)?.scope).toBe("country:XA");
  });

  it("knows a university by any of its hosts", () => {
    const own = base({});
    const place = own.places["university:uni.test"];
    if (place) place.sites = ["alfa-uni.test"];
    const website = "https://www.alfa-uni.test";
    expect(sheet(own, { destination: { website } }).places).toHaveLength(4);
  });

  it("does not take a host that only ends alike", () => {
    const result = sheet(facts, { destination: { website: "notuni.test" } });
    expect(result.places).toEqual([]);
    expect(pick(result, "health_card").answers).toEqual([]);
  });

  it("does not hide the rule of others behind the one of a few", () => {
    const { answers } = pick(
      sheet(
        base({
          "country:XA": [
            plainFact({ id: "eu", question: "permit", audience: "eu" }),
          ],
          "city:alfa": [
            plainFact({ id: "non", question: "permit", audience: "non_eu" }),
          ],
        }),
      ),
      "permit",
    );
    expect(answers.map(({ audience }) => audience)).toEqual(["eu", "non_eu"]);
  });

  it("keeps to the semester and to the countries of a grant group", () => {
    const own = base({
      "university:uni.test": [
        plainFact({ id: "autumn", question: "welcome_week", semester: "S1" }),
      ],
      "origin:home.test": [
        fact({ id: "a", question: "grant_amount", countries: ["XA"] }),
        fact({ id: "b", question: "grant_amount", countries: ["XB"] }),
      ],
    });
    expect(pick(sheet(own), "welcome_week").answers).toEqual([]);
    expect(
      pick(sheet(own, { semester: "S1" }), "welcome_week").answers,
    ).toHaveLength(1);
    expect(ids(pick(sheet(own), "grant_amount").answers[0]?.facts)).toEqual([
      "a",
    ]);
    expect(pick(sheet(own, { origin: null }), "grant_amount").answers).toEqual(
      [],
    );
  });

  it("prefers the asked course and says when it only has another", () => {
    const facts = base({
      "city:alfa": [
        fact({ id: "old", course: "2025-26" }),
        fact({ id: "now", course: "2026-27" }),
      ],
    });
    expect(ids(pick(sheet(facts)).answers[0]?.facts)).toEqual(["now"]);
    const next = pick(sheet(facts, { course: "2027-28" })).answers[0];
    expect(ids(next?.facts)).toEqual(["now"]);
    expect(next?.facts[0]?.otherCourse).toBe(true);
  });
});

describe("a student from anywhere", () => {
  const note = { audienceNote: { pt: "Estudantes do país" } };
  const facts = base({
    eu: [plainFact({ id: "eu-card", question: "health_card" })],
    "origin:XH": [
      plainFact({
        id: "home-card",
        question: "health_card",
        text: { pt: "Peça o cartão antes de sair." },
        evidence: [quote({ lang: "pt", quote: "Peça o cartão" })],
        ...note,
      }),
      plainFact({ id: "home-grant", question: "grant_amount", ...note }),
    ],
    "origin:home.test": [
      plainFact({ id: "uni-grant", question: "grant_amount", ...note }),
    ],
  });
  const from = (origin: SheetQuery["origin"], question: QuestionKey) =>
    ids(pick(sheet(facts, { origin }), question).answers[0]?.facts);

  it("gets the rules of their university, or those of their country", () => {
    const known = { website: "home.test", country: "XH" };
    const other = { website: "other.test", country: "XH" };
    expect(from(known, "grant_amount")).toEqual(["uni-grant"]);
    expect(from(known, "health_card")).toEqual(["home-card"]);
    expect(from(other, "grant_amount")).toEqual(["home-grant"]);
  });

  it("does not get those of another country", () => {
    expect(from({ country: "XZ" }, "health_card")).toEqual(["eu-card"]);
    expect(from({ country: "XZ" }, "grant_amount")).toEqual([]);
  });

  it("is told the language of the text, and the quote stays as it was", () => {
    const [answer] = pick(sheet(facts), "health_card").answers;
    const [card] = answer?.facts ?? [];
    expect(textIn(card?.text ?? {}, "en", "es")).toEqual({
      text: "Peça o cartão antes de sair.",
      lang: "pt",
    });
    expect(card?.evidence[0]).toMatchObject({ lang: "pt" });
  });

  it("counts what is missing at the scope of their origin", () => {
    const { destinations, next } = coverageOf(base({}), {
      course: "2026-27",
      today: TODAY,
    });
    expect(new Set(destinations.map(({ origin }) => origin))).toEqual(
      new Set(["origin:home.test"]),
    );
    const where = (question: string) =>
      next.find((item) => item.question === question)?.scope;
    expect(where("health_card")).toBe("origin:XH");
    expect(where("grant_amount")).toBe("origin:home.test");
  });
});

describe("contradictions", () => {
  const other = quote({ url: "https://www.town.test/rooms" });
  const pair = (patch: Parameters<typeof fact>[0]) =>
    pick(
      sheet(base({ "city:alfa": [fact(), fact({ id: "other", ...patch })] })),
    ).answers[0];

  it("shows both sources when they give another figure", () => {
    const answer = pair({ value: euros(500), evidence: [other] });
    expect(answer?.conflict).toBe(true);
    expect(ids(answer?.facts)).toEqual(["room", "other"]);
  });

  it("shows both when they give another day", () => {
    const day = (id: string, from: string, url: string) =>
      plainFact({
        id,
        question: "welcome_week",
        date: { from },
        evidence: [quote({ url })],
      });
    const facts = base({
      "university:uni.test": [
        day("a", "2027-01-11", "https://www.uni.test/a"),
        day("b", "2027-01-18", "https://www.uni.test/b"),
      ],
    });
    expect(pick(sheet(facts), "welcome_week").answers[0]?.conflict).toBe(true);
  });

  it("does not see one in ranges that meet, two things or one page", () => {
    expect(pair({ value: euros(350, 500), evidence: [other] })?.conflict).toBe(
      false,
    );
    expect(
      pair({ value: euros(500), evidence: [other], about: { es: "Estudio" } })
        ?.conflict,
    ).toBe(false);
    expect(pair({ value: euros(500) })?.conflict).toBe(false);
  });
});

describe("two levels of price", () => {
  const estimate = fact({
    id: "guess",
    value: euros(300),
    estimate: { method: { es: "Índice de precios" }, year: 2026 },
  });

  it("always prefers what is published and never mixes them", () => {
    const [answer] = pick(
      sheet(base({ "country:XA": [estimate, fact()] })),
    ).answers;
    expect(answer?.basis).toBe("published");
    expect(ids(answer?.facts)).toEqual(["room"]);
    expect(ids(answer?.others)).toEqual(["guess"]);
    expect(answer?.conflict).toBe(false);
  });

  it("says that it is an estimate when there is nothing else", () => {
    const [answer] = pick(sheet(base({ "country:XA": [estimate] }))).answers;
    expect(answer?.basis).toBe("estimate");
    expect(answer?.facts[0]?.estimate?.method).toEqual({
      es: "Índice de precios",
    });
  });
});

describe("expiry and gaps", () => {
  it("stops answering the day after the review day and falls back", () => {
    const facts = base({
      "country:XA": [fact({ id: "country" })],
      "city:alfa": [
        fact({ id: "city", evidence: [quote({ reviewBy: "2027-03-01" })] }),
      ],
    });
    const on = (today: string) =>
      ids(pick(sheet(facts, { today })).answers[0]?.facts);
    expect(on("2027-03-01")).toEqual(["city"]);
    expect(on("2027-03-02")).toEqual(["country"]);
    expect(pick(sheet(facts, { today: "2028-01-01" }))).toMatchObject({
      answers: [],
      gaps: [{ reason: "expired" }],
    });
  });

  it("expires with the weakest of its proofs, data sets included", () => {
    const facts = base(
      {
        "city:alfa": [
          fact({
            evidence: [
              quote(),
              { kind: "record", dataset: "d", locator: "1", raw: "400" },
            ],
          }),
        ],
      },
      { datasets: { d: { ...DATASET, reviewBy: "2027-02-01" } } },
    );
    expect(pick(sheet(facts)).answers[0]?.facts[0]?.evidence[1]).toMatchObject({
      dataset: { attribution: DATASET.attribution },
    });
    expect(pick(sheet(facts, { today: "2027-02-02" })).answers).toEqual([]);
  });

  it("does not let one audience cover what expired for another", () => {
    const facts = base({
      "country:XA": [
        plainFact({
          id: "eu",
          question: "permit",
          audience: "eu",
          evidence: [quote({ reviewBy: "2027-01-05" })],
        }),
        plainFact({ id: "non", question: "permit", audience: "non_eu" }),
      ],
    });
    expect(pick(sheet(facts), "permit").gaps[0]?.reason).toBe("expired");
  });

  it("tells what nobody looked for from what is not published", () => {
    const facts = base({});
    facts.files.push({
      scope: "country:XA",
      facts: [],
      unchecked: [
        {
          question: "room_rent",
          asked: { es: "¿Cuánto cuesta?" },
          lookedAt: { es: "uni.test" },
        },
      ],
    });
    expect(pick(sheet(facts)).gaps).toMatchObject([
      { reason: "not_found", lookedAt: { es: "uni.test" } },
    ]);
    expect(pick(sheet(facts), "food").gaps[0]?.reason).toBe("pending");
    // A narrower scope has answered it since.
    facts.files.push({ scope: "city:alfa", facts: [fact()], unchecked: [] });
    expect(pick(sheet(facts)).gaps).toEqual([]);
  });
});

describe("coverage", () => {
  const facts = base({
    "city:alfa": [fact()],
    "university:uni.test": [
      plainFact({ id: "autumn", question: "welcome_week", semester: "S1" }),
    ],
  });
  const report = coverageOf(facts, { course: "2026-27", today: "2027-08-01" });
  const topic = (scope: string, name: string) =>
    report.destinations
      .find((item) => item.scope === scope)
      ?.topics.find((item) => item.topic === name);

  it("counts by destination and topic, and half a year is not enough", () => {
    expect(report.destinations.map(({ scope }) => scope)).toEqual([
      "city:beta",
      "university:uni.test",
    ]);
    expect(topic("university:uni.test", "cost")?.published).toBe(1);
    expect(topic("city:beta", "cost")?.published).toBe(0);
    expect(topic("university:uni.test", "university")?.published).toBe(0);
  });

  it("puts first what serves the most destinations", () => {
    expect(report.next[0]?.serves).toBe(2);
    expect(["eu", "country:XA", "origin:home.test"]).toContain(
      report.next[0]?.scope,
    );
    expect(report.next).toContainEqual(
      expect.objectContaining({
        scope: "city:beta",
        question: "room_rent",
        serves: 1,
      }),
    );
  });

  it("warns of what expires within sixty days", () => {
    expect(ids(report.expiring)).toEqual(["room", "autumn"]);
  });
});
