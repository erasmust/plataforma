import { normalizeText } from "./shell/commands";

/**
 * Which universities can be a destination for this student, in the order they
 * are offered. A stay abroad is in another country, so those of the student's
 * own are left out, unless an agreement of their university leads there or
 * the student has saved one: that one stays, with what it lacks. It all comes
 * from the registry: what is not known is said and never hidden.
 */

export type DestinationOption = {
  id: string;
  name: string;
  /** Without a country nothing says whether it is abroad. */
  countryKnown: boolean;
  /** In the country of the student, and no known offer leads there. */
  sameCountry: boolean;
};

export type DestinationGroup = {
  key: "saved" | "offered" | "others";
  options: DestinationOption[];
};

export type DestinationChoices = {
  groups: DestinationGroup[];
  /** Country whose universities have been left out. */
  leftOut: string | null;
  /** Some of that country are there all the same: offered or saved. */
  someShown: boolean;
  /** The country of the student's university is not in the registry. */
  originUnknown: boolean;
};

type Institution = { id: string; name: string; country: string | null };

let codes: ReadonlyMap<string, string> | null = null;

/** Names of the regions in Spanish and English, from the runtime. */
function regionCodes(): ReadonlyMap<string, string> {
  if (codes) return codes;
  const found = new Map<string, string>();
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  for (const locale of ["es", "en"]) {
    const names = new Intl.DisplayNames([locale], {
      type: "region",
      fallback: "none",
    });
    for (const a of letters)
      for (const b of letters) {
        const name = names.of(a + b);
        const key = name && normalizeText(name);
        if (key && !found.has(key)) found.set(key, a + b);
      }
  }
  codes = found;
  return found;
}

/** «ES», «España» and «Spain» are one country; null when there is none. */
export function countryKey(country: string | null | undefined): string | null {
  const text = normalizeText(country ?? "").trim();
  if (!text) return null;
  if (/^[a-z]{2}$/.test(text)) return text.toUpperCase();
  return regionCodes().get(text) ?? text;
}

export function destinationChoices({
  origin,
  institutions,
  saved,
  offered,
  taken = [],
  keep,
}: {
  /** The student's university; null without a profile. */
  origin: { id: string; country: string | null } | null;
  institutions: readonly Institution[];
  /** Saved destinations, in the student's order. */
  saved: readonly string[];
  /** Those an offer for the student's degree leads to. */
  offered: ReadonlySet<string>;
  /** Already asked for: the page shows them with their state. */
  taken?: readonly string[];
  /** One the student already works with: it stays wherever it is. */
  keep?: string;
}): DestinationChoices {
  const home = countryKey(origin?.country);
  const gone = new Set(taken);
  const order = new Map([...new Set(saved)].map((id, at) => [id, at]));
  let leftOut: string | null = null;
  let someShown = false;
  const possible = institutions.filter((i) => {
    if (i.id === origin?.id || gone.has(i.id)) return false;
    if (!home || countryKey(i.country) !== home) return true;
    if (offered.has(i.id) || i.id === keep || order.has(i.id)) {
      someShown = true;
      return true;
    }
    leftOut = origin?.country ?? null;
    return false;
  });
  const option = (i: Institution): DestinationOption => ({
    id: i.id,
    name: i.name,
    countryKnown: countryKey(i.country) !== null,
    sameCountry:
      home !== null && countryKey(i.country) === home && !offered.has(i.id),
  });
  const rest = possible.filter((i) => !order.has(i.id));
  const groups: DestinationGroup[] = [
    {
      key: "saved",
      options: possible
        .filter((i) => order.has(i.id))
        .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
        .map(option),
    },
    {
      key: "offered",
      options: rest.filter((i) => offered.has(i.id)).map(option),
    },
    {
      key: "others",
      options: rest.filter((i) => !offered.has(i.id)).map(option),
    },
  ];
  return {
    groups: groups.filter((g) => g.options.length > 0),
    leftOut,
    someShown,
    originUnknown: origin !== null && home === null,
  };
}
