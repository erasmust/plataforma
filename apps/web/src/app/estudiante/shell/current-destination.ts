/**
 * The destination the student opened or chose last, so that every page speaks
 * of the same one. A cookie of the browser session, because the pages are
 * drawn on the server: nothing is stored there, and it only selects among the
 * student's own saved destinations. It names the account it is of, so that it
 * says nothing to the next one in the same browser.
 */
export const DESTINATION_COOKIE = "destino-actual";

export const cookieValue = (accountId: string, destinationId: string) =>
  `${accountId}:${destinationId}`;

export function destinationIn(
  value: string | undefined,
  accountId: string,
): string | null {
  const own = `${accountId}:`;
  return (value?.startsWith(own) && value.slice(own.length)) || null;
}

/** The saved destinations in the order in which the student keeps them. */
export function inSavedOrder<
  T extends { priority: number | null; createdAt: Date },
>(interests: readonly T[]): T[] {
  return [...interests].sort(
    (a, b) =>
      (a.priority ?? Number.MAX_SAFE_INTEGER) -
        (b.priority ?? Number.MAX_SAFE_INTEGER) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

/**
 * The destination a page speaks of when its address does not say. The last one
 * opened or chosen while it is still saved; if not, the one analysed last; if
 * there is none, the first one saved.
 */
export function currentDestination({
  remembered,
  saved,
  analysedAt,
}: {
  remembered: string | null | undefined;
  /** As `inSavedOrder`. */
  saved: readonly string[];
  /** When its latest result was finished, or null without one. */
  analysedAt: (destinationId: string) => number | null;
}): string | null {
  if (remembered && saved.includes(remembered)) return remembered;
  let best: string | null = null;
  let bestAt = -1;
  for (const id of saved) {
    const at = analysedAt(id) ?? -1;
    if (at > bestAt) {
      bestAt = at;
      best = id;
    }
  }
  return best ?? saved[0] ?? null;
}
