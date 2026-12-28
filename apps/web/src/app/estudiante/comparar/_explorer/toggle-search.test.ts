import { describe, expect, it } from "vitest";
import { compareHref, explorerView, parseExplorerQuery } from "./explorer";
import { toggledSearch } from "./toggle-search";

const PATH = "/estudiante/comparar";

/** The table with a, b and c, as the server draws it for that address. */
function hrefOf(current: string, id: string) {
  const { query } = explorerView({
    screening: [],
    interests: ["a", "b", "c"].map((d) => ({
      id: `i-${d}`,
      destinationInstitutionId: d,
      offerId: null,
      priority: null,
      notes: null,
    })),
    extraInstitutions: ["a", "b", "c"].map((d) => ({
      id: d,
      code: d,
      name: d,
      country: "IT",
    })),
    analyses: [],
    totals: new Map(),
    path: PATH,
    query: parseExplorerQuery(Object.fromEntries(new URLSearchParams(current))),
  });
  return compareHref(PATH, query, id);
}

const toggle = (current: string, id: string, asked?: string) =>
  toggledSearch({
    asked,
    current,
    href: hrefOf(current, id),
    param: "elegidos",
    value: id,
    max: 3,
  });
const chosen = (search: string) => new URLSearchParams(search).get("elegidos");

describe("toggledSearch (M6-20)", () => {
  it("does not count a destination that is no longer there", () => {
    expect(chosen(toggle("elegidos=old,a,b", "c"))).toBe("a,b,c");
    expect(chosen(toggle("elegidos=old,a", "a"))).toBeNull();
  });

  it("keeps the rest of the address", () => {
    expect(toggle("q=x&elegidos=a", "b")).toBe("q=x&elegidos=a%2Cb");
  });

  it("adds to what was asked for and is not on screen yet, up to the limit", () => {
    expect(chosen(toggle("", "b", "elegidos=a"))).toBe("a,b");
    expect(chosen(toggle("", "d", "elegidos=a,b,c"))).toBe("a,b,c");
    expect(chosen(toggle("", "a", "elegidos=a,b"))).toBe("b");
  });

  it("does not count it either in what was asked for meanwhile", () => {
    const current = "elegidos=old,a,b";
    const asked = "elegidos=old,a,b&imprescindibles=net";
    expect(chosen(toggle(current, "c", asked))).toBe("a,b,c");
    expect(chosen(toggle(current, "a", asked))).toBe("b");
    // One just added is not gone: it is not on screen yet.
    expect(chosen(toggle("elegidos=old,a", "c", "elegidos=old,a,b"))).toBe(
      "a,b,c",
    );
  });

  it("closes the detail only when it is told to", () => {
    const change = {
      asked: undefined,
      current: "destino=a",
      href: `${PATH}?imprescindibles=net`,
      param: "imprescindibles",
      value: "net",
    };
    expect(toggledSearch({ ...change, closes: true })).toBe(
      "imprescindibles=net",
    );
    expect(toggledSearch(change)).toBe("destino=a&imprescindibles=net");
  });
});
