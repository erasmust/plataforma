import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { publicSourceLink } from "../../../../equipo/source-link";
import { link } from "../../event-detail";
import { daysBetween } from "../../timeline";
import { fullDay, weekday } from "../../wording";
import { formalityGroups, isCurrent, portalHref } from "./arrival";
import {
  arrivalData,
  type Fact,
  type Formality,
  type Milestone,
  type Portal,
} from "./arrival-data";
import {
  Citation,
  FactList,
  Missing,
  type SourcedRow,
  SourcedRows,
} from "./cited";
import { Fold } from "./fold";
import type { KnownArrival, LoadedArrival } from "./load-arrival";

const dayMonth = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dayAndMonth = (iso: string) => dayMonth.format(new Date(iso));
const list = new Intl.ListFormat("es", { type: "conjunction" });
const course = (year: string) => year.replace("-", "/");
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
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div>
        <h2
          id={id}
          tabIndex={-1}
          className="scroll-mt-4 rounded-sm font-display text-lg leading-tight sm:text-xl font-semibold tracking-[-0.02em] text-balance focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
  /** When it begins; with its last day too where the whole period matters. */
  return (m: Milestone, whole = false) =>
    !m.from
      ? t("noDay")
      : whole && m.to
        ? t("to", { from: fullDay(m.from), to: fullDay(m.to) })
        : m.time
          ? t("atTime", { date: dated(m.from), time: m.time })
          : dated(m.from);
}

/** One date: its day and what it is, or what is known in its place. */
function DateRow({
  label,
  day,
  children,
}: {
  label: string;
  day?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-x-6 gap-y-0.5 sm:grid-cols-[210px_minmax(0,1fr)]">
      <p className="font-semibold">{label}</p>
      <div>
        {day ? (
          <p className="font-medium first-letter:uppercase">{day}</p>
        ) : null}
        <p className="text-pretty text-muted-foreground">{children}</p>
      </div>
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
      <h2
        id="cuando"
        className="font-display text-xl leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-2xl"
      >
        {title}
      </h2>
      <p className="mt-1.5 max-w-[62ch] text-pretty">{why}</p>
    </div>
  );
  switch (w.state) {
    case "unknown":
      return box(
        t("unknown"),
        t("unknownWhy", {
          year: course(a.academicYear),
          city: a.destination.city,
        }),
        true,
      );
    case "expired":
      return box(t("windowExpired"), t("windowExpiredWhy"), true);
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
            : t(w.housingExpired ? "whyByExpired" : "whyBy", { activity })
        }${w.undatedWelcome ? ` ${t("undatedWelcome")}` : ""} ${t("keysFirst")}`,
      );
    }
  }
}

export function WhenSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  return (
    <section aria-label={t("when")}>
      <WindowAnswer a={a} />
    </section>
  );
}

/** The nearest day of the residence or the enrolment, or that there is none. */
export function NextDate({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { next, today } = a;
  const { name } = a.destination.housing;
  return (
    <section
      aria-labelledby="proximo"
      className="rounded-lg border px-4 pt-3.5 pb-2 sm:px-5"
    >
      <h2 id="proximo" className="text-sm font-semibold text-muted-foreground">
        {t("next")}
      </h2>
      {next === "expired" ? (
        <p className="pb-1.5 text-pretty">{t("nextExpired")}</p>
      ) : next ? (
        <>
          <p className="font-display text-lg font-semibold first-letter:uppercase">
            {t("nextDay", {
              date: fullDay(next.day),
              days: daysBetween(today, next.day),
            })}
          </p>
          <p className="text-pretty">
            {next.kind === "enrolment"
              ? next.fact.text
              : `${t(`${next.kind}Next`, { name })}.`}
            {next.yearless ? (
              <span className="text-muted-foreground"> {t("yearless")}</span>
            ) : null}
          </p>
          <Citation facts={[next.fact]} today={today} />
        </>
      ) : (
        <p className="pb-1.5 text-pretty">{t("nextNone")}</p>
      )}
    </section>
  );
}

export function DatesSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const dayOf = useMilestoneDay();
  const { choice, dates, today, destination } = a;
  if (choice.state === "none" || !dates)
    return destination.missing.length ? (
      <Fold id="fechas" title={t("dates")} line={t("noDates")}>
        <Missing items={destination.missing} />
      </Fold>
    ) : null;
  const { officialStart, firstActivity, firstMandatory } = dates;
  const proof = firstActivity?.attendanceFact;
  const others = (milestones: readonly Milestone[]): SourcedRow[] =>
    milestones
      .filter((m) => m !== officialStart && m !== firstActivity)
      .map((m) => ({
        key: `${m.kind}-${m.from}`,
        facts: [m],
        children: (
          <DateRow label={t(m.kind)} day={dayOf(m, true)}>
            {m.text}
          </DateRow>
        ),
      }));
  const rows: SourcedRow[] = [
    {
      key: "officialStart",
      facts: officialStart ? [officialStart] : [],
      children: (
        <DateRow
          label={t("officialStart")}
          {...(officialStart ? { day: dayOf(officialStart) } : {})}
        >
          {officialStart?.text ?? t("noOfficialStart")}
        </DateRow>
      ),
    },
    {
      key: "firstActivity",
      facts: firstActivity ? [firstActivity, ...(proof ? [proof] : [])] : [],
      children: (
        <DateRow
          label={t("firstActivity")}
          {...(firstActivity ? { day: dayOf(firstActivity) } : {})}
        >
          {firstActivity?.text ?? t("noActivity")} {proof?.text}
        </DateRow>
      ),
    },
    {
      key: "firstMandatory",
      facts: firstMandatory?.attendanceFact
        ? [firstMandatory, firstMandatory.attendanceFact]
        : [],
      children: (
        <DateRow
          label={t("firstMandatory")}
          {...(firstMandatory ? { day: dayOf(firstMandatory) } : {})}
        >
          {firstMandatory
            ? `${firstMandatory.text} ${firstMandatory.attendanceFact?.text ?? ""}`
            : t(
                firstActivity?.attendance === "optional"
                  ? "noMandatoryOptional"
                  : "noMandatory",
              )}
        </DateRow>
      ),
    },
    ...others(choice.semester.milestones),
  ];
  const year = course(choice.semester.academicYear);
  return (
    <Fold
      id="fechas"
      title={t("dates")}
      line={
        choice.state === "reference"
          ? t("datesReference", { year, planned: course(a.academicYear) })
          : firstActivity?.from &&
              firstActivity.from > today &&
              !isCurrent(arrivalData, firstActivity, today)
            ? t("datesExpired")
            : [
                firstActivity?.from
                  ? t("datesActivity", {
                      date: dayAndMonth(firstActivity.from),
                    })
                  : t("noActivity"),
                firstMandatory?.from
                  ? t("datesMandatory", {
                      date: dayAndMonth(firstMandatory.from),
                    })
                  : t("datesNoMandatory"),
              ].join(" ")
      }
    >
      {choice.state === "reference" ? (
        <p className="max-w-[62ch] text-pretty text-status-conditional">
          {t("reference", { year })}
        </p>
      ) : null}
      <SourcedRows rows={rows} today={today} />
      {a.later ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("S2")}</h3>
          <SourcedRows rows={others(a.later.milestones)} today={today} />
        </div>
      ) : null}
      <Missing items={destination.missing} />
    </Fold>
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
          {d.kind === "noProposal" || d.kind === "openBlocks" ? (
            <>
              {" "}
              <Link className={link} href="/estudiante/propuestas">
                {t("openProposal")}
              </Link>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** What booking today would mean, then what the residence binds one to. */
function useBookingRows(a: KnownArrival): SourcedRow[] {
  const t = useTranslations("StudentArrival");
  const { booking: b } = a;
  const { name, commitments } = a.destination.housing;
  const { cancellation } = a.housing;
  const row = (
    key: string,
    facts: Fact[],
    title: string,
    ...text: string[]
  ): SourcedRow => ({
    key,
    facts,
    children: (
      <>
        <p className="font-semibold">{title}</p>
        {text.map((line) => (
          <p key={line} className="text-pretty">
            {line}
          </p>
        ))}
      </>
    ),
  });
  const plain = (fact: Fact): SourcedRow => ({
    key: fact.text,
    facts: [fact],
    children: <p className="text-pretty">{fact.text}</p>,
  });
  const rows =
    b.kind === "notYet"
      ? [
          row(
            "notYet",
            a.housing.apply ? [a.housing.apply] : [],
            t("notYet"),
            t("notYetWhy", { name, date: fullDay(b.opens) }),
          ),
        ]
      : b.kind === "conditional"
        ? [
            row(
              "until",
              [b.before],
              t(b.expired ? "termsExpired" : "conditional", {
                date: fullDay(b.until),
              }),
              ...(b.expired ? [t("termsExpiredWhy")] : []),
              b.before.text,
            ),
            plain(b.after),
          ]
        : b.kind === "bound"
          ? [
              row(
                "after",
                [b.after],
                t("bound", { date: fullDay(b.since) }),
                b.after.text,
              ),
            ]
          : [row("terms", [], t("terms"), t("termsWhy"))];
  const later = b.kind === "notYet" ? cancellation : null;
  return [
    ...rows,
    ...commitments.map(plain),
    ...(later
      ? [
          row(
            "later",
            [later.after],
            t("lastDay", { date: fullDay(later.date) }),
            later.after.text,
          ),
        ]
      : []),
  ];
}

export function PaySection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const rows = useBookingRows(a);
  return (
    <Section id="pagar" title={t("pay")}>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <h3 className="text-base font-semibold">{t("openDecisions")}</h3>
          <Decisions a={a} />
        </div>
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("ifToday")}</h3>
          <SourcedRows rows={rows} today={a.today} />
        </div>
      </div>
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

function PortalRow({
  portal,
  stay,
}: {
  portal: Portal;
  stay: { start: string; end: string } | null;
}) {
  const t = useTranslations("StudentArrival");
  const byDates = portal.filters.includes("dates");
  return (
    <>
      <p className="flex flex-wrap gap-x-2">
        <strong className="font-semibold">{portal.name}</strong>
        <span className="text-muted-foreground">
          {t(byDates ? (stay ? "cityDates" : "cityNoDates") : "city")}
        </span>
      </p>
      <p className="text-pretty">
        {portal.cost?.text ?? t("costUnknown")} {portal.note?.text}
      </p>
      <Outside href={portalHref(portal, stay)}>
        {t("goPortal", { name: portal.name })}
      </Outside>
    </>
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
  const { apply, cancellation, confirm, contract, reference } = a.housing;
  // A whole course ends with its second semester, if it is published.
  const last = a.wholeYear
    ? a.later
    : a.choice.state === "published"
      ? a.choice.semester
      : null;
  const end = last ? stayEnd(last.milestones) : null;
  const start =
    a.window.state === "window" ? (a.window.earliest ?? a.window.latest) : null;
  const stay = start && end ? { start, end } : null;
  const year = course(a.academicYear);
  const keys = [
    ...h.arrival.filter((f) => !f.period || f.period === a.period),
    ...(h.desk ? [h.desk] : []),
  ];
  const applying: SourcedRow = {
    key: "apply",
    facts: apply ? [apply] : reference ? [reference.fact] : [],
    children: apply ? (
      <>
        <p>
          {t("applyBetween", {
            from: fullDay(apply.from),
            to: fullDay(apply.to),
          })}
          .{" "}
          {apply.expired ? null : (
            <strong className="font-semibold">
              {t(`${apply.state}State`)}.
            </strong>
          )}
        </p>
        {apply.academicYear ? null : (
          <p className="text-sm text-muted-foreground">{t("yearless")}</p>
        )}
      </>
    ) : (
      <p className="text-pretty">
        {reference
          ? t("applyReference", {
              year,
              last: course(reference.academicYear),
              from: fullDay(reference.from),
              to: fullDay(reference.to),
            })
          : t("noWindow")}
      </p>
    ),
  };
  return (
    <Fold
      id="alojamiento"
      title={t("housing")}
      line={
        apply?.expired
          ? t("applyExpired", { name: h.name })
          : apply
            ? `${t("applyLine", {
                name: h.name,
                from: dayAndMonth(apply.from),
                to: dayAndMonth(apply.to),
              })} ${t(`${apply.state}State`)}.`
            : t("noApplyLine", { name: h.name, year })
      }
    >
      <div>
        <h3 className="mb-2 text-base font-semibold">
          {t("official", { name: h.name })}
        </h3>
        <SourcedRows
          today={today}
          rows={[
            applying,
            ...(confirm
              ? [
                  {
                    key: "confirm",
                    facts: [confirm],
                    children: (
                      <>
                        <p className="font-medium">
                          {t("confirmBy", { date: fullDay(confirm.to) })}
                        </p>
                        <p className="text-pretty">{confirm.text}</p>
                      </>
                    ),
                  },
                ]
              : []),
            ...[...(contract ? [contract] : []), ...h.about].map((fact) => ({
              key: fact.text,
              facts: [fact],
              children: <p className="text-pretty">{fact.text}</p>,
            })),
          ]}
        />
        <Outside href={h.url}>{t("goHousing")}</Outside>
      </div>
      {cancellation && !cancellation.past ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">
            {t("cancelSteps", { date: fullDay(cancellation.date) })}
          </h3>
          <FactList facts={cancellation.steps} today={today} />
        </div>
      ) : null}
      {keys.length ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("keys")}</h3>
          <FactList facts={keys} today={today} />
        </div>
      ) : null}
      <Missing items={h.missing} />
      {destination.portals.length ? (
        <div>
          <h3 className="text-base font-semibold">{t("portals")}</h3>
          <p className="mt-0.5 mb-2 text-pretty text-muted-foreground">
            {t("portalsLead")}
          </p>
          <SourcedRows
            today={today}
            rows={destination.portals.map((p) => ({
              key: p.name,
              facts: [p.cost, p.note].filter((f) => f !== null),
              children: <PortalRow portal={p} stay={stay} />,
            }))}
          />
        </div>
      ) : null}
      {destination.privateRental.length ? (
        <div>
          <h3 className="mb-2 text-base font-semibold">{t("privateRental")}</h3>
          <FactList facts={destination.privateRental} today={today} />
        </div>
      ) : null}
      <Fraud today={today} />
    </Fold>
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
  note,
  items,
  today,
}: {
  title: string;
  note?: string;
  items: Formality[];
  today: string;
}) {
  const t = useTranslations("StudentArrival");
  if (!items.length) return null;
  return (
    <div>
      <h3 className="text-base font-semibold">{title}</h3>
      {note ? (
        <p className="mt-0.5 text-pretty text-muted-foreground">{note}</p>
      ) : null}
      <div className="mt-2">
        <SourcedRows
          today={today}
          rows={items.map((f) => ({
            key: f.text,
            facts: [f],
            children: (
              <>
                <p className="flex flex-wrap items-center gap-x-2 text-sm">
                  <strong className="font-semibold">{t(f.topic)}</strong>
                  <span className="text-muted-foreground">
                    {f.audience === "any"
                      ? t("anyone", { stay: f.stay })
                      : f.stay}
                  </span>
                </p>
                <p className="text-pretty">{f.text}</p>
              </>
            ),
          }))}
        />
      </div>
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
  const { today } = a;
  const country = arrivalData.countries[a.destination.country];
  if (!country) return null;
  const planned = a.stay;
  const { yours, longer, shorter, nonEu } = formalityGroups(country, planned);
  const due = yours.find((f) => f.due && isCurrent(arrivalData, f, today))?.due;
  return (
    <Fold
      id="tramites"
      title={t("paperwork")}
      line={[
        due
          ? t("dueLine", {
              unit: "days" in due ? "days" : "months",
              count: "days" in due ? due.days : due.months,
            })
          : t("paperworkLead"),
        ...(nonEu.some((f) => f.topic === "visa")
          ? [t(due ? "visaElse" : "visaLine")]
          : []),
      ].join(" ")}
    >
      <Formalities
        title={t("eu", { semesters: planned ?? 0 })}
        items={yours}
        today={today}
      />
      <Formalities title={t("longer")} items={longer} today={today} />
      <Formalities title={t("shorter")} items={shorter} today={today} />
      <Formalities
        title={t("nonEu")}
        note={t("nonEuNote")}
        items={nonEu}
        today={today}
      />
      <Missing items={country.missing} />
    </Fold>
  );
}

export function HealthSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { country: code } = a.destination;
  const shared = arrivalData.common.countries.includes(code);
  const facts = [
    ...(shared ? arrivalData.common.health : []),
    ...(arrivalData.countries[code]?.health ?? []),
  ];
  if (!facts.length) return null;
  return (
    <Fold
      id="salud"
      title={t(shared ? "healthPhone" : "health")}
      line={t(shared ? "healthLine" : "healthOther")}
    >
      <div>
        <h3 className="mb-2 text-base font-semibold">{t("health")}</h3>
        <FactList facts={facts} today={a.today} />
      </div>
      {shared ? <Phone today={a.today} /> : null}
    </Fold>
  );
}

export function PeopleSection({ a }: { a: KnownArrival }) {
  const t = useTranslations("StudentArrival");
  const { community } = a.destination;
  if (!community.length) return null;
  return (
    <Fold
      id="gente"
      title={t("people")}
      line={t("peopleLine", {
        names: list.format(community.map((c) => c.name)),
      })}
    >
      <p className="text-pretty text-muted-foreground">{t("peopleNote")}</p>
      <SourcedRows
        today={a.today}
        rows={community.map((c) => ({
          key: c.name,
          facts: [c],
          children: (
            <>
              <p className="flex flex-wrap gap-x-2">
                <strong className="font-semibold">{c.name}</strong>
                <span className="text-muted-foreground">
                  {t(c.kind === "esn" ? "esn" : "officialChannel")}
                </span>
              </p>
              <p className="text-pretty">{c.text}</p>
              <Outside href={c.url}>{t("goChannel", { name: c.name })}</Outside>
            </>
          ),
        }))}
      />
    </Fold>
  );
}
