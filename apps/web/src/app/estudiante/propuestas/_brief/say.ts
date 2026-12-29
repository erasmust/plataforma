import type { useTranslations } from "next-intl";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import type { GuideRef } from "./edition-change";
import {
  type Amount,
  type Brief,
  type BriefCourse,
  type BriefPoint,
  type BriefRow,
  isQuestion,
} from "./model";
import type { MessageDraft, Question } from "./questions";

/**
 * The words of the brief and of the messages (M6-34). The decision always goes
 * in the first sentence and its quote below, so nobody has to look for it.
 */

export type BriefCopy = ReturnType<typeof useTranslations<"StudentBrief">>;
export type Lang = "es" | "en";
type Edition = Extract<BriefPoint, { kind: "edicion" }>;

/** Long quotes are cut at a word, and the cut is shown. */
export function shortQuote(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).trimEnd()} […]`;
}

const DATE = {
  es: { day: "numeric", month: "short", year: "numeric" },
  en: { day: "numeric", month: "short", year: "numeric" },
} as const;

export function speaker(t: BriefCopy, lang: Lang) {
  const locale = lang === "es" ? "es-ES" : "en-GB";
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: "Europe/Madrid",
    ...DATE[lang],
  });
  const number = (value: string) => {
    const spanish = formatCredits(value);
    return lang === "es" ? spanish : spanish.replace(",", ".");
  };
  const amount = (a: Amount) => `${number(a.value)} ${a.system}`;
  const year = (value: string | null) =>
    value ? formatAcademicYear(value) : t(`${lang}_noYear`);
  const day = (value: string | null) =>
    value ? date.format(new Date(value)) : null;
  /** «Algorithms (INF234, 10 ECTS)» */
  const course = (c: BriefCourse) =>
    `${c.title} (${c.code}, ${amount(c.credits)})`;
  const courses = (items: readonly BriefCourse[]) =>
    list.format(items.map(course));

  const value = (kind: string, of: string | Amount) =>
    typeof of !== "string"
      ? amount(of)
      : kind === "semestre"
        ? t(`${lang}_period`, { value: of })
        : kind === "practicas"
          ? number(of)
          : of;
  const difference = (d: Edition) =>
    list.format(
      d.change.differences.map((x) =>
        t(`${lang}_difference`, {
          kind: x.kind,
          from: value(x.kind, x.from),
          to: value(x.kind, x.to),
        }),
      ),
    );
  /** «2025/26», with the day it was read when both are of the same year. */
  const guideName = (ref: GuideRef, other: GuideRef) =>
    ref.year === other.year && ref.readOn
      ? t(`${lang}_guideReadOn`, {
          year: year(ref.year),
          date: day(ref.readOn) ?? "",
        })
      : year(ref.year);

  /** What is known about one open point, without its quote. */
  function point(
    p: BriefPoint,
    row: Pick<BriefRow, "originCredits" | "destinationCredits">,
    stay: string,
  ): string {
    switch (p.kind) {
      case "estado":
        return t(`${lang}_pointStatus`, { value: p.status });
      case "norma": {
        const known =
          p.type === "block_credits" &&
          row.originCredits &&
          row.destinationCredits
            ? t(`${lang}_pointCredits`, {
                origin: amount(row.originCredits),
                destination: amount(row.destinationCredits),
              })
            : t(`${lang}_pointRule`, { type: p.type, stay });
        return `${known} ${t(`${lang}_verdict`, {
          value: p.source ? p.verdict : "sin_norma",
        })}`;
      }
      case "nota":
        return t(`${lang}_pointNote`, { text: p.text });
      case "duda":
        return p.text;
      case "sin_semestre":
        return p.says
          ? t(`${lang}_pointSemesterSays`, {
              course: p.course.title,
              text: shortQuote(p.says),
            })
          : t(`${lang}_pointSemester`, { course: p.course.title });
      case "sin_idioma":
        return t(`${lang}_pointLanguage`, { course: p.course.title });
      case "sin_guia":
        return t(`${lang}_pointGuide`, { course: p.course.title });
      case "edicion":
        return t(`${lang}_pointEdition`, {
          course: p.course.title,
          older: guideName(p.change.older, p.change.newer),
          newer: guideName(p.change.newer, p.change.older),
          differences: difference(p),
        });
    }
  }

  /** Which of the two guides counts, with the credits when they change. */
  function editionLead(p: Edition, stay: string | null): string {
    const { older, newer, differences } = p.change;
    const credits = differences.find((d) => d.kind === "creditos");
    return credits
      ? t(`${lang}_leadEditionCredits`, {
          course: `${p.course.title} (${p.course.code})`,
          year: year(stay),
          from: amount(credits.from),
          older: guideName(older, newer),
          to: amount(credits.to),
          newer: guideName(newer, older),
        })
      : t(`${lang}_leadEdition`, {
          course: `${p.course.title} (${p.course.code})`,
          year: year(stay),
          older: guideName(older, newer),
          newer: guideName(newer, older),
        });
  }

  /** The decision asked for: always the first sentence. */
  function lead(q: Question, stay: string | null): string {
    switch (q.kind) {
      case "equivalencia":
        return t(`${lang}_leadMatch`, {
          origin: courses(q.origin),
          destination: courses(q.destination),
        });
      case "edicion":
        return editionLead(q.point, stay);
      case "asignatura":
        return q.asks
          .map((ask, i) =>
            t(`${lang}_leadCourse`, {
              ask,
              place: i === 0 ? "first" : "next",
              course: `${q.course.title} (${q.course.code})`,
              year: year(stay),
            }),
          )
          .join(" ");
      case "duda":
        // A doubt is in the words of the student: it is not translated.
        return lang === "es" && isQuestion(q.text)
          ? q.text
          : t(`${lang}_leadDoubt`, { text: q.text });
      case "carga":
        return t(`${lang}_leadLoad`, {
          known: q.source ? "true" : "false",
          total: q.total ? amount(q.total) : t(`${lang}_severalSystems`),
        });
      case "curso":
        return t(`${lang}_leadYear`, {
          count: q.courses.length,
          courses: list.format(q.courses.map((c) => `${c.title} (${c.code})`)),
          year: year(stay),
        });
    }
  }

  const guideLine = (
    side: "origen" | "destino",
    guide: { year: string | null; readOn: string | null },
  ) =>
    t(`${lang}_guide`, {
      side,
      year: year(guide.year),
      read: guide.readOn ? "true" : "false",
      date: day(guide.readOn) ?? "",
    });

  /** The evidence below a question, one line each. */
  function evidence(q: Question, stay: string): string[] {
    const rule = (source: { quote: string; url: string } | null) =>
      source ? [`«${shortQuote(source.quote, 240)}» ${source.url}`] : [];
    switch (q.kind) {
      case "equivalencia": {
        const guides = (["destino", "origen"] as const).flatMap((side) => {
          const quote = q.quotes.find((x) => x.side === side);
          const items = side === "destino" ? q.destination : q.origin;
          return quote
            ? [
                `${guideLine(side, quote)}: «${shortQuote(quote.text)}» ${quote.plainHref ?? ""}`.trimEnd(),
              ]
            : items.flatMap((c) =>
                c.href ? [`${guideLine(side, c)}, ${c.title}: ${c.href}`] : [],
              );
        });
        return [
          ...q.points.flatMap((p) => [
            point(p, q, stay),
            ...(p.kind === "norma" ? rule(p.source) : []),
          ]),
          ...guides,
        ];
      }
      case "edicion":
        return [
          point(q.point, { originCredits: null, destinationCredits: null }, ""),
          ...[q.point.change.older, q.point.change.newer].flatMap((g) =>
            g.href
              ? // The words of the link are for a browser, not for an email.
                [
                  `${guideLine(q.point.side, g)}: ${g.href.replace(/#:~:text=.*$/, "")}`,
                ]
              : [],
          ),
        ];
      case "asignatura":
        return [
          ...(q.says
            ? [t(`${lang}_guideSays`, { text: shortQuote(q.says) })]
            : []),
          ...(q.asks.includes("sin_idioma")
            ? [t(`${lang}_guideNoLanguage`)]
            : []),
          ...(q.course.href
            ? [`${guideLine("destino", q.course)}: ${q.course.href}`]
            : []),
        ];
      case "duda":
        return [
          ...(q.about ? [t(`${lang}_about`, { course: q.about })] : []),
          ...(q.href ? [`${t(`${lang}_source`)}: ${q.href}`] : []),
        ];
      case "carga":
        return rule(q.source);
      case "curso":
        return q.courses.flatMap((c) =>
          c.href ? [`${c.title}, ${guideLine("destino", c)}: ${c.href}`] : [],
        );
    }
  }

  const stayPeriod = (period: Brief["period"]) =>
    t(`${lang}_period`, { value: period });

  return {
    amount,
    course,
    courses,
    day,
    editionLead,
    evidence,
    guideLine,
    lead,
    list,
    point,
    stayPeriod,
    year,
  };
}

/** What the messages need of the brief. No student data: only gaps for it. */
export type Trip = Pick<Brief, "academicYear" | "period"> & {
  origin: string;
  destination: string;
};

/** Subject and text of a message, ready to copy. Nothing is sent. */
export function writeMessage(
  t: BriefCopy,
  lang: Lang,
  trip: Trip,
  { questions }: Pick<MessageDraft, "questions">,
): { subject: string; body: string } {
  const say = speaker(t, lang);
  const stay = say.stayPeriod(trip.period);
  const several = questions.length > 1;
  const first = questions[0];
  const topic = !first
    ? ""
    : first.kind === "equivalencia"
      ? first.destination.map((c) => c.title).join(" + ")
      : first.kind === "edicion"
        ? first.point.course.title
        : first.kind === "asignatura"
          ? first.course.title
          : first.kind === "duda"
            ? (first.about ?? "")
            : "";
  const place = {
    destination: trip.destination,
    known: trip.academicYear ? "true" : "false",
    year: say.year(trip.academicYear),
  };
  return {
    subject:
      several || !topic
        ? t(`${lang}_subjectMany`, { ...place, count: questions.length })
        : t(`${lang}_subjectOne`, { ...place, topic }),
    body: [
      t(`${lang}_hello`),
      ...questions.map((q, i) =>
        [
          `${several ? `${i + 1}. ` : ""}${say.lead(q, trip.academicYear)}`,
          ...say.evidence(q, stay).map((line) => `- ${line}`),
        ].join("\n"),
      ),
      t(`${lang}_whoAmI`, {
        origin: trip.origin,
        destination: trip.destination,
        period: stay,
        known: trip.academicYear ? "true" : "false",
        year: say.year(trip.academicYear),
      }),
      t(`${lang}_bye`),
    ].join("\n\n"),
  };
}
