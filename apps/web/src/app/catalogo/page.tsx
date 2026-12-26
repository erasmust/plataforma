import { listPublicInstitutions } from "@ea/institutions";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../lib/access";
import { CatalogHeader } from "./catalog-header";
import { CatalogLinks } from "./catalog-links";

export async function generateMetadata() {
  const t = await getTranslations("PublicCatalog");
  return { title: t("title") };
}

export default async function CatalogPage() {
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const [institutions, t] = await Promise.all([
    listPublicInstitutions(),
    getTranslations("PublicCatalog"),
  ]);
  return (
    <div className="space-y-8">
      <CatalogHeader actor={actor} title={t("title")}>
        {t("intro")}
      </CatalogHeader>
      <CatalogLinks
        kind="institutions"
        items={institutions.map(({ id, name }) => ({
          href: `/catalogo/${id}`,
          name,
        }))}
      />
    </div>
  );
}
