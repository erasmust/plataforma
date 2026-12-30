import { describe, expect, it } from "vitest";
import { countryKey, destinationChoices } from "./destination-choices";

const at = (id: string, country: string | null) => ({ id, name: id, country });
const ids = (choices: ReturnType<typeof destinationChoices>) =>
  Object.fromEntries(
    choices.groups.map((g) => [g.key, g.options.map((o) => o.id)]),
  );

const base = {
  origin: { id: "home", country: "ES" },
  institutions: [
    at("home", "ES"),
    at("near", "España"),
    at("bergen", "Noruega"),
    at("milan", "IT"),
    at("blank", " "),
  ],
  saved: [],
  offered: new Set<string>(),
};

describe("destinations a student can ask for", () => {
  it("reads one country however it is written", () => {
    expect(["ES", "es", "España", "espana", "Spain"].map(countryKey)).toEqual(
      Array(5).fill("ES"),
    );
    expect(countryKey("Noruega")).toBe(countryKey("NO"));
    expect(countryKey("País ficticio")).toBe("pais ficticio");
    expect([countryKey(""), countryKey("  "), countryKey(null)]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("leaves out those of the country of the student, both ways round", () => {
    expect(ids(destinationChoices(base))).toEqual({
      others: ["bergen", "milan", "blank"],
    });
    expect(destinationChoices(base).leftOut).toBe("ES");
    // For somebody of the other one, it is the first that is left out.
    const other = { ...base, origin: { id: "near", country: "España" } };
    expect(ids(destinationChoices(other)).others).not.toContain("home");
    // From abroad, the Spanish ones are destinations.
    const abroad = { ...base, origin: { id: "bergen", country: "NO" } };
    expect(ids(destinationChoices(abroad)).others).toEqual([
      "home",
      "near",
      "milan",
      "blank",
    ]);
    expect(destinationChoices(abroad).leftOut).toBeNull();
  });

  it("says that a country is missing instead of hiding it", () => {
    const blank = destinationChoices(base).groups[0]?.options.at(-1);
    expect(blank).toEqual({
      id: "blank",
      name: "blank",
      countryKnown: false,
      sameCountry: false,
    });
    const unknown = destinationChoices({
      ...base,
      origin: { id: "home", country: "" },
    });
    expect(ids(unknown).others).toEqual(["near", "bergen", "milan", "blank"]);
    expect(unknown).toMatchObject({ originUnknown: true, leftOut: null });
  });

  it("shows a saved one of the same country, and what it lacks", () => {
    const choices = destinationChoices({ ...base, saved: ["near", "milan"] });
    expect(ids(choices)).toEqual({
      saved: ["near", "milan"],
      others: ["bergen", "blank"],
    });
    expect(choices.groups[0]?.options.map((o) => o.sameCountry)).toEqual([
      true,
      false,
    ]);
    // With an offer it lacks nothing.
    const offered = destinationChoices({
      ...base,
      saved: ["near"],
      offered: new Set(["near"]),
    });
    expect(offered.groups[0]?.options[0]?.sameCountry).toBe(false);
  });

  it("does not say that none is shown when one is", () => {
    const institutions = [...base.institutions, at("far", "Spain")];
    const of = (over: object) =>
      destinationChoices({ ...base, institutions, ...over });
    expect(of({})).toMatchObject({ leftOut: "ES", someShown: false });
    for (const over of [
      { offered: new Set(["near"]) },
      { saved: ["near"] },
      { keep: "near" },
    ])
      expect(of(over)).toMatchObject({ leftOut: "ES", someShown: true });
  });

  it("believes an agreement over the country", () => {
    const offered = new Set(["near", "milan"]);
    const choices = destinationChoices({ ...base, offered });
    expect(ids(choices)).toEqual({
      offered: ["near", "milan"],
      others: ["bergen", "blank"],
    });
    expect(choices.leftOut).toBeNull();
  });

  it("puts the saved ones first, in their order, and nothing asked for", () => {
    expect(
      ids(
        destinationChoices({
          ...base,
          saved: ["milan", "bergen", "near"],
          taken: ["bergen"],
        }),
      ),
    ).toEqual({ saved: ["milan", "near"], others: ["blank"] });
  });

  it("keeps the one of an analysis they already have", () => {
    expect(ids(destinationChoices({ ...base, keep: "near" })).others).toContain(
      "near",
    );
    expect(
      ids(destinationChoices({ ...base, keep: "home" })).others,
    ).not.toContain("home");
  });

  it("offers all without a profile", () => {
    const choices = destinationChoices({ ...base, origin: null });
    expect(choices.groups[0]?.options).toHaveLength(5);
    expect(choices.originUnknown).toBe(false);
  });
});
