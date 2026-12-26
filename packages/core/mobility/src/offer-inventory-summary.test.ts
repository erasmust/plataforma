import { describe, expect, it } from "vitest";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { compareOfferInventories } from "./offer-inventory.ts";
import { countDestinationsHiddenByMissingData } from "./offer-inventory-summary.ts";

type Outcome = "visible" | "missing_data" | "excluded_by_rule" | "expired";

function compare(
  sites: readonly [destination: string, site: string, outcome: Outcome][],
  selection?: readonly string[],
  period: "S1" | "S2" = "S1",
) {
  const annex = capture();
  const conditions = sites.map(
    ([destinationInstitutionId, siteId, outcome]) => {
      const id = `${destinationInstitutionId}-${siteId}`;
      const sourceQuote = `Destino ${destinationInstitutionId}, sede ${siteId}, ${period} de 2026-27.`;
      annex.fragments.push({ id, text: sourceQuote, field: "section" });
      const row = {
        ...offer(),
        id,
        destinationInstitutionId,
        destinationCentreId: siteId,
        sourceQuote,
      };
      if (outcome === "expired") {
        row.applicationClosesAt = "2026-09-30";
        row.callSourceQuote = "Solicitud del 1 al 30 de septiembre.";
        annex.fragments.push({
          id: `call-${id}`,
          text: row.callSourceQuote,
          field: "section",
        });
      }
      return review({
        scope: {
          ...scope,
          offerId: id,
          destinationInstitutionId,
          siteId,
          period,
        },
        offer: row,
        callCitation:
          outcome === "expired"
            ? {
                ...ref("call"),
                fragmentId: `call-${id}`,
                sourceQuote: row.callSourceQuote,
              }
            : ref("call"),
        scopeCitation: { ...ref("scope"), fragmentId: id, sourceQuote },
      });
    },
  );
  const data = {
    conditions,
    captures: [annex],
    editions: [],
    publications: [],
    links: [],
  };
  const current = {
    context: { ...context, period },
    offers: conditions.map((row) => row.offer),
    asOf: "2026-10-01",
  };
  const requests = conditions.map(({ scope }) => ({ scope, selection }));
  const inventories = compareOfferInventories(data, requests, current);
  return inventories.map((inventory, index) => {
    const request = requests[index];
    if (!request) throw Error("Unexpected inventory");
    if (inventory.status === "not_analyzed") return { ...inventory, request };
    const filter = sites[index]?.[2];
    if (!filter || filter === "expired") throw Error("Unexpected inventory");
    return { ...inventory, request, filter };
  });
}

function unreviewed(selection?: readonly string[]) {
  const request = { scope, selection };
  const [inventory] = compareOfferInventories(
    {
      conditions: [],
      captures: [],
      editions: [],
      publications: [],
      links: [],
    },
    [request],
    { context, offers: [offer()], asOf: "2026-10-01" },
  );
  if (inventory?.status !== "not_analyzed") throw Error("Unexpected review");
  return { ...inventory, request };
}

describe("D39 destinations hidden by the applied filter", () => {
  it("accepts identical duplicates but rejects conflicting filters on one reference", () => {
    const request = { scope };
    const inventories = compareOfferInventories(
      {
        conditions: [review()],
        captures: [capture()],
        editions: [],
        publications: [],
        links: [],
      },
      [request, request],
      { context, offers: [offer()], asOf: "2026-10-01" },
    );
    const [first, repeated] = inventories;
    if (first?.status !== "ready" || repeated?.status !== "ready")
      throw Error("Expected two accredited inventories");
    expect(first.reference).toEqual(repeated.reference);
    const filters = ["missing_data", "visible", "excluded_by_rule"] as const;
    for (const filter of filters) {
      for (const other of filters) {
        const rows = [
          { ...first, request, filter },
          { ...repeated, request, filter: other },
        ];
        if (filter === other)
          expect(countDestinationsHiddenByMissingData(rows)).toBe(
            filter === "missing_data" ? 1 : 0,
          );
        else expect(countDestinationsHiddenByMissingData(rows)).toBeNull();
      }
    }
  });

  it("allows a different cause at another site of the same destination", () => {
    const offers = compare([
      ["first", "north", "missing_data"],
      ["first", "south", "excluded_by_rule"],
    ]);
    expect(countDestinationsHiddenByMissingData(offers)).toBe(1);
  });

  it("counts a missing destination once, keeping each site's own outcome", () => {
    const offers = compare([
      ["first", "north", "missing_data"],
      ["first", "south", "missing_data"],
      ["second", "north", "missing_data"],
      ["second", "south", "visible"],
      ["third", "north", "excluded_by_rule"],
      ["fourth", "north", "expired"],
    ]);
    const original = structuredClone(offers);
    expect(countDestinationsHiddenByMissingData(offers)).toBe(1);
    expect(countDestinationsHiddenByMissingData(offers.toReversed())).toBe(1);
    expect(offers).toStrictEqual(original);
    expect(offers).toMatchObject([
      { filter: "missing_data" },
      { filter: "missing_data" },
      { filter: "missing_data" },
      { filter: "visible", entries: [] },
      { filter: "excluded_by_rule" },
      { status: "not_analyzed", reason: "expired" },
    ]);
  });

  it("distinguishes no accredited scope from a batch with zero hidden destinations", () => {
    const pending = unreviewed();
    expect(pending).toEqual({
      status: "not_analyzed",
      reason: "missing_review",
      request: { scope, selection: undefined },
    });
    expect(countDestinationsHiddenByMissingData([])).toBeNull();
    expect(countDestinationsHiddenByMissingData([pending])).toBeNull();
    const ruledOut = compare([["third", "north", "excluded_by_rule"]]);
    expect(countDestinationsHiddenByMissingData([pending, ...ruledOut])).toBe(
      0,
    );
  });

  it.each([{ selection: [] }, { selection: ["one"] }])(
    "rejects an unreviewed selection $selection even alongside a countable batch",
    ({ selection }) => {
      const batch = compare([
        ["first", "north", "missing_data"],
        ["third", "north", "excluded_by_rule"],
      ]);
      const pending = unreviewed(selection);
      expect(pending.reason).toBe("missing_review");
      expect(
        countDestinationsHiddenByMissingData([unreviewed(), ...batch]),
      ).toBe(1);
      expect(countDestinationsHiddenByMissingData([pending])).toBeNull();
      expect(
        countDestinationsHiddenByMissingData([pending, ...batch]),
      ).toBeNull();
      expect(
        countDestinationsHiddenByMissingData([...batch, pending]),
      ).toBeNull();
    },
  );

  it("does not promote empty or partial selections to batch evidence", () => {
    const missing = (selection?: readonly string[]) =>
      compare([["first", "north", "missing_data"]], selection);
    expect(countDestinationsHiddenByMissingData(missing())).toBe(1);
    expect(countDestinationsHiddenByMissingData(missing([]))).toBeNull();
    expect(countDestinationsHiddenByMissingData(missing(["one"]))).toBeNull();
    expect(
      countDestinationsHiddenByMissingData([...missing(), ...missing([])]),
    ).toBeNull();
  });

  it("rejects a result paired with the wrong scope or request basis", () => {
    const [batch] = compare([["first", "north", "missing_data"]]);
    const [selected] = compare([["first", "north", "missing_data"]], []);
    const [other] = compare([["first", "south", "missing_data"]]);
    if (!batch || !selected || !other) throw Error("Missing inventory");
    for (const row of [
      { ...batch, request: other.request },
      { ...batch, request: selected.request },
      { ...selected, request: batch.request },
    ]) {
      expect(countDestinationsHiddenByMissingData([row])).toBeNull();
    }
  });

  it("keeps exact destination identifiers and refuses to merge different periods", () => {
    const first = compare([
      ["first", "north", "missing_data"],
      ["FIRST", "south", "missing_data"],
    ]);
    const second = compare([["first", "north", "visible"]], undefined, "S2");
    expect(countDestinationsHiddenByMissingData(first)).toBe(2);
    expect(
      countDestinationsHiddenByMissingData([...first, ...second]),
    ).toBeNull();
  });
});
