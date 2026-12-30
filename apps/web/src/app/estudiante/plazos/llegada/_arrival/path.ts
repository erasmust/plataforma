import { STUDENT_DEADLINES_PATH } from "../../../shell/navigation";
import type { ArrivalPeriod } from "./arrival-data";

export const ARRIVAL_PATH = `${STUDENT_DEADLINES_PATH}/llegada`;

export const arrivalHref = (destinationId: string, period?: ArrivalPeriod) =>
  `${ARRIVAL_PATH}?${new URLSearchParams({
    destino: destinationId,
    ...(period ? { semestre: period } : {}),
  })}`;
