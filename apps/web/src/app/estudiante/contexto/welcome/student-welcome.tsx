import { MAX_ORIGIN_COURSES } from "@ea/mobility";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import { HomeNotice } from "../../_home/home-proposal";
import { suggestedAcademicYears } from "../profile-model";
import { currentMadridYear, loadProfileOptions } from "../profile-options";
import { PrivacySection } from "../profile-sections";
import { WelcomeForm } from "./welcome-form";
import { WelcomeHeader } from "./welcome-header";
import { institutionsWithDegrees } from "./welcome-model";

/**
 * First visit of a student without a profile (M6-26): three steps that end on
 * Inicio. `/estudiante` and `/estudiante/contexto` draw it where they are, so
 * there is no redirect to loop on and every link keeps its address.
 */
export async function StudentWelcome({ accountId }: { accountId: string }) {
  const [options, t, tWelcome] = await Promise.all([
    loadProfileOptions(),
    getTranslations("StudentContext"),
    getTranslations("StudentWelcome"),
  ]);
  const institutions = institutionsWithDegrees(
    options.institutions,
    options.degrees,
  );

  return (
    // `data-welcome` hides the menu of the student frame while it is here.
    <div data-welcome="" className="space-y-9">
      <WelcomeHeader />
      {institutions.length === 0 ? (
        <header>
          <h1 className="text-display">{t("noInstitutionsTitle")}</h1>
          <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
            {t("noInstitutions")}
          </p>
          <Button asChild className="mt-6">
            <Link href="/catalogo">{tWelcome("exploreCatalog")}</Link>
          </Button>
        </header>
      ) : (
        <WelcomeForm
          accountId={accountId}
          institutions={institutions}
          degrees={options.degrees}
          studyPlans={options.studyPlans}
          planCohorts={options.planCohorts}
          maxCourses={MAX_ORIGIN_COURSES}
          yearPresets={suggestedAcademicYears(currentMadridYear(new Date()))}
        />
      )}
      <PrivacySection />
      <HomeNotice />
    </div>
  );
}
