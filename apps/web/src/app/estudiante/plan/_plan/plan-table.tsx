"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { clashes } from "../../_fit/fit-text";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { languageNames } from "../../languages";
import { STATUS_BAR } from "./join";
import { requestJoinByHand } from "./join-by-hand";
import type { PlanCopy, PlanDestination, PlanOrigin, PlanView } from "./plan";
import { usePlan } from "./plan-actions";

/** Width of a ribbon, in pixels per credit, and its limit. */
const PX_PER_CREDIT = 20 / 3;
const MAX_WIDTH = 40;
/** Before this, a press on a port is a click. */
const DRAG_FROM = 6;

type Band = {
  key: string;
  d: string;
  status: PlanView["ribbons"][number]["status"];
  selected: boolean;
};

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const card = (tied: boolean, selected: boolean) =>
  `relative flex min-h-[66px] flex-1 flex-col justify-center rounded-[6px] px-4 py-3 transition-colors motion-reduce:transition-none ${
    selected
      ? "bg-status-recommended-bar/20 shadow-[inset_0_0_0_1.5px_var(--status-recommended-bar)]"
      : tied
        ? "bg-accent-soft hover:bg-tint"
        : "bg-surface shadow-[inset_0_0_0_1px_var(--border)] hover:shadow-[inset_0_0_0_1px_var(--border-strong)]"
  }`;

/** Both columns and the ribbons that join them, drawn from their real boxes. */
export function PlanTable({
  view,
  origin,
  destination,
}: {
  view: PlanView;
  origin: string;
  destination: string;
}) {
  const t = useTranslations("StudentPlan");
  const tf = useTranslations("StudentFit");
  const plan = usePlan();
  const table = useRef<HTMLDivElement>(null);
  const [bands, setBands] = useState<Band[]>([]);
  const [wire, setWire] = useState<{
    from: string;
    d: string;
    over: string | null;
  } | null>(null);
  const press = useRef<{
    key: string;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const el = table.current;
    if (!el) return;
    const draw = () => setBands(bandsOf(el, view));
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [view]);

  const targetAt = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-destination]")
      ?.dataset.destination ?? null;

  function onDown(event: ReactPointerEvent<HTMLElement>, key: string) {
    if (event.button !== 0 || event.pointerType === "touch" || plan.busy)
      return;
    press.current = {
      key,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onMove(event: ReactPointerEvent<HTMLElement>) {
    const start = press.current;
    const el = table.current;
    if (!start || !el) return;
    if (
      !start.moved &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_FROM
    )
      return;
    start.moved = true;
    const box = el.getBoundingClientRect();
    const [x1, y1, x2, y2] = [
      start.x - box.left,
      start.y - box.top,
      event.clientX - box.left,
      event.clientY - box.top,
    ];
    const m = (x1 + x2) / 2;
    setWire({
      from: start.key,
      d: `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`,
      over: targetAt(event.clientX, event.clientY),
    });
  }
  function onUp(event: ReactPointerEvent<HTMLElement>) {
    const start = press.current;
    press.current = null;
    setWire(null);
    if (!start?.moved) return;
    const key = targetAt(event.clientX, event.clientY);
    const course = view.origins.find((o) => o.key === start.key);
    const target = view.destinations.find((d) => d.key === key);
    if (!course || !target) return;
    // The pair the analysis offers keeps its evaluation; any other is by hand.
    if (
      course.suggestion &&
      target.suggestedBy.includes(course.suggestion.analysisBlockId)
    )
      plan.join(
        [course.suggestion.analysisBlockId],
        course.suggestion.origin.join(" + "),
      );
    else if (!course.blockId || course.blockId !== target.blockId)
      plan.joinKeys(course.key, target.key);
  }
  // The click that ends a drag is not a click.
  const dragged = useRef(false);

  const facts = (d: PlanDestination) =>
    [
      `${formatCredits(d.credits)} ${d.system}`,
      d.languages === null || d.languages.length === 0
        ? t("languageUnknown")
        : languageNames(d.languages),
      ...(d.fit ? clashes(d.fit).map((value) => tf("clash", { value })) : []),
      d.copy ? copyFacts(d.copy, t) : null,
    ]
      .filter(Boolean)
      .join(", ");

  const port = (o: PlanOrigin) => {
    const s = o.suggestion;
    return (
      <button
        type="button"
        aria-disabled={plan.busy || undefined}
        aria-label={
          s
            ? t("portJoin", {
                origin: s.origin.join(" + "),
                destination: s.destination.join(" + "),
              })
            : t("portChoose", { origin: o.title })
        }
        onPointerDown={(event) => {
          dragged.current = false;
          onDown(event, o.key);
        }}
        onPointerMove={(event) => {
          onMove(event);
          if (press.current?.moved) dragged.current = true;
        }}
        onPointerUp={onUp}
        onPointerCancel={() => {
          press.current = null;
          setWire(null);
        }}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          if (s) plan.join([s.analysisBlockId], s.origin.join(" + "));
          else {
            requestJoinByHand(o.selected);
            if (!o.selected)
              document
                .querySelector<HTMLElement>(
                  `[data-origin="${CSS.escape(o.key)}"] a`,
                )
                ?.click();
          }
        }}
        className={`absolute top-1/2 right-1.5 z-10 flex size-[30px] -translate-y-1/2 touch-none items-center justify-center rounded-full pointer-coarse:size-11 ${o.blockId || o.selected ? "bg-surface" : "bg-transparent"} text-foreground hover:bg-primary hover:text-primary-foreground aria-disabled:opacity-60 ${FOCUS}`}
      >
        <Icon name="plus" size={18} />
      </button>
    );
  };

  return (
    <>
      <div
        ref={table}
        className="relative hidden min-h-[430px] flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-[clamp(64px,16cqi,190px)] @min-[620px]/plan:grid"
      >
        <div className="flex min-w-0 flex-col gap-[9px]">
          <h2 className="font-sans text-sm font-normal text-muted-foreground">
            {origin}
          </h2>
          <ul className="flex flex-1 flex-col gap-[9px]">
            {view.origins.map((o) => (
              <li
                key={o.key}
                data-origin={o.key}
                className={card(o.blockId !== null, o.selected)}
              >
                <Link
                  href={o.href}
                  scroll={false}
                  data-select=""
                  aria-current={o.selected ? "true" : undefined}
                  className={`flex flex-col pr-9 after:absolute after:inset-0 after:rounded-[6px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring`}
                >
                  <span className="text-md leading-snug font-medium wrap-break-word text-foreground">
                    {o.title}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {originFacts(o, t)}
                  </span>
                  <Partners of={o} among={view.destinations} />
                </Link>
                {o.credits === null || o.ambiguous ? null : port(o)}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex min-w-0 flex-col gap-[9px]">
          <h2 className="font-sans text-sm font-normal text-muted-foreground">
            {destination}
          </h2>
          {view.destinations.length > 0 ? (
            <ul className="flex flex-1 flex-col gap-[9px]">
              {view.destinations.map((d) => (
                <li
                  key={d.key}
                  data-destination={d.key}
                  className={`${card(d.blockId !== null, false)} ${wire ? (wire.over === d.key ? "bg-status-recommended-bar/25 ring-[2.5px] ring-status-recommended-bar" : "ring-[2.5px] ring-status-recommended-bar/40") : ""}`}
                >
                  <Link
                    href={d.href}
                    scroll={false}
                    data-select=""
                    className="flex flex-col after:absolute after:inset-0 after:rounded-[6px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
                  >
                    <span className="text-md leading-snug font-medium wrap-break-word text-foreground">
                      {d.title}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {facts(d)}
                    </span>
                    <Partners of={d} among={view.origins} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex flex-1 items-center rounded-[6px] border border-dashed border-border-strong px-5 py-4 text-pretty text-muted-foreground">
              {t("nothingToJoin", { destination })}
            </p>
          )}
        </div>
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full overflow-visible text-status-recommended-bar"
        >
          <defs>
            <pattern
              id="plan-hatch"
              width="7"
              height="7"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="4" height="7" fill="currentColor" opacity="0.45" />
            </pattern>
          </defs>
          {bands.map((band) => (
            <path
              key={band.key}
              d={band.d}
              fill={
                band.status === "recomendada"
                  ? "currentColor"
                  : "url(#plan-hatch)"
              }
              fillOpacity={
                band.status !== "recomendada" ? 1 : band.selected ? 0.58 : 0.24
              }
              stroke={
                band.selected && band.status !== "recomendada"
                  ? "currentColor"
                  : "none"
              }
              strokeWidth={1.5}
            />
          ))}
          {wire ? (
            <path
              d={wire.d}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeDasharray="5 5"
            />
          ) : null}
        </svg>
      </div>

      <ul className="flex flex-col border-t @min-[620px]/plan:hidden">
        {view.origins.map((o) => {
          const joined = view.destinations.filter(
            (d) => d.blockId !== null && d.blockId === o.blockId,
          );
          return (
            <li key={o.key} className="border-b">
              <Link
                href={`${o.href}#por-que`}
                data-select=""
                aria-current={o.selected ? "true" : undefined}
                className={`flex min-h-[76px] items-center gap-3 py-3 pr-3 ${o.selected ? "bg-accent-soft" : ""} ${FOCUS}`}
              >
                <span
                  aria-hidden="true"
                  className={`w-[5px] self-stretch rounded-[2px] ${o.blockId ? STATUS_BAR[o.status ?? "sin_evaluar"] : "bg-stone"}`}
                />
                <span className="flex min-w-0 flex-1 flex-col leading-snug">
                  <span className="text-sm text-muted-foreground">
                    {o.title}
                  </span>
                  <span
                    className={`wrap-break-word ${joined.length ? "text-md font-medium text-foreground" : "text-muted-foreground"}`}
                  >
                    {joined.length
                      ? joined.map((d) => d.title).join(" + ")
                      : t("loose")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {originFacts(o, t)}
                  </span>
                </span>
                <Icon
                  name="arrow"
                  size={18}
                  className="shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** What the ribbons say, for whoever does not see them. */
function Partners({
  of,
  among,
}: {
  of: PlanOrigin | PlanDestination;
  among: readonly (PlanOrigin | PlanDestination)[];
}) {
  const t = useTranslations("StudentPlan");
  // Another edition of a course already says in sight what it is joined to.
  if (of.copy) return null;
  const joined = among.filter((c) => c.blockId && c.blockId === of.blockId);
  return (
    <span className="sr-only">
      {joined.length
        ? t("joinedWith", {
            courses: joinedTitles.format(joined.map((c) => c.title)),
          })
        : t("notJoined")}
    </span>
  );
}

const day = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  dateStyle: "medium",
});

/** Visible and in the name of the link: two editions may look the same. */
function copyFacts(
  copy: PlanCopy,
  t: ReturnType<typeof useTranslations<"StudentPlan">>,
) {
  return t("editionOf", {
    year: copy.year ? formatAcademicYear(copy.year) : "no",
    read: copy.read ? day.format(new Date(copy.read)) : "no",
    courses: joinedTitles.format(copy.joinedTo),
  });
}

const joinedTitles = new Intl.ListFormat("es", { type: "conjunction" });

function originFacts(
  o: PlanOrigin,
  t: ReturnType<typeof useTranslations<"StudentPlan">>,
) {
  return [
    o.credits === null
      ? t(`noGuide_${o.noGuide ?? "sin_guia"}`)
      : `${formatCredits(o.credits)} ${o.system}`,
    o.status ? t("status", { value: o.status }).toLocaleLowerCase("es") : null,
    o.copy ? copyFacts(o.copy, t) : null,
    o.outside ? t("outside") : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function bandsOf(table: HTMLElement, view: PlanView): Band[] {
  const base = table.getBoundingClientRect();
  if (!base.width) return [];
  const boxes = (name: "origin" | "destination") =>
    new Map(
      [...table.querySelectorAll<HTMLElement>(`[data-${name}]`)].map((el) => [
        el.dataset[name] ?? "",
        el.getBoundingClientRect(),
      ]),
    );
  const left = boxes("origin");
  const right = boxes("destination");
  const width = (credits: number) =>
    Math.min(MAX_WIDTH, Math.max(4, credits * PX_PER_CREDIT));
  // The ribbons of a card are stacked around its middle and never leave it.
  const stack = (side: "from" | "to", box: DOMRect, key: string) => {
    const own = view.ribbons.filter((r) => r[side] === key);
    const total = own.reduce((n, r) => n + width(r.credits), 0);
    const scale = Math.min(1, (box.height - 12) / total);
    let y = box.top - base.top + (box.height - total * scale) / 2;
    return new Map(
      own.map((r) => {
        const h = width(r.credits) * scale;
        const at = { y, h };
        y += h;
        return [r.key, at];
      }),
    );
  };
  const starts = new Map(
    [...left].flatMap(([key, box]) => [...stack("from", box, key)]),
  );
  const ends = new Map(
    [...right].flatMap(([key, box]) => [...stack("to", box, key)]),
  );
  return view.ribbons.flatMap((r) => {
    const a = starts.get(r.key);
    const b = ends.get(r.key);
    const from = left.get(r.from);
    const to = right.get(r.to);
    if (!a || !b || !from || !to) return [];
    const x1 = from.right - base.left;
    const x2 = to.left - base.left;
    const m = (x1 + x2) / 2;
    return {
      key: r.key,
      status: r.status,
      selected: r.selected,
      d: `M${x1},${a.y} C${m},${a.y} ${m},${b.y} ${x2},${b.y} V${b.y + b.h} C${m},${b.y + b.h} ${m},${a.y + a.h} ${x1},${a.y + a.h} Z`,
    };
  });
}
