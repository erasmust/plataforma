import type { MetadataRoute } from "next";
import { getTranslations } from "next-intl/server";
import { APP_COLORS } from "../lib/app-colors";
import { DEFAULT_NEXT_PATH } from "../lib/safe-redirect";

/** The pictures are made by scripts/render-app-icons.mjs. */
const icon = (name: string, size: number, purpose: "any" | "maskable") => ({
  src: `/images/app/${name}-${size}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
  purpose,
});

/** How Erasmust looks once it is installed on a phone (M6-40). */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTranslations();
  return {
    id: DEFAULT_NEXT_PATH,
    name: t("Common.appName"),
    short_name: t("Common.appName"),
    description: t("Layout.description"),
    lang: "es",
    // Without a session, that page sends the student to sign in and back.
    start_url: DEFAULT_NEXT_PATH,
    scope: "/",
    display: "standalone",
    background_color: APP_COLORS.background[0],
    theme_color: APP_COLORS.surface[0],
    icons: [
      icon("icon", 192, "any"),
      icon("icon", 512, "any"),
      icon("maskable", 192, "maskable"),
      icon("maskable", 512, "maskable"),
    ],
  };
}
