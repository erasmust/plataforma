/**
 * The answers of the welcome, in this tab only, so that a reload does not
 * lose them. They go as soon as the profile is saved or the session closed.
 */
const KEY = "ea-welcome-answers";

/** Storage can be off, or full: then a reload simply starts again. */
function attempt<T>(action: () => T): T | null {
  try {
    return action();
  } catch {
    return null;
  }
}

export const welcomeAnswers = {
  read: () => attempt(() => sessionStorage.getItem(KEY)),
  write: (value: string) =>
    void attempt(() => sessionStorage.setItem(KEY, value)),
  forget: () => void attempt(() => sessionStorage.removeItem(KEY)),
};
