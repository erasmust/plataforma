import { expect, it } from "vitest";
import { sourcesToReread } from "./arrival";
import { arrivalData } from "./arrival-data";
import { addDays } from "./trip";

/**
 * It looks at the clock, so it only runs when it is asked for: a source that
 * expires never stops the work of anyone. `SOURCES_EXPIRY=1 pnpm exec vitest
 * run arrival-expiry` lists what has to be read again within two weeks.
 */
it.runIf(process.env.SOURCES_EXPIRY === "1")(
  "M6-35 · no source of the arrival data expires within two weeks",
  () => {
    const today = new Date().toISOString().slice(0, 10);
    const sources = sourcesToReread(arrivalData, addDays(today, 14));
    expect(
      sources,
      `Hay fuentes de «Tu llegada» que caducan en menos de dos semanas. Abre cada página, comprueba sus citas en arrival-data.json, corrige lo que haya cambiado y pon las fechas nuevas en checkedAt y reviewBy. No cambies solo la fecha.\n${sources.join("\n")}`,
    ).toEqual([]);
  },
);
