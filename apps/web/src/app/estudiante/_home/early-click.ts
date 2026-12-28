/**
 * A course can be chosen before the page is ready: its link works from the
 * first moment, but the panel that shows the evidence does not open until
 * React runs. The click is noted here, in this tab only, and the panel opens
 * as soon as it can, in this page or in the one the link loaded.
 */
const KEY = "ea-early-click";
/** After this long nobody expects a panel to open on its own. */
const VALID_MS = 60_000;

type EarlyClick = {
  /** Address the link leads to, without its anchor. */
  address: string;
  /** `performance.timeOrigin` of the page where it was clicked. */
  page: number;
  at: number;
};

declare global {
  interface Window {
    /** Whether a panel, or the inline evidence, already answers the clicks. */
    evidenceReady?: boolean;
  }
}

/** Runs before the first paint, inline in the root layout. */
export const EARLY_CLICK_SCRIPT = `document.addEventListener("click",function(e){if(window.evidenceReady||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;var a=e.target.closest&&e.target.closest("a[data-sheet]");if(!a)return;try{sessionStorage.setItem(${JSON.stringify(
  KEY,
)},JSON.stringify({address:a.pathname+a.search,page:performance.timeOrigin,at:Date.now()}))}catch(x){}},true);`;

function read(): EarlyClick | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

function forget() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Without storage there was nothing to forget.
  }
}

/**
 * True once if a click is still waiting for its panel. The address on its own
 * does not count, nor does reloading or going back to it.
 */
export function takeEarlyClick(): boolean {
  const click = read();
  if (!click) return false;
  const recent = Date.now() - click.at < VALID_MS;
  // The link may be loading its page right now: that one needs the note too.
  if (click.page === performance.timeOrigin) return recent;
  forget();
  const [entry] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  return (
    recent &&
    entry?.type === "navigate" &&
    click.address === window.location.pathname + window.location.search
  );
}
