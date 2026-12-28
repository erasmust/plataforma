import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "../../components/ui/button";
import { requireAccess } from "../../lib/access";
import { SharedPageFrame } from "../estudiante/shell/student-frame";
import { CatalogHeader } from "./catalog-header";

export default async function CatalogNotFound() {
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const t = await getTranslations("PublicCatalog");
  return (
    <SharedPageFrame actor={actor} isPublic>
      <div className="space-y-6">
        <CatalogHeader title={t("notFound")}>{t("notFoundHelp")}</CatalogHeader>
        <Link href="/catalogo" className={buttonVariants()}>
          {t("backToCatalog")}
        </Link>
      </div>
    </SharedPageFrame>
  );
}
