import {
  type ArrivalData,
  type ArrivalPeriod,
  type Destination,
  erasmusCodeKey,
  type Fact,
  type HousingCancellation,
  type HousingContract,
  type HousingWindow,
  type Milestone,
  type Portal,
  type RelativeTerm,
  type Semester,
  type YearlyDay,
} from "./arrival-data";
import { addDays, isWeekend } from "./trip";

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
 */
export function keyDates(
  data: ArrivalData,
  semester: Semester,
  today: string,
): {
  officialStart: Milestone | null;
  firstActivity: Milestone | null;
  firstMandatory: Milestone | null;
} {
  const current = semester.milestones.filter((m) => isCurrent(data, m, today));
  const dated = current.filter((m) => m.from).sort(byDay);
  return {
    officialStart: current.find((m) => m.kind === "officialStart") ?? null,
    firstActivity:
      dated.find((m) => m.kind === "welcome" || m.kind === "lectures") ?? null,
    firstMandatory:
      dated.find(
        (m) =>
          m.attendance === "mandatory" &&
          m.attendanceFact &&
          isCurrent(data, m.attendanceFact, today),
      ) ?? null,
  };
}

/** The day of a course that a source gives without its year. */
export function yearlyDate(academicYear: string, value: YearlyDay): string {
  return `${Number(academicYear.slice(0, 4)) + value.year}-${value.day}`;
}

export type HousingDates = {
  window:
    | (HousingWindow & {
        from: string;
        to: string;
        state: "before" | "open" | "closed";
      })
    | null;
  contract: (HousingContract & { from: string; to: string }) | null;
  cancellation: (HousingCancellation & { date: string; past: boolean }) | null;
};

export function housingDates(
  data: ArrivalData,
  destination: Destination,
  academicYear: string,
  period: ArrivalPeriod,
  today: string,
): HousingDates {
  const { housing } = destination;
  const window = housing.windows.find(
    (w) => w.period === period && isCurrent(data, w, today),
  );
  const contract = housing.contracts.find(
    (c) => c.period === period && isCurrent(data, c, today),
  );
  const cancellation = housing.cancellation.find(
    (c) =>
      c.period === period &&
      isCurrent(data, c.before, today) &&
      isCurrent(data, c.after, today),
  );
  const on = (value: YearlyDay) => yearlyDate(academicYear, value);
  return {
    window: window
      ? {
          ...window,
          from: on(window.open),
          to: on(window.close),
          state:
            today < on(window.open)
              ? "before"
              : today > on(window.close)
                ? "closed"
                : "open",
        }
      : null,
    contract: contract
      ? { ...contract, from: on(contract.start), to: on(contract.end) }
      : null,
    cancellation: cancellation
      ? {
          ...cancellation,
          date: on(cancellation.by),
          past: today > on(cancellation.by),
        }
      : null,
  };
}

export type ArrivalWindow =
  /** The year is not published, or its dates have expired. */
  | { state: "unknown" }
  | { state: "past"; activity: string }
  | {
      state: "window";
      /** Null when nothing says from when there is a room. */
      earliest: string | null;
      latest: string;
      activity: string;
      /** `latest` was brought forward because the housing office is closed. */
      beforeWeekend: boolean;
    }
  /** The room starts when the first activity has already begun, or that day. */
  | { state: "gap"; housing: string; latest: string; activity: string };

export function arrivalWindow({
  choice,
  data,
  destination,
  contractStart,
  today,
}: {
  choice: SemesterChoice;
  data: ArrivalData;
  destination: Destination;
  contractStart: string | null;
  today: string;
}): ArrivalWindow {
  if (choice.state !== "published") return { state: "unknown" };
  const activity = keyDates(data, choice.semester, today).firstActivity?.from;
  if (!activity) return { state: "unknown" };
  if (activity <= today) return { state: "past", activity };
  const eve = addDays(activity, -1);
  if (contractStart && contractStart > eve)
    return { state: "gap", housing: contractStart, latest: eve, activity };
  const closed = destination.housing.weekendClosed;
  let latest = eve;
  if (closed && isCurrent(data, closed, today))
    while (isWeekend(latest)) latest = addDays(latest, -1);
  if (contractStart && latest < contractStart) latest = eve;
  return {
    state: "window",
    earliest: contractStart,
    latest,
    activity,
    beforeWeekend: latest !== eve,
  };
}

/** What booking the official residence today would mean, from cited terms only. */
export type BookingToday =
  | { kind: "notYet"; opens: string }
  | { kind: "conditional"; until: string; before: Fact; after: Fact }
  | { kind: "bound"; since: string; after: Fact }
  | { kind: "relative"; terms: RelativeTerm[] }
  | { kind: "unknown" };

export function bookingToday(
  data: ArrivalData,
  destination: Destination,
  dates: HousingDates,
  today: string,
): BookingToday {
  if (dates.window?.state === "before")
    return { kind: "notYet", opens: dates.window.from };
  const c = dates.cancellation;
  if (c)
    return c.past
      ? { kind: "bound", since: c.date, after: c.after }
      : {
          kind: "conditional",
          until: c.date,
          before: c.before,
          after: c.after,
        };
  const terms = destination.housing.relative
    .filter((t) => isCurrent(data, t, today))
    .sort((a, b) => b.daysBefore - a.daysBefore);
  return terms.length ? { kind: "relative", terms } : { kind: "unknown" };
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
