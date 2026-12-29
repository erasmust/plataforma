import { PLAN_PATH } from "../../_plan/join";

export const FALLBACK_PATH = `${PLAN_PATH}/imprevistos`;
/** The course in view, below the list on a phone. */
export const FALLBACK_DETAIL_ID = "si-cae";
export const FALLBACK_REDO_ID = "rehacer";

export const fallbackHref = (
  destinationId: string,
  courseKey?: string,
  alternativeId?: string,
) =>
  `${FALLBACK_PATH}?${new URLSearchParams({
    destino: destinationId,
    ...(courseKey ? { cae: courseKey } : {}),
    ...(alternativeId ? { con: alternativeId } : {}),
  })}${alternativeId ? `#${FALLBACK_REDO_ID}` : courseKey ? `#${FALLBACK_DETAIL_ID}` : ""}`;
