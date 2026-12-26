import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NotFound");
  return { title: t("title") };
}

/** Unknown addresses of the student area keep its frame and its menu. */
export default async function UnknownStudentPage() {
  await requireAccess("student.area.enter", "/estudiante");
  notFound();
}
