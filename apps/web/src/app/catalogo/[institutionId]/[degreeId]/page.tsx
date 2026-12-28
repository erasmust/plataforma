import { listPublicEditions } from "@ea/catalog";
import { getPublicDegree } from "@ea/institutions";
import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireAccess } from "../../../../lib/access";
import { SharedPageFrame } from "../../../estudiante/shell/student-frame";
import { CatalogHeader } from "../../catalog-header";
import { CourseGuides } from "../../course-guides";

export async function generateMetadata() {
  const t = await getTranslations("PublicCatalog");
  return { title: t("courses") };
}

async function Guides({
  plans,
}: {
  plans: readonly { id: string; code: string }[];
}) {
  const withEditions = await Promise.all(
    plans.map(async ({ id, code }) => ({
      id,
      code,
      editions: await listPublicEditions({ studyPlanId: id }),
    })),
  );
  return <CourseGuides plans={withEditions} />;
}

/** Same outline as the loaded list, so it does not jump. */
function GuidesSkeleton() {
  const t = useTranslations("PublicCatalog");
  const block = "rounded-md bg-stone motion-safe:animate-pulse";
  return (
    <div role="status">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className={`h-7 w-56 ${block}`} />
        <div className={`mt-3 h-28 ${block}`} />
        <div className={`h-28 ${block}`} />
        <div className={`h-28 ${block}`} />
      </div>
    </div>
  );
}

export default async function CatalogDegreePage({
  params,
}: {
  params: Promise<{ institutionId: string; degreeId: string }>;
}) {
  // Access and the 404 are decided before anything is streamed.
  const actor = await requireAccess("catalog.public.read", "/catalogo");
  const { institutionId, degreeId } = await params;
  const [degree, t] = await Promise.all([
    getPublicDegree(institutionId, degreeId),
    getTranslations("PublicCatalog"),
  ]);
  if (!degree) notFound();

  return (
    <SharedPageFrame actor={actor} isPublic>
      <div className="space-y-8">
        <CatalogHeader
          title={degree.name}
          parents={[
            { href: "/catalogo", name: t("title") },
            {
              href: `/catalogo/${degree.institution.id}`,
              name: degree.institution.name,
            },
          ]}
        >
          {t("coursesIntro")}
        </CatalogHeader>
        <Suspense fallback={<GuidesSkeleton />}>
          <Guides plans={degree.plans} />
        </Suspense>
      </div>
    </SharedPageFrame>
  );
}
