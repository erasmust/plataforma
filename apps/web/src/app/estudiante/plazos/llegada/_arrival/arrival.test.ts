import { containsForbiddenAcademicTerm } from "@ea/engine";
import { describe, expect, it } from "vitest";
import {
  arrivalWindow,
  bookingToday,
  chooseSemester,
  formalityGroups,
  housingDates,
  keyDates,
  matchDestination,
  nextDay,
  sourcesToReread,
} from "./arrival";
import {
  type ArrivalData,
  arrivalData,
  arrivalDataProblems,
  type Destination,
  type Milestone,
} from "./arrival-data";
import { calendarFile } from "./calendar-file";
import {
  addMonths,
  deskHours,
  dueDay,
  isDay,
  keysBefore,
  nightsWithoutHousing,
  tripWarnings,
  withoutKeys,
} from "./trip";

const TODAY = "2026-12-29";
/** The desk as the page gives it: with the last day its hours hold. */
const known = (destination: Destination, until: string) =>
  destination.housing.desk ? { ...destination.housing.desk, until } : null;
const place = (id: string): Destination => {
  const found = arrivalData.destinations.find((d) => d.id === id);
  if (!found) throw new Error(id);
  return found;
};
const bergen = place("bergen-uib");
const krakow = place("krakow-agh");
const copy = () => structuredClone(arrivalData) as ArrivalData;

const windowOf = (
  destination: Destination,
  year: string,
  period: "S1" | "S2",
  today = TODAY,
  data = arrivalData,
) =>
  arrivalWindow({
    choice: chooseSemester(destination, year, period),
    data,
    contract: housingDates(data, destination, year, period, today).contract,
    today,
  });

describe("M6-35 · arrival data", () => {
  it("only holds facts with a literal quote, a source, a scope and a review day", () => {
    expect(arrivalDataProblems(arrivalData)).toEqual([]);
  });

  it("refuses a fact without a quote, without a source or with an invented day", () => {
    const data = copy();
    const [first] = data.destinations;
    if (!first) throw new Error("no destination");
    const [a, b] = first.housing.about;
    if (a) a.quote = " ";
    if (b) b.source = "someone";
    const milestone = first.semesters[1]?.milestones[1];
    if (milestone) milestone.from = "2027-02-30";
    expect(arrivalDataProblems(data)).toEqual([
      "destinations[0].semesters[1].milestones[1]: not a day",
      "destinations[0].semesters[1].milestones[1]: ends before it starts",
      "destinations[0].housing.about[0].quote: empty text",
      "destinations[0].housing.about[1]: unknown source someone",
    ]);
  });

  it("refuses to call something mandatory or optional without the words of the source", () => {
    const data = copy();
    const welcome = data.destinations[0]?.semesters[1]?.milestones[1];
    if (!welcome) throw new Error("no welcome");
    delete welcome.attendanceFact;
    expect(arrivalDataProblems(data)).toEqual([
      "destinations[0].semesters[1].milestones[1]: attendance without a quote",
    ]);
  });

  it("takes a new destination as data only", () => {
    const data = copy();
    const other = structuredClone(krakow);
    other.id = "graz-tu";
    other.match = { erasmusCodes: ["A GRAZ02"], hosts: ["tugraz.at"] };
    data.destinations.push(other);
    expect(arrivalDataProblems(data)).toEqual([]);
    expect(
      matchDestination(data, { erasmusCode: "a  graz02", website: null })?.id,
    ).toBe("graz-tu");
  });

  it("never states an academic status nor calls an advert safe", () => {
    const texts: string[] = [];
    const walk = (value: unknown, key = "") => {
      if (typeof value === "string") {
        if (key !== "quote" && key !== "url") texts.push(value);
      } else if (value && typeof value === "object")
        for (const [k, v] of Object.entries(value))
          walk(v, Array.isArray(value) ? key : k);
    };
    walk(arrivalData);
    expect(texts.length).toBeGreaterThan(200);
    expect(texts.filter((t) => containsForbiddenAcademicTerm(t))).toEqual([]);
    expect(
      texts.filter((t) => /\b(es|son) (de fiar|segur[oa]s?)\b/i.test(t)),
    ).toEqual([]);
  });
});

describe("M6-35 · destination and semester", () => {
  it("finds the destination by its Erasmus code before its site", () => {
    const find = (erasmusCode: string | null, website: string | null) =>
      matchDestination(arrivalData, { erasmusCode, website })?.id ?? null;
    expect(find("N BERGEN01", null)).toBe("bergen-uib");
    expect(find(null, "https://www.international.agh.edu.pl/")).toBe(
      "krakow-agh",
    );
    // Another faculty of the same domain with its own code is not this one.
    expect(find("PL KRAKOW01", "https://agh.edu.pl")).toBeNull();
    expect(find(null, "https://notuib.no")).toBeNull();
    expect(find(null, "not an address")).toBeNull();
  });

  it("keeps last year's dates as a reference when the course is not published", () => {
    expect(chooseSemester(bergen, "2027-28", "S1")).toMatchObject({
      state: "reference",
      semester: { academicYear: "2026-27" },
    });
    expect(windowOf(bergen, "2027-28", "S1")).toEqual({ state: "unknown" });
    expect(chooseSemester(krakow, "2026-27", "S2").state).toBe("published");
    expect(chooseSemester(bergen, "2025-26", "S1")).toEqual({ state: "none" });
  });
});

describe("M6-35 · the start of the semester is not the first obligation", () => {
  const dates = (d: Destination, year: string, period: "S1" | "S2") => {
    const choice = chooseSemester(d, year, period);
    if (choice.state === "none") throw new Error("no semester");
    return keyDates(choice.semester);
  };

  it("keeps the three dates of Bergen apart, each with its own source", () => {
    const { officialStart, firstActivity, firstMandatory } = dates(
      bergen,
      "2026-27",
      "S2",
    );
    expect(officialStart).toMatchObject({ from: null, source: "uib-dates" });
    expect(firstActivity).toMatchObject({
      from: "2027-01-06",
      attendance: "optional",
      source: "uib-welcome-2027",
    });
    // The welcome is not mandatory and nobody says what is.
    expect(firstMandatory).toBeNull();
  });

  it("only calls mandatory what a source calls mandatory", () => {
    const { officialStart, firstActivity, firstMandatory } = dates(
      krakow,
      "2026-27",
      "S2",
    );
    expect(officialStart?.from).toBe("2027-03-01");
    expect(firstActivity).toMatchObject({ kind: "lectures" });
    expect(firstMandatory).toBeNull();

    // The same semester, once a source says that its orientation is an obligation.
    const base = chooseSemester(krakow, "2026-27", "S2");
    if (base.state !== "published") throw new Error("no semester");
    const semester = structuredClone(base.semester);
    const welcome = semester.milestones.find((m) => m.kind === "welcome");
    if (!welcome) throw new Error("no welcome");
    Object.assign(welcome, {
      from: "2027-02-22",
      attendance: "mandatory",
      attendanceFact: {
        text: "Es obligatoria.",
        quote: "is compulsory",
        source: "agh-before",
      },
    });
    const after = keyDates(semester);
    expect(after.officialStart?.from).toBe("2027-03-01");
    expect(after.firstMandatory?.from).toBe("2027-02-22");
  });
});

describe("M6-35 · arrival window", () => {
  it("goes from the first day of the contract to the eve of the first activity", () => {
    expect(windowOf(bergen, "2026-27", "S2")).toEqual({
      state: "window",
      earliest: "2027-01-01",
      latest: "2027-01-05",
      activity: "2027-01-06",
      undatedWelcome: false,
      housingExpired: false,
    });
  });

  it("warns of a welcome without days, which may come before the lectures", () => {
    expect(windowOf(krakow, "2026-27", "S2")).toEqual({
      state: "window",
      earliest: null,
      latest: "2027-02-28",
      activity: "2027-03-01",
      undatedWelcome: true,
      housingExpired: false,
    });
  });

  it("gives no window from expired sources", () => {
    const data = copy();
    const source = data.sources["agh-calendar"];
    if (!source) throw new Error("no source");
    source.reviewBy = "2026-12-30";
    expect(windowOf(krakow, "2026-27", "S2", "2026-12-30", data).state).toBe(
      "window",
    );
    expect(windowOf(krakow, "2026-27", "S2", "2026-12-31", data)).toEqual({
      state: "expired",
    });
  });

  it("says that the semester has begun instead of a window in the past", () => {
    expect(windowOf(bergen, "2026-27", "S2", "2027-01-06")).toEqual({
      state: "past",
      activity: "2027-01-06",
    });
    // Nor when the page of the welcome has expired: that day it already was.
    expect(windowOf(bergen, "2026-27", "S2", "2027-02-02").state).toBe("past");
  });

  it("detects a room that starts after the first activity", () => {
    const base = bergen.semesters[1];
    const welcome = base?.milestones.find((m) => m.kind === "welcome");
    if (!base || !welcome) throw new Error("no welcome");
    const monday: Milestone = { ...welcome, from: "2027-02-08", time: "09:00" };
    delete monday.to;
    expect(
      arrivalWindow({
        choice: {
          state: "published",
          semester: { ...base, milestones: [monday] },
        },
        data: arrivalData,
        contract: { from: "2027-02-09", expired: false },
        today: TODAY,
      }),
    ).toEqual({
      state: "gap",
      housing: "2027-02-09",
      latest: "2027-02-07",
      activity: "2027-02-08",
    });
  });
});

describe("M6-35 · nights without a room", () => {
  // 5 February 2027 is a Friday; the welcome is on Monday 8 at 9:00.
  const trip = { day: "2027-02-05", time: "23:30", housing: "2027-02-09" };

  it("finds the four nights between a Friday flight and a Tuesday room", () => {
    expect(nightsWithoutHousing(trip)).toEqual([
      "2027-02-05",
      "2027-02-06",
      "2027-02-07",
      "2027-02-08",
    ]);
    expect(tripWarnings(trip, "2027-02-08", () => null)).toEqual([
      { kind: "housingAfterActivity" },
    ]);
  });

  it("counts the running night when landing before dawn", () => {
    expect(nightsWithoutHousing({ ...trip, time: "02:00" })).toHaveLength(5);
    expect(nightsWithoutHousing({ ...trip, time: "06:00" })).toHaveLength(4);
    expect(nightsWithoutHousing({ ...trip, time: null })).toHaveLength(4);
  });

  it("has no gap once the room is yours, but looks at when keys are given", () => {
    const late = { day: "2027-02-13", time: "23:30", housing: "2027-02-07" };
    expect(nightsWithoutHousing(late)).toEqual([]);
    const hours = { open: "09:00", close: "20:00" };
    expect(tripWarnings(late, "2027-02-08", () => hours)).toEqual([
      { kind: "arrivalAfterActivity" },
      { kind: "keysOutside", ...hours },
    ]);
  });

  it("takes the hours of the key desk from the source, holidays included", () => {
    const desk = known(bergen, "2027-01-31");
    const keys = (day: string, time: string, from = desk) =>
      tripWarnings({ day, time, housing: "2026-12-20" }, null, (on) =>
        deskHours(from, on),
      );
    // New Year's Day closes at 19:30, before any usual hour.
    expect(keys("2027-01-01", "19:45")).toEqual([
      { kind: "keysOutside", open: "09:00", close: "19:30" },
    ]);
    expect(keys("2027-01-01", "15:10")).toEqual([
      { kind: "keysHours", open: "09:00", close: "19:30" },
    ]);
    // Monday 4 is an ordinary day again; Saturday and Sunday have their own.
    expect(keys("2027-01-04", "21:30")).toMatchObject([{ kind: "keysHours" }]);
    expect(keys("2027-01-09", "08:30")).toMatchObject([{ open: "09:00" }]);
    expect(keys("2027-01-10", "20:00")).toMatchObject([
      { kind: "keysOutside" },
    ]);
    expect(keys("2026-12-25", "12:00")).toEqual([{ kind: "keysClosed" }]);
    // A closed desk matters before the hour is known.
    expect(
      tripWarnings(
        { day: "2026-12-25", time: null, housing: "2026-12-20" },
        null,
        (on) => deskHours(desk, on),
      ),
    ).toEqual([{ kind: "keysClosed" }]);
    // The hours were read for this winter: they say nothing of August.
    expect(keys("2027-08-02", "12:00")).toEqual([{ kind: "keysUnknown" }]);
    // No source, no hour of our own.
    expect(keys("2027-01-01", "12:00", null)).toEqual([
      { kind: "keysUnknown" },
    ]);
  });

  it("needs both days", () => {
    expect(nightsWithoutHousing({ ...trip, housing: "" })).toEqual([]);
    expect(nightsWithoutHousing({ ...trip, day: "2027-02-31" })).toEqual([]);
    expect(isDay("2027-02-31")).toBe(false);
  });

  it("does not call solved a night whose keys nobody hands over", () => {
    const at = (day: string, time: string | null) =>
      withoutKeys(
        tripWarnings({ day, time, housing: "2026-12-20" }, null, (on) =>
          deskHours(known(bergen, "2027-01-31"), on),
        ),
      );
    expect(at("2026-12-25", null)).toBe(true);
    expect(at("2027-01-01", "19:45")).toBe(true);
    expect(at("2027-01-01", "12:00")).toBe(false);
  });

  it("looks for the last day with keys when the eve falls on a Sunday", () => {
    // 28 February 2027 is a Sunday; the desk of the AGH opens on working days.
    const desk = known(krakow, "2027-06-30");
    expect(deskHours(desk, "2027-02-28")).toBe("closed");
    expect(keysBefore(desk, "2027-02-28", null)).toEqual({ day: "2027-02-26" });
    expect(keysBefore(desk, "2027-02-28", "2027-02-27")).toEqual({ day: null });
    expect(keysBefore(desk, "2027-02-26", null)).toBeNull();
    expect(keysBefore(null, "2027-02-28", null)).toBeNull();
    // In September each day has its own hours, and Saturday 26 has none.
    expect(deskHours(desk, "2026-09-26")).toBe("closed");
    expect(deskHours(desk, "2026-09-27")).toMatchObject({ open: "12:00" });
    expect(deskHours(desk, "2026-09-10")).toBeNull();
  });

  it("dates each formality from the arrival", () => {
    expect(dueDay("2027-02-05", { days: 30 })).toBe("2027-03-07");
    expect(dueDay("2027-02-05", { months: 3 })).toBe("2027-05-05");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
  });
});

describe("M6-35 · what booking today would mean", () => {
  const today = (day: string, period: "S1" | "S2" = "S1") => {
    const dates = housingDates(arrivalData, bergen, "2027-28", period, day);
    return bookingToday(dates);
  };

  it("follows the cited deadlines of the residence", () => {
    expect(today("2026-12-29")).toEqual({
      kind: "notYet",
      opens: "2027-04-01",
    });
    expect(today("2027-04-01")).toMatchObject({
      kind: "conditional",
      until: "2027-06-24",
      expired: false,
      before: { source: "uib-housing" },
    });
  });

  it("keeps the last day to cancel once its source has expired, and says so", () => {
    for (const day of ["2027-05-02", "2027-06-16", "2027-06-24"])
      expect(today(day), day).toMatchObject({
        kind: "conditional",
        until: "2027-06-24",
        expired: true,
      });
    expect(today("2027-06-25")).toMatchObject({ kind: "bound" });
  });

  it("does not give a whole course the end of the autumn contract", () => {
    const after = (wholeCourse: boolean) =>
      housingDates(arrivalData, bergen, "2027-28", "S1", TODAY, wholeCourse)
        .cancellation?.after.text;
    expect(after(false)).toContain("31 de diciembre");
    expect(after(true)).toContain("al menos cinco meses");
    expect(after(true)).not.toContain("diciembre");
  });

  it("asks who is not admitted to cancel in time too", () => {
    const [, refused] = bergen.housing.commitments;
    expect(refused?.text).toContain("24 de junio");
    expect(refused?.text).toContain("30 de noviembre");
    expect(refused?.text).toContain("debes el alquiler");
  });

  it("warns that there is no way back after the last day to cancel", () => {
    const dates = housingDates(arrivalData, bergen, "2026-27", "S2", TODAY);
    expect(dates.apply?.state).toBe("closed");
    expect(bookingToday(dates)).toMatchObject({
      kind: "bound",
      since: "2026-11-30",
    });
  });

  it("never moves the dates of one course to another", () => {
    const of = (year: string) =>
      housingDates(arrivalData, krakow, year, "S1", "2026-06-01");
    expect(of("2026-27")).toMatchObject({
      apply: { from: "2026-05-31", to: "2026-09-16", state: "open" },
      confirm: { to: "2026-09-09" },
      contract: { from: "2026-09-24" },
      reference: null,
    });
    expect(of("2027-28")).toMatchObject({
      apply: null,
      confirm: null,
      contract: null,
      reference: { academicYear: "2026-27", to: "2026-09-16" },
    });
    expect(bookingToday(of("2027-28"))).toEqual({ kind: "unknown" });
  });
});

describe("M6-35 · the nearest day", () => {
  const next = (
    destination: Destination,
    year: string,
    period: "S1" | "S2",
    today: string,
  ) => {
    const choice = chooseSemester(destination, year, period);
    const found = nextDay({
      semesters: choice.state === "published" ? [choice.semester] : [],
      data: arrivalData,
      housing: housingDates(arrivalData, destination, year, period, today),
      today,
    });
    return found && found !== "expired"
      ? [found.kind, found.day, found.yearless]
      : found;
  };

  it("goes from asking for a room to the enrolment as the days pass", () => {
    const spring = (today: string) => next(bergen, "2026-27", "S2", today);
    expect(spring("2026-09-20")).toEqual(["opens", "2026-10-01", true]);
    expect(spring("2026-10-15")).toEqual(["closes", "2026-11-01", true]);
    expect(spring("2026-11-02")).toEqual(["cancel", "2026-11-30", true]);
    expect(spring(TODAY)).toEqual(["enrolment", "2027-02-01", false]);
    expect(spring("2027-02-02")).toBeNull();
  });

  it("never takes a day from another course", () => {
    expect(next(bergen, "2027-28", "S1", TODAY)).toEqual([
      "opens",
      "2027-04-01",
      true,
    ]);
    expect(next(krakow, "2027-28", "S1", TODAY)).toBeNull();
  });

  it("tells a day that has expired from one that nobody published", () => {
    expect(next(bergen, "2027-28", "S1", "2027-06-16")).toBe("expired");
  });
});

describe("M6-35 · sources to read again", () => {
  it("lists each source from the day after its last one, with its address", () => {
    expect(sourcesToReread(arrivalData, "2027-01-31")).toEqual([]);
    expect(sourcesToReread(arrivalData, "2027-02-01")).toEqual([
      "- sammen-hours: vale hasta el 2027-01-31. Sammen, organización de bienestar estudiantil, https://sammen.no/en/aapningstider",
    ]);
    expect(sourcesToReread(arrivalData, "2027-02-02")).toHaveLength(2);
    expect(sourcesToReread(arrivalData, "2028-01-01")).toHaveLength(
      Object.keys(arrivalData.sources).length,
    );
  });

  it("reads the residence again before its deadlines of May and June", () => {
    for (const key of ["uib-housing", "sammen-guarantee", "sammen-moving-in"])
      expect(arrivalData.sources[key]?.reviewBy, key).toBe("2027-05-01");
  });
});

describe("M6-35 · portals and formalities", () => {
  it("puts each formality in one group, by the stay of the profile", () => {
    for (const country of Object.values(arrivalData.countries))
      for (const planned of [1, 2, null] as const) {
        const groups = formalityGroups(country, planned);
        const all = Object.values(groups).flat();
        expect(all).toHaveLength(country.formalities.length);
        expect(new Set(all)).toEqual(new Set(country.formalities));
        // The need of a visa is never hidden among the other cases.
        expect(groups.nonEu.some((f) => f.topic === "visa")).toBe(true);
      }
    const norway = arrivalData.countries.NO;
    if (!norway) throw new Error("no country");
    const stays = (planned: 1 | 2 | null) => {
      const { yours, longer, shorter } = formalityGroups(norway, planned);
      return [yours, longer, shorter].map((g) => g.map((f) => f.semesters));
    };
    expect(stays(1)).toEqual([[1, undefined, undefined], [2, 2, 3], []]);
    expect(stays(2)).toEqual([[2, 2, undefined, undefined], [3], [1]]);
    expect(stays(null)).toEqual([[1, 2, 2, undefined, 3, undefined], [], []]);
  });

  it("covers both nationality cases of every country, or says what is missing", () => {
    for (const [code, country] of Object.entries(arrivalData.countries)) {
      const audiences = country.formalities.map((f) => f.audience);
      expect(audiences, code).toContain("eu");
      expect(audiences, code).toContain("nonEu");
    }
    const stays = arrivalData.countries.NO?.formalities
      .filter((f) => f.audience === "eu" && f.topic === "registration")
      .map((f) => f.semesters);
    expect(stays).toEqual([1, 2, 2, undefined]);
  });
});

describe("M6-35 · calendar file", () => {
  const file = calendarFile(
    [
      {
        id: "a-1",
        from: "2027-02-28",
        title: "Llega como tarde, hoy; Brno",
        description: `Cita: «${"ñ".repeat(60)}»\nFuente`,
        url: "https://www.vut.cz/",
      },
      {
        id: "a-2",
        from: "2027-09-13",
        to: "2027-09-17",
        title: "B",
        description: "C",
      },
    ],
    new Date("2026-12-29T10:00:00.123Z"),
  );

  it("writes whole days whose end is the day after", () => {
    expect(file).toContain(
      "DTSTART;VALUE=DATE:20270228\r\nDTEND;VALUE=DATE:20270301",
    );
    expect(file).toContain(
      "DTSTART;VALUE=DATE:20270913\r\nDTEND;VALUE=DATE:20270918",
    );
    expect(file).toContain("DTSTAMP:20261229T100000Z\r\nSEQUENCE:");
    expect(file.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("escapes separators and folds at 75 bytes without breaking a letter", () => {
    expect(file).toContain("SUMMARY:Llega como tarde\\, hoy\\; Brno");
    const encoder = new TextEncoder();
    for (const line of file.split("\r\n"))
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    expect(file.replaceAll("\r\n ", "")).toContain(
      `DESCRIPTION:Cita: «${"ñ".repeat(60)}»\\nFuente`,
    );
  });
});
