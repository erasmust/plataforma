import Link from "next/link";
import { useTranslations } from "next-intl";
import { Logotipo } from "../../../../components/brand/logotipo";
import { SignOutButton } from "../../../../components/sign-out-button";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ACTION = `inline-flex min-h-11 cursor-pointer items-center rounded-md px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50 ${FOCUS}`;

/** The way out of the welcome, which has no menu: home page and account. */
export function WelcomeHeader() {
  const t = useTranslations("StudentWelcome");
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-2">
      <Link
        href="/"
        className={`flex min-h-11 items-center rounded-md ${FOCUS}`}
      >
        <Logotipo label={t("logoLabel")} width={128} height={32} />
      </Link>
      <nav aria-label={t("accountNav")} className="-mr-2.5 flex items-center">
        <Link href="/cuenta/seguridad" className={ACTION}>
          {t("accountLink")}
        </Link>
        <SignOutButton className={ACTION} />
      </nav>
    </div>
  );
}
