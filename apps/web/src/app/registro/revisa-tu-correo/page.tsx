import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthLink } from "../../../components/auth/auth-link";
import { AuthPanel } from "../../../components/auth/auth-panel";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("CheckEmail");
  return { title: t("metaTitle") };
}

export default async function RevisaTuCorreoPage() {
  const t = await getTranslations("CheckEmail");
  return (
    <AuthPanel title={t("title")} description={t("description")}>
      <div className="flex flex-col gap-3 text-sm">
        <p>{t("body")}</p>
        <p>
          <AuthLink href="/entrar">{t("signInLink")}</AuthLink>
        </p>
      </div>
    </AuthPanel>
  );
}
