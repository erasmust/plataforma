import { listPublicInstitutionsWithDegreeCount } from "@ea/institutions";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../lib/access";
import { SharedPageFrame } from "../estudiante/shell/student-frame";
import { CatalogHeader } from "./catalog-header";
import { CatalogLinks } from "./catalog-links";

export async function generateMetadata() {
  const t = await getTranslations("PublicCatalog");
  return { title: t("title") };
}

export default async function CatalogPage() {
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const [institutions, t] = await Promise.all([
    listPublicInstitutionsWithDegreeCount(),
    getTranslations("PublicCatalog"),
  ]);
  return (
    <SharedPageFrame actor={actor} isPublic>
      <div className="space-y-8">
        <CatalogHeader title={t("title")}>{t("intro")}</CatalogHeader>
        <CatalogLinks
          kind="institutions"
          items={institutions.map(({ id, name, degreeCount }) => ({
            href: `/catalogo/${id}`,
            name,
            description: t("institutionDegrees", { count: degreeCount }),
          }))}
        />
      </div>
    </SharedPageFrame>
  );
}
