"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { fullDay, weekday } from "../../wording";
import { type CalendarEvent, calendarFile } from "./calendar-file";
import {
  deskHours,
  dueDay,
  isDay,
  type KnownDesk,
  nightsWithoutHousing,
  tripWarnings,
  withoutKeys,
} from "./trip";

/** A cited deadline that has no day until there is an arrival. */
export type TripDeadline = {
  id: string;
  title: string;
  description: string;
  url: string;
  /** Counted from the arrival. */
  due: { days: number } | { months: number };
};

const and = new Intl.ListFormat("es", { type: "conjunction" });
const hour = (time: string) => time.replace(/^0/, "");
const day = (iso: string) => `${weekday(iso)} ${Number(iso.slice(8))}`;

/**
 * The student's own dates. They live in this component and in the file it
 * writes; nothing is sent, stored or put in the address.
 */
export function TripPlanner({
  activity,
  housingStart,
  desk,
  events,
  deadlines,
}: {
  activity: string | null;
  housingStart: string | null;
  /** Where the keys are given, only while its source holds. */
  desk: KnownDesk | null;
  events: CalendarEvent[];
  deadlines: TripDeadline[];
}) {
  const t = useTranslations("StudentArrivalTrip");
  const id = useId();
  const [arrival, setArrival] = useState("");
  const [time, setTime] = useState("");
  const [housing, setHousing] = useState(housingStart ?? "");
  const dayField = useRef<HTMLInputElement>(null);
  const timeField = useRef<HTMLInputElement>(null);
  const housingField = useRef<HTMLInputElement>(null);
  // The fields keep their own value: on a slow phone they are filled in before
  // the page is ready, and React would empty the ones it controls.
  useEffect(() => {
    setArrival(dayField.current?.value ?? "");
    setTime(timeField.current?.value ?? "");
    setHousing(housingField.current?.value ?? "");
  }, []);
  const trip = { day: arrival, time: time || null, housing };
  const ready = isDay(arrival) && isDay(housing);
  const nights = nightsWithoutHousing(trip);
  const warnings = tripWarnings(trip, activity, (on) => deskHours(desk, on));
  const dated = isDay(arrival)
    ? deadlines
        .map((d) => ({
          ...d,
          on: dueDay(arrival, d.due),
        }))
        .sort((a, b) => a.on.localeCompare(b.on))
    : [];
  const all: CalendarEvent[] = [
    ...events,
    ...dated.map(({ id: key, on, title, description, url }) => ({
      // Without the day: another arrival moves the event, it does not add one.
      id: key,
      from: on,
      title,
      description,
      url,
    })),
  ];

  function download() {
    const url = URL.createObjectURL(
      new Blob([calendarFile(all, new Date())], {
        type: "text/calendar;charset=utf-8",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${t("fileName")}.ics`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const field = "flex flex-col gap-1.5";
  const label = "text-sm font-medium";
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border bg-surface p-4 sm:p-5"
    >
      <h2 id={`${id}-title`} className="text-base font-semibold">
        {t("title")}
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{t("lead")}</p>
      <div className="mt-4 grid gap-3.5 min-[380px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:grid-cols-1">
        <div className={field}>
          <label className={label} htmlFor={`${id}-day`}>
            {t("day")}
          </label>
          <Input
            id={`${id}-day`}
            type="date"
            autoComplete="off"
            ref={dayField}
            defaultValue=""
            onChange={(e) => setArrival(e.target.value)}
          />
        </div>
        <div className={field}>
          <label className={label} htmlFor={`${id}-time`}>
            {t("time")}{" "}
            <span className="font-normal text-muted-foreground">
              {t("optional")}
            </span>
          </label>
          <Input
            id={`${id}-time`}
            type="time"
            autoComplete="off"
            ref={timeField}
            defaultValue=""
            onChange={(e) => setTime(e.target.value)}
          />
        </div>
        <div className={`${field} min-[380px]:col-span-full`}>
          <label className={label} htmlFor={`${id}-housing`}>
            {t("housing")}
          </label>
          <Input
            id={`${id}-housing`}
            type="date"
            autoComplete="off"
            aria-describedby={housingStart ? `${id}-help` : undefined}
            ref={housingField}
            defaultValue={housingStart ?? ""}
            onChange={(e) => setHousing(e.target.value)}
          />
          {housingStart ? (
            <p id={`${id}-help`} className="text-sm text-muted-foreground">
              {t("housingHelp")}
            </p>
          ) : null}
        </div>
      </div>
      <div role="status" className="mt-4 flex flex-col gap-2 text-sm">
        {!ready ? (
          <p className="text-muted-foreground">
            {t(isDay(housing) ? "emptyDay" : "empty")}
          </p>
        ) : nights.length ? (
          <div className="rounded-md border border-status-conditional-border bg-status-conditional-bg px-3.5 py-3 text-status-conditional">
            <p className="text-base font-semibold">
              {nights.length > 60
                ? t("many")
                : t("nights", { count: nights.length })}
            </p>
            {nights.length <= 7 ? (
              <p className="mt-0.5">
                {t("nightList", {
                  count: nights.length,
                  list: and.format(nights.map(day)),
                })}
              </p>
            ) : null}
          </div>
        ) : withoutKeys(warnings) ? (
          <p className="rounded-md border border-status-conditional-border bg-status-conditional-bg px-3.5 py-3 text-base font-semibold text-status-conditional">
            {t("noKeys")}
          </p>
        ) : (
          <p className="rounded-md bg-accent-soft px-3.5 py-3 text-base font-semibold">
            {t("none")}
          </p>
        )}
        {warnings.map((warning) => (
          <p
            key={warning.kind}
            className="border-l-2 border-art pl-3 text-pretty"
          >
            {t(warning.kind, {
              activity: activity ? fullDay(activity) : "",
              open: "open" in warning ? hour(warning.open) : "",
              close: "close" in warning ? hour(warning.close) : "",
            })}
          </p>
        ))}
        {dated.length ? (
          <div className="mt-1">
            <p className="font-semibold">{t("due")}</p>
            <ul className="mt-1 divide-y border-y">
              {dated.map((d) => (
                <li key={d.id} className="py-2">
                  {d.title},{" "}
                  <strong className="font-semibold">
                    {t("dueUntil", {
                      date: fullDay(d.on),
                    })}
                  </strong>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {all.length ? (
        <>
          <Button
            type="button"
            className="mt-4 w-full whitespace-normal"
            onClick={download}
          >
            {t("download")}
          </Button>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("downloadNote", { count: all.length })}
          </p>
        </>
      ) : null}
    </section>
  );
}
