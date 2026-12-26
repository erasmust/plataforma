import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeleteAccountSection } from "../../../components/delete-account-section";
import { TwoFactorSetup } from "../../../components/two-factor-setup";
import { requireAccess } from "../../../lib/access";
import { SharedPageFrame } from "../../estudiante/shell/student-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("TwoFactorSetup");
  return { title: t("metaTitle") };
}

export default async function SeguridadPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string | string[] }>;
}) {
  const actor = await requireAccess(
    "account.security.manage",
    "/cuenta/seguridad",
  );
  const [{ motivo }, t] = await Promise.all([
    searchParams,
    getTranslations("TwoFactorSetup"),
  ]);
  return (
    <SharedPageFrame actor={actor}>
      <div className="flex flex-col gap-6">
        <header>
          <h1 className="text-display">{t("title")}</h1>
          <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
            {t("lead")}
          </p>
        </header>
        <TwoFactorSetup
          mfaEnabled={actor.mfaEnabled}
          teamReason={motivo === "equipo"}
        />
        <DeleteAccountSection />
      </div>
    </SharedPageFrame>
  );
}
