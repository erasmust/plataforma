import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { artFor } from "./art";

describe("artFor", () => {
  it("draws a city only when the public name says it", () => {
    expect(artFor("Bolonia (demostración)")).toBe(
      "/images/cities/bolonia.webp",
    );
    expect(artFor("Università di Bologna")).toBe("/images/cities/bolonia.webp");
    expect(artFor("Uniwersytet Jagielloński, Kraków")).toBe(
      "/images/cities/cracovia.webp",
    );
    expect(artFor("Brno (demostración)")).toBeNull();
    expect(artFor("")).toBeNull();
  });

  it("matches whole words, never part of another name", () => {
    expect(artFor("Universität Portoberg")).toBeNull();
    expect(artFor("Université Tallinnoise")).toBeNull();
  });

  it("has a file for the drawings it names", () => {
    for (const name of [
      "Atenas",
      "Berlín",
      "Bolonia",
      "Coímbra",
      "Copenhague",
      "Cracovia",
      "Delft",
      "Edimburgo",
      "Estocolmo",
      "Lisboa",
      "Oporto",
      "Praga",
      "Tallin",
      "Venecia",
    ]) {
      const file = artFor(name);
      expect(file, name).not.toBeNull();
      expect(existsSync(resolve(__dirname, `../../../../public${file}`))).toBe(
        true,
      );
    }
  });
});
