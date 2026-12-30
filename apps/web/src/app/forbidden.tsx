import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { OwnFrame } from "../components/own-frame";
import { buttonVariants } from "../components/ui/button";

export default async function Forbidden() {
  const t = await getTranslations("Forbidden");
  return (
    <OwnFrame>
      <div className="flex flex-col gap-4">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p>{t("body")}</p>
        <div>
          <Link href="/" className={buttonVariants({ variant: "outline" })}>
            {t("backHome")}
          </Link>
        </div>
      </div>
    </OwnFrame>
  );
}
