/**
 * A press on the port of a course opens «Unir con otra», which is another
 * component. The request waits if the panel is not on screen yet: after a
 * reload, a quick press arrives before the panel has loaded.
 */
export function createJoinRequest() {
  let pending = false;
  const listeners = new Set<() => void>();
  const answer = () => {
    if (!pending || listeners.size === 0) return;
    pending = false;
    for (const open of listeners) open();
  };
  return {
    /** `selected`: the panel on screen, if any, is the one of this course. */
    ask(selected: boolean) {
      pending = true;
      if (selected) answer();
    },
    listen(open: () => void) {
      listeners.add(open);
      answer();
      return () => {
        listeners.delete(open);
      };
    },
  };
}
