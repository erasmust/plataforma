import type { Brief, BriefRow } from "./model";
import { type BriefCopy, shortQuote, speaker } from "./say";

/**
 * The brief as text and as a document with links, for an email or a form
 * (M6-34). It says the same as the sheet, in the same order.
 */

type Line = { text: string; href?: string | null; level: 0 | 1 | 2 };

const escaped = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function copiedBrief(
  brief: Brief,
  t: BriefCopy,
  words: {
    mark: string;
    notice: string;
    today: string;
    /** `stateText` of the version, in one line. */
    state: string;
  },
): { text: string; html: string } {
  const say = speaker(t, "es");
  const stay = say.stayPeriod(brief.period);
  const lines: Line[] = [];
  const add = (level: Line["level"], text: string, href?: string | null) =>
    lines.push({ level, text, href });

  const row = (r: BriefRow) => {
    add(
      1,
      `${t("number", { number: r.number })}. ${say.courses(r.destination)} ${t("for")} ${say.courses(r.origin)}`,
    );
    for (const p of r.points) {
      if (p.kind === "edicion" && p.ask)
        add(2, say.editionLead(p, brief.academicYear));
      const said = say.point(p, r, stay);
      if (said) add(2, said);
      if (p.kind === "norma" && p.source)
        add(2, `«${shortQuote(p.source.quote, 240)}»`, p.source.url);
      if (p.kind === "edicion")
        for (const { text, href } of say.editionLinks(p)) add(2, text, href);
    }
    for (const [side, courses] of [
      ["destino", r.destination],
      ["origen", r.origin],
    ] as const)
      for (const c of courses) {
        const quote = r.quotes.find(
          (q) => q.side === side && q.course.key === c.key,
        );
        const fact = `${c.title}: ${say.stayPeriod(c.period)}.`;
        if (quote)
          add(
            2,
            `${fact} ${say.guideLine(side, quote)}: «${shortQuote(quote.text)}»`,
            quote.plainHref,
          );
        else
          add(
            2,
            `${fact} ${c.href ? say.guideLine(side, c) : t("noGuide")}`,
            c.href,
          );
      }
  };
  const section = (title: string, rows: readonly BriefRow[]) => {
    if (rows.length === 0) return;
    add(0, `${title} (${rows.length})`);
    rows.forEach(row);
  };

  add(0, `${words.mark} · ${words.notice}`);
  add(
    0,
    `${t("kicker", { number: brief.versionNumber })} · ${t("title", { destination: brief.destination.name })}`,
  );
  add(
    1,
    `${t("student")}: ${t("studentGap")} · ${t("degree")}: ${t("degreeGap")}`,
  );
  add(1, `${t("home")}: ${brief.origin.name}`);
  add(1, `${t("when")}: ${say.year(brief.academicYear)}, ${stay}`);
  const total = (value: Brief["totals"]["origin"]) =>
    value ? say.amount(value) : t("mixed");
  add(
    1,
    `${t("credits")}: ${t("creditsValue", {
      destination: total(brief.totals.destination),
      origin: total(brief.totals.origin),
    })}`,
  );
  add(1, `${t("state")}: ${words.state}`);
  section(t("decideTitle"), brief.decide);
  section(t("askTitle"), brief.ask);
  section(t("readyTitle"), brief.ready);
  if (brief.load || brief.doubts.length > 0 || brief.otherYears.length > 0) {
    add(0, t("wholeTitle"));
    if (brief.load) {
      add(
        1,
        t("loadPoint", {
          known:
            brief.load.sources.length > 0 ? brief.load.verdict : "sin_norma",
        }),
      );
      for (const { quote, url } of brief.load.sources)
        add(2, `«${shortQuote(quote, 240)}»`, url);
    }
    for (const doubt of brief.doubts) add(1, doubt.text, doubt.href);
    if (brief.otherYears.length > 0) add(1, otherYearsLine(brief, t));
  }
  add(
    0,
    t("checkedOn", {
      saved: say.day(brief.savedAt) ?? "",
      today: say.day(words.today) ?? "",
    }),
  );
  return {
    text: lines
      .map(
        (l) =>
          `${l.level === 0 ? "\n" : l.level === 2 ? "   - " : ""}${l.text}${l.href ? ` ${l.href}` : ""}`,
      )
      .join("\n")
      .trim(),
    html: lines
      .map((l) => {
        const body = l.href
          ? `${escaped(l.text)} <a href="${escaped(l.href)}">${escaped(t("openGuide"))}</a>`
          : escaped(l.text);
        return l.level === 0
          ? `<p><strong>${body}</strong></p>`
          : `<p${l.level === 2 ? ' style="margin-left:1.5em"' : ""}>${body}</p>`;
      })
      .join(""),
  };
}

export function otherYearsLine(brief: Brief, t: BriefCopy): string {
  const say = speaker(t, "es");
  return t("otherYears", {
    year: say.year(brief.academicYear),
    courses: say.list.format(
      brief.otherYears.map(
        ({ course }) => `${course.title} (${say.year(course.year)})`,
      ),
    ),
  });
}
