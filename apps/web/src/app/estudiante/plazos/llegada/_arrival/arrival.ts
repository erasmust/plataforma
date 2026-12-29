import {
  type ArrivalData,
  type ArrivalPeriod,
  type Country,
  type Destination,
  erasmusCodeKey,
  type Fact,
  type Formality,
  type HousingCancellation,
  type HousingContract,
  type HousingWindow,
  type Milestone,
  type Portal,
  type Semester,
  type YearlyDay,
} from "./arrival-data";
import { addDays } from "./trip";

/** The destination of the data that an institution of the register is. */
export function matchDestination(
  data: ArrivalData,
  institution: { erasmusCode: string | null; website: string | null },
): Destination | null {
  const code = institution.erasmusCode
    ? erasmusCodeKey(institution.erasmusCode)
    : null;
  if (code)
    return (
      data.destinations.find((d) =>
        d.match.erasmusCodes.some((c) => erasmusCodeKey(c) === code),
      ) ?? null
    );
  // Only without a code: a shared domain never outweighs the official one.
  const site = institution.website;
  if (!site || !URL.canParse(site)) return null;
  const host = new URL(site).hostname;
  return (
    data.destinations.find((d) =>
      d.match.hosts.some((h) => host === h || host.endsWith(`.${h}`)),
    ) ?? null
  );
}

/** A source read too long ago no longer proves anything. */
export const isCurrent = (data: ArrivalData, fact: Fact, today: string) =>
  today <= (data.sources[fact.source]?.reviewBy ?? "");

/** The sources that have to be read again by a day, with where they are. */
export const sourcesToReread = (data: ArrivalData, by: string) =>
  Object.entries(data.sources)
    .filter(([, source]) => source.reviewBy < by)
    .map(
      ([key, { reviewBy, publisher, url }]) =>
        `- ${key}: vale hasta el ${reviewBy}. ${publisher}, ${url}`,
    );

export type SemesterChoice =
  | { state: "published"; semester: Semester }
  /** Another year, only to get an idea: no window comes out of it. */
  | { state: "reference"; semester: Semester }
  | { state: "none" };

export function chooseSemester(
  destination: Destination,
  academicYear: string,
  period: ArrivalPeriod,
): SemesterChoice {
  const same = destination.semesters
    .filter((s) => s.period === period)
    .sort((a, b) => b.academicYear.localeCompare(a.academicYear));
  const exact = same.find((s) => s.academicYear === academicYear);
  if (exact) return { state: "published", semester: exact };
  const earlier = same.find((s) => s.academicYear < academicYear);
  return earlier
    ? { state: "reference", semester: earlier }
    : { state: "none" };
}

const byDay = (a: Milestone, b: Milestone) =>
  (a.from ?? "").localeCompare(b.from ?? "");

/**
 * Three dates that are easily taken for one another. Each is only filled in by
 * a source that says so: the official start is never read as an obligation.
 * An expired one stays, marked as such: it does not become something unknown.
 */
export function keyDates(semester: Semester): {
  officialStart: Milestone | null;
  firstActivity: Milestone | null;
  firstMandatory: Milestone | null;
} {
  const dated = semester.milestones.filter((m) => m.from).sort(byDay);
  return {
    officialStart:
      semester.milestones.find((m) => m.kind === "officialStart") ?? null,
    firstActivity:
      dated.find((m) => m.kind === "welcome" || m.kind === "lectures") ?? null,
    firstMandatory:
      dated.find((m) => m.attendance === "mandatory" && m.attendanceFact) ??
      null,
  };
}

/** The day of a course that a source gives without its year. */
export function yearlyDate(academicYear: string, value: YearlyDay): string {
  return `${Number(academicYear.slice(0, 4)) + value.year}-${value.day}`;
}

/** Its source has to be read again: it is shown as such and not relied on. */
type Expires = { expired: boolean };

type DatedWindow = HousingWindow &
  Expires & {
    from: string;
    to: string;
    state: "before" | "open" | "closed";
  };

export type HousingDates = {
  apply: DatedWindow | null;
  confirm: DatedWindow | null;
  contract: (HousingContract & Expires & { from: string }) | null;
  cancellation:
    | (HousingCancellation & Expires & { date: string; past: boolean })
    | null;
  /** How it was the last course with dates, when this one has none yet. */
  reference: {
    academicYear: string;
    from: string;
    to: string;
    fact: Fact;
  } | null;
};

export function housingDates(
  data: ArrivalData,
  destination: Destination,
  academicYear: string,
  period: ArrivalPeriod,
  today: string,
): HousingDates {
  const { housing } = destination;
  const on = (value: YearlyDay) => yearlyDate(academicYear, value);
  const here = (term: { period: ArrivalPeriod; academicYear?: string }) =>
    term.period === period &&
    (!term.academicYear || term.academicYear === academicYear);
  const expired = (...facts: Fact[]) =>
    facts.some((fact) => !isCurrent(data, fact, today));
  const windowOf = (kind: HousingWindow["kind"]): DatedWindow | null => {
    const w = housing.windows.find((x) => x.kind === kind && here(x));
    if (!w) return null;
    const from = on(w.open);
    const to = on(w.close);
    const state = today < from ? "before" : today > to ? "closed" : "open";
    return { ...w, from, to, state, expired: expired(w) };
  };
  const contract = housing.contracts.find(here);
  const cancellation = housing.cancellation.find(here);
  const apply = windowOf("apply");
  const last = housing.windows
    .flatMap((w) =>
      w.kind === "apply" &&
      w.period === period &&
      w.academicYear &&
      w.academicYear < academicYear
        ? [{ ...w, academicYear: w.academicYear }]
        : [],
    )
    .sort((a, b) => b.academicYear.localeCompare(a.academicYear))[0];
  return {
    apply,
    confirm: windowOf("confirm"),
    contract: contract
      ? { ...contract, from: on(contract.start), expired: expired(contract) }
      : null,
    cancellation: cancellation
      ? {
          ...cancellation,
          date: on(cancellation.by),
          past: today > on(cancellation.by),
          expired: expired(cancellation.before, cancellation.after),
        }
      : null,
    reference:
      !apply && last
        ? {
            academicYear: last.academicYear,
            from: yearlyDate(last.academicYear, last.open),
            to: yearlyDate(last.academicYear, last.close),
            fact: last,
          }
        : null,
  };
}

export type ArrivalWindow =
  /** The year is not published. */
  | { state: "unknown" }
  /** It was, but those dates have to be read again. */
  | { state: "expired" }
  | { state: "past"; activity: string }
  | {
      state: "window";
      /** Null when nothing says from when there is a room. */
      earliest: string | null;
      latest: string;
      activity: string;
      /** There is a welcome without days: it may come before `activity`. */
      undatedWelcome: boolean;
      /** There is a first day of the room, but it has to be read again. */
      housingExpired: boolean;
    }
  /** The room starts when the first activity has already begun, or that day. */
  | { state: "gap"; housing: string; latest: string; activity: string };

export function arrivalWindow({
  choice,
  data,
  contract,
  today,
}: {
  choice: SemesterChoice;
  data: ArrivalData;
  contract: { from: string; expired: boolean } | null;
  today: string;
}): ArrivalWindow {
  if (choice.state !== "published") return { state: "unknown" };
  const first = keyDates(choice.semester).firstActivity;
  const activity = first?.from;
  if (!activity) return { state: "unknown" };
  // What has already happened does not need to be read again.
  if (activity <= today) return { state: "past", activity };
  if (!isCurrent(data, first, today)) return { state: "expired" };
  const contractStart = contract && !contract.expired ? contract.from : null;
  const latest = addDays(activity, -1);
  if (contractStart && contractStart > latest)
    return { state: "gap", housing: contractStart, latest, activity };
  return {
    state: "window",
    earliest: contractStart,
    latest,
    activity,
    undatedWelcome: choice.semester.milestones.some(
      (m) => m.kind === "welcome" && !m.from,
    ),
    housingExpired: contract?.expired ?? false,
  };
}

/** What booking the official residence today would mean, from cited terms only. */
export type BookingToday =
  | { kind: "notYet"; opens: string }
  | {
      kind: "conditional";
      until: string;
      before: Fact;
      after: Fact;
      /** What is known has to be read again before relying on it. */
      expired: boolean;
    }
  | { kind: "bound"; since: string; after: Fact }
  | { kind: "unknown" };

export function bookingToday(dates: HousingDates): BookingToday {
  if (dates.apply?.state === "before" && !dates.apply.expired)
    return { kind: "notYet", opens: dates.apply.from };
  const c = dates.cancellation;
  if (!c) return { kind: "unknown" };
  return c.past
    ? { kind: "bound", since: c.date, after: c.after }
    : {
        kind: "conditional",
        until: c.date,
        before: c.before,
        after: c.after,
        expired: c.expired,
      };
}

/** The nearest day with something to do: the residence or the enrolment. */
export type NextDay = {
  kind: "opens" | "closes" | "confirm" | "cancel" | "enrolment";
  day: string;
  fact: Fact;
  /** The source gives the day of every year, without naming one. */
  yearless: boolean;
};

export function nextDay({
  semesters,
  data,
  housing,
  today,
}: {
  /** The published ones of the stay: two for a whole course. */
  semesters: readonly Semester[];
  data: ArrivalData;
  housing: HousingDates;
  today: string;
}): NextDay | "expired" | null {
  const { apply, confirm, cancellation } = housing;
  const of = (
    kind: NextDay["kind"],
    day: string,
    fact: Fact,
    term: { academicYear?: string },
  ): NextDay => ({ kind, day, fact, yearless: !term.academicYear });
  const days = [
    ...(apply
      ? [
          of("opens", apply.from, apply, apply),
          of("closes", apply.to, apply, apply),
        ]
      : []),
    ...(confirm ? [of("confirm", confirm.to, confirm, confirm)] : []),
    ...(cancellation
      ? [of("cancel", cancellation.date, cancellation.after, cancellation)]
      : []),
    ...semesters.flatMap((semester) =>
      semester.milestones.flatMap((m) =>
        m.kind === "enrolment" && m.from
          ? [of("enrolment", m.from, m, semester)]
          : [],
      ),
    ),
  ].filter((d) => d.day >= today);
  const current = days
    .filter((d) => isCurrent(data, d.fact, today))
    .sort((a, b) => a.day.localeCompare(b.day))[0];
  return current ?? (days.length ? "expired" : null);
}

/**
 * The formalities of a country, each in one group only. `planned` is the
 * number of semesters of the profile, or null when it does not say: then
 * nothing is left aside. The nationality is not known, so both cases are given.
 */
export function formalityGroups(country: Country, planned: 1 | 2 | null) {
  const groups: Record<"yours" | "longer" | "shorter" | "nonEu", Formality[]> =
    { yours: [], longer: [], shorter: [], nonEu: [] };
  for (const f of country.formalities)
    groups[
      f.audience === "nonEu"
        ? "nonEu"
        : !planned || !f.semesters || f.semesters === planned
          ? "yours"
          : f.semesters > planned
            ? "longer"
            : "shorter"
    ].push(f);
  return groups;
}

/** Address of a portal, with the stay only where the portal understands it. */
export function portalHref(
  portal: Portal,
  stay: { start: string; end: string } | null,
): string {
  if (!portal.datesQuery || !stay || stay.end <= stay.start) return portal.url;
  const query = portal.datesQuery
    .replace("{start}", stay.start)
    .replace("{end}", stay.end);
  return `${portal.url}${portal.url.includes("?") ? "&" : "?"}${query}`;
}
