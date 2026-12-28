import { EXIT_REQUEST, leavesPage } from "./exit-guard";

/**
 * Whether the student is still where they pressed a button, for an answer that
 * takes them to another page. A page takes a while to open, and meanwhile the
 * address is the old one, so what they press counts too. Another view of the
 * same page is not a departure, nor one that the page held (`guardExits`).
 */
export function watchDeparture(): { stayed: () => boolean; stop: () => void } {
  const controller = new AbortController();
  const { signal } = controller;
  const here = window.location.pathname;
  let left = false;
  window.addEventListener(
    "click",
    (event) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || !leavesPage(event, link, window.location.href)) return;
      left = new URL(link.href).pathname !== here;
    },
    { capture: true, signal },
  );
  window.addEventListener(
    EXIT_REQUEST,
    (event) => {
      if (!event.defaultPrevented) left = true;
    },
    { signal },
  );
  return {
    stayed: () => !left && window.location.pathname === here,
    stop: () => controller.abort(),
  };
}
