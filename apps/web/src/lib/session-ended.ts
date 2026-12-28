/** Heard by `SessionEndedNotice`, in the frame of the page. */
export const SESSION_ENDED = "erasmust:session-ended";

/**
 * Whether an answer says that nobody is signed in any more. If so it also
 * opens the notice that offers to sign in, so the caller only has to stop:
 * no error of its own, no refresh and no navigation, which would throw away
 * what is on screen.
 */
export function reportSessionEnded(
  answer: { status: number } | null | undefined,
): boolean {
  if (answer?.status !== 401) return false;
  window.dispatchEvent(new Event(SESSION_ENDED));
  return true;
}
