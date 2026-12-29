import type { useTranslations } from "next-intl";
import { fullDay } from "../../wording";
import { arrivalData, type Fact, type Milestone } from "./arrival-data";
import type { CalendarEvent } from "./calendar-file";
import type { KnownArrival } from "./load-arrival";
import type { TripDeadline } from "./trip-planner";

type Copy = ReturnType<typeof useTranslations<"StudentArrival">>;

const holds = (fact: Fact, day: string) =>
  day <= (arrivalData.sources[fact.source]?.reviewBy ?? "");

function described(t: Copy, fact: Fact, extra?: string) {
  const source = arrivalData.sources[fact.source];
  return {
    description: [
      fact.text,
      ...(extra ? [extra] : []),
      `«${fact.quote}»`,
      t("eventSource", {
        publisher: source?.publisher ?? "",
        date: source ? fullDay(source.checkedAt) : "",
      }),
    ].join("\n"),
    url: source?.url ?? "",
  };
}

/** Only days to come, each with a source that still holds. */
export function calendarEvents(t: Copy, a: KnownArrival): CalendarEvent[] {
  const { city, housing } = a.destination;
  const events: (CalendarEvent & { fact: Fact })[] = [];
  const add = (
    id: string,
    fact: Fact,
    from: string,
    title: string,
    { to, extra }: { to?: string; extra?: string } = {},
  ) =>
    events.push({
      id: `${a.destination.id}-${a.academicYear}-${a.period}-${id}`,
      from,
      ...(to ? { to } : {}),
      title,
      ...described(t, fact, extra),
      fact,
    });
  if (a.choice.state === "published") {
    a.choice.semester.milestones.forEach((m: Milestone, i) => {
      if (m.from)
        add(
          `${m.kind}-${i}`,
          m,
          m.from,
          t("eventMilestone", { city, what: t(m.kind) }),
          m.to ? { to: m.to } : {},
        );
    });
    const first = a.dates?.firstActivity;
    if (first && (a.window.state === "window" || a.window.state === "gap"))
      add("latest", first, a.window.latest, t("eventLatest", { city }), {
        extra: t("eventLatestWhy", { activity: fullDay(a.window.activity) }),
      });
  }
  const { apply, confirm, contract, cancellation } = a.housing;
  const { name } = housing;
  const yearless = { extra: t("yearless") };
  // The source gives these every year without naming one: the event says so.
  const note = (term: { academicYear?: string }) =>
    term.academicYear ? {} : yearless;
  if (apply) {
    add("opens", apply, apply.from, t("eventOpens", { name }), note(apply));
    add("closes", apply, apply.to, t("eventCloses", { name }), note(apply));
  }
  if (confirm)
    add(
      "confirm",
      confirm,
      confirm.to,
      t("eventConfirm", { name }),
      note(confirm),
    );
  if (cancellation)
    add(
      "cancel",
      cancellation.after,
      cancellation.date,
      t("eventCancel", { name }),
      note(cancellation),
    );
  if (contract)
    add(
      "contract",
      contract,
      contract.from,
      t("eventContract", { name }),
      note(contract),
    );
  return events
    .filter((e) => (e.to ?? e.from) >= a.today && holds(e.fact, a.today))
    .sort((x, y) => x.from.localeCompare(y.from))
    .map(({ fact: _, ...event }) => event);
}

/** Deadlines counted from the arrival, for the browser to date them. */
export function tripDeadlines(t: Copy, a: KnownArrival): TripDeadline[] {
  const country = arrivalData.countries[a.destination.country];
  // The student's own case is unknown: only what holds for the planned stay.
  const semesters = a.wholeYear ? 2 : 1;
  return [
    ...(country?.formalities ?? []).flatMap((f, i) =>
      f.due && holds(f, a.today) && (!f.semesters || f.semesters === semesters)
        ? [
            {
              id: `${a.destination.id}-formality-${i}`,
              title: `${t(f.topic)} (${t(f.audience === "nonEu" ? "nonEuCase" : "euCase")})`,
              ...described(t, f),
              due: f.due,
            },
          ]
        : [],
    ),
  ];
}
