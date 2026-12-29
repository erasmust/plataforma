/** The home on one course in one destination. No other import: it is also used in the browser. */
export function cellHref(destinationId: string, courseId: string): string {
  return `/estudiante?${new URLSearchParams({ destino: destinationId, asignatura: courseId })}`;
}
