import raw from "./arrival-data.json";

/**
 * What is known about arriving at each destination. Everything lives in
 * `arrival-data.json`: a new destination is a new entry there, with no code.
 * `parseArrivalData` refuses anything without a literal quote and a source.
 */
export type ArrivalPeriod = "S1" | "S2";

export type Source = {
  url: string;
  publisher: string;
  title: string;
  /** Who and what it speaks of, in Spanish. */
  scope: string;
  checkedAt: string;
  /** After this day it no longer proves anything until someone reads it again. */
  reviewBy: string;
};

export type Fact = {
  text: string;
  quote: string;
  /** Other passages of the same page, when one does not hold the whole text. */
  more?: string[];
  source: string;
};

export type MilestoneKind =
  | "officialStart"
  | "welcome"
  | "facultyMeeting"
  | "enrolment"
  | "lectures"
  | "exams"
  | "officialEnd";

export type Milestone = Fact & {
  kind: MilestoneKind;
  /** Null when the source gives no day: it is said, never guessed. */
  from: string | null;
  to?: string;
  time?: string;
  /** Only the source can say that something is mandatory or optional. */
  attendance?: "mandatory" | "optional" | "unknown";
  attendanceFact?: Fact;
};

export type Semester = {
  academicYear: string;
  period: ArrivalPeriod;
  milestones: Milestone[];
};

/** A day the source repeats every year. `year`: 0 the first of the course, 1 the second. */
export type YearlyDay = { day: string; year: 0 | 1 };

/** A period of the residence, of every course or only of the one it names. */
type HousingTerm = { period: ArrivalPeriod; academicYear?: string };

export type HousingWindow = Fact &
  HousingTerm & {
    /** Asking for a room, or saying afterwards that you will take it. */
    kind: "apply" | "confirm";
    open: YearlyDay;
    close: YearlyDay;
  };
export type HousingContract = Fact &
  HousingTerm & {
    start: YearlyDay;
  };
export type HousingCancellation = HousingTerm & {
  by: YearlyDay;
  /** Who can cancel in time, and how: every page that says a part of it. */
  before: Fact;
  steps: Fact[];
  after: Fact;
  /** For a whole course, when its contract is not the one of the term. */
  afterWholeYear?: Fact;
};

/**
 * When keys are handed over, as a source that `arrival` also quotes gives it:
 * `days` go from 1, Monday, to 7. A day without hours has no known hand-over.
 */
export type KeyDesk = {
  source: string;
  /** First day of the weekly hours; before it, only the days of `except`. */
  since?: string;
  hours: { days: number[]; open: string; close: string }[];
  except: ({ from: string; to: string } & (
    | { open: string; close: string }
    | { closed: true }
  ))[];
};

/** With a period, only for who arrives then. */
type PeriodFact = Fact & { period?: ArrivalPeriod };

export type Housing = {
  name: string;
  url: string;
  about: Fact[];
  windows: HousingWindow[];
  contracts: HousingContract[];
  cancellation: HousingCancellation[];
  commitments: PeriodFact[];
  arrival: PeriodFact[];
  desk?: KeyDesk;
  missing: string[];
};

export type Portal = {
  name: string;
  url: string;
  /** The university that lists it: we do not choose portals. */
  listed: Fact;
  /** Null: what it charges could not be checked. */
  cost: Fact | null;
};

export type Channel = Fact & {
  kind: "esn" | "welcome";
  name: string;
  url: string;
};

export type Formality = Fact & {
  topic: "registration" | "idNumber" | "visa";
  audience: "eu" | "nonEu" | "any";
  stay: string;
  /** Only for a stay of one semester, of two, or longer than two (3). */
  semesters?: 1 | 2 | 3;
  due?: { days: number } | { months: number };
  /** Who gives that deadline, when the quote of the formality does not. */
  dueFact?: Fact;
};

export type Country = {
  formalities: Formality[];
  health: Fact[];
  missing: string[];
};

export type Destination = {
  id: string;
  city: string;
  country: string;
  match: { erasmusCodes: string[]; hosts: string[] };
  semesters: Semester[];
  missing: string[];
  housing: Housing;
  /** What the university calls obligatory without giving it a day. */
  mandatory?: Fact;
  portals: Portal[];
  community: Channel[];
};

export type ArrivalData = {
  sources: Record<string, Source>;
  common: {
    /** Where the European card and roaming rules below apply. */
    countries: string[];
    health: Fact[];
    phone: Fact[];
    fraud: Fact[];
  };
  countries: Record<string, Country>;
  destinations: Destination[];
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const YEARLY = /^\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function realDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** Every problem of the file, with where it is; empty when it can be shown. */
export function arrivalDataProblems(input: unknown): string[] {
  const problems: string[] = [];
  const data = input as ArrivalData;
  const sources = data?.sources ?? {};
  const used = new Set<string>();
  const fail = (where: string, what: string) =>
    problems.push(`${where}: ${what}`);
  const text = (where: string, value: unknown) => {
    if (typeof value !== "string" || !value.trim()) fail(where, "empty text");
  };
  const oneOf = (where: string, value: unknown, values: readonly unknown[]) => {
    if (!values.includes(value)) fail(where, `unexpected ${String(value)}`);
  };
  const https = (where: string, value: unknown) => {
    if (typeof value !== "string" || !URL.canParse(value))
      return fail(where, "not an address");
    if (new URL(value).protocol !== "https:") fail(where, "not https");
  };
  const list = <T>(
    where: string,
    value: readonly T[] | undefined,
    each: (item: T, where: string) => void,
  ) => {
    if (!Array.isArray(value)) return fail(where, "not a list");
    value.forEach((item, i) => {
      each(item, `${where}[${i}]`);
    });
  };
  const fact = (value: Fact, where: string) => {
    text(`${where}.text`, value?.text);
    text(`${where}.quote`, value?.quote);
    value?.more?.forEach((quote, i) => {
      text(`${where}.more[${i}]`, quote);
    });
    if (!Object.hasOwn(sources, value?.source ?? ""))
      fail(where, `unknown source ${value?.source}`);
    else used.add(value.source);
  };
  const yearly = (value: YearlyDay, where: string) => {
    if (!YEARLY.test(value?.day ?? "") || !realDay(`2028-${value.day}`))
      fail(where, "not a day of the year");
    oneOf(`${where}.year`, value?.year, [0, 1]);
  };
  const period = (value: unknown, where: string) =>
    oneOf(`${where}.period`, value, ["S1", "S2"]);
  const course = (value: unknown, where: string) => {
    if (!/^\d{4}-\d{2}$/.test(String(value))) fail(where, "not a course");
  };
  const term = (value: HousingTerm, where: string) => {
    period(value.period, where);
    if (value.academicYear !== undefined) course(value.academicYear, where);
  };
  const country = (value: string, where: string) => {
    if (!/^[A-Z]{2}$/.test(value)) fail(where, "not a country code");
  };

  for (const [key, source] of Object.entries(sources)) {
    const where = `sources.${key}`;
    https(`${where}.url`, source.url);
    text(`${where}.publisher`, source.publisher);
    text(`${where}.title`, source.title);
    text(`${where}.scope`, source.scope);
    if (!realDay(source.checkedAt)) fail(where, "no day of reading");
    if (!realDay(source.reviewBy)) fail(where, "no day of review");
    if (source.reviewBy <= source.checkedAt)
      fail(where, "expires before it was read");
  }

  list("common.countries", data?.common?.countries, country);
  list("common.health", data?.common?.health, fact);
  list("common.phone", data?.common?.phone, fact);
  list("common.fraud", data?.common?.fraud, fact);

  for (const [code, entry] of Object.entries(data?.countries ?? {})) {
    const where = `countries.${code}`;
    country(code, where);
    list(`${where}.formalities`, entry.formalities, (f, at) => {
      fact(f, at);
      text(`${at}.stay`, f.stay);
      oneOf(`${at}.topic`, f.topic, ["registration", "idNumber", "visa"]);
      oneOf(`${at}.audience`, f.audience, ["eu", "nonEu", "any"]);
      if (f.semesters !== undefined)
        oneOf(`${at}.semesters`, f.semesters, [1, 2, 3]);
      if (f.due) {
        const amount = "days" in f.due ? f.due.days : f.due.months;
        if (!Number.isInteger(amount) || amount < 1) fail(at, "wrong deadline");
        if (f.dueFact) fact(f.dueFact, `${at}.dueFact`);
        else if (!/month|day|mes|día/.test(f.quote))
          fail(at, "deadline without a quote");
      }
    });
    list(`${where}.health`, entry.health, fact);
    list(`${where}.missing`, entry.missing, (m, at) => text(at, m));
  }

  const ids = new Set<string>();
  const codes = new Set<string>();
  list("destinations", data?.destinations, (d, where) => {
    if (ids.has(d.id)) fail(where, "repeated id");
    ids.add(d.id);
    text(`${where}.city`, d.city);
    if (!Object.hasOwn(data.countries ?? {}, d.country))
      fail(where, `no country ${d.country}`);
    list(`${where}.match.erasmusCodes`, d.match?.erasmusCodes, (c, at) => {
      if (codes.has(erasmusCodeKey(c))) fail(at, "code of another destination");
      codes.add(erasmusCodeKey(c));
    });
    list(`${where}.match.hosts`, d.match?.hosts, (h, at) => {
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) fail(at, "not a host");
    });
    const seen = new Set<string>();
    list(`${where}.semesters`, d.semesters, (s, at) => {
      period(s.period, at);
      course(s.academicYear, at);
      const key = `${s.academicYear} ${s.period}`;
      if (seen.has(key)) fail(at, "repeated semester");
      seen.add(key);
      if (!s.milestones?.length) fail(at, "no dates");
      // The kind names the event in the student's calendar.
      if (new Set(s.milestones?.map((m) => m.kind)).size < s.milestones?.length)
        fail(at, "repeated kind of date");
      list(`${at}.milestones`, s.milestones, (m, on) => {
        fact(m, on);
        oneOf(`${on}.kind`, m.kind, [
          "officialStart",
          "welcome",
          "facultyMeeting",
          "enrolment",
          "lectures",
          "exams",
          "officialEnd",
        ]);
        if (m.from !== null && !realDay(m.from)) fail(on, "not a day");
        if (m.to && (!realDay(m.to) || !m.from || m.to < m.from))
          fail(on, "ends before it starts");
        if (m.time && !TIME.test(m.time)) fail(on, "not a time");
        if (m.kind === "welcome")
          oneOf(`${on}.attendance`, m.attendance, [
            "mandatory",
            "optional",
            "unknown",
          ]);
        if (m.attendanceFact) fact(m.attendanceFact, `${on}.attendanceFact`);
        else if (m.attendance === "mandatory" || m.attendance === "optional")
          fail(on, "attendance without a quote");
      });
    });
    list(`${where}.missing`, d.missing, (m, at) => text(at, m));
    const h = d.housing;
    const housing = `${where}.housing`;
    text(`${housing}.name`, h?.name);
    https(`${housing}.url`, h?.url);
    list(`${housing}.about`, h?.about, fact);
    list(`${housing}.windows`, h?.windows, (w, at) => {
      fact(w, at);
      term(w, at);
      oneOf(`${at}.kind`, w.kind, ["apply", "confirm"]);
      yearly(w.open, `${at}.open`);
      yearly(w.close, `${at}.close`);
    });
    list(`${housing}.contracts`, h?.contracts, (c, at) => {
      fact(c, at);
      term(c, at);
      yearly(c.start, `${at}.start`);
    });
    list(`${housing}.cancellation`, h?.cancellation, (c, at) => {
      term(c, at);
      yearly(c.by, `${at}.by`);
      fact(c.before, `${at}.before`);
      if (!c.steps?.length) fail(at, "cancellation without its steps");
      list(`${at}.steps`, c.steps, fact);
      fact(c.after, `${at}.after`);
      if (c.afterWholeYear) fact(c.afterWholeYear, `${at}.afterWholeYear`);
    });
    const ofPeriod = (f: PeriodFact, at: string) => {
      fact(f, at);
      if (f.period) period(f.period, at);
    };
    list(`${housing}.commitments`, h?.commitments, ofPeriod);
    list(`${housing}.arrival`, h?.arrival, ofPeriod);
    if (h?.desk) {
      const at = `${housing}.desk`;
      if (!h.arrival?.some((f) => f.source === h.desk?.source))
        fail(at, "hours that no fact quotes");
      if (h.desk.since !== undefined && !realDay(h.desk.since))
        fail(at, "not a day");
      const span = (v: { open: string; close: string }, on: string) => {
        if (!TIME.test(v.open) || !TIME.test(v.close) || v.close <= v.open)
          fail(on, "not opening hours");
      };
      list(`${at}.hours`, h.desk.hours, (v, on) => {
        span(v, on);
        if (v.days.some((day) => ![1, 2, 3, 4, 5, 6, 7].includes(day)))
          fail(on, "not a day of the week");
      });
      list(`${at}.except`, h.desk.except, (v, on) => {
        if (!realDay(v.from) || !realDay(v.to) || v.to < v.from)
          fail(on, "not a period");
        if (!("closed" in v)) span(v, on);
      });
    }
    list(`${housing}.missing`, h?.missing, (m, at) => text(at, m));
    list(`${where}.portals`, d.portals, (p, at) => {
      text(`${at}.name`, p.name);
      https(`${at}.url`, p.url);
      fact(p.listed, `${at}.listed`);
      if (p.cost) fact(p.cost, `${at}.cost`);
    });
    if (d.mandatory) fact(d.mandatory, `${where}.mandatory`);
    list(`${where}.community`, d.community, (c, at) => {
      fact(c, at);
      text(`${at}.name`, c.name);
      https(`${at}.url`, c.url);
      oneOf(`${at}.kind`, c.kind, ["esn", "welcome"]);
    });
  });
  for (const key of Object.keys(sources))
    if (!used.has(key)) fail(`sources.${key}`, "nothing cites it");
  return problems;
}

export function parseArrivalData(input: unknown): ArrivalData {
  const problems = arrivalDataProblems(input);
  if (problems.length)
    throw new Error(`Arrival data cannot be shown:\n${problems.join("\n")}`);
  return input as ArrivalData;
}

/** «N  BERGEN01» and «n bergen01» are the same code. */
export const erasmusCodeKey = (code: string) =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const arrivalData = parseArrivalData(raw);
