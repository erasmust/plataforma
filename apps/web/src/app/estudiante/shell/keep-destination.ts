import { accountOfPage } from "../../../lib/account-fetch";
import { rememberDestination } from "./remember-destination";

/** Where the student is, to know later whether they are still there. */
export const placeNow = () => window.location.pathname + window.location.search;

/**
 * Before drawing the page again: it keeps the destination in view, because
 * another tab may have opened a different one meanwhile. An answer that comes
 * when the student has gone elsewhere (`from`) changes nothing. The address is
 * not written: that would cancel a link on its way.
 */
export function keepDestination(destinationId: string, from: string) {
  const accountId = accountOfPage();
  if (accountId && placeNow() === from)
    rememberDestination(accountId, destinationId);
}
