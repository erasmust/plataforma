import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { requireAccess } from "../../../../lib/access";
import { pageAddress } from "../../../../lib/return-path";
import { publicSourceLink } from "../../../equipo/source-link";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_DEADLINES_PATH,
} from "../../shell/navigation";
import { RememberDestination } from "../../shell/remember-destination";
import { link } from "../event-detail";
import { arrivalData } from "./_arrival/arrival-data";
import { calendarEvents, tripDeadlines } from "./_arrival/calendar-events";
import { type LoadedArrival, loadArrival } from "./_arrival/load-arrival";
import { ARRIVAL_PATH, arrivalHref } from "./_arrival/path";
import { SectionNav } from "./_arrival/section-nav";
import {
  CommonFacts,
  DatesSection,
  Fraud,
  HealthSection,
  HousingSection,
  NextDate,
  PaperworkSection,
  PaySection,
  PeopleSection,
  Section,
  WhenSection,
} from "./_arrival/sections";
import { TripPlanner } from "./_arrival/trip-planner";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentArrival");
  return { title: t("metaTitle") };
}

type Params = Promise<{
  destino?: string | string[];
  semestre?: string | string[];
}>;

const action =
  "mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-md bg-action px-5 font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Title({ children }: { children: ReactNode }) {
  const t = useTranslations("StudentArrival");
  return (
    <>
      <Link
        className={`inline-flex min-h-11 items-center gap-1.5 text-sm sm:pointer-fine:min-h-8 ${link}`}
        href={STUDENT_DEADLINES_PATH}
      >
        <span aria-hidden="true">←</span> {t("back")}
      </Link>
      <h1 className="mt-1 font-display text-2xl leading-[1.15] font-semibold tracking-[-0.03em] [overflow-wrap:anywhere] lg:text-[26px]">
        {children}
      </h1>
    </>
  );
}

function Choices({
  label,
  options,
}: {
  label: string;
  options: { key: string; name: string; href: string; active: boolean }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <Link
          key={o.key}
          href={o.href}
          scroll={false}
          aria-current={o.active ? "true" : undefined}
          className={`inline-flex min-h-11 items-center rounded-[7px] border px-3.5 py-1 text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pointer-fine:min-h-9 ${o.active ? "border-accent-text bg-accent-soft font-semibold text-accent-text" : "hover:bg-stone"}`}
        >
          {o.name}
        </Link>
      ))}
    </nav>
  );
}

function Header({ a, city }: { a: LoadedArrival; city: string }) {
  const t = useTranslations("StudentArrival");
  return (
    <header>
      <Title>{t("title", { city })}</Title>
      <p className="mt-1.5 max-w-[62ch] text-pretty text-muted-foreground">
        {/* With several destinations, the chosen one is named right below. */}
        {a.options.length > 1 ? null : `${a.institution.name}. `}
        {t("course", {
          semester: t(a.wholeYear ? "wholeYear" : a.period),
          year: a.academicYear.replace("-", "/"),
        })}
        {a.periodUnknown ? ` ${t("periodUnknown")}` : null}
      </p>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
        {a.options.length > 1 ? (
          <Choices
            label={t("destinationNav")}
            options={a.options.map((o) => ({
              key: o.id,
              name: o.name,
              href: arrivalHref(o.id, a.period),
              active: o.id === a.institution.id,
            }))}
          />
        ) : null}
        <Choices
          label={t("semesterNav")}
          options={(["S1", "S2"] as const).map((period) => ({
            key: period,
            name: t(period),
            href: arrivalHref(a.institution.id, period),
            active: period === a.period,
          }))}
        />
      </div>
    </header>
  );
}

/** Nothing has been read about this university: only what is common to all. */
function WithoutData({ a }: { a: LoadedArrival }) {
  const t = useTranslations("StudentArrival");
  const site = a.institution.website && publicSourceLink(a.institution.website);
  const shared = arrivalData.common.countries.includes(a.institution.country);
  return (
    <div className="flex max-w-3xl flex-col gap-9">
      <Header a={a} city={a.institution.name} />
      <div className="rounded-lg border border-dashed border-border-strong px-4 py-4 sm:px-5">
        <h2 className="font-display text-lg font-semibold text-balance">
          {t("noData", { institution: a.institution.name })}
        </h2>
        <p className="mt-1 text-pretty">{t("noDataWhy")}</p>
        {site ? (
          <a
            className={`mt-1 inline-flex min-h-11 items-center gap-1.5 ${link}`}
            href={site}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("goSite")} <span aria-hidden="true">↗</span>
            <span className="sr-only"> {t("newTab")}</span>
          </a>
        ) : null}
      </div>
      {shared ? (
        <Section id="comun" title={t("generalFacts")}>
          <CommonFacts today={a.today} />
          <Fraud today={a.today} />
        </Section>
      ) : (
        <Fraud today={a.today} />
      )}
    </div>
  );
}

async function Arrival({
  actor,
  searchParams,
}: {
  actor: Parameters<typeof loadArrival>[0];
  searchParams: Params;
}) {
  const [{ destino, semestre }, t] = await Promise.all([
    searchParams,
    getTranslations("StudentArrival"),
  ]);
  const a = await loadArrival(actor, {
    destination: typeof destino === "string" ? destino : null,
    semester: typeof semestre === "string" ? semestre : null,
  });
  if (a.state !== "arrival")
    return (
      <>
        <Title>{t("metaTitle")}</Title>
        <p className="mt-2 max-w-[62ch] text-pretty">{t(a.state)}</p>
        <Link
          className={action}
          href={
            a.state === "profile"
              ? STUDENT_CONTEXT_PATH
              : "/estudiante/comparar"
          }
        >
          {t(a.state === "profile" ? "profileAction" : "explore")}{" "}
          <span aria-hidden="true">→</span>
        </Link>
      </>
    );
  const remember = (
    <RememberDestination
      accountId={a.accountId}
      destinationId={a.institution.id}
    />
  );
  if (!a.destination)
    return (
      <>
        {remember}
        <WithoutData a={a} />
      </>
    );
  const w = a.window;
  return (
    <>
      {remember}
      <Header a={a} city={a.destination.city} />
      <SectionNav
        label={t("sections")}
        linkClass={link}
        sections={[
          { id: "pagar", name: t("navPay") },
          { id: "fechas", name: t("navDates") },
          { id: "alojamiento", name: t("housing") },
          { id: "tramites", name: t("paperwork") },
          { id: "salud", name: t("healthPhone") },
          { id: "gente", name: t("navPeople") },
        ]}
      />
      <div className="mt-5 grid gap-x-10 gap-y-6 lg:mt-7 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0">
          <WhenSection a={a} />
        </div>
        <div className="min-w-0 lg:row-span-2">
          <div className="lg:sticky lg:top-7">
            <TripPlanner
              key={`${a.institution.id}-${a.period}`}
              activity={
                w.state === "window" || w.state === "gap" ? w.activity : null
              }
              housingStart={
                w.state === "past" || a.housing.contract?.expired
                  ? null
                  : (a.housing.contract?.from ?? null)
              }
              desk={a.desk}
              events={calendarEvents(t, a)}
              deadlines={tripDeadlines(t, a)}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-7 lg:gap-9">
          <NextDate a={a} />
          <PaySection a={a} />
          <div>
            <DatesSection a={a} />
            <HousingSection a={a} />
            <PaperworkSection a={a} />
            <HealthSection a={a} />
            <PeopleSection a={a} />
          </div>
        </div>
      </div>
    </>
  );
}

export default async function ArrivalPage({
  searchParams,
}: {
  searchParams: Params;
}) {
  const actor = await requireAccess(
    "student.area.enter",
    pageAddress(ARRIVAL_PATH, await searchParams),
  );
  // Not streamed: a browser without scripts would never leave the placeholder.
  return <Arrival actor={actor} searchParams={searchParams} />;
}
