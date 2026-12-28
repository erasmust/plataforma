import { z } from "zod";

const isoDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

/** A text that is not a real ISO date says nothing: it is unknown (null). */
export function knownIsoDate(value: string | null): string | null {
  return isoDate.safeParse(value).success ? value : null;
}
