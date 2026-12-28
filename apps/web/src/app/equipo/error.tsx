"use client";

import { useTranslations } from "next-intl";
import { Button } from "../../components/ui/button";

/** Fallback for a team page that cannot be loaded; the log has the details. */
export default function TeamError({ retry }: { retry: () => void }) {
  const t = useTranslations("Team");
  return (
    <div role="alert" className="flex flex-col items-start gap-4">
      <h1 className="text-3xl font-bold">{t("errorTitle")}</h1>
      <p className="max-w-[62ch]">{t("errorHelp")}</p>
      <Button onClick={() => retry()}>{t("retry")}</Button>
    </div>
  );
}
