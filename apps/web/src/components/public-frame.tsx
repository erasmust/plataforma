import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Logotipo } from "./brand/logotipo";

/** Simple header and a centred column: public and team pages. */
export function PublicFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("Common");
  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl items-center px-6 py-4">
          <Link
            href="/"
            className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Logotipo label={t("appName")} width={136} height={34} />
          </Link>
        </div>
      </header>
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto max-w-3xl px-6 py-12 focus:outline-none"
      >
        {children}
      </main>
    </>
  );
}
