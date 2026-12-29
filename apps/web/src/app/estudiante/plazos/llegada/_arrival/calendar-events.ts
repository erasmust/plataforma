import type { useTranslations } from "next-intl";
import { fullDay, weekday } from "../../wording";
import { formalityGroups, isCurrent } from "./arrival";
import {
  type ArrivalPeriod,
  arrivalData,
  type Fact,
  type Formality,
} from "./arrival-data";
import type { CalendarEvent } from "./calendar-file";
import type { KnownArrival } from "./load-arrival";
import type { TripDeadline } from "./trip-planner";

type Copy = ReturnType<typeof useTranslations<"StudentArrival">>;

const holds = (fact: Fact, day: string) => isCurrent(arrivalData, fact, day);

/** The words of a source and who says them, as they go into an event. */
function cited(t: Copy, fact: Fact): string[] {
  const source = arrivalData.sources[fact.source];
  return [
    ...[fact.quote, ...(fact.more ?? [])].map((quote) => `«${quote}»`),
    t("eventSource", {
      publisher: source?.publisher ?? "",
      date: source ? fullDay(source.checkedAt) : "",
    }),
  ];
}

const described = (t: Copy, fact: Fact, extra?: string) => ({
  description: [fact.text, ...(extra ? [extra] : []), ...cited(t, fact)].join(
    "\n",
  ),
  url: arrivalData.sources[fact.source]?.url ?? "",
});

export const dated = (iso: string) => `${weekday(iso)} ${fullDay(iso)}`;

/** Nobody hands the keys over on the last day to arrive: say so. */
export const keysNotice = (t: Copy, a: KnownArrival, latest: string) =>
  a.keys &&
  (a.keys.day
    ? t("keysEarlier", { latest: dated(latest), day: dated(a.keys.day) })
    : t("keysNone", { latest: dated(latest) }));

type Extra = { to?: string; extra?: string; period?: ArrivalPeriod };

/** Only days to come, each with a source that still holds. */
export function calendarEvents(t: Copy, a: KnownArrival): CalendarEvent[] {
  const { city, housing } = a.destination;
  const events: (CalendarEvent & { fact: Fact })[] = [];
  const add = (
    id: string,
    fact: Fact,
    from: string,
    title: string,
    { to, extra, period = a.period }: Extra = {},
  ) =>
    events.push({
      // It names the event for good: the day may change, the event does not.
      id: `${a.destination.id}-${a.academicYear}-${period}-${id}`,
      from,
      ...(to ? { to } : {}),
      title,
      ...described(t, fact, extra),
      fact,
    });
  if (a.choice.state === "published") {
    for (const { period, milestones } of [
      a.choice.semester,
      ...(a.later ? [a.later] : []),
    ])
      for (const m of milestones)
        if (m.from)
          add(
            m.kind,
            m,
            m.from,
            t("eventMilestone", { city, what: t(m.kind) }),
            {
              period,
              ...(m.to ? { to: m.to } : {}),
            },
          );
    const first = a.dates?.firstActivity;
    if (first && (a.window.state === "window" || a.window.state === "gap"))
      add("latest", first, a.window.latest, t("eventLatest", { city }), {
        extra: [
          t("eventLatestWhy", { activity: fullDay(a.window.activity) }),
          keysNotice(t, a, a.window.latest),
        ]
          .filter(Boolean)
          .join(" "),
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

/**
 * Deadlines counted from the arrival, for the browser to date them. When the
 * profile does not say how long the stay is, one event tells every case.
 */
export function tripDeadlines(t: Copy, a: KnownArrival): TripDeadline[] {
  const country = arrivalData.countries[a.destination.country];
  if (!country) return [];
  const { yours, nonEu } = formalityGroups(country, a.stay);
  const events = new Map<string, Formality[]>();
  for (const f of [...yours, ...nonEu]) {
    if (!f.due || !holds(f, a.today)) continue;
    if (f.dueFact && !holds(f.dueFact, a.today)) continue;
    const id = `${a.destination.id}-${a.academicYear}-${f.topic}-${f.audience}`;
    events.set(id, [...(events.get(id) ?? []), f]);
  }
  return [...events].flatMap(([id, cases]) => {
    const [first] = cases;
    if (!first?.due) return [];
    const { topic, audience, due, dueFact } = first;
    return [
      {
        id,
        title: `${t(topic)} (${t(audience === "nonEu" ? "nonEuCase" : "euCase")})`,
        description: [
          ...cases.flatMap((f) => [
            cases.length > 1 ? `${f.stay}: ${f.text}` : f.text,
            ...cited(t, f),
          ]),
          ...(dueFact ? [dueFact.text, ...cited(t, dueFact)] : []),
        ].join("\n"),
        url: arrivalData.sources[first.source]?.url ?? "",
        due,
      },
    ];
  });
}
