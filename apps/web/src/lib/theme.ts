/**
 * Colour theme preference (MA-04). The tokens in globals.css use light-dark():
 * without `data-theme` the page follows the operating system; with it, the
 * chosen mode wins. The preference lives only in this browser (localStorage);
 * it is not personal data and is never sent to the server.
 */
export const THEME_STORAGE_KEY = "ea-theme";

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export function parseThemePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** Value for <html data-theme>, or null to follow the system. */
export function themeAttributeFor(
  preference: ThemePreference,
): "light" | "dark" | null {
  return preference === "system" ? null : preference;
}

/**
 * Runs before the first paint (inline in the root layout) so a forced theme
 * never flashes. Kept tiny and dependency-free; it only reads localStorage.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t}}catch(e){}})();`;
