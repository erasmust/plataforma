import { authorize, GLOBAL_RESOURCE, hasBeenInTeam } from "@ea/identity";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DeleteAccountSection } from "../../../components/delete-account-section";
import { InstallSection } from "../../../components/install-section";
import {
  SettingsRow,
  SettingsSection,
} from "../../../components/settings-section";
import { SignOutButton } from "../../../components/sign-out-button";
import { ThemeToggle } from "../../../components/theme-toggle";
import { TwoFactorSetup } from "../../../components/two-factor-setup";
import { Button } from "../../../components/ui/button";
import { requireAccess } from "../../../lib/access";
import { joinCourses } from "../../estudiante/analisis/_motor/motor-header";
import { STUDENT_CONTEXT_PATH } from "../../estudiante/shell/navigation";
import { SharedPageFrame } from "../../estudiante/shell/student-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AccountSettings");
  return { title: t("title") };
}

type User = Awaited<ReturnType<typeof requireAccess>>;

/** What the student told about their studies, changed in «Mi perfil». */
async function StudySection({ actor }: { actor: User }) {
  const t = await getTranslations("AccountSettings");
  const result = await getStudentContext(actor);
  const context = result.ok ? result.context : null;
  const [[institution], degree] = context
    ? await Promise.all([
        listInstitutionsByIds([context.institutionId]),
        getPublicDegree(context.institutionId, context.degreeId),
      ])
    : [[], null];
  const change = (what: string) => (
    <Button asChild variant="outline">
      <Link href={STUDENT_CONTEXT_PATH}>
        {t("change")}
        <span className="sr-only"> {what}</span>
      </Link>
    </Button>
  );
  return (
    <SettingsSection headingId="ajustes-estudios" title={t("studies")}>
      {context ? (
        <>
          <SettingsRow
            title={degree?.name ?? t("degree")}
            detail={institution?.name}
          >
            {change(t("degreeWhat"))}
          </SettingsRow>
          <SettingsRow
            title={t("languages")}
            detail={
              context.languages.length
                ? joinCourses(context.languages)
                : t("noLanguages")
            }
          >
            {change(t("languagesWhat"))}
          </SettingsRow>
        </>
      ) : (
        <SettingsRow title={t("noProfile")} detail={t("noProfileDetail")}>
          <Button asChild variant="outline">
            <Link href={STUDENT_CONTEXT_PATH}>{t("completeProfile")}</Link>
          </Button>
        </SettingsRow>
      )}
    </SettingsSection>
  );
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
  const [{ motivo }, t, team] = await Promise.all([
    searchParams,
    getTranslations("AccountSettings"),
    hasBeenInTeam(actor.userId),
  ]);
  const student = authorize(
    actor,
    "student.area.enter",
    GLOBAL_RESOURCE,
  ).allowed;
  const teamReason = motivo === "equipo";
  const security = (
    <TwoFactorSetup mfaEnabled={actor.mfaEnabled} teamReason={teamReason} />
  );
  return (
    <SharedPageFrame actor={actor}>
      <div className="mx-auto max-w-[900px]">
        <h1 className="text-display">{t("title")}</h1>
        <div className="mt-8 flex flex-col gap-9">
          {/* Whoever comes to turn on the second factor finds it first. */}
          {teamReason ? security : null}
          {student ? <StudySection actor={actor} /> : null}
          <SettingsSection headingId="ajustes-aspecto" title={t("appearance")}>
            <SettingsRow title={t("theme")} detail={t("themeDetail")}>
              <ThemeToggle bare />
            </SettingsRow>
          </SettingsSection>
          {student ? <InstallSection /> : null}
          {teamReason ? null : security}
          <SettingsSection headingId="ajustes-sesion" title={t("session")}>
            <SettingsRow title={t("signOut")} detail={t("signOutDetail")}>
              <SignOutButton />
            </SettingsRow>
          </SettingsSection>
          <DeleteAccountSection team={team} />
        </div>
      </div>
    </SharedPageFrame>
  );
}
