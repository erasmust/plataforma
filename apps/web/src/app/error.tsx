"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ErrorScreen } from "../components/error-screen";
import { bringsOwnFrame } from "../components/frame-paths";
import { PublicFrame } from "../components/public-frame";

/**
 * What anybody sees when a page, or the layout of an area, fails to render
 * and that area has no error screen of its own (the database is down, for
 * example). An area that draws its own frame has lost it at this point.
 */
export default function AppError({ retry }: { retry: () => void }) {
  const t = useTranslations("AppError");
  const screen = (
    <ErrorScreen
      title={t("title")}
      body={t("body")}
      retryLabel={t("retry")}
      homeLabel={t("home")}
      onRetry={() => retry()}
    />
  );
  return bringsOwnFrame(usePathname()) ? (
    <PublicFrame>{screen}</PublicFrame>
  ) : (
    screen
  );
}
