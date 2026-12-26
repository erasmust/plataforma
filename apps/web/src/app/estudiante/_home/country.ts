const countryNames = new Intl.DisplayNames("es", { type: "region" });

/** Spanish name of an ISO 3166 code; an unknown code is shown as stored. */
export function countryName(code: string): string {
  try {
    return code ? (countryNames.of(code) ?? code) : "";
  } catch {
    return code;
  }
}
