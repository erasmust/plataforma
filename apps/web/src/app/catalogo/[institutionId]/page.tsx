import { getPublicInstitution } from "@ea/institutions";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { SharedPageFrame } from "../../estudiante/shell/student-frame";
import { CatalogHeader } from "../catalog-header";
import { CatalogLinks } from "../catalog-links";

export async function generateMetadata() {
  const t = await getTranslations("PublicCatalog");
  return { title: t("degrees") };
}

export default async function CatalogInstitutionPage({
  params,
}: {
  params: Promise<{ institutionId: string }>;
}) {
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const { institutionId } = await params;
  const [institution, t] = await Promise.all([
    getPublicInstitution(institutionId),
    getTranslations("PublicCatalog"),
  ]);
  if (!institution) notFound();

  return (
    <SharedPageFrame actor={actor} isPublic>
      <div className="space-y-8">
        <CatalogHeader
          title={institution.name}
          parents={[{ href: "/catalogo", name: t("title") }]}
        >
          {institution.degrees.length ? t("degreesIntro") : null}
        </CatalogHeader>
        <CatalogLinks
          kind="degrees"
          items={institution.degrees.map(({ id, name }) => ({
            href: `/catalogo/${institution.id}/${id}`,
            name,
          }))}
        />
      </div>
    </SharedPageFrame>
  );
}
