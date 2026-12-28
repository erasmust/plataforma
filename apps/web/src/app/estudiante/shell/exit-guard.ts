import { isSessionEnded } from "../../../lib/session-ended";

/**
 * Leaving a page of the student area with unsaved changes (M6-13). While a page
 * holds the guard, every way out asks first: links, commands that navigate on
 * their own (`requestExit`), Back and Forward, and closing or reloading the tab.
 */

/**
 * Goes on with the departure that was held. A promise that rejects means that
 * the page stayed, so it has to be guarded again.
 */
export type Leave = () => unknown;

const EXIT_REQUEST = "ea-student-exit-request";

/** Buttons that leave the page mark themselves, or their wrapper, with it. */
export const EXIT_ACTION = { "data-exit-action": "" };

/**
 * For navigation without a link. False when the page holds the departure: it
 * then calls `leave` itself, if the student confirms.
 */
export function requestExit(leave: Leave): boolean {
  return window.dispatchEvent(
    new CustomEvent(EXIT_REQUEST, { cancelable: true, detail: leave }),
  );
}

/** Whether both addresses are the same page, perhaps at another anchor. */
export function isSamePage(a: string, b: string): boolean {
  const [one, other] = [new URL(a), new URL(b, a)];
  return (
    one.origin === other.origin &&
    one.pathname === other.pathname &&
    one.search === other.search
  );
}

type Click = Pick<
  MouseEvent,
  "button" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>;
type Anchor = Pick<HTMLAnchorElement, "href" | "target"> & {
  hasAttribute: (name: string) => boolean;
};

/**
 * Whether this click makes Next replace the page in this tab. Another tab or a
 * download keeps the page, and `beforeunload` covers other sites.
 */
export function leavesPage(click: Click, anchor: Anchor, here: string) {
  if (click.button !== 0) return false;
  if (click.altKey || click.ctrlKey || click.metaKey || click.shiftKey)
    return false;
  if (anchor.target && anchor.target !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  return (
    new URL(anchor.href, here).origin === new URL(here).origin &&
    !isSamePage(here, anchor.href)
  );
}

/**
 * Holds every departure and hands it to `ask`, until the returned function
 * releases them.
 */
export function guardExits({
  ask,
  push,
}: {
  ask: (leave: Leave, opener?: HTMLElement) => void;
  push: (href: string) => void;
}): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  // With the session ended the page is hidden, and so would be its question:
  // it stays as it is, and only the notice on top offers ways out.
  const askIfShown: typeof ask = (leave, opener) => {
    if (!isSessionEnded()) ask(leave, opener);
  };

  // On the way down, before Next's Link sees the click: it ignores a prevented
  // one, so a drawer stays open and the focus can return to the link.
  window.addEventListener(
    "click",
    (event) => {
      if (isSessionEnded() || !(event.target instanceof Element)) return;
      const source = event.target.closest<HTMLElement>("a[href], button");
      if (!source) return;
      let leave: Leave;
      if (source instanceof HTMLAnchorElement) {
        if (!leavesPage(event, source, window.location.href)) return;
        const { href } = source;
        leave = () => push(href);
      } else if (source.closest("[data-exit-action]")) {
        leave = () => source.click();
      } else return;
      event.preventDefault();
      event.stopPropagation();
      ask(leave, source);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    EXIT_REQUEST,
    (event) => {
      event.preventDefault();
      askIfShown((event as CustomEvent<Leave>).detail);
    },
    { signal },
  );
  window.addEventListener(
    "beforeunload",
    (event) => {
      event.preventDefault();
      event.returnValue = true;
    },
    { signal },
  );
  // Back and Forward between pages that Next drew without loading them; the
  // others unload the page. By the time of `popstate` the router has already
  // left, so the traversal is cancelled before it starts and the history stays
  // as it was. A browser without the Navigation API leaves without asking, and
  // so does a second Back in a row with nothing pressed on the page between
  // them: browsers keep that way out so that no page can trap anyone.
  if ("navigation" in window) {
    const { navigation } = window;
    navigation.addEventListener(
      "navigate",
      (event) => {
        const { key, sameDocument, url } = event.destination;
        if (event.navigationType !== "traverse" || !event.cancelable) return;
        if (!sameDocument || isSamePage(window.location.href, url ?? ""))
          return;
        event.preventDefault();
        askIfShown(() => {
          const { committed, finished } = navigation.traverseTo(key);
          // The entry may be gone by then.
          finished?.catch(() => {});
          return committed;
        });
      },
      { signal },
    );
  }
  return () => controller.abort();
}
