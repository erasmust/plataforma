import { sumExactCredits } from "@ea/engine";
import { httpUrl } from "../_home/alerts";
import { formatShortDate } from "../_home/dates";
import { notEvaluatedCredits } from "../_home/destinations";
import { formatAcademicYear, formatCredits, nextStepView } from "../_home/hero";
import {
  type CellView,
  cellHref,
  type EvidenceView,
  evidenceView,
  matrixView,
} from "../_home/matrix";
import { formatCourseList } from "../_home/missing-guides";
import { type TodoItem, todoItems } from "../_home/todo";
import type { HomeDestination, StudentHome } from "../_home/types";
import { type Pending, pendingOf } from "../comparar/_explorer/fit";
import type { loadExplorer } from "../comparar/_explorer/load-explorer";
import { EXPLORER_PATH, FACE_PATH } from "../comparar/_explorer/paths";
import { OWN_GUIDES_PATH, RULES_PATH } from "../fuentes/_sources/guides";
import type { loadOwnGuides, loadRules } from "../fuentes/_sources/load";
import { buildAgenda } from "../plazos/agenda";
import type { loadAgenda } from "../plazos/load-agenda";
import { type Copy, eventLabel, timing, when } from "../plazos/wording";
import { normalizeText } from "../shell/commands";
import {
  ACCOUNT_SECURITY_PATH,
  STUDENT_CONTEXT_PATH,
  STUDENT_COURSES_PATH,
  STUDENT_DEADLINES_PATH,
  STUDENT_ENGINE_PATH,
  STUDENT_HOME_PATH,
  studentNavigation,
} from "../shell/navigation";
import type { JoinedApart } from "./draft-today";
import { CHANGED, explain } from "./explain";
import { guideOfStep } from "./guides";
import { say } from "./say";
import { afterwards, ask, askWhy, closeTo } from "./suggestions";
import type {
  About,
  Answer,
  AnswerAction,
  AnswerQuote,
  AnswerRow,
  Aspect,
  Explanation,
  GuideKey,
  Intent,
  Outside,
  Place,
  Task,
} from "./types";

/**
 * Writes the answer to a question already understood. It only says what the
 * views of the student area already say, with the same words and rules: no
 * figure across credit systems, nothing old given as current and nothing the
 * university decides given as decided. The text of the question never gets
 * here, so it cannot come back in an answer.
 */

const t = say.erasmo;

/** Reads that only some answers need, each through its owning module. */
export type Sources = {
  explorer: () => ReturnType<typeof loadExplorer>;
  agenda: () => ReturnType<typeof loadAgenda>;
  ownGuides: () => ReturnType<typeof loadOwnGuides>;
  rules: () => ReturnType<typeof loadRules>;
};

export type Topic = {
  /** Already in focus on that course and destination. */
  home: StudentHome;
  destination: HomeDestination | null;
  /** Every destination the question names. */
  named: readonly string[];
  /** Those it leaves out: «no quiero ir a Brno». */
  against: readonly string[];
  courseId: string | null;
  /** Whether the student named the destination or is looking at it. */
  explicit: boolean;
  /** Which of the two was not written, or not in full, by the student. */
  open?: { course: boolean; destination: boolean };
  /** The destination of the conversation, for what comes next. */
  kept?: string | null;
  place?: Place;
  outside?: Outside;
  task?: Task;
  explanation?: Explanation;
  /** What an «unknown» question was close to. */
  near?: readonly Intent[];
  /** Courses of the proposal that do not count today, and why. */
  joined?: JoinedApart;
  /** The date asked for is that of the application. */
  applying?: true;
  /** Both dates of the Learning Agreement: to hand it in and to change it. */
  agreementDates?: true;
  /** What is asked of a subject without data. */
  aspect?: Aspect;
};

/**
 * What an answer is written from. The type asks for it in every one, and
 * `finished` reads it in one place, so that nothing old or partial is told as
 * current and no answer hides which course or destination it is about.
 */
type Written = Omit<Answer, "about"> & {
  /** The destinations it speaks of. */
  of: readonly string[];
  /** «record»: calls, guides or drafts, which do not age with an analysis. */
  from: "analysis" | "record";
  /** What its own words already warn of. */
  tells?: Caveat;
};

type Caveat = "review" | "partial" | "previous";

function caveatsOf(home: StudentHome, destinationId: string): Caveat[] {
  const d = home.destinations.find((x) => x.institutionId === destinationId);
  if (!d?.analysis) return [];
  const previous = home.matrix.some(({ cells }) =>
    cells.some(
      (c) => c.destinationId === destinationId && c.kind === "anterior",
    ),
  );
  return [
    ...(previous ? (["previous"] as const) : []),
    ...(d.analysis.status === "needs_review" ? (["review"] as const) : []),
    ...(d.analysis.isPartial ? (["partial"] as const) : []),
  ];
}

/** The names of what an answer is about, and how to change them. */
function aboutOf(
  { of, intent, subject }: Written,
  { home, open }: Topic,
): About | undefined {
  const course = home.origin?.courses.find(
    (c) => c.courseId === subject?.courseId,
  );
  const places = home.destinations.filter((d) => of.includes(d.institutionId));
  if (!course && places.length === 0) return undefined;
  const everywhere =
    places.length > 2 && places.length === home.destinations.length;
  const [only, second] = places;
  const now = {
    ...(course ? { courseId: course.courseId } : {}),
    ...(only && !second ? { destinationId: only.institutionId } : {}),
  };
  return {
    label: [
      ...(course ? [course.title] : []),
      ...(everywhere
        ? [t("aboutAll")]
        : places.length > 0
          ? [formatCourseList(places.map((d) => d.name))]
          : []),
    ].join(" · "),
    change: [
      ...(course && open?.course && (home.origin?.courses.length ?? 0) > 1
        ? [ask(intent, t("changeCourse"), { ...now, change: "course" })]
        : []),
      ...(only && !second && open?.destination && home.destinations.length > 1
        ? [
            ask(intent, t("changeDestination"), {
              ...now,
              change: "destination",
            }),
          ]
        : []),
    ],
  };
}

/** Every answer goes through here before it leaves. */
function finished(written: Written, topic: Topic): Answer {
  const { of, from, tells, ...answer } = written;
  const { home, kept } = topic;
  const aged =
    from === "analysis"
      ? home.destinations.filter((d) => of.includes(d.institutionId))
      : [];
  const notes = (["previous", "review", "partial"] as const).flatMap((kind) => {
    const names = aged
      .filter((d) => caveatsOf(home, d.institutionId).includes(kind))
      .map((d) => d.name);
    return names.length > 0 && tells !== kind
      ? [
          t("caveat", {
            kind,
            count: names.length,
            destinations: formatCourseList(names),
          }),
        ]
      : [];
  });
  // A sentence that opens the rows stays next to them.
  const opens = answer.text.at(-1)?.endsWith(":") ? 1 : 0;
  const said = answer.text.slice(0, answer.text.length - opens);
  const lead = answer.text.slice(said.length);
  const about = aboutOf(written, topic);
  return {
    ...answer,
    ...(about ? { about } : {}),
    text: [...said, ...notes, ...lead],
    // «¿Quién decide?» in between does not change the subject.
    ...(of.length === 0 && kept
      ? { subject: { destinationId: kept, ...answer.subject } }
      : {}),
  };
}

/** The evidence of a course opens over the home, wherever Erasmo is. */
const link = (label: string, href: string): AnswerAction => ({
  kind: "link",
  label,
  href,
  ...(href.startsWith("/estudiante?") && href.includes("asignatura=")
    ? { reveal: true }
    : {}),
});
const guide = (key: GuideKey): AnswerAction => ({
  kind: "guide",
  label: t("guideAction", { guide: key }),
  guide: key,
});
const amount = (credits: string, system: string) =>
  t("amount", { credits: formatCredits(credits), system });

type Lack = "profile" | "courses" | "destinations";

const lacks: Record<Lack, (intent: Intent) => Answer> = {
  profile: (intent) => ({
    intent,
    text: [t("profileFirst")],
    actions: [link(t("profileAction"), STUDENT_CONTEXT_PATH)],
  }),
  courses: (intent) => ({
    intent,
    text: [t("coursesFirst")],
    actions: [link(t("coursesAction"), STUDENT_COURSES_PATH), guide("courses")],
  }),
  destinations: (intent) => ({
    intent,
    text: [t("destinationsFirst")],
    actions: [link(t("exploreAction"), EXPLORER_PATH), guide("save")],
  }),
};

/** What is missing before there is anything to answer with. */
function lackOf(home: StudentHome, needs: Lack): Lack | null {
  if (home.state === "sin_contexto") return "profile";
  if (needs !== "profile" && home.state === "sin_asignaturas") return "courses";
  return needs === "destinations" && home.state === "sin_destinos"
    ? "destinations"
    : null;
}

function todoRow(item: TodoItem): AnswerRow {
  if (item.kind === "propuesta")
    return {
      label: say.todo("propuestaTitle"),
      note: say.todo("propuestaBody", {
        version: item.version,
        destination: item.destination,
      }),
      href: item.href,
    };
  if (item.kind !== "aviso")
    return {
      label: say.todo(`${item.kind}Title`, { course: item.course }),
      note: say.todo(`${item.kind}Body`, { doubts: item.doubts }),
      href: item.href,
    };
  const { alert } = item;
  switch (alert.kind) {
    case "plazo":
      return {
        label: alert.label,
        note: say.todo("plazoBody", {
          days: alert.days,
          date: formatShortDate(alert.date),
        }),
        href: STUDENT_DEADLINES_PATH,
      };
    case "guia_cambiada":
      return {
        label: say.todo("guia_cambiadaTitle", {
          destination: alert.destination,
        }),
        note: say.todo("guia_cambiadaBody"),
        href: alert.href,
      };
    case "guias_incompletas":
      return {
        label: say.todo("guias_incompletasTitle", {
          destination: alert.destination,
        }),
        note: say.todo("guias_incompletasBody", { coverage: alert.coverage }),
        href: alert.href,
      };
  }
}

export function nextTitle(home: StudentHome): string {
  const view = nextStepView(home);
  return say.next(`${view.rule}Title`, view.values);
}

function next({ home, explicit }: Topic): Written {
  const view = nextStepView(home);
  const rows = todoItems(home).slice(0, 3).map(todoRow);
  const steps = guideOfStep(home);
  return {
    of: home.focus.destinationId ? [home.focus.destinationId] : [],
    from: "analysis",
    intent: "next",
    ...(explicit && home.focus.destinationId
      ? { subject: { destinationId: home.focus.destinationId } }
      : {}),
    text: [
      t("nextTitle", { title: nextTitle(home) }),
      say.next(`${view.rule}Body`, view.values),
      ...(rows.length > 0 ? [t("nextWaiting")] : []),
    ],
    rows,
    actions: [
      link(say.next(`${view.primaryLabel}Cta`), view.href),
      ...(steps ? [guide(steps)] : []),
    ],
    choices: afterwards(home, ["proposal", "deadlines"]),
  };
}

function cellsOf(home: StudentHome, destinationId: string) {
  return matrixView(home).rows.flatMap((row) => {
    const cell = row.cells.find((c) => c.destinationId === destinationId);
    return cell ? [{ row, cell }] : [];
  });
}

/** What is joined and does not count today, in the words of the proposal. */
function apartFrom(home: StudentHome, joined: JoinedApart | undefined) {
  if (!joined || !home.origin) return [];
  const { courses, creditsSystem: system } = home.origin;
  const of = (ids: readonly string[]) => {
    const found = courses.filter((c) => ids.includes(c.courseId));
    const titles = found.map((c) => c.title.trim()).filter(Boolean);
    return {
      count: found.length,
      // A course without a name is counted, never written as a gap.
      named: titles.length === found.length ? "yes" : "no",
      courses: formatCourseList(titles),
      credits:
        system !== null && found.every((c) => c.credits !== null)
          ? amount(sumExactCredits(found.map((c) => c.credits ?? "0")), system)
          : null,
    };
  };
  const changed = of(joined.changed);
  const noGuide = of(joined.noGuide);
  const noEdition = of(joined.noEdition);
  return [
    ...(changed.count > 0
      ? [
          changed.credits && changed.named === "yes"
            ? t("apartCredits", { ...changed, credits: changed.credits })
            : t("apartCourses", { count: changed.count }),
          t("apartAgain", { count: changed.count }),
        ]
      : []),
    ...(noGuide.count > 0
      ? [t("apartNoGuide", { ...noGuide, credits: "" })]
      : []),
    ...(noEdition.count > 0
      ? [t("apartNoEdition", { ...noEdition, credits: "" })]
      : []),
    ...(joined.noCourse ? [t("apartNoCourse")] : []),
  ];
}

/** The chosen courses that are in no union at all. */
const stillLoose = (
  courseIds: readonly string[],
  home: StudentHome,
  joined: JoinedApart | undefined,
) => {
  const inside = new Set([
    ...(home.proposal?.courseIds ?? []),
    ...(joined?.changed ?? []),
    ...(joined?.noGuide ?? []),
    ...(joined?.noEdition ?? []),
  ]);
  return new Set(courseIds.filter((id) => !inside.has(id)));
};

function proposal(
  home: StudentHome,
  destination: HomeDestination,
  joined?: JoinedApart,
): Written {
  const { institutionId, name } = destination;
  const base = {
    intent: "proposal" as const,
    of: [institutionId],
    subject: { destinationId: institutionId },
  };
  const draft = home.proposal;
  if (!draft)
    return {
      ...base,
      from: "record",
      text: [t("proposalNone", { destination: name })],
      actions: [guide("proposal")],
      choices: afterwards(home, ["next", "fit"]),
    };
  const cells = cellsOf(home, institutionId);
  const total = cells.length;
  const loose = stillLoose(
    cells.map(({ row }) => row.courseId),
    home,
    joined,
  );
  const left = cells.filter(({ row }) => loose.has(row.courseId));
  const apart = apartFrom(home, joined);
  const inside = cells.filter(({ row }) =>
    draft.courseIds.includes(row.courseId),
  ).length;
  const last = draft.versions.at(-1);
  return {
    ...base,
    // Only the states of what is left come from the analysis.
    from: left.length > 0 ? "analysis" : "record",
    text: [
      inside === total && apart.length === 0
        ? t("proposalAll", { destination: name, total })
        : t("proposalIn", { destination: name, inside, total }),
      ...apart,
      draft.hasUnversionedChanges || !last
        ? t("proposalUnsaved", { version: last?.versionNumber ?? 0 })
        : t("proposalSaved", {
            version: last.versionNumber,
            date: formatShortDate(last.createdAt),
          }),
      left.length > 0
        ? t("proposalMissing")
        : apart.length === 0
          ? t("proposalDecides")
          : t("proposalApart"),
    ],
    rows: left.map(({ row, cell }) => ({
      label: row.title,
      status: cell.status,
      href: cell.href,
    })),
    actions: [
      link(t("openDraft"), `/estudiante/propuestas/${draft.draftId}`),
      ...(apart.length > 0
        ? [goTo("plan")]
        : [guide(left.length > 0 ? "proposal" : "pdf")]),
    ],
    choices: afterwards(home, ["questions", "decision"]),
  };
}

type Block = Extract<EvidenceView, { kind: "bloque" }>;

function quotesOf(view: Block): AnswerQuote[] {
  const rules = view.rules.flatMap((r) =>
    r.verdict !== "cumple" && r.quote
      ? [{ text: r.quote, from: t("quoteRule"), href: r.href }]
      : [],
  );
  const guides = view.citations.map((c) => ({
    text: c.quotedText,
    from: t("quoteFrom", {
      side: c.side ?? "other",
      course: view.course,
      destination: view.destination,
    }),
    href: c.href,
  }));
  return [...rules.slice(0, 2), ...guides.slice(0, 2)];
}

/** The states without a block, in the words of the home. */
function withoutBlock(view: Exclude<EvidenceView, Block>): string {
  const { destination } = view;
  switch (view.kind) {
    case "sin_analisis":
      return say.evidence(view.kind, { destination, coverage: view.coverage });
    case "sin_evaluar":
      return say.evidence(view.kind, {
        destination,
        unread: String(view.unread),
      });
    case "anterior":
      return say.evidence(view.kind, { destination, attempt: view.attempt });
    default:
      return say.evidence(view.kind, { destination });
  }
}

/** What still has to be checked, as the rules and the doubts say it. */
function reasonsOf(view: Block): AnswerRow[] {
  if (view.partial) return [];
  return [
    ...view.rules
      .filter((r) => r.verdict !== "cumple")
      .map((r) => ({
        label: say.evidence("ruleType", { value: r.type }),
        value: say.evidence("ruleVerdict", { value: r.verdict }),
        note: r.reason
          ? say.evidence("ruleReason", { value: r.reason }) || undefined
          : undefined,
      })),
    ...view.doubts.map((d) => ({ label: t("doubtRow"), note: d.message })),
  ];
}

/** The detail of a course in the destination in focus. */
function detail(
  home: StudentHome,
  destination: HomeDestination,
  courseId: string,
  intent: "why" | "fit",
): Written | null {
  const view = evidenceView(home);
  if (!view) return null;
  const subject = { destinationId: destination.institutionId, courseId };
  const see = link(
    t("seeDetail"),
    cellHref(destination.institutionId, courseId),
  );
  if (view.kind !== "bloque")
    return {
      intent,
      of: [destination.institutionId],
      from: "analysis",
      ...(view.kind === "anterior" ? { tells: "previous" as const } : {}),
      text: [withoutBlock(view)],
      actions: [
        see,
        ...("engineHref" in view && destination.analysis
          ? [link(t("seeAnalysis"), view.engineHref)]
          : []),
        ...(view.kind === "sin_analisis" ? [guide("analyse")] : []),
      ],
      choices: afterwards(home, ["guides", "next"]),
      subject,
    };

  const titles = formatCourseList(view.destinationTitles);
  const values = {
    course: view.course,
    destination: view.destination,
    titles,
  };
  const reasons = reasonsOf(view);
  // «12 ECTS» of a course that also covers another one are not for this alone.
  const shared = view.originTitles.filter((title) => title !== view.course);
  const alongside =
    shared.length > 0
      ? [
          t("coversAlso", {
            course: view.course,
            courses: formatCourseList(shared),
          }),
        ]
      : [];
  const quotes = quotesOf(view);
  const { credits, system } = view.destinationCredits;
  const basis = {
    of: [destination.institutionId],
    from: "analysis" as const,
  };
  if (intent === "fit")
    return {
      intent,
      ...basis,
      text: [
        t(
          view.status === "sin_evaluar" ? "whyNotEvaluated" : "fitBlock",
          values,
        ),
        ...alongside,
        ...(view.status === "sin_evaluar"
          ? []
          : [t("fitDecides", { quotes: quotes.length > 0 ? "here" : "none" })]),
      ],
      rows: [
        {
          label: titles,
          status: view.status,
          ...(credits && system ? { value: amount(credits, system) } : {}),
        },
      ],
      quotes,
      actions: [see],
      choices:
        view.status === "recomendada"
          ? afterwards(home, ["questions", "decision"])
          : [
              ask("why", t("askWhyShort"), subject),
              ...afterwards(home, ["questions"]),
            ],
      subject,
    };
  const lead = {
    recomendada: "whyRecommended",
    condicional: "whyConditional",
    sin_evaluar: "whyNotEvaluated",
  } as const;
  return {
    intent,
    ...basis,
    text: [
      t(lead[view.status], values),
      ...alongside,
      ...(view.status === "condicional" && reasons.length === 0
        ? [t("whyConditionalPlain")]
        : []),
    ],
    rows: reasons,
    quotes,
    actions: [see, link(t("seeAnalysis"), view.engineHref)],
    choices: afterwards(home, ["questions", "decision"]),
    subject,
  };
}

const OPEN = new Set(["condicional", "sin_evaluar", "sin_cubrir"]);

function why(
  home: StudentHome,
  destination: HomeDestination,
  courseId: string | null,
): Written {
  const found = courseId && detail(home, destination, courseId, "why");
  if (found) return found;
  const { institutionId, name } = destination;
  const cells = cellsOf(home, institutionId);
  const open = cells.filter(({ cell }) => OPEN.has(cell.status));
  // Without a result of today there is nothing to say that there is none of.
  const settled =
    cells.length > 0 &&
    cells.every(({ cell }) => cell.status === "recomendada");
  if (open.length === 0 && !settled)
    return {
      intent: "why",
      of: [institutionId],
      from: "analysis",
      text: [
        t("whyNoResult", { destination: name }),
        t("analysisOne", { state: stateOf(destination), destination: name }),
      ],
      actions: [
        destination.analysis
          ? toAnalysis(destination.analysis.id)
          : guide("analyse"),
      ],
      choices: afterwards(home, ["analysis", "next"]),
      subject: { destinationId: institutionId },
    };
  return {
    intent: "why",
    of: [institutionId],
    from: "analysis",
    text: [
      t("whyMeaning"),
      settled ? t("whyNone", { destination: name }) : t("whyPick"),
    ],
    choices: open
      .slice(0, 4)
      .map(({ row, cell }) => askWhy(row, cell.status, institutionId)),
    subject: { destinationId: institutionId },
  };
}

function cellRow(label: string, cell: CellView): AnswerRow {
  const titles = formatCourseList(cell.block?.titles ?? []);
  const shared = cell.block?.siblingTitles ?? [];
  return {
    label,
    status: cell.status,
    ...(titles
      ? {
          note:
            shared.length > 0
              ? t("rowCoversAlso", {
                  titles,
                  courses: formatCourseList(shared),
                })
              : titles,
        }
      : {}),
    href: cell.href,
  };
}

function fit(
  home: StudentHome,
  destination: HomeDestination,
  courseId: string | null,
  explicit: boolean,
  named: readonly string[],
): Written {
  const view = matrixView(home);
  const row = view.rows.find((r) => r.courseId === courseId);
  const several = named.length > 1;
  const columns = several
    ? view.columns.filter((c) => named.includes(c.id))
    : view.columns;
  if (row && (several || !explicit) && columns.length > 1)
    return {
      intent: "fit",
      of: columns.map((c) => c.id),
      from: "analysis",
      text: [
        t("fitCourseEverywhere", {
          course: row.title,
          scope: several ? "named" : "all",
        }),
        t("fitDecides", { quotes: "each" }),
      ],
      rows: columns.flatMap((column) => {
        const cell = row.cells.find((c) => c.destinationId === column.id);
        return cell ? [cellRow(column.name, cell)] : [];
      }),
      choices: afterwards(home, ["compare", "why"]),
      subject: { courseId: row.courseId },
    };
  const found = courseId && detail(home, destination, courseId, "fit");
  if (found) return found;
  const { institutionId, name, analysis: last } = destination;
  const cells = cellsOf(home, institutionId);
  return {
    intent: "fit",
    of: [institutionId],
    from: "analysis",
    text: [
      t("fitDestination", { destination: name }),
      ...(cells.some(({ cell }) => cell.block)
        ? [t("fitDecides", { quotes: "each" })]
        : []),
    ],
    rows: cells.map(({ row: r, cell }) => cellRow(r.title, cell)),
    actions: [last ? toAnalysis(last.id) : guide("analyse")],
    choices: afterwards(home, ["why", "questions"]),
    subject: { destinationId: institutionId },
  };
}

const toAnalysis = (id: string) =>
  link(t("seeAnalysis"), `${STUDENT_ENGINE_PATH}/${id}`);

async function guides(topic: Topic, sources: Sources): Promise<Written> {
  const { home, destination, courseId, explicit } = topic;
  const open = link(t("openOwnGuides"), OWN_GUIDES_PATH);
  const from = "record" as const;
  const theirs =
    explicit && destination
      ? [
          t("guidesDestination", {
            coverage: destination.coverage ?? "other",
            destination: destination.name,
          }),
        ]
      : [];
  if (explicit && destination && !courseId)
    return {
      intent: "guides",
      of: [destination.institutionId],
      from,
      text: theirs,
      actions: [open],
      choices: afterwards(home, ["guides", "fit"]),
      subject: { destinationId: destination.institutionId },
    };
  const own = await sources.ownGuides();
  if (!own) return plainly(lacks.profile("guides"));
  const one = own.courses.find((c) => c.courseId === courseId);
  if (one) {
    const source = one.sourceUrl ? httpUrl(one.sourceUrl) : null;
    return {
      intent: "guides",
      of: theirs.length > 0 && destination ? [destination.institutionId] : [],
      from,
      text: [
        ...theirs,
        ...(theirs.length > 0
          ? [t("guideIsOrigin", { course: one.title })]
          : []),
        one.year
          ? t("guideOne", {
              course: one.title,
              year: formatAcademicYear(one.year),
            })
          : t("guideOneMissing", { course: one.title }),
      ],
      actions: [...(source ? [link(t("openSource"), source)] : []), open],
      choices: afterwards(home, [
        ...(theirs.length > 0 ? (["fit"] as const) : []),
        "guides",
        "credits",
      ]),
      subject: {
        courseId: one.courseId,
        ...(theirs.length > 0 && destination
          ? { destinationId: destination.institutionId }
          : {}),
      },
    };
  }
  const outside = own.courses.filter((c) => c.outsidePlan);
  const lacking = own.courses.filter((c) => c.year === null && !c.outsidePlan);
  const about = (list: typeof lacking) => ({
    courses: formatCourseList(list.map((c) => c.title).filter(Boolean)),
    count: list.length,
  });
  const places = home.destinations.filter(
    (d) => d.coverage === "parcial" || d.coverage === "sin_guias",
  );
  const mine = !own.planKnown
    ? [t("guidesUnknown")]
    : [
        ...(lacking.length > 0 ? [t("guidesMissing", about(lacking))] : []),
        ...(outside.length > 0 ? [t("guidesOutside", about(outside))] : []),
      ];
  return {
    intent: "guides",
    of: [],
    from,
    text: [
      ...(mine.length > 0 ? mine : [t("guidesAll")]),
      ...(places.length > 0 ? [t("guidesDestinations")] : []),
    ],
    rows: places.map((d) => ({
      label: d.name,
      value: t("coverageValue", { coverage: d.coverage ?? "other" }),
    })),
    actions: [open],
    choices: afterwards(home, ["credits", "next"]),
  };
}

type AnalysisState =
  "sin_analisis" | "analizando" | "fallido" | "a_revisar" | "analizado";

function stateOf(d: HomeDestination): AnalysisState {
  switch (d.analysis?.status) {
    case undefined:
      return "sin_analisis";
    case "queued":
    case "running":
      return "analizando";
    case "failed":
      return "fallido";
    case "needs_review":
      return "a_revisar";
    default:
      return "analizado";
  }
}

/** The figures of a destination, or null when today they prove nothing. */
function figuresOf(home: StudentHome, d: HomeDestination) {
  const { totals } = d;
  const system = home.origin?.creditsSystem;
  if (!totals?.comparable || !home.origin || !system) return null;
  const line = (label: string, value: string): AnswerRow => ({
    label,
    value: amount(value, totals.system),
  });
  return {
    text: t("creditsIn", {
      destination: d.name,
      total: formatCredits(home.origin.creditsTotal),
      system,
    }),
    rows: [
      line(t("creditsRecommended"), totals.recomendada),
      line(t("creditsConditional"), totals.condicional),
      line(t("creditsNotEvaluated"), notEvaluatedCredits(totals)),
      line(t("creditsUncovered"), totals.sinBloque),
      ...(totals.destino
        ? [
            line(
              t("creditsDestination", { destination: d.name }),
              totals.destino,
            ),
          ]
        : []),
    ],
  };
}

function credits(
  topic: Topic,
  origin: NonNullable<StudentHome["origin"]>,
): Written {
  const { home, destination, courseId, explicit, named } = topic;
  const { courses, creditsSystem, creditsTotal } = origin;
  const one = courses.find((c) => c.courseId === courseId);
  const ofOne =
    one &&
    (one.credits && one.creditsSystem
      ? t("creditsCourse", {
          course: one.title,
          credits: formatCredits(one.credits),
          system: one.creditsSystem,
        })
      : t("creditsCourseUnknown", { course: one.title }));
  // «Créditos de Redes en Bolonia» asks for those of what would replace it.
  const there =
    one && destination && named.length > 0
      ? detail(home, destination, one.courseId, "fit")
      : null;
  if (ofOne && there)
    return { ...there, intent: "credits", text: [ofOne, ...there.text] };
  if (one && ofOne)
    return {
      intent: "credits",
      of: [],
      from: "record",
      text: [ofOne],
      choices: afterwards(home, ["credits", "fit"]),
      subject: { courseId: one.courseId },
    };
  // A course without its figure would make the total look complete.
  const total =
    creditsSystem !== null && courses.every((c) => c.credits !== null)
      ? t("creditsOrigin", {
          count: courses.length,
          credits: formatCredits(creditsTotal),
          system: creditsSystem,
        })
      : t("creditsMixed");
  if (!destination || !explicit)
    return {
      intent: "credits",
      of: [],
      from: "record",
      text: [total],
      rows: courses.map((c) => ({
        label: c.title,
        value:
          c.credits && c.creditsSystem
            ? amount(c.credits, c.creditsSystem)
            : t("creditsUnknown"),
      })),
      choices: home.destinations
        .filter((d) => d.totals?.comparable)
        .slice(0, 3)
        .map((d) =>
          ask("credits", t("askCreditsIn", { destination: d.name }), {
            destinationId: d.institutionId,
          }),
        ),
    };
  const figures = figuresOf(home, destination);
  const state = stateOf(destination);
  return {
    intent: "credits",
    of: [destination.institutionId],
    from: "analysis",
    text: [
      total,
      figures?.text ??
        t("creditsNoFigure", {
          destination: destination.name,
          reason:
            destination.totals?.noFigure ??
            (state === "a_revisar" || state === "analizado" ? "other" : state),
        }),
    ],
    rows: figures?.rows ?? [],
    choices: afterwards(home, figures ? ["compare", "why"] : ["analysis"]),
    subject: { destinationId: destination.institutionId },
  };
}

/** «Me faltan créditos»: what the proposal does not have yet. */
function missing(
  home: StudentHome,
  destination: HomeDestination,
  origin: NonNullable<StudentHome["origin"]>,
  joined?: JoinedApart,
): Written {
  const { institutionId, name } = destination;
  const loose = stillLoose(
    origin.courses.map((c) => c.courseId),
    home,
    joined,
  );
  const left = origin.courses.filter((c) => loose.has(c.courseId));
  const apart = apartFrom(home, joined);
  // As in «Comprobaciones»: with one of those, no sum can be given.
  const unknown = joined?.noCourse || (joined?.noEdition.length ?? 0) > 0;
  const states = new Map(
    cellsOf(home, institutionId).map(({ row, cell }) => [row.courseId, cell]),
  );
  const { creditsSystem: system } = origin;
  // Without the figure of one of them the sum would look complete.
  const summed =
    !unknown &&
    system !== null &&
    origin.courses.every((c) => c.credits !== null)
      ? amount(sumExactCredits(left.map((c) => c.credits ?? "0")), system)
      : null;
  return {
    intent: "missing",
    of: [institutionId],
    from: left.length > 0 ? "analysis" : "record",
    text: [
      left.length === 0
        ? t(apart.length === 0 ? "missingNone" : "missingApart", {
            destination: name,
          })
        : summed
          ? t("missingCredits", {
              started: home.proposal ? "yes" : "no",
              destination: name,
              credits: summed,
              total: amount(origin.creditsTotal, system ?? ""),
            })
          : t("missingCourses", { destination: name, count: left.length }),
      ...apart,
      t("missingScope"),
      ...(left.length > 0 ? [t("missingRows")] : []),
    ],
    rows: left.map((c) => {
      const cell = states.get(c.courseId);
      return {
        label: c.title,
        value:
          c.credits && c.creditsSystem
            ? amount(c.credits, c.creditsSystem)
            : t("creditsUnknown"),
        ...(cell ? { status: cell.status, href: cell.href } : {}),
      };
    }),
    actions:
      apart.length > 0
        ? [goTo("plan")]
        : left.length > 0
          ? [guide("proposal")]
          : [goTo("choose")],
    choices: afterwards(home, ["rules", "fit"]),
    subject: { destinationId: institutionId },
  };
}

async function deadlines(topic: Topic, sources: Sources): Promise<Written> {
  const { home, destination, explicit } = topic;
  const agenda = await sources.agenda();
  if (agenda.state !== "agenda")
    return plainly(lacks[agenda.state]("deadlines"));
  const only = explicit ? destination : null;
  const { today } = agenda;
  const { upcoming, pending } = buildAgenda(
    agenda.destinations,
    today,
    only?.institutionId,
  );
  const scope = only?.name ?? t("deadlinesScopeAll");
  // The next date of the call is no answer to when a place is asked for.
  const asked = topic.applying
    ? upcoming.filter((e) => e.application)
    : topic.agreementDates
      ? upcoming.filter((e) =>
          /\b(learning|agreement|acuerdo)\b/.test(normalizeText(e.label)),
        )
      : upcoming;
  const soon = asked.slice(0, 3);
  const wording = say.deadlines as unknown as Copy;
  return {
    intent: "deadlines",
    of: only
      ? [only.institutionId]
      : home.destinations.map((d) => d.institutionId),
    // The dates come from the calls, not from any analysis.
    from: "record",
    text: [
      ...(topic.agreementDates
        ? [
            t("agreementDates", { count: soon.length, scope }),
            t("explain", { about: "agreementChanges" }),
            t("explainMore", { about: "agreementChanges" }),
          ]
        : soon.length > 0
          ? [t("deadlinesNext", { count: soon.length, scope })]
          : [t(topic.applying ? "applyingNone" : "deadlinesNone", { scope })]),
      ...(pending.length > 0 && !topic.applying && !topic.agreementDates
        ? [t("deadlinesPending", { count: pending.length })]
        : []),
    ],
    rows: soon.map((e) => ({
      label: eventLabel(wording, e),
      value: when(wording, e, today),
      note: `${timing(wording, e, today)} · ${formatCourseList([
        ...new Set(e.scope.map((s) => s.destination)),
      ])}`,
    })),
    quotes: [
      ...soon.flatMap((e) =>
        e.evidence.slice(0, 1).map((source) => ({
          text: source.sourceQuote,
          from: t("quoteCall", { call: e.call.callTitle }),
          href: httpUrl(source.sourceUrl),
        })),
      ),
      ...(topic.agreementDates ? CHANGED : []),
    ],
    actions: [link(t("openCalendar"), STUDENT_DEADLINES_PATH)],
    choices: afterwards(home, ["next", "proposal"]),
    ...(only || topic.agreementDates
      ? {
          subject: {
            ...(only ? { destinationId: only.institutionId } : {}),
            ...(topic.agreementDates
              ? { explanation: "agreement" as const }
              : {}),
          },
        }
      : {}),
  };
}

/** The ones named; one alone is set against the rest; else the finalists. */
function toCompare(
  home: StudentHome,
  named: readonly string[],
  against: readonly string[],
) {
  const all = home.destinations.filter(
    (d) => !against.includes(d.institutionId),
  );
  const chosen = all.filter((d) => named.includes(d.institutionId));
  if (chosen.length >= 2) return chosen;
  const finalists = all.filter((d) => d.finalist);
  if (chosen.length === 0 && finalists.length >= 2) return finalists;
  return [...chosen, ...all.filter((d) => !chosen.includes(d))];
}

function compare({ home, named, against }: Topic): Written {
  const chosen = toCompare(home, named, against).slice(0, 4);
  if (chosen.length < 2)
    return {
      intent: "compare",
      of: [],
      from: "record",
      text: [t("compareNeed")],
      actions: [link(t("exploreAction"), EXPLORER_PATH), guide("save")],
    };
  const total = home.origin?.creditsTotal ?? "0";
  // Its own addresses take the ids as they are, separated by commas.
  const picked = chosen.slice(0, 3).map((d) => d.institutionId);
  return {
    intent: "compare",
    of: chosen.map((d) => d.institutionId),
    from: "analysis",
    text: [t("compareText")],
    rows: chosen.map(({ name, totals, ...d }) =>
      totals?.comparable
        ? {
            label: name,
            value: t("compareRecommended", {
              recommended: formatCredits(totals.recomendada),
              total: formatCredits(total),
              system: totals.system,
            }),
            note: t("compareNote", {
              conditional: formatCredits(totals.condicional),
              notEvaluated: formatCredits(notEvaluatedCredits(totals)),
              uncovered: formatCredits(totals.sinBloque),
            }),
          }
        : {
            label: name,
            value: t("compareNoFigure"),
            note: t("analysisState", {
              state: stateOf({ name, totals, ...d }),
            }),
          },
    ),
    actions: [
      link(
        t("compareAction"),
        `${FACE_PATH}?${new URLSearchParams({ elegidos: picked.join(",") })}`,
      ),
    ],
    choices: afterwards(home, ["deadlines", "decision"]),
  };
}

function questionRows(pending: Pending): AnswerRow[] {
  return [
    ...pending.questions.map((q) => ({
      label: q.message,
      note: formatCourseList(q.courses),
      ...(q.href ? { href: q.href } : {}),
    })),
    ...pending.conditional.map((course) => ({
      label: t("questionConditional", { course }),
    })),
    ...pending.uncovered.map((course) => ({
      label: t("questionUncovered", { course }),
    })),
    ...pending.unread.map((course) => ({
      label: t("questionUnread", { course }),
    })),
  ];
}

async function questions(
  home: StudentHome,
  destination: HomeDestination,
  sources: Sources,
): Promise<Written> {
  const { institutionId, name, analysis: last } = destination;
  const base = {
    intent: "questions" as const,
    of: [institutionId],
    from: "analysis" as const,
    subject: { destinationId: institutionId },
  };
  const explorer = await sources.explorer();
  const pending = explorer && pendingOf(explorer.fit, institutionId);
  if (!pending)
    return {
      ...base,
      text: [
        t("questionsNoAnalysis", { destination: name }),
        t("analysisOne", { state: stateOf(destination), destination: name }),
      ],
      actions: [last ? toAnalysis(last.id) : guide("analyse")],
      choices: home.destinations
        .filter((d) => d !== destination && d.totals?.comparable)
        .slice(0, 2)
        .map((d) =>
          ask("questions", t("askQuestionsOf", { destination: d.name }), {
            destinationId: d.institutionId,
          }),
        ),
    };
  const rows = questionRows(pending);
  if (rows.length === 0)
    return {
      ...base,
      text: [t("questionsNone", { destination: name })],
      choices: afterwards(home, ["decision", "proposal"]),
    };
  return {
    ...base,
    text: [t("questionsIntro", { destination: name })],
    rows,
    copy: [
      t("questionsHeading", { destination: name }),
      "",
      ...rows.map(({ label, note }, i) => {
        const line = note
          ? t("questionAbout", { message: label, courses: note })
          : label;
        return `${i + 1}. ${line}`;
      }),
    ].join("\n"),
    choices: afterwards(home, ["proposal", "decision"]),
  };
}

/** Labels and addresses of the menu: a place is never written here. */
function placeOf(place: Place) {
  if (place === "profile" || place === "settings")
    return {
      label: say.shell(place),
      href: place === "profile" ? STUDENT_CONTEXT_PATH : ACCOUNT_SECURITY_PATH,
      section: null,
    };
  const item = studentNavigation().find((i) => i.key === place);
  return {
    label: say.shell(place),
    href: item?.href ?? STUDENT_HOME_PATH,
    section: item?.parent ? say.shell(item.parent) : null,
  };
}
function goTo(place: Place): AnswerAction {
  const { label, href } = placeOf(place);
  return link(t("goTo", { place: label }), href);
}

function where({ place, home }: Topic): Answer {
  if (!place)
    return {
      intent: "where",
      text: [t("whereUnknown")],
      actions: (["home", "explorer", "plan", "deadlines"] as const).map(goTo),
    };
  const { label, section } = placeOf(place);
  return {
    intent: "where",
    text: [t("whereIs", { place: label, section: section ?? "none" })],
    actions: [goTo(place)],
    choices: afterwards(home, ["next"]),
  };
}

async function rules(home: StudentHome, sources: Sources): Promise<Answer> {
  const found = await sources.rules();
  if (!found) return lacks.profile("rules");
  const { university, view } = found;
  const inForce = view.items.filter((i) => i.state === "vigente");
  const choices = afterwards(home, ["questions", "decision"]);
  if (inForce.length === 0)
    return { intent: "rules", text: [t("rulesNone", { university })], choices };
  const { sheet } = view;
  return {
    intent: "rules",
    text: [t("rulesList", { university }), say.rules("decides")],
    rows: inForce.slice(0, 6).map((i) => ({
      label: say.rules("type", { value: i.type }),
      value: say.rules("reach", { value: i.reach }),
      href: i.href,
    })),
    quotes:
      sheet?.state === "vigente"
        ? [
            {
              text: sheet.quote,
              from: say.rules("type", { value: sheet.type }),
              href: sheet.source,
            },
          ]
        : [],
    actions: [link(t("openRule"), RULES_PATH)],
    choices,
  };
}

function analysis(
  home: StudentHome,
  destination: HomeDestination,
  explicit: boolean,
): Written {
  if (!explicit)
    return {
      intent: "analysis",
      of: home.destinations.map((d) => d.institutionId),
      from: "analysis",
      text: [t("analysisList")],
      rows: home.destinations.map((d) => ({
        label: d.name,
        value: t("analysisState", { state: stateOf(d) }),
        ...(d.analysis
          ? { href: `${STUDENT_ENGINE_PATH}/${d.analysis.id}` }
          : {}),
      })),
      actions: [link(t("openAnalyses"), STUDENT_ENGINE_PATH)],
      choices: afterwards(home, ["compare", "why"]),
    };
  const figures = figuresOf(home, destination);
  const { analysis: last, name, institutionId } = destination;
  return {
    intent: "analysis",
    of: [institutionId],
    from: "analysis",
    text: [
      t("analysisOne", { state: stateOf(destination), destination: name }),
      ...(figures ? [figures.text] : []),
    ],
    rows: figures?.rows ?? [],
    actions: [last ? toAnalysis(last.id) : guide("analyse")],
    choices: afterwards(home, ["why", "questions"]),
    subject: { destinationId: institutionId },
  };
}

function action({ home, task }: Topic): Answer {
  const intent = "action";
  switch (task) {
    case "send":
      return {
        intent,
        text: [t("actionSend")],
        actions: [guide("pdf")],
        choices: afterwards(home, ["questions", "decision"]),
      };
    case "remove":
      return {
        intent,
        text: [t("actionRemove")],
        actions: (["saved", "choose", "proposals"] as const).map(goTo),
      };
    case "account":
      return {
        intent,
        text: [t("actionAccount")],
        actions: [goTo("settings")],
      };
    case "profile":
      return { intent, text: [t("actionProfile")], actions: [goTo("profile")] };
    case undefined:
      return {
        intent,
        text: [t("actionUnknown")],
        actions: (["save", "analyse", "proposal", "pdf"] as const).map(guide),
      };
    default:
      return {
        intent,
        text: [t("actionIntro")],
        actions: [guide(task)],
        // «¿Hasta cuándo?», after it, is about the document of those courses.
        ...(task === "courses" || task === "proposal"
          ? { subject: { explanation: "agreement" as const } }
          : {}),
      };
  }
}

/** What each answer needs to exist before it can say anything. */
const NEEDS: Partial<Record<Intent, Lack>> = {
  proposal: "destinations",
  why: "destinations",
  fit: "destinations",
  guides: "courses",
  credits: "courses",
  missing: "destinations",
  compare: "destinations",
  questions: "destinations",
  rules: "profile",
  analysis: "destinations",
};

/** About no course nor destination in particular. */
const plainly = (answer: Answer): Written => ({
  ...answer,
  of: [],
  from: "record",
});

export async function answerFor(
  intent: Intent,
  topic: Topic,
  sources: Sources,
): Promise<Answer> {
  return finished(await write(intent, topic, sources), topic);
}

async function write(
  intent: Intent,
  topic: Topic,
  sources: Sources,
): Promise<Written> {
  const { home, destination, courseId, explicit, named } = topic;
  const needs = NEEDS[intent];
  const lack = needs && lackOf(home, needs);
  if (lack) return plainly(lacks[lack](intent));
  switch (intent) {
    case "guides":
      return guides(topic, sources);
    case "credits":
      return home.origin
        ? credits(topic, home.origin)
        : plainly(lacks.courses(intent));
    case "deadlines":
      return deadlines(topic, sources);
    case "compare":
      return compare(topic);
    case "where":
      return plainly(where(topic));
    case "rules":
      return plainly(await rules(home, sources));
    case "action":
      return plainly(action(topic));
    case "next":
      return next(topic);
    case "decision":
      return plainly({
        intent,
        text: [t("decision"), t("decisionHelp")],
        choices: afterwards(home, ["questions", "why", "rules"]),
      });
    case "sources":
      return plainly({
        intent,
        text: [t("sources"), t("sourcesHow")],
        actions: [goTo("guides"), goTo("rules")],
        choices: afterwards(home, ["guides", "decision"]),
      });
    case "abilities":
      return plainly({
        intent,
        text: [t("abilities"), t("abilitiesHow"), t("abilitiesPrivacy")],
        choices: afterwards(home, ["next", "why", "deadlines"], 3),
      });
    case "explain":
      if (topic.explanation)
        return plainly(explain(topic.explanation, home, { goTo, guide }));
      return write("unknown", topic, sources);
    case "outside":
      return plainly({
        intent,
        text: [
          t("outside", { topic: topic.outside ?? "other" }),
          ...outsideMore(topic),
        ],
        choices: afterwards(home, [
          ...(topic.outside === "message" ? (["questions"] as const) : []),
          ...(topic.outside === "language" ? (["rules"] as const) : []),
          "next",
          "abilities",
        ]),
      });
    case "greeting":
      return plainly({
        intent,
        text: [t("greeting")],
        choices: afterwards(home, ["next", "why", "abilities"], 3),
      });
    case "unknown":
      return plainly({
        intent,
        text: [t(topic.near?.length ? "unknownNear" : "unknown")],
        choices: closeTo(home, topic.near ?? []),
      });
  }
  if (!destination) return plainly(lacks.destinations(intent));
  switch (intent) {
    case "proposal":
      return proposal(home, destination, topic.joined);
    case "missing":
      return home.origin
        ? missing(home, destination, home.origin, topic.joined)
        : plainly(lacks.courses(intent));
    case "why":
      return why(home, destination, courseId);
    case "fit":
      return fit(home, destination, courseId, explicit, named);
    case "questions":
      return questions(home, destination, sources);
    case "analysis":
      return analysis(home, destination, explicit);
  }
}

/** Of the subjects without data, those that say what exactly is not known. */
const TELLS: ReadonlySet<Outside> = new Set([
  "money",
  "housing",
  "papers",
  "language",
  "grades",
  "teaching",
  "places",
  "life",
]);

function outsideMore({ outside, aspect }: Topic): string[] {
  if (!outside || !TELLS.has(outside)) return [];
  // How many there are is the one thing that the calls do say.
  if (outside === "places" && (aspect === "amount" || !aspect))
    return [t("outsidePlaces")];
  return aspect ? [t("outsideAspect", { aspect })] : [];
}
