import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "../../components/ui/button";
import { requireAccess } from "../../lib/access";
import { CatalogHeader } from "./catalog-header";

export default async function CatalogNotFound() {
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const t = await getTranslations("PublicCatalog");
  return (
    <div className="space-y-6">
      <CatalogHeader actor={actor} title={t("notFound")}>
        {t("notFoundHelp")}
      </CatalogHeader>
      <Link href="/catalogo" className={buttonVariants()}>
        {t("backToCatalog")}
      </Link>
    </div>
  );
}
