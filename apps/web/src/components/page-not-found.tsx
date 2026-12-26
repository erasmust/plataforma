import Link from "next/link";
import { useTranslations } from "next-intl";
import { buttonVariants } from "./ui/button";

/** An address with nothing behind it: what happened, and a way out. */
export function PageNotFound({ home }: { home: "/" | "/estudiante" }) {
  const t = useTranslations("NotFound");
  return (
    <div>
      <h1 className="text-display font-bold">{t("title")}</h1>
      <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
        {t("body")}
      </p>
      <Link href={home} className={`mt-6 ${buttonVariants()}`}>
        {t("home")}
      </Link>
    </div>
  );
}
