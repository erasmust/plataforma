import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { publicSourceLink } from "../../../../equipo/source-link";
import { link } from "../../event-detail";
import { daysBetween } from "../../timeline";
import { fullDay, weekday } from "../../wording";
import { portalHref } from "./arrival";
import {
  arrivalData,
  type Formality,
  type Milestone,
  type Portal,
} from "./arrival-data";
import { Citation, Cited, FactList, Missing } from "./cited";
import type { KnownArrival, LoadedArrival } from "./load-arrival";

const dayMonth = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dayAndMonth = (iso: string) => dayMonth.format(new Date(iso));
const dated = (iso: string) => `${weekday(iso)} ${fullDay(iso)}`;

export function Section({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-titulo`}
      className="flex scroll-mt-4 flex-col gap-4"
    >
      <div>
        <h2
          id={`${id}-titulo`}
          className="font-display text-xl leading-tight font-semibold tracking-[-0.02em] text-balance"
        >
          {title}
        </h2>
        {lead ? (
          <p className="mt-1 max-w-[62ch] text-pretty text-muted-foreground">
            {lead}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  const t = useTranslations("StudentArrival");
  const safe = publicSourceLink(href);
  if (!safe) return null;
  return (
    <a
      className={`inline-flex min-h-11 items-center gap-1.5 sm:pointer-fine:min-h-8 ${link}`}
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children} <span aria-hidden="true">↗</span>
      <span className="sr-only"> {t("newTab")}</span>
    </a>
  );
}

function useMilestoneDay() {
  const t = useTranslations("StudentArrival");
  return (m: Milestone) =>
    !m.from
      ? t("noDay")
      : m.time
        ? t("atTime", { date: dated(m.from), time: m.time })
        : dated(m.from);
}

/** One of the three dates: its day, or what is known in its place. */
function DateRow({
  label,
  milestone,
  none,
  today,
  proof,
}: {
  label: string;
  milestone: Milestone | null;
  none: string;
  today: string;
  /** Shows the words that make it mandatory or optional. */
  proof?: boolean;
}) {
  const dayOf = useMilestoneDay();
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-[210px_minmax(0,1fr)]">
      <dt className="font-semibold">{label}</dt>
      <dd>
        {milestone ? (
          <>
            <p className="font-medium first-letter:uppercase">
              {dayOf(milestone)}
            </p>
            <p className="text-pretty text-muted-foreground">
              {milestone.text}
            </p>
            <Citation facts={[milestone]} today={today} />
            {proof && milestone.attendanceFact ? (
              <Cited fact={milestone.attendanceFact} today={today} />
            ) : null}
          </>
        ) : (
          <p className="text-pretty text-muted-foreground">{none}</p>
        )}
      </dd>
    </div>
  );
}

function WindowAnswer({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const w = a.window;
  const box = (title: string, why: string, warn = false) => (
    <div
      className={`rounded-lg px-4 py-4 sm:px-5 ${warn ? "border border-status-conditional-border bg-status-conditional-bg text-status-conditional" : "bg-accent-soft"}`}
    >
      <h3 className="font-display text-xl leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-2xl">
        {title}
      </h3>
      <p className="mt-1.5 max-w-[62ch] text-pretty">{why}</p>
    </div>
  );
  switch (w.state) {
    case "unknown":
      return box(
        t("unknown"),
        t("unknownWhy", {
          year: a.academicYear.replace("-", "/"),
          city: a.destination.city,
        }),
        true,
      );
    case "past":
      return box(t("past"), t("pastWhy", { activity: fullDay(w.activity) }));
    case "gap":
      return box(
        t("gap"),
        t("gapWhy", {
          activity: dated(w.activity),
          housing: dated(w.housing),
          latest: dated(w.latest),
          nights: daysBetween(w.latest, w.housing),
        }),
        true,
      );
    case "window": {
      const activity = dated(w.activity);
      return box(
        w.earliest
          ? t("between", {
              from:
                w.earliest.slice(0, 4) === w.latest.slice(0, 4)
                  ? dayAndMonth(w.earliest)
                  : fullDay(w.earliest),
              to: fullDay(w.latest),
            })
          : t("by", { to: dated(w.latest) }),
        `${
          w.earliest
            ? t("whyBetween", { from: dated(w.earliest), activity })
            : t("whyBy", { activity })
        }${w.undatedWelcome ? ` ${t("undatedWelcome")}` : ""} ${t("keysFirst")}`,
      );
    }
  }
}

export function WhenSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const dayOf = useMilestoneDay();
  const { choice, dates, today, destination } = a;
  const shown = [dates?.officialStart, dates?.firstActivity];
  const others =
    choice.state === "none"
      ? []
      : choice.semester.milestones.filter((m) => !shown.includes(m));
  return (
    <Section id="cuando" title={t("when")}>
      <WindowAnswer a={a} />
      {choice.state !== "none" && dates ? (
        <div>
          <h3 className="text-base font-semibold">{t("dates")}</h3>
          {choice.state === "reference" ? (
            <p className="mt-0.5 max-w-[62ch] text-sm text-pretty text-status-conditional">
              {t("reference", {
                year: choice.semester.academicYear.replace("-", "/"),
              })}
            </p>
          ) : null}
          <dl className="mt-2 divide-y border-y">
            <DateRow
              label={t("officialStart")}
              milestone={dates.officialStart}
              none={t("noOfficialStart")}
              today={today}
            />
            <DateRow
              label={t("firstActivity")}
              milestone={dates.firstActivity}
              none={t("noActivity")}
              today={today}
              proof={dates.firstActivity?.attendance === "optional"}
            />
            <DateRow
              label={t("firstMandatory")}
              milestone={dates.firstMandatory}
              none={t(
                dates.firstActivity?.attendance === "optional"
                  ? "noMandatoryOptional"
                  : "noMandatory",
              )}
              today={today}
              proof
            />
          </dl>
          {others.length ? (
            <>
              <h3 className="mt-5 text-base font-semibold">
                {t("otherDates")}
              </h3>
              <ul className="mt-2 divide-y border-y">
                {others.map((m) => (
                  <li
                    key={`${m.kind}-${m.from}`}
                    className="grid gap-x-6 pt-2.5 pb-1 sm:grid-cols-[210px_minmax(0,1fr)]"
                  >
                    <p className="font-medium">{t(m.kind)}</p>
                    <div>
                      <p className="font-medium first-letter:uppercase">
                        {m.from && m.to
                          ? t("to", {
                              from: fullDay(m.from),
                              to: fullDay(m.to),
                            })
                          : dayOf(m)}
                      </p>
                      <Cited fact={m} today={today} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
      <Missing items={destination.missing} />
    </Section>
  );
}

function Decisions({ a }: { a: LoadedArrival }) {
  const t = useTranslations("StudentArrival");
  return (
    <ul className="mt-2 flex list-disc flex-col gap-2 pl-5 text-pretty">
      {a.decisions.map((d) => (
        <li key={d.kind}>
          {d.kind === "application"
            ? t("application", { date: fullDay(d.closes) })
            : d.kind === "admission"
              ? t("admission", { institution: a.institution.name })
              : d.kind === "noProposal"
                ? t("noProposal")
                : t("openBlocks", { open: d.open, total: d.total })}
        </li>
      ))}
    </ul>
  );
}

function BookingAnswer({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { booking: b, today } = a;
  const { name } = a.destination.housing;
  const strong = "text-base font-semibold";
  switch (b.kind) {
    case "notYet":
      return (
        <>
          <p className={strong}>{t("notYet")}</p>
          <p>{t("notYetWhy", { name, date: fullDay(b.opens) })}</p>
          {a.housing.apply ? (
            <Citation facts={[a.housing.apply]} today={today} />
          ) : null}
        </>
      );
    case "conditional":
      return (
        <>
          <p className={strong}>
            {t("conditional", { date: fullDay(b.until) })}
          </p>
          <Cited fact={b.before} today={today} />
          <p className={`mt-2 ${strong}`}>{t("afterThat")}</p>
          <Cited fact={b.after} today={today} />
        </>
      );
    case "bound":
      return (
        <>
          <p className={strong}>{t("bound")}</p>
          <p>{t("boundWhy", { date: fullDay(b.since) })}</p>
          <Cited fact={b.after} today={today} />
        </>
      );
    case "unknown":
      return (
        <>
          <p className={strong}>{t("terms")}</p>
          <p>{t("termsWhy")}</p>
        </>
      );
  }
}

export function PaySection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { commitments } = a.destination.housing;
  const { cancellation } = a.housing;
  return (
    <Section id="pagar" title={t("pay")}>
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <div>
          <h3 className="text-base font-semibold">{t("openDecisions")}</h3>
          <Decisions a={a} />
          <Link
            className={`mt-1 inline-flex min-h-11 items-center gap-1.5 sm:pointer-fine:min-h-8 ${link}`}
            href="/estudiante/propuestas"
          >
            {t("openProposal")} <span aria-hidden="true">→</span>
          </Link>
        </div>
        <div>
          <h3 className="text-base font-semibold">{t("ifToday")}</h3>
          <div className="mt-2 rounded-lg border px-4 pt-3 pb-2">
            <BookingAnswer a={a} />
          </div>
        </div>
      </div>
      {commitments.length || (a.booking.kind === "notYet" && cancellation) ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("alsoKnow")}</h3>
          <FactList
            facts={[
              ...commitments,
              ...(a.booking.kind === "notYet" && cancellation
                ? [cancellation.after]
                : []),
            ]}
            today={a.today}
          />
        </div>
      ) : null}
      <Advice>{t("payAdvice")}</Advice>
    </Section>
  );
}

/** Ours, not a source's: it says so. */
function Advice({ children }: { children: ReactNode }) {
  const t = useTranslations("StudentArrival");
  return (
    <p className="max-w-[70ch] rounded-md bg-stone px-4 py-3 text-pretty">
      <strong className="font-semibold">{t("ourAdvice")}.</strong> {children}
    </p>
  );
}

function PortalCard({
  portal,
  stay,
  today,
}: {
  portal: Portal;
  stay: { start: string; end: string } | null;
  today: string;
}) {
  const t = useTranslations("StudentArrival");
  const byDates = portal.filters.includes("dates");
  return (
    <li className="pt-3 pb-1.5">
      <h4 className="font-semibold">{portal.name}</h4>
      <p className="text-sm text-muted-foreground">
        {t(byDates ? (stay ? "cityDates" : "cityNoDates") : "city")}
      </p>
      <div className="mt-1.5">
        {portal.cost ? (
          <Cited fact={portal.cost} today={today} />
        ) : (
          <p className="text-pretty">{t("costUnknown")}</p>
        )}
        {portal.note ? <Cited fact={portal.note} today={today} /> : null}
      </div>
      <Outside href={portalHref(portal, stay)}>
        {t("goPortal", { name: portal.name })}
      </Outside>
    </li>
  );
}

/** The stay ends with the exams; without them, with the semester. */
const stayEnd = (milestones: readonly Milestone[]) => {
  const exams = milestones.find((m) => m.kind === "exams");
  return (
    exams?.to ?? milestones.find((m) => m.kind === "officialEnd")?.from ?? null
  );
};

export function HousingSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { destination, today } = a;
  const { housing: h } = destination;
  const { apply, confirm, contract, reference } = a.housing;
  const end =
    a.choice.state === "published"
      ? stayEnd(a.choice.semester.milestones)
      : null;
  const start =
    a.window.state === "window" ? (a.window.earliest ?? a.window.latest) : null;
  const stay = start && end ? { start, end } : null;
  return (
    <Section id="alojamiento" title={t("housing")}>
      <div>
        <h3 className="text-base font-semibold">{t("official")}</h3>
        <div className="mt-2 rounded-lg border px-4 pt-3.5 pb-2">
          <h4 className="font-display text-lg font-semibold">{h.name}</h4>
          {apply ? (
            <>
              <p className="mt-0.5">
                {t("applyBetween", {
                  from: fullDay(apply.from),
                  to: fullDay(apply.to),
                })}
                .{" "}
                <strong className="font-semibold">
                  {t(`${apply.state}State`)}.
                </strong>
              </p>
              {apply.academicYear ? null : (
                <p className="text-sm text-muted-foreground">{t("yearless")}</p>
              )}
              <Citation facts={[apply]} today={today} />
            </>
          ) : reference ? (
            <>
              <p className="mt-0.5 text-pretty">
                {t("applyReference", {
                  year: a.academicYear.replace("-", "/"),
                  last: reference.academicYear.replace("-", "/"),
                  from: fullDay(reference.from),
                  to: fullDay(reference.to),
                })}
              </p>
              <Citation facts={[reference.fact]} today={today} />
            </>
          ) : (
            <p className="mt-0.5">{t("noWindow")}</p>
          )}
          {confirm ? (
            <Cited
              fact={confirm}
              today={today}
              lead={
                <p className="font-medium">
                  {t("confirmBy", { date: fullDay(confirm.to) })}
                </p>
              }
            />
          ) : null}
          <Outside href={h.url}>{t("goHousing")}</Outside>
        </div>
      </div>
      <FactList
        facts={[...(contract ? [contract] : []), ...h.about]}
        today={today}
      />
      {h.arrival.length ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("keys")}</h3>
          <FactList facts={h.arrival} today={today} />
        </div>
      ) : null}
      <Missing items={h.missing} />
      {destination.portals.length ? (
        <div>
          <h3 className="text-base font-semibold">{t("portals")}</h3>
          <p className="mt-0.5 text-pretty text-muted-foreground">
            {t("portalsLead")}
          </p>
          <ul className="mt-2 divide-y border-y">
            {destination.portals.map((p) => (
              <PortalCard key={p.name} portal={p} stay={stay} today={today} />
            ))}
          </ul>
        </div>
      ) : null}
      {destination.privateRental.length ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("privateRental")}</h3>
          <FactList facts={destination.privateRental} today={today} />
        </div>
      ) : null}
      <Fraud today={today} />
    </Section>
  );
}

export function Fraud({ today }: { today: string }) {
  const t = useTranslations("StudentArrival");
  return (
    <div>
      <h3 className="text-base font-semibold">{t("fraud")}</h3>
      <p className="mt-0.5 mb-2 text-pretty text-muted-foreground">
        {t("fraudLead")}
      </p>
      <FactList facts={arrivalData.common.fraud} today={today} />
    </div>
  );
}

function Formalities({
  title,
  items,
  a,
}: {
  title: string;
  items: Formality[];
  a: KnownArrival;
}) {
  const t = useTranslations("StudentArrival");
  if (!items.length) return null;
  const planned = a.wholeYear ? 2 : 1;
  return (
    <div>
      <h3 className="mb-2 text-base font-semibold">{title}</h3>
      <ul className="divide-y border-y">
        {items.map((f) => (
          <li key={f.text} className="pt-2.5 pb-1">
            <Cited
              fact={f}
              today={a.today}
              lead={
                <p className="flex flex-wrap items-center gap-x-2 text-sm">
                  <strong className="font-semibold">{t(f.topic)}</strong>
                  <span className="text-muted-foreground">{f.stay}</span>
                  {f.semesters === planned && !a.periodUnknown ? (
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 font-medium text-accent-text">
                      {t("yourStay")}
                    </span>
                  ) : null}
                </p>
              }
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Card and phone rules shared by the whole European Economic Area. */
export function CommonFacts({ today }: { today: string }) {
  const t = useTranslations("StudentArrival");
  return (
    <>
      <div>
        <h3 className="mb-2 text-base font-semibold">{t("health")}</h3>
        <FactList facts={arrivalData.common.health} today={today} />
      </div>
      <Phone today={today} />
    </>
  );
}

function Phone({ today }: { today: string }) {
  const t = useTranslations("StudentArrival");
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t("phone")}</h3>
      <FactList facts={arrivalData.common.phone} today={today} />
      <Advice>{t("phoneAdvice")}</Advice>
    </div>
  );
}

export function PaperworkSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { country: code } = a.destination;
  const country = arrivalData.countries[code];
  const shared = arrivalData.common.countries.includes(code);
  if (!country) return null;
  const of = (audience: "eu" | "nonEu") =>
    country.formalities.filter(
      (f) => f.audience === audience || f.audience === "any",
    );
  const nonEu = of("nonEu");
  return (
    <Section id="tramites" title={t("paperwork")} lead={t("paperworkLead")}>
      <Formalities title={t("eu")} items={of("eu")} a={a} />
      <div className="flex flex-col gap-2">
        <Formalities title={t("nonEu")} items={nonEu} a={a} />
        <p className="text-sm text-pretty text-muted-foreground">
          {t("nonEuNote")}
        </p>
      </div>
      <Missing items={country.missing} />
      <div>
        <h3 className="mb-2 text-base font-semibold">{t("health")}</h3>
        <FactList
          facts={[
            ...(shared ? arrivalData.common.health : []),
            ...country.health,
          ]}
          today={a.today}
        />
      </div>
      {shared ? <Phone today={a.today} /> : null}
    </Section>
  );
}

export function PeopleSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  return (
    <Section id="gente" title={t("people")} lead={t("peopleNote")}>
      <ul className="divide-y border-y">
        {a.destination.community.map((c) => (
          <li key={c.name} className="pt-2.5 pb-1">
            <Cited
              fact={c}
              today={a.today}
              lead={
                <p className="flex flex-wrap gap-x-2">
                  <strong className="font-semibold">{c.name}</strong>
                  <span className="text-muted-foreground">
                    {t(c.kind === "esn" ? "esn" : "officialChannel")}
                  </span>
                </p>
              }
            />
            <Outside href={c.url}>{t("goChannel", { name: c.name })}</Outside>
          </li>
        ))}
      </ul>
    </Section>
  );
}
