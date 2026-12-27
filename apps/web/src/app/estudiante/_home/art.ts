/**
 * City drawings (MA-06). Decorative: the platform does not store the city of
 * an institution, so a drawing only appears when the public name says it, and
 * nothing on the page states a place because of it.
 */
const CITY_NAMES: Record<string, readonly string[]> = {
  atenas: ["Atenas", "Athens"],
  berlin: ["Berlín", "Berlin"],
  bolonia: ["Bolonia", "Bologna"],
  coimbra: ["Coímbra", "Coimbra"],
  copenhague: ["Copenhague", "Copenhagen", "København"],
  cracovia: ["Cracovia", "Kraków", "Krakow"],
  delft: ["Delft"],
  edimburgo: ["Edimburgo", "Edinburgh"],
  estocolmo: ["Estocolmo", "Stockholm"],
  lisboa: ["Lisboa", "Lisbon"],
  oporto: ["Oporto", "Porto"],
  praga: ["Praga", "Praha", "Prague"],
  tallin: ["Tallin", "Tallinn"],
  venecia: ["Venecia", "Venezia", "Venice"],
};

export function artFor(institutionName: string): string | null {
  const words = new Set(institutionName.split(/[^\p{L}]+/u));
  const city = Object.keys(CITY_NAMES).find((key) =>
    CITY_NAMES[key]?.some((name) => words.has(name)),
  );
  return city ? `/images/cities/${city}.webp` : null;
}
