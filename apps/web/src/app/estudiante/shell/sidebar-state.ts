"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const SLIM_KEY = "erasmust-menu";
const SLIM_EVENT = "ea-menu-change";
let slimNow: boolean | null = null;

function readSlim(): boolean {
  if (slimNow === null)
    try {
      slimNow = window.localStorage.getItem(SLIM_KEY) === "slim";
    } catch {
      slimNow = false;
    }
  return slimNow;
}

function subscribeSlim(onChange: () => void) {
  window.addEventListener(SLIM_EVENT, onChange);
  return () => window.removeEventListener(SLIM_EVENT, onChange);
}

/** Whether the sidebar shows only its icons; remembered in this browser. */
export function useSlim(): [boolean, () => void] {
  const slim = useSyncExternalStore(subscribeSlim, readSlim, () => false);
  return [
    slim,
    () => {
      slimNow = !slim;
      try {
        if (slimNow) window.localStorage.setItem(SLIM_KEY, "slim");
        else window.localStorage.removeItem(SLIM_KEY);
      } catch {
        // The choice still applies until the page is closed.
      }
      window.dispatchEvent(new Event(SLIM_EVENT));
    },
  ];
}

/**
 * Next list of visited pages. Going back in the browser history takes the
 * last one off; a link to the same page adds it, as the history does.
 */
export function visit(
  trail: readonly string[],
  path: string,
  popped = false,
): string[] {
  if (trail.at(-1) === path) return [...trail];
  if (popped && trail.at(-2) === path) return trail.slice(0, -1);
  return [...trail, path].slice(-40);
}

let trail: string[] = [];
let popped = false;

/** True once there is a page of this area to go back to in this tab. */
export function useCanGoBack(pathname: string): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const onPop = () => {
      popped = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    trail = visit(trail, pathname, popped);
    popped = false;
    setCan(trail.length > 1);
  }, [pathname]);
  return can;
}
