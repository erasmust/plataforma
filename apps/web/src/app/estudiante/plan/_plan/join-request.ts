/**
 * A press on the port of a course opens «Unir con otra», which is another
 * component. The request names its course and waits for that panel: after a
 * reload, a quick press arrives before the panel has loaded, and the panel of
 * the course that was open before may load in between.
 */
export function createJoinRequest() {
  let pending: string | null = null;
  const panels = new Map<string, () => void>();
  const answer = (course: string) => {
    const open = panels.get(course);
    if (!open || pending !== course) return;
    pending = null;
    open();
  };
  return {
    ask(course: string) {
      pending = course;
      answer(course);
    },
    listen(course: string, open: () => void) {
      panels.set(course, open);
      answer(course);
      return () => {
        if (panels.get(course) === open) panels.delete(course);
      };
    },
  };
}
