/**
 * Colours that the browser needs outside the style sheet, as [light, dark]:
 * the manifest, the browser bar and the page without connection.
 * `app-colors.test.ts` compares them with brand/tokens.json.
 */
export const APP_COLORS = {
  background: ["#F5F6F7", "#0F1214"],
  surface: ["#FFFFFF", "#15191C"],
  foreground: ["#14181D", "#E9ECEE"],
  "ink-muted": ["#59636E", "#9EA8B1"],
  action: ["#0D4C5E", "#BFE0EA"],
  "action-hover": ["#0A3D4C", "#D8EDF3"],
  "on-action": ["#FFFFFF", "#0E1C21"],
  "accent-text": ["#0E5E75", "#7FC6DA"],
  logo: ["#A82E1B", "#FFFFFF"],
} as const satisfies Record<string, readonly [light: string, dark: string]>;
