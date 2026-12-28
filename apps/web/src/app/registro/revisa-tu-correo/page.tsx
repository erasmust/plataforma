import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthLink } from "../../../components/auth/auth-link";
import { AuthNotice } from "../../../components/auth/auth-notice";
import { AuthPanel } from "../../../components/auth/auth-panel";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("CheckEmail");
  return { title: t("metaTitle") };
}

export default async function RevisaTuCorreoPage() {
  const t = await getTranslations("CheckEmail");
  return (
    <AuthPanel title={t("title")} description={t("description")}>
      <AuthNotice
        icon="mail"
        body={t("body")}
        action={
          <div className="flex flex-wrap gap-x-6">
            <AuthLink href="/entrar">{t("signInLink")}</AuthLink>
            <AuthLink href="/recuperar-contrasena">
              {t("forgotPasswordLink")}
            </AuthLink>
          </div>
        }
      />
    </AuthPanel>
  );
}
