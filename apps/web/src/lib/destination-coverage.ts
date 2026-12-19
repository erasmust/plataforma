import {
  type DestinationCoverageContext,
  type DestinationCoverageScope,
  listDestinationCoverage,
} from "@ea/catalog";
import { requireAccess } from "./access.ts";

/** Coverage scopes come from private inventories held by the server. */
export async function loadDestinationCoverage(
  scopes: readonly DestinationCoverageScope[],
  context: DestinationCoverageContext,
) {
  await requireAccess("team.sources.read", "/equipo/cobertura");
  return listDestinationCoverage(scopes, context);
}
