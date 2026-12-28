import { DEFAULT_NEXT_PATH } from "./safe-redirect";

/**
 * Where sign-in returns to when a confirmation link did not work. The link
 * comes back to the student area with `?error=`, which asks for a session;
 * this constant is all that reaches `/entrar`, never the error itself.
 */
export const FAILED_LINK_PATH = `${DEFAULT_NEXT_PATH}?enlace=fallido`;

/** Reads the return path of `/entrar`: the notice to show and where to go. */
export function readSignInReturn(next: string): {
  next: string;
  failedLink: boolean;
} {
  return next === FAILED_LINK_PATH
    ? { next: DEFAULT_NEXT_PATH, failedLink: true }
    : { next, failedLink: false };
}
