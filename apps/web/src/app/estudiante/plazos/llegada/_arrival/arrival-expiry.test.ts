import { expect, it } from "vitest";
import { arrivalData } from "./arrival-data";

/**
 * The only test here that looks at the clock: it fails the day a source has to
 * be read again. The page already marks it as expired by itself; this tells
 * the team. Every other test of the arrival fixes its own day.
 */
it("M6-35 · no source of the arrival data has expired", () => {
  const today = new Date().toISOString().slice(0, 10);
  const expired = Object.entries(arrivalData.sources)
    .filter(([, source]) => source.reviewBy < today)
    .map(
      ([key, source]) =>
        `- ${key}: caducó el ${source.reviewBy}. ${source.publisher}, ${source.url}`,
    );
  expect(
    expired,
    `Hay fuentes de «Tu llegada» caducadas. Abre cada página, comprueba sus citas en arrival-data.json, corrige lo que haya cambiado y pon las fechas nuevas en checkedAt y reviewBy. No cambies solo la fecha.\n${expired.join("\n")}`,
  ).toEqual([]);
});
