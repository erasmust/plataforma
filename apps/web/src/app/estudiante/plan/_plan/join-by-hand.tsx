"use client";

import type { ProposalBlockItem } from "@ea/mobility";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { FitLine } from "../../_fit/fit-line";
import { type CourseFit, clashes } from "../../_fit/fit-text";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { normalizeSearchText } from "../../asignaturas/courses-model";
import { itemKey, PLAN_BY_HAND_ID } from "./join";
import { usePlan } from "./plan-actions";

/** A course to join, with its guide against what the student told us. */
export type HandCourse = { item: ProposalBlockItem; fit: CourseFit | null };

const SHOWN = 8;
const OPEN_EVENT = "plan:join-by-hand";
let openOnRender = false;

/** The port of a course opens this panel, now or after it is selected. */
export function requestJoinByHand(selected: boolean) {
  if (selected) window.dispatchEvent(new Event(OPEN_EVENT));
  else openOnRender = true;
}

/**
 * «Unir con otra»: any course of the destination with a published guide, by
 * the student's own judgement. The block is stored as «sin evaluar».
 */
export function JoinByHand({
  originKey,
  courses,
  used,
  joined,
  taken,
}: {
  originKey: string;
  courses: readonly HandCourse[];
  /** Already joined to this course. */
  used: readonly string[];
  /** It has a block, which changes if another course is added. */
  joined: boolean;
  /** In another block: joining it merges both. */
  taken: readonly string[];
}) {
  const t = useTranslations("StudentPlan");
  const plan = usePlan();
  const id = useId();
  const [open, setOpen] = useState(false);
  /** Counts the requests to write here, answered once the panel is open. */
  const [asked, setAsked] = useState(0);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each course
  useEffect(() => {
    const show = () => {
      openOnRender = false;
      setOpen(true);
      setAsked((n) => n + 1);
    };
    if (openOnRender || window.location.hash === `#${PLAN_BY_HAND_ID}`) show();
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, [originKey]);
  useEffect(() => {
    if (asked > 0) input.current?.focus();
  }, [asked]);

  const words = normalizeSearchText(query).split(" ").filter(Boolean);
  const matches = courses.filter((c) => {
    if (used.includes(itemKey(c.item))) return false;
    const text = normalizeSearchText(`${c.item.code} ${c.item.title}`);
    return words.every((word) => text.includes(word));
  });
  const busy = (c: HandCourse) => taken.includes(itemKey(c.item));
  // What is free and does not clash with semester or language comes first.
  const rank = (c: HandCourse) =>
    (busy(c) ? 2 : 0) + (c.fit && clashes(c.fit).length > 0 ? 1 : 0);
  const found = matches.toSorted((a, b) => rank(a) - rank(b));

  return (
    <details
      id={PLAN_BY_HAND_ID}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/hand border-t"
    >
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {t(joined ? "addByHand" : "joinByHand")}
        <Icon
          name="chevron"
          size={18}
          className="text-muted-foreground transition-transform group-open/hand:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-2 pb-3">
        <p className="text-sm text-pretty text-muted-foreground">
          {t(joined ? "addByHandNote" : "joinByHandNote")}
        </p>
        <label htmlFor={id} className="sr-only">
          {t("searchCourse")}
        </label>
        <input
          ref={input}
          id={id}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchCourse")}
          className="min-h-11 rounded-md border border-border-control bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-9 md:text-sm"
        />
        <p role="status" className="text-xs text-muted-foreground">
          {t("coursesFound", {
            shown: Math.min(SHOWN, found.length),
            total: found.length,
          })}
        </p>
        <ul className="flex flex-col">
          {/* The draft stores the course alone: it refuses anything else. */}
          {found.slice(0, SHOWN).map(({ item: course, fit }) => (
            <li key={itemKey(course)} className="py-1">
              <button
                type="button"
                aria-disabled={plan.busy || undefined}
                onClick={() => plan.joinCourses(originKey, course)}
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-sm text-left hover:bg-stone focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-60"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium wrap-break-word">
                    {course.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("courseFacts", {
                      credits: formatCredits(course.creditsValue),
                      system: course.creditsSystem,
                      code: course.code,
                    })}
                    {taken.includes(itemKey(course)) ? (
                      <span className="block">{t("courseTaken")}</span>
                    ) : null}
                  </span>
                </span>
                <Icon name="plus" size={18} className="shrink-0" />
              </button>
              {fit ? <FitLine fit={fit} course={course.title} brief /> : null}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
