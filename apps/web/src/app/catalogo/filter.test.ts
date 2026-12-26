import { describe, expect, it } from "vitest";
import { filterByText } from "./filter";

const names = ["Álgebra lineal", "Bases de datos", "Estadística"];
const filter = (query: string) => filterByText(names, query, (name) => name);

describe("filterByText", () => {
  it("keeps every item, in order, for a blank query", () => {
    expect(filter("")).toEqual(names);
    expect(filter("   ")).toEqual(names);
  });

  it("ignores accents, case and word order", () => {
    expect(filter("ALGEBRA")).toEqual(["Álgebra lineal"]);
    expect(filter("datos bases")).toEqual(["Bases de datos"]);
  });

  it("needs every word", () => {
    expect(filter("bases lineal")).toEqual([]);
  });
});
