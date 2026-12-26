"use client";

import { useTranslations } from "next-intl";
import { PublicFrame } from "../../components/public-frame";
import { Button } from "../../components/ui/button";

/** The server log keeps the details; here, what happened and a way to retry. */
export default function CatalogError({ retry }: { retry: () => void }) {
  const t = useTranslations("PublicCatalog");
  return (
    <PublicFrame>
      <div role="alert">
        <h1 className="text-display">{t("errorTitle")}</h1>
        <p className="mt-2 max-w-[62ch] text-muted-foreground">
          {t("errorHelp")}
        </p>
        <Button className="mt-6" onClick={() => retry()}>
          {t("retry")}
        </Button>
      </div>
    </PublicFrame>
  );
}
