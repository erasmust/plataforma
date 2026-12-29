import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Logotipo } from "../brand/logotipo";
import { ThemeToggle } from "../theme-toggle";
import { Button } from "../ui/button";
import { LandingExample } from "./landing-example";
import { LandingSteps } from "./landing-steps";

const WRAP = "mx-auto w-full max-w-[1240px] px-4 sm:px-8";
const LINK =
  "inline-flex min-h-11 items-center rounded-sm text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SECTION_TITLE =
  "text-balance text-[clamp(26px,3.4vw,40px)] leading-[1.1] font-semibold tracking-[-0.03em]";

/** Public landing (`/`, M6-32): what a student can do here, before signing up. */
export function LandingPage() {
  const t = useTranslations("Home");
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b bg-background">
        <div className={`${WRAP} flex min-h-16 items-center gap-5`}>
          <Link
            href="/"
            className="mr-auto inline-flex min-h-11 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo label={t("logoLabel")} width={118} height={30} />
          </Link>
          <nav
            aria-label={t("headerNavLabel")}
            className="hidden items-center gap-6 md:flex"
          >
            <a href="#ejemplo" className={LINK}>
              {t("navExample")}
            </a>
            <a href="#recorrido" className={LINK}>
              {t("navJourney")}
            </a>
            <Link href="/catalogo" className={LINK}>
              {t("navCatalog")}
            </Link>
          </nav>
          <Link href="/entrar" className={`${LINK} font-semibold`}>
            {t("signIn")}
          </Link>
          <Button asChild>
            <Link href="/registro">{t("signUp")}</Link>
          </Button>
        </div>
      </header>

      <main id="contenido" tabIndex={-1} className="focus:outline-none">
        <div className={`${WRAP} pt-4 sm:pt-6`}>
          <section className="grid overflow-hidden rounded-lg border bg-surface lg:min-h-[min(640px,calc(100dvh-8.5rem))] lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
            <div className="flex flex-col justify-center px-5 py-9 sm:px-10 sm:py-12 lg:px-14">
              <h1 className="text-balance text-[clamp(38px,5.2vw,68px)] leading-[1.02] font-semibold tracking-[-0.045em]">
                {t("heroHeadingLead")} {t("heroHeadingAccent")}
              </h1>
              <p className="mt-6 max-w-[46ch] text-[17px] leading-[1.55] text-muted-foreground sm:text-[19px]">
                {t("heroBody")}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="lg" className="px-6">
                  <Link href="/registro">{t("heroPrimaryCta")}</Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="px-6">
                  <a href="#ejemplo">{t("heroSecondaryCta")}</a>
                </Button>
              </div>
              <p className="mt-8 text-sm text-muted-foreground">
                {t("disclaimer")}
              </p>
            </div>
            <div className="relative order-first h-52 bg-tint sm:h-72 lg:order-none lg:h-auto">
              {/* Decorative: the page says everything in text. */}
              <Image
                src="/images/cities/coimbra.webp"
                alt=""
                fill
                priority
                sizes="(min-width: 1024px) 600px, 100vw"
                className="object-cover object-[50%_40%] lg:object-[52%_50%]"
              />
            </div>
          </section>
        </div>

        <section
          id="ejemplo"
          aria-labelledby="ejemplo-titulo"
          className={`${WRAP} scroll-mt-20 pt-16 sm:pt-24`}
        >
          <div className="grid gap-x-12 gap-y-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end">
            <h2 id="ejemplo-titulo" className={SECTION_TITLE}>
              {t("exampleTitle")}
            </h2>
            <p className="max-w-[58ch] text-[17px] leading-[1.55] text-muted-foreground">
              {t("exampleBody")}
            </p>
          </div>
          <LandingExample />
        </section>

        <section
          id="recorrido"
          aria-labelledby="recorrido-titulo"
          className={`${WRAP} scroll-mt-20 pt-16 sm:pt-24`}
        >
          <h2 id="recorrido-titulo" className={SECTION_TITLE}>
            {t("journeyTitle")}
          </h2>
          <LandingSteps />
        </section>

        <section
          aria-labelledby="criterio-titulo"
          className={`${WRAP} pt-16 pb-16 sm:pt-24 sm:pb-24`}
        >
          <h2 id="criterio-titulo" className={SECTION_TITLE}>
            {t("principlesTitle")}
          </h2>
          <dl className="mt-8 grid gap-x-10 gap-y-7 md:grid-cols-3">
            {([1, 2, 3] as const).map((n) => (
              <div key={n} className="border-t border-border-strong pt-4">
                <dt className="text-lg font-semibold">
                  {t(`principle${n}Title`)}
                </dt>
                <dd className="mt-2 text-base text-muted-foreground">
                  {t(`principle${n}Body`)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="cierre-titulo" className={`${WRAP} pb-6`}>
          <div className="grid overflow-hidden rounded-lg border bg-surface lg:grid-cols-2">
            <div className="relative h-56 bg-tint sm:h-80 lg:h-auto lg:min-h-[440px]">
              <Image
                src="/images/cities/praga.webp"
                alt=""
                fill
                sizes="(min-width: 1024px) 590px, 100vw"
                className="object-cover object-[60%_50%]"
              />
            </div>
            <div className="flex flex-col justify-center px-5 py-9 sm:px-10 sm:py-12 lg:px-14">
              <h2 id="cierre-titulo" className={SECTION_TITLE}>
                {t("closingTitle")}
              </h2>
              <p className="mt-4 max-w-[48ch] text-[17px] leading-[1.55] text-muted-foreground">
                {t("closingBody")}
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button asChild size="lg" className="px-6">
                  <Link href="/registro">{t("heroPrimaryCta")}</Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="px-6">
                  <Link href="/catalogo">{t("closingCatalog")}</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={`${WRAP} py-10`}>
        <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
          <nav
            aria-label={t("footerNavLabel")}
            className="flex flex-wrap gap-x-6"
          >
            <a href="#ejemplo" className={LINK}>
              {t("navExample")}
            </a>
            <a href="#recorrido" className={LINK}>
              {t("navJourney")}
            </a>
            <Link href="/catalogo" className={LINK}>
              {t("navCatalogFull")}
            </Link>
            <Link href="/entrar" className={LINK}>
              {t("signIn")}
            </Link>
          </nav>
          <ThemeToggle compact />
        </div>
        <div className="mt-6 flex flex-wrap justify-between gap-x-10 gap-y-2 border-t pt-5 text-sm">
          <p className="text-muted-foreground">{t("footerProductNote")}</p>
          <p className="font-semibold">{t("disclaimer")}</p>
        </div>
      </footer>
    </div>
  );
}
