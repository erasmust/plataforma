import {
  listInstitutionsByIds,
  listOffers,
  listPublicInstitutions,
} from "@ea/institutions";
import { madridDate } from "../../lib/madrid-date";
import { countryName } from "./comparar/_explorer/explorer";
import {
  type DestinationChoices,
  destinationChoices,
} from "./destination-choices";

/** The universities to choose from, the same in every page that asks. */
export async function loadDestinationChoices({
  context,
  saved,
  taken,
  keep,
}: {
  context: {
    institutionId: string;
    degreeId: string;
    academicYear: string | null;
  } | null;
  saved: readonly string[];
  taken?: readonly string[];
  keep?: string;
}): Promise<DestinationChoices> {
  const [institutions, [origin], offers] = await Promise.all([
    listPublicInstitutions(),
    listInstitutionsByIds(context ? [context.institutionId] : []),
    context
      ? listOffers({
          originInstitutionId: context.institutionId,
          degreeId: context.degreeId,
          asOf: madridDate(new Date()),
          ...(context.academicYear
            ? { academicYear: context.academicYear }
            : {}),
        })
      : [],
  ]);
  const choices = destinationChoices({
    origin: origin ?? null,
    institutions,
    saved,
    offered: new Set(offers.map((o) => o.destinationInstitutionId)),
    taken,
    keep,
  });
  // Named here: the browser only gets what it reads.
  const { leftOut } = choices;
  return { ...choices, leftOut: leftOut && countryName(leftOut) };
}
