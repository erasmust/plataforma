/**
 * Puts in the address the destination that is in view, so that drawing the page
 * again keeps it: another tab may have opened a different one meanwhile. Only
 * just before drawing it: at any other time it would cancel a link on its way.
 */
export function keepDestination(destinationId: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("destino") === destinationId) return;
  url.searchParams.set("destino", destinationId);
  window.history.replaceState(null, "", url);
}
