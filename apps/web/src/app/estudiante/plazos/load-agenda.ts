import { screenDestinationsForStudent } from "@ea/engine";
import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext, listDestinationInterests } from "@ea/mobility";
import { madridDate } from "../_home/build-home";
import type { AgendaDestination } from "./agenda";

/** No URL parameters, analysis, proposals, visit writes or personal notes in the view. */
export async function loadAgenda(
  actor: Extract<Actor, { kind: "user" }>,
  now = new Date(),
) {
  const today = madridDate(now);
  const profile = await getStudentContext(actor);
  if (!profile.ok) throw new Error("Cannot read student context");
  if (!profile.context) return { state: "profile" as const, today };
  const list = await listDestinationInterests(actor);
  if (!list.ok) throw new Error("Cannot read studied destinations");
  if (!list.interests.length) return { state: "destinations" as const, today };
  const result = await screenDestinationsForStudent(
    actor,
    { asOf: today },
    now,
  );
  if (!result.ok) throw new Error("Cannot read student screening");
  const byId = new Map(
    result.screening?.destinations.map((d) => [d.destinationInstitutionId, d]),
  );
  const missing = list.interests
    .map((i) => i.destinationInstitutionId)
    .filter((id) => !byId.has(id));
  const names = new Map(
    (missing.length ? await listInstitutionsByIds(missing) : []).map((i) => [
      i.id,
      i.name,
    ]),
  );
  const destinations: AgendaDestination[] = list.interests.map((i) => {
    const id = i.destinationInstitutionId;
    const item = byId.get(id);
    return {
      id,
      name: item?.destinationInstitutionName ?? names.get(id) ?? "",
      savedId: i.offerId,
      offers: item?.offers ?? [],
    };
  });
  return { state: "agenda" as const, today, destinations };
}
